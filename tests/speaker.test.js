'use strict';
// Home Assistant speaker (skills/music/speaker.js + beacon/lib/speaker-http.js): play a URL, show the Music player
// when Jibo is idle, announcements pause it and duck Jibo's own music then resume, "Hey Jibo" ducks it, volume/mute,
// stop, and the route's auth and input checks.
const assert = require('assert'), Module = require('module'), EventEmitter = require('events');
const load = Module._load;

// Chromium's <audio>, enough for the player: play() starts it ('playing'), a URL with "bad" fails to load.
const made = [];
class FakeAudio {
    constructor() { this.listeners = {}; this.paused = true; this.ended = false; this.currentTime = 0; this.duration = NaN; this.volume = 1; this.muted = false; made.push(this); }
    addEventListener(name, fn) { (this.listeners[name] = this.listeners[name] || []).push(fn); }
    emit(name) { (this.listeners[name] || []).forEach(fn => fn()); }
    play() {
        this.paused = false;
        setImmediate(() => { if (/bad/.test(this.src)) this.emit('error'); else { this.duration = 120; this.emit('durationchange'); this.emit('playing'); } });
        return Promise.resolve();
    }
    pause() { if (!this.paused) { this.paused = true; this.emit('pause'); } }
    finish() { this.paused = true; this.ended = true; this.emit('ended'); }
    removeAttribute() { this.src = ''; }
    load() {}
}
global.Audio = FakeAudio;
const volume = Object.assign(new EventEmitter(), { MIN_VOLUME: 1, MAX_VOLUME: 10, currentVolume: 4, _volumeChanging: false, silent: [],
    _setVolume(cb, silent) { this.silent.push([this.currentVolume, silent]); this._volumeChanging = false; } });
const hj = [], results = [];
const jibo = { volume: volume, tts: { isTalking: false }, jetstream: { events: { hjHeard: { on: fn => hj.push(fn) }, globalTurnResult: { on: fn => results.push(fn) } } } };
Module._load = function (request) { return request === 'jibo' ? jibo : load.apply(this, arguments); };
let tick = null;
global.setInterval = fn => { tick = fn; return 1; };

const speaker = require('../@be/be/skills/music/speaker');
delete require.cache[require.resolve('../@be/be/skills/music/speaker')];
assert.strictEqual(require('../@be/be/skills/music/speaker'), speaker, 'Be and BEacon share one player');

let authorized = true;
// HA's pairing-secret check (tested in beacon-password.test.js); stubbed before speaker-http takes it.
require('../@be/be/beacon/lib/camera-stream-http').authenticate = () => { if (!authorized) { const e = Error('Camera authentication failed'); e.status = 401; throw e; } };
const http = require('../@be/be/beacon/lib/speaker-http');
function call(handler, body) {
    const req = new EventEmitter(); req.headers = {}; req.resume = () => {};
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, writeHead(code) { this.statusCode = code; }, end(text) { this.body = JSON.parse(text); } };
    const result = Promise.resolve().then(() => handler(req, res));
    if (body !== undefined) setImmediate(() => { req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); });
    return result.then(() => res);
}

// Be: idle, with a Music skill that is playing Jibo's own song and can duck.
const redirects = [], ducks = [];
const music = { session: {}, state: {}, remote: null, duck(down) { ducks.push(down); } };
const idle = {};
// Opening the player makes Music current, driven by the speaker (music.remote), as index.js does.
global.be = { idle: idle, currentSkill: idle, skills: { '@be/music': music }, redirect(data) { redirects.push(data); this.currentSkill = music; music.remote = speaker; } };

(async () => {
    // Auth comes first, then input checks.
    authorized = false;
    await assert.rejects(call(http.status), error => error.status === 401);
    authorized = true;
    for (const bad of [{ action: 'play', url: 'file:///etc/passwd' }, { action: 'play', url: '/api/tts_proxy/x.mp3' }, { action: 'volume', volume: 2 },
        { action: 'mute', muted: 'yes' }, { action: 'explode' }]) {
        await assert.rejects(call(http.command, bad), error => error.status === 400, JSON.stringify(bad));
    }

    // Play: the player opens over idle and HA sees it playing, with the title it sent.
    let res = await call(http.command, { action: 'play', url: 'http://ha.local:8123/song.mp3', title: 'Doorbell Song' });
    assert.strictEqual(res.body.state, 'playing'); assert.strictEqual(res.body.title, 'Doorbell Song'); assert.strictEqual(res.body.duration, 120);
    assert.strictEqual(redirects.length, 1); assert.strictEqual(redirects[0].skill, music);
    assert.deepStrictEqual(redirects[0].options.nlu, { intent: 'speaker', entities: { speaker: true } });
    const song = made[made.length - 1];

    // A URL Chromium can't play is an error for HA, and the speaker goes back to idle.
    await assert.rejects(call(http.command, { action: 'play', url: 'http://ha.local/bad.ogg' }), error => error.status === 502);
    assert.strictEqual(speaker.status().state, 'idle');
    res = await call(http.command, { action: 'play', url: 'http://ha.local/song.mp3' });
    const second = made[made.length - 1];
    assert.strictEqual(song.src, '', 'the replaced song was released');

    // Pause / resume.
    res = await call(http.command, { action: 'pause' }); assert.strictEqual(res.body.state, 'paused');
    res = await call(http.command, { action: 'resume' }); assert.strictEqual(res.body.state, 'playing');

    assert.strictEqual(redirects.length, 1, 'the open player is not reopened');
    // Announcement over Jibo's own music and HA's song: song paused, music ducked, both back afterwards.
    music.remote = null;
    const said = call(http.command, { action: 'play', url: 'http://ha.local/api/tts_proxy/abc.mp3', announce: true });
    await new Promise(resolve => setTimeout(resolve, 20));
    const announcement = made[made.length - 1];
    assert.strictEqual(second.paused, true); assert.deepStrictEqual(ducks, [true]); assert.strictEqual(speaker.status().announcing, true);
    res = await said;
    assert.strictEqual(res.body.announcing, true, 'HA hears back once the announcement starts');
    announcement.finish();
    await new Promise(resolve => setImmediate(resolve));
    res = await call(http.status);
    assert.strictEqual(second.paused, false, 'the song carries on'); assert.deepStrictEqual(ducks, [true, false]);
    assert.strictEqual(res.body.announcing, false); assert.strictEqual(announcement.src, '');
    music.remote = speaker;
    await assert.rejects(call(http.command, { action: 'play', url: 'http://ha.local/bad.mp3', announce: true }), error => error.status === 502);
    assert.strictEqual(second.paused, false, 'a failed announcement still resumes the song');

    // "Hey Jibo": a fifth of the volume until he's been quiet for 5 s.
    hj.forEach(fn => fn());
    assert.strictEqual(second.volume, 0.2);
    jibo.tts.isTalking = true; tick(); assert.strictEqual(second.volume, 0.2);
    jibo.tts.isTalking = false;
    const now = Date.now; Date.now = () => now() + 6000; tick(); Date.now = now;
    assert.strictEqual(second.volume, 1);

    // Volume (silent setter) and mute.
    res = await call(http.command, { action: 'volume', volume: 1 });
    assert.deepStrictEqual(volume.silent, [[10, true]]); assert.strictEqual(res.body.volume, 1);
    res = await call(http.command, { action: 'mute', muted: true });
    assert.strictEqual(second.muted, true); assert.strictEqual(res.body.muted, true);
    await call(http.command, { action: 'mute', muted: false });

    // The song ending (or Stop) leaves the speaker idle; the player follows state.active.
    second.finish();
    assert.strictEqual(speaker.status().state, 'idle'); assert.strictEqual(speaker.status().title, null, 'no stale title once idle');
    await call(http.command, { action: 'play', url: 'http://ha.local/song.mp3' });
    res = await call(http.command, { action: 'stop' });
    assert.strictEqual(res.body.state, 'idle'); assert.strictEqual(made[made.length - 1].src, '');
    global.be.currentSkill = idle; const before = redirects.length;
    tick(); assert.strictEqual(redirects.length, before, 'a stopped (swiped away) speaker does not reopen the player');
    console.log('Home Assistant speaker tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
