'use strict';
// Dead-end player screens leave by themselves unless something new happens first:
// "I couldn't find that song" / "Connect Plex in BEacon first" after ~3 s, the last song ending after 10 s.
const assert = require('assert'), Module = require('module'), EventEmitter = require('events');
// Run the skill's 3 s / 10 s exits 100x faster.
const realTimeout = setTimeout;
global.setTimeout = (fn, ms) => realTimeout(fn, ms >= 3000 ? ms / 100 : ms);
const wait = ms => new Promise(resolve => realTimeout(resolve, ms));
const jibo = { tts: { speak: () => wait(10), stop: () => Promise.resolve() }, globalEvents: { skillRelaunch: null }, action: { setSkillSwitchHandler: () => {} } };
const load = Module._load;
Module._load = function (request) {
    if (request === 'jibo') return jibo;
    if (request === '@be/be-framework') return { BeSkill: class {}, utils: {} };
    return load.apply(this, arguments);
};
const MusicSkill = require('../@be/be/skills/music');
const video = require('../@be/be/skills/music/video');
Module._load = load;
video.open = () => { const s = new EventEmitter(); s.stop = () => Promise.resolve(); return s; };

function skill() {
    const s = new MusicSkill();
    s.view = {}; s.ui = { render() {}, artwork() {} }; s.render = () => {}; s.generation = 1; s.leaving = false; s.events = [];
    s.state = { phase: 'loading', position: 0, song: null };
    s.client = { stream: () => Promise.resolve({ start: 0 }), media: x => x };
    s.left = 0; s.exit = () => { s.left++; };
    return s;
}
function failed(code) { const s = skill(); s.fail(code); return s; }
// Play one song (no queue) to its end; resolves once the session reports 'ended'.
function ended() {
    const s = skill();
    return s.play({ id: 'x', title: 'Hello', artist: 'Adele', duration: 300, format: 'audio' }).then(() => {
        const session = s.session;
        session.emit('state', { state: 'playing' }); session.emit('state', { state: 'ended' });
        assert.strictEqual(s.state.phase, 'ended');
        return s;
    });
}

const notFound = failed('song_not_found'), unlinked = failed('plex_not_linked'), other = failed('provider_unavailable');
const newRequest = failed('song_not_found');
let finished, replayed, newSong;
Promise.all([ended(), ended(), ended()]).then(list => {
    finished = list[0]; replayed = list[1]; newSong = list[2];
    return wait(15);
}).then(() => {
    assert.strictEqual(notFound.left, 0, 'stays while it speaks and a moment after');
    newRequest.generation++; newRequest.state.phase = 'loading'; // "play <another song>" before the delay ran out
    replayed.toggle(); // "resume" / play button on a finished song plays it again
    newSong.generation++; newSong.state.phase = 'loading';
    assert.strictEqual(finished.left, 0, 'a finished song stays a moment');
}).then(() => wait(40)).then(() => {
    assert.strictEqual(notFound.left, 1, 'song_not_found leaves after the delay');
    assert.strictEqual(unlinked.left, 1, 'plex_not_linked leaves after the delay');
    assert.strictEqual(other.left, 0, 'other errors keep the screen (Try again)');
    assert.strictEqual(newRequest.left, 0, 'a new request before the delay keeps the player');
    return wait(80);
}).then(() => {
    assert.strictEqual(finished.left, 1, 'the last song ending leaves after 10 s');
    assert.strictEqual(replayed.left, 0, 'replaying the song keeps the player');
    assert.strictEqual(newSong.left, 0, 'a new song keeps the player');
    console.log('music: "couldn\'t find that song" leaves after 3 s, a finished last song after 10 s');
}).catch(error => { console.error(error); process.exit(1); });
