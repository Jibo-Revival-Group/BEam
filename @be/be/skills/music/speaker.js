'use strict';
// Jibo as a Home Assistant speaker: BEacon's /api/speaker plays a URL here, outside any skill (like AirPlay's
// receiver), and the Music player shows it. Announcements (doorbell, TTS) pause it and turn Jibo's own music down,
// then put both back. Be's page and the skill loader keep separate module caches; share one player between them.
module.exports = global.beSpeaker || (global.beSpeaker = create());

function create() {
    const EventEmitter = require('events');
    const events = new EventEmitter();
    const DUCK = 0.2, START_MS = 10000;
    const state = { active: false, playing: false, device: 'Home Assistant', title: '', artist: '', duration: 0,
        dismissed: false, muted: false, announcing: false };
    let media = null, ticket = 0, ducked = false, heard = 0, watching = false, announcements = Promise.resolve();

    function jibo() { try { return require('jibo'); } catch (_) { return null; } }
    function changed() { events.emit('change', state); }
    function position() { return media ? media.currentTime || 0 : 0; }

    // One <audio> per URL; resolves once it plays, rejects if Chromium can't load or decode it.
    function element(url) {
        const audio = new global.Audio();
        audio.preload = 'auto'; audio.muted = state.muted; audio.src = url;
        const started = new Promise((resolve, reject) => {
            const timer = setTimeout(() => resolve(audio), START_MS); // still buffering: report it as started
            audio.addEventListener('playing', () => { clearTimeout(timer); resolve(audio); });
            audio.addEventListener('error', () => { clearTimeout(timer); reject(Error('Jibo could not play that audio')); });
        });
        const playing = audio.play();
        if (playing && playing.catch) playing.catch(() => {}); // the 'error' event reports it
        return started;
    }
    function release(audio) { if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); } }

    function play(url, info) {
        watchTurns();
        release(media); media = null;
        const mine = ++ticket;
        state.title = info && info.title || ''; state.artist = info && info.artist || ''; state.duration = 0;
        state.active = true; state.playing = false; state.dismissed = false; changed();
        return element(url).then(audio => {
            if (mine !== ticket) { release(audio); return; } // replaced or stopped while loading
            media = audio; audio.volume = ducked ? DUCK : 1;
            const update = () => {
                if (media !== audio) return;
                state.playing = !audio.paused; state.duration = isFinite(audio.duration) ? audio.duration : 0;
                if (audio.ended) { media = null; state.active = state.playing = false; }
                changed();
            };
            ['playing', 'pause', 'ended', 'durationchange'].forEach(name => audio.addEventListener(name, update));
            audio.addEventListener('error', () => { if (media === audio) stop(); });
            update(); showNow();
        }, error => { if (mine === ticket) { state.active = false; changed(); } throw error; });
    }
    function pause() { if (media) media.pause(); }
    function resume() { if (media) { media.play(); state.dismissed = false; } }
    function stop() {
        release(media); media = null; ticket++; state.dismissed = true;
        state.active = state.playing = false; state.title = state.artist = ''; state.duration = 0; changed();
    }
    function seek(delta) { if (media && state.duration) media.currentTime = Math.max(0, Math.min(state.duration - 1, media.currentTime + delta)); }
    // The Music player's buttons, named like AirPlay's remote commands.
    function control(command) {
        if (command === 'playpause') { if (media && media.paused) resume(); else pause(); }
        else if (command === 'previtem') seek(-15);
        else if (command === 'nextitem') seek(15);
        return Promise.resolve();
    }
    function mute(on) { state.muted = !!on; if (media) media.muted = state.muted; changed(); }

    // Jibo's volume 1-10 as 0-1, set with the plugin's silent setter (no beep per step), as AirPlay does.
    function volume() { const v = (jibo() || {}).volume; return v ? (v.currentVolume - v.MIN_VOLUME) / (v.MAX_VOLUME - v.MIN_VOLUME) : null; }
    function setVolume(fraction) {
        const v = (jibo() || {}).volume;
        if (!v) throw Error('Jibo volume unavailable');
        const level = Math.round(v.MIN_VOLUME + fraction * (v.MAX_VOLUME - v.MIN_VOLUME));
        if (level === v.currentVolume) return;
        if (v._volumeChanging) { v.changeVolume('volumeToValue', level); return; }
        v._volumeChanging = true; v.currentVolume = level; v._setVolume(null, true);
    }

    // Announcements play one after another over everything else, then what was playing carries on.
    // Resolves once this one starts (HA shouldn't wait for the whole message), rejects if it can't play.
    function announce(url) {
        let started;
        const starting = new Promise((resolve, reject) => { started = { resolve: resolve, reject: reject }; });
        const run = () => {
            const resume = media && !media.paused, music = ownMusic();
            if (resume) media.pause();
            if (music) music.duck(true);
            state.announcing = true; changed();
            const finish = () => {
                state.announcing = false;
                if (resume && media) media.play();
                if (music && ownMusic() === music) music.duck(false);
                changed();
            };
            return element(url).then(audio => {
                started.resolve();
                return new Promise(resolve => {
                    const cap = setTimeout(resolve, 600000); // shortcut: a stream that never ends is cut at 10 min; announcements are short
                    const done = () => { clearTimeout(cap); resolve(); };
                    audio.addEventListener('ended', done); audio.addEventListener('error', done);
                }).then(() => release(audio));
            }, started.reject).then(finish);
        };
        announcements = announcements.then(run);
        return starting;
    }
    // Jibo's own music (YouTube/Plex) while it plays; it turns itself down for "Hey Jibo" the same way.
    function ownMusic() {
        const be = global.be, music = be && be.skills && be.skills['@be/music'];
        return music && be.currentSkill === music && music.session && music.duck && !music.remote ? music : null;
    }

    // "Hey Jibo" over Home Assistant audio: a fifth of the volume until he has stopped talking for 5 s.
    function duck(down) { ducked = down; if (media) media.volume = down ? DUCK : 1; }
    function watchTurns() {
        const j = jibo();
        if (watching || !j || !j.jetstream || !j.jetstream.events) return;
        watching = true;
        const events = j.jetstream.events, mark = () => { heard = Date.now(); };
        if (events.hjHeard && events.hjHeard.on) events.hjHeard.on(() => { mark(); duck(true); });
        if (events.globalTurnResult && events.globalTurnResult.on) events.globalTurnResult.on(mark);
        setInterval(() => {
            if (j.tts && j.tts.isTalking) mark();
            if (ducked && Date.now() - heard > 5000) duck(false);
            showNow();
        }, 1000);
    }

    // Open the Music player for it when Jibo is idle or playing his own music, and again after he answers something,
    // unless it was swiped away. AirPlay's player is left alone.
    function show(be, Data) {
        if (!state.active || state.dismissed || !be || !be.skills) return false;
        const music = be.skills['@be/music'];
        if (!music || (be.currentSkill !== be.idle && (be.currentSkill !== music || music.remote))) return false;
        be.redirect(new Data(music, { nlu: { intent: 'speaker', entities: { speaker: true } } }));
        return true;
    }
    function showNow() {
        try { show(global.be, require('../../lib/SkillSwitchData').default); } catch (error) { console.warn('[speaker] show failed:', error.message); }
    }

    function status() {
        // media.paused changes at once on play()/pause(); the events (state.playing) come a moment later.
        const on = state.active;
        return { state: !on ? 'idle' : !media ? 'buffering' : media.paused ? 'paused' : 'playing', title: on && state.title || null,
            artist: on && state.artist || null, duration: on && state.duration || null, position: on ? position() : null, volume: volume(), muted: state.muted,
            announcing: state.announcing };
    }

    return { state: state, events: events, position: position, control: control, stop: stop, tempo: () => null,
        play: play, pause: pause, resume: resume, announce: announce, mute: mute, setVolume: setVolume, status: status, show: show };
}
