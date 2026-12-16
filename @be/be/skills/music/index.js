'use strict';

const jibo = require('jibo'), BeSkill = require('@be/be-framework').BeSkill;
const service = require('./service'), Client = require('./client'), video = require('./video');
const lifecycle = require('./touch-lifecycle'), UI = require('./ui'), Detector = require('./format'), lyrics = require('./lyrics');
const Dancer = require('./dance'), Tempo = require('./tempo'), PlexClient = require('./plex-client'), plex = require('../../beacon/lib/plex');
function launchRequest(result) {
    const entities = result && result.nlu && result.nlu.entities || {};
    const request = { title: typeof entities.query === 'string' ? entities.query.trim().slice(0, 160) : '',
        artist: typeof entities.artist === 'string' ? entities.artist.trim().slice(0, 120) : '' };
    // "play <title> from <album, game or show>": only narrows the online search.
    if (typeof entities.album === 'string' && entities.album.trim()) request.album = entities.album.trim().slice(0, 120);
    if (entities.airplay === true) request.airplay = true;
    if (entities.speaker === true) request.speaker = true; // Home Assistant playing through Jibo (speaker.js)
    // BEefy renamed the request to MusicBrainz's names: the words as said, for a linked Plex to try first.
    if (typeof entities.heardQuery === 'string' && entities.heardQuery.trim()) {
        request.heard = { title: entities.heardQuery.trim().slice(0, 160), artist: typeof entities.heardArtist === 'string' ? entities.heardArtist.trim().slice(0, 120) : '' };
    }
    // A MusicBrainz album or EP from BEefy: its tracks in order, each fetched from YouTube when it comes up.
    const tracks = Array.isArray(entities.tracks) ? entities.tracks.filter(track => track && typeof track.title === 'string' && track.title.trim())
        .slice(0, 100).map(track => ({ title: track.title.trim().slice(0, 160), artist: typeof track.artist === 'string' ? track.artist.trim().slice(0, 120) : request.artist })) : [];
    if (tracks.length) request.tracks = tracks;
    // "... from Plex" may be said but isn't needed (a linked Plex is tried first anyway); "my Plex music" means all of it.
    const named = /^(.*?)\s*\b(?:from|on|in)\s+(?:my\s+)?[pf]lex(?:\s+(?:library|server))?$/i.exec(request.title);
    if (named) { request.title = named[1]; request.plex = true; }
    // ("Flex" alone is a song title, so only the "from flex" mishearing counts.)
    if (/^(?:(?:my|the|some|all|of)\s+)*(?:plex\s*)?(?:music|songs|library)?$/i.test(request.title) && (request.plex || /plex/i.test(request.title))) {
        request.title = ''; request.artist = ''; request.plex = true;
    }
    // From BEacon or "play some music": an item BEacon picked (key), or no name to shuffle everything.
    if (entities.plex === true) {
        request.plex = true; request.shuffle = entities.shuffle === true;
        if (/^\d{1,12}$/.test(entities.key)) request.key = entities.key;
    }
    return request;
}
// "Hey Jibo, ..." while music plays: the player's own commands, matched on the words BEefy heard.
const COMMANDS = [
    ['stop', /^(stop|end|turn off|switch off) (the |this )?(music|song|playing)$|^stop playing( music)?$|^turn (the )?music off$/],
    ['pause', /^pause( (it|this|the music|the song|music|playing))?$/],
    ['resume', /^(resume|continue|unpause|keep playing|play)( (it|this|the music|the song|music|playing))?$/],
    ['next', /^(next|skip)( (it|this|one|song|track|this song|the song|this track))?$|^(next|skip to the next) (song|track|one)$|^play the next (song|track|one)$/],
    ['back', /^(previous|go back|back)( (song|track|one))?$|^(play )?(the )?(previous|last) (song|track|one)$/],
    ['what', /^what('s| is)? (song|track|music) (is )?(this|that|playing)$|^what('s| is) (this|that)( song| track)?$|^what('s| is) playing$|^(who|what) (sings|is singing|song is) (this|that)( song)?$|^who('s| is) (this|singing)$|^what are we listening to$/]
];
function musicCommand(text) {
    const words = String(text || '').toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\b(please|jibo|now)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const found = COMMANDS.filter(entry => entry[1].test(words))[0];
    return found ? found[0] : null;
}
// A cloud reply Jibo can say over the music: only spoken lines (SLIMs that play), no screen and no follow-up question.
function spokenOnly(response) {
    const lines = [];
    const walk = node => {
        if (!node) return false;
        if (node.type === 'SEQUENCE' || node.type === 'PARALLEL') return (node.children || []).every(walk);
        if (node.type !== 'SLIM' || !node.config || node.config.display || node.config.listen) return false;
        if (node.config.play && typeof node.config.play.esml === 'string') lines.push(node.config.play.esml);
        return true;
    };
    const jcp = response && response.action && response.action.config && response.action.config.jcp;
    return response && !('message' in response) && walk(jcp) ? lines : null;
}
// "Set a timer for ..." while music plays: hours, minutes, seconds, and Clock's own words for it ("1 minute").
function timerRequest(result) {
    const nlu = result && result.nlu || {}, entities = nlu.entities || {};
    if (!/^(start|set)$/.test(nlu.intent) || entities.domain !== 'timer') return null;
    const n = key => Math.max(0, parseInt(entities[key], 10) || 0), parts = [['hour', n('hours')], ['minute', n('minutes')], ['second', n('seconds')]];
    const length = (parts[0][1] * 3600 + parts[1][1] * 60 + parts[2][1]) * 1000;
    if (length <= 5000 || length > 86400000) return null; // Clock asks about these itself
    const said = parts.filter(part => part[1]).map(part => part[1] + ' ' + part[0] + (part[1] > 1 ? 's' : ''));
    return { length: length, said: said.length > 1 ? said.slice(0, -1).join(' ') + ' and ' + said[said.length - 1] : said[0] };
}
const DUCK = 0.2;
const FAIL_EXIT_MS = 3000, ENDED_EXIT_MS = 10000;
class MusicSkill extends BeSkill {
    constructor() {
        super(...arguments); this.generation = 0; this.view = null; this.events = []; this.session = null; this.closing = null;
    }
    open(result) {
        if (this.view) {
            // Reopen whenever the old view is gone, even if other teardown (video) reported an error.
            this.close(() => { if (!this.view) this.open(result); else this.exit({ noElementsOfSurprise: true }); }); return;
        }
        const request = launchRequest(result), generation = ++this.generation;
        this.closing = null; this.leaving = false; this.level = 1; this.answering = false;
        this.state = { phase: 'loading', position: 0, song: null, format: 'video', message: request.title ? 'Finding ' + request.title + '…' : request.plex ? 'Getting your music…' : 'Ask me to play a song by name.' };
        // A queue (Plex, or a MusicBrainz release): Previous/Next change songs; a single online song skips 15 seconds.
        const queue = () => !!(this.client && this.client.queue);
        // AirPlay or Home Assistant: a sender outside the skill plays; the player shows it and passes the buttons on.
        const remote = this.remote = request.airplay ? require('./airplay') : request.speaker ? require('./speaker') : null;
        const actions = this.actions = remote ? this.airplayActions() : { toggle: () => this.toggle(),
            back: () => { if (queue()) this.skip(-1); else this.seek(-15); }, forward: () => { if (queue()) this.skip(1); else this.seek(15); } };
        actions.quieter = () => this.volume(-1); actions.louder = () => this.volume(1); actions.setVolume = fraction => this.setVolume(fraction);
        actions.lyrics = () => this.toggleLyrics();
        const views = jibo.face.views;
        this.ui = new UI(actions);
        const view = this.view = lifecycle.prepareView(views.createView('View', this.ui.config(views)));
        view.addAction(views.ActionData.CALLBACK, { callback: () => { if (remote) remote.stop(); this.leave(); } }, true, false, views.GESTURE.SWIPE_DOWN);
        const current = () => this.current(generation);
        const ready = () => {
            if (!current()) return;
            // AirPlay closes on "Hey Jibo" as before; Jibo's own music turns down and keeps playing while he listens.
            if (remote) ['hjHeard', 'localTurnStarted', 'globalTurnStarted', 'skillSwitch'].forEach(name => this.watch(jibo.jetstream, name));
            else { this.watch(jibo.jetstream, 'localTurnStarted'); this.followTurns(); }
            try { const redraw = () => this.render(); jibo.volume.on('change', redraw); this.events.push(() => jibo.volume.removeListener('change', redraw)); } catch (_) {}
            // AirPlay keeps playing on the phone, so touching Jibo doesn't close its player.
            if (!remote) ['touchOn', 'hatchOpen'].forEach(name => this.watch(jibo.system, name));
            this.timer = setInterval(() => this.tick(), 1000);
            this.dancer = new Dancer(jibo, () => this.state.airplay ? remote.tempo() : this.tempo || null);
            if (remote) { this.followAirplay(!!request.speaker); return; }
            if (!request.title && !request.plex) return;
            this.find(request, current).then(song => { if (current() && song) return this.play(song); })
                .catch(error => { if (current()) this.fail(error.message); });
        };
        views.changeView({ addView: view, transitionOpen: views.TRANSITION.IN, transitionClose: views.TRANSITION.OUT }, ready,
            () => { if (current()) this.leave(); }, () => {
                if (!current()) return;
                this.ui.decorate(view, global.PIXI); this.render();
            });
    }
    // The owner's Plex first when it's linked; a named song it doesn't have (or a Plex that's off) plays online as before.
    find(request, current) {
        const online = () => {
            try { this.client = new Client(service.settings()); } catch (_) { throw Error('storage_unavailable'); }
            return service.ensure().then(ok => {
                if (!current()) return null;
                if (!ok) throw Error('service_unavailable');
                return this.client.resolve(request);
            });
        };
        if (!request.plex && !plex.linked()) return Promise.resolve().then(online);
        this.client = new PlexClient();
        return this.client.resolve(request).catch(error => {
            if (!current() || !request.title || error.message === 'cancelled') throw error;
            this.client.close();
            return online();
        });
    }
    play(song) {
        const generation = this.generation;
        this.state.song = song; this.state.format = song.format; this.detector = new Detector(song.format); this.recoveries = 0;
        this.ui.artwork(this.client.media(song.art || '/art/' + song.id), () => { if (this.current(generation)) this.render(); });
        return this.startAt(0);
    }
    // Queue: Next/Previous buttons and the end of a song. Previous on the first song starts it again.
    // An online queue's next song is a promise (looked up on YouTube now); the last press wins.
    skip(delta) {
        const song = this.client && this.client.queue ? this.client.step(delta) : null;
        if (song && song.then) {
            const generation = this.generation, ticket = this.skipTicket = (this.skipTicket || 0) + 1;
            const current = () => this.current(generation) && ticket === this.skipTicket;
            song.then(next => { if (current()) return this.play(next); }).catch(error => { if (current()) this.fail(error.message); });
            return true;
        }
        if (song) { this.play(song); return true; }
        if (delta < 0 && this.state.song && this.session) this.startAt(0);
        return false;
    }
    followTurns() {
        const on = (event, handler) => { if (event && event.on && event.off) { event.on(handler); this.events.push(() => event.off(handler)); } };
        const events = jibo.jetstream.events, shared = jibo.globalEvents && jibo.globalEvents.shared || {};
        on(events.hjHeard, () => this.duck(true));
        on(events.globalTurnResult, data => this.turnResult(data));
        [shared.hjOnly, shared.noGlobalMatch].forEach(event => on(event, () => { if (!this.answering) this.duck(false); }));
    }
    turnResult(data) {
        const result = data && data.status === 'SUCCEEDED' && data.result;
        if (result && this.command(result.asr && result.asr.text, data.transID)) return;
        // Whatever comes next (an answer, a launch or a global like volume) arrives within moments; else the turn is over.
        clearTimeout(this.turnTimer);
        this.turnTimer = setTimeout(() => { if (!this.answering) this.duck(false); }, 5000);
    }
    // Be asks the open skill first (skill-registry): true = Music handled this turn and keeps playing.
    takeTurn(data) {
        if (data && data.transID && data.transID === this.handledTurn) return true;
        if (!this.view || this.leaving || this.state.airplay || !data || !data.match) return false;
        if (this.command(data.asr && data.asr.text, data.transID)) return true;
        const id = data.match.skillID, intent = data.nlu && data.nlu.intent;
        if (id === '@be/nimbus' && data.cloudSkillResponse) { this.answer(data); return true; }
        if (id === '@be/clock' && intent === 'askForTime') { this.say(['<speak>It\'s ' + this.clockTime() + '.</speak>']); return true; }
        const timer = id === '@be/clock' && timerRequest(data);
        if (timer) { this.quietTimer(timer, data); return true; }
        return false; // a skill or screen: Be closes the music and opens it
    }
    command(text, transID) {
        const name = musicCommand(text);
        if (!name || this.state.airplay) return false;
        if (transID && transID === this.handledTurn) return true;
        this.handledTurn = transID; clearTimeout(this.turnTimer);
        if (name === 'stop') { this.leave(); return true; }
        if (name === 'what') {
            const song = this.state.song;
            this.say([song && song.title ? '<speak>This is ' + song.title + (song.artist ? ' by ' + song.artist : '') + '.</speak>' : '<speak>I\'m not playing a song right now.</speak>']);
            return true;
        }
        if (name === 'pause') { if (this.session && this.state.phase !== 'paused') this.session.pause(); }
        else if (name === 'resume') { if (this.state.phase === 'paused' || this.state.phase === 'ended') this.toggle(); }
        else this.actions[name === 'next' ? 'forward' : 'back']();
        this.duck(false);
        return true;
    }
    answer(data) {
        const generation = this.generation; this.answering = true;
        const late = new Promise((resolve, reject) => setTimeout(() => reject(Error('no_reply')), 15000));
        Promise.race([data.cloudSkillResponse, late]).then(response => {
            if (!this.current(generation)) return;
            const lines = spokenOnly(response);
            if (lines) return this.say(lines);
            this.handOver(data); // a screen or a question: Nimbus shows it as usual
        }).catch(() => { if (this.current(generation)) { this.answering = false; this.duck(false); } });
    }
    handOver(data) { this.answering = false; this.handledTurn = null; this.redirect(data.match.skillID, data); }
    say(lines) {
        const generation = this.generation; this.answering = true; this.speaking = true;
        return lines.reduce((done, esml) => done.then(() => { if (this.current(generation)) return jibo.embodied.speech.speak(esml); }), Promise.resolve())
            .catch(() => {}).then(() => { if (!this.current(generation)) return; this.speaking = false; this.answering = false; this.duck(false); });
    }
    clockTime() {
        const framework = require('@be/be-framework'), utils = framework.utils;
        const time = new utils.DateTime(Date.now(), utils.Location.jiboHome.timezone).getLocalTime();
        return ((time.hour + 11) % 12 + 1) + ':' + (time.minute < 10 ? '0' : '') + time.minute;
    }
    // A timer set while music plays starts without Clock's screen and sounds, in Clock's own store, so Clock
    // still rings it, answers "how much time is left" and cancels it. A timer already running goes to Clock.
    quietTimer(timer, data) {
        const generation = this.generation, model = jibo.kb.createModel('/jibo/clock/alarm_timer'); this.answering = true;
        model.loadRoot().then(root => {
            if (!this.current(generation)) return;
            if (root.data.timer && root.data.timer.endTime > Date.now()) return this.handOver(data);
            const utils = require('@be/be-framework').utils, endTime = Date.now() + timer.length;
            const at = new utils.DateTime(endTime, utils.Location.jiboHome.timezone).getLocalTime();
            const cronString = at.seconds + ' ' + at.minute + ' ' + at.hour + ' ' + at.date + ' ' + (at.monthNum + 1) + ' *';
            return new Promise((resolve, reject) => jibo.scheduler.addJob(cronString, { skill: '@be/clock', domain: 'timer', intent: 'finished' },
                (error, jobID) => error ? reject(error) : resolve(jobID))).then(jobID => {
                root.data.timer = { endTime: endTime, length: timer.length, jobID: jobID, cronString: cronString };
                return root.save();
            }).then(() => this.say(['<speak>You got it. ' + timer.said + '.</speak>']));
        }).catch(error => { console.warn('[music] quiet timer:', error && error.message); if (this.current(generation)) this.handOver(data); });
    }
    // Down to a fifth while Jibo listens or talks over it, back up after; a short ramp so it doesn't jump.
    duck(down) {
        const target = this.level = down ? DUCK : 1;
        if (!down) clearTimeout(this.turnTimer);
        clearInterval(this.ramp);
        const step = () => {
            const elements = this.session && this.session.elements || [];
            let done = true;
            elements.forEach(element => { const gap = target - element.volume; element.volume = Math.abs(gap) <= 0.1 ? target : element.volume + (gap > 0 ? 0.1 : -0.1); if (element.volume !== target) done = false; });
            if (done) { clearInterval(this.ramp); this.ramp = null; }
        };
        this.ramp = setInterval(step, 30); step();
    }
    current(generation) { return generation === this.generation && !this.leaving && !!this.view; }
    watch(owner, name) {
        const event = owner && owner.events && owner.events[name];
        if (!event || !event.on || !event.off) return;
        const handler = () => this.leave(); event.on(handler); this.events.push(() => event.off(handler));
    }
    render() {
        if (!this.ui) return;
        try { const v = jibo.volume; this.state.volume = (v.currentVolume - v.MIN_VOLUME) / (v.MAX_VOLUME - v.MIN_VOLUME); } catch (_) {}
        this.ui.render(this.state, this.session);
    }
    startAt(seconds) {
        const generation = this.generation, ticket = this.playTicket = (this.playTicket || 0) + 1;
        const current = () => this.current(generation) && ticket === this.playTicket;
        const stop = this.session ? this.session.stop('seek') : Promise.resolve(); this.session = null; this.untap();
        this.state.phase = 'loading'; this.state.message = 'Getting the song ready…'; this.render();
        if (this.detector) this.detector.reset();
        return stop.then(() => this.client.stream(this.state.song.id, seconds)).then(info => {
            if (!current()) return;
            this.offset = info.start || 0;
            const session = this.session = video.open({ url: this.client.media(info.video), audioUrl: this.client.media(info.audio),
                videoMime: info.videoMime, audioMime: info.audioMime, audio: true, duration: this.state.song.duration - this.offset,
                stage: this.ui.mediaLayer, jibo: jibo, interrupts: false, volume: this.level });
            session.on('error', error => { if (current()) this.fail(error.reason); });
            session.on('state', event => {
                if (!current() || this.session !== session || event.state === 'stopped') return;
                if (event.state === 'ended' && this.skip(1)) return;
                this.state.phase = event.state;
                this.state.message = { starting: 'Starting music…', buffering: 'Buffering…', paused: 'Paused', ended: 'Song finished' }[event.state] || '';
                if (event.state !== 'playing') this.detector.reset();
                if (this.dancer) { if (event.state === 'playing') { this.tap(session); this.dancer.start(this.state.song && this.state.song.id); } else this.dancer.stop(); }
                if (event.state === 'ended') this.exitLater('ended', ENDED_EXIT_MS); // the last song ended: no dead player screen
                this.render();
            });
            this.render();
        }).catch(error => { if (current()) this.fail(error.message); });
    }
    // AirPlay: the phone plays; the same player shows its track and the buttons control the phone.
    airplayActions() {
        const remote = command => () => { this.remote.control(command).catch(() => {}); };
        return { toggle: remote('playpause'), back: remote('previtem'), forward: remote('nextitem') };
    }
    followAirplay(speaker) {
        const airplay = this.remote, update = () => {
            const now = airplay.state;
            if (!now.active) { this.leave(); return; }
            this.state.airplay = true; this.state.speaker = speaker; this.state.format = 'cover'; this.state.phase = now.playing ? 'playing' : 'paused';
            if (this.dancer) { if (now.playing) this.dancer.start(now.title + '\n' + now.artist); else this.dancer.stop(); }
            this.state.device = now.device; // "Now playing from Zane's iPhone"
            this.state.message = now.playing ? (this.state.speaker ? 'Home Assistant' : 'AirPlay') : 'Paused';
            this.state.song = { title: now.title, artist: now.artist || now.album, duration: now.duration };
            this.state.position = airplay.position();
            if (this.artVersion !== now.artVersion) {
                this.artVersion = now.artVersion;
                if (now.art) this.ui.artwork(now.art, () => this.render()); else this.ui.releaseArtwork();
            }
            this.render();
        };
        airplay.events.on('change', update); this.events.push(() => airplay.events.removeListener('change', update));
        update();
    }
    // YouTube Music's tempo, from the element that plays the sound (separate audio, or the video itself). The helper
    // sends CORS headers, so Web Audio gets the real samples; the sound still goes on to the speaker.
    tap(session) {
        const element = session.audio || session.media;
        if (!element || this.tapped === element) return;
        this.untap();
        try {
            const context = global.beMusicAudio || (global.beMusicAudio = new AudioContext());
            const source = context.createMediaElementSource(element), processor = context.createScriptProcessor(16384, 2, 1);
            const tempo = this.tempo = new Tempo(context.sampleRate);
            processor.onaudioprocess = event => {
                const input = event.inputBuffer, left = input.getChannelData(0), right = input.numberOfChannels > 1 ? input.getChannelData(1) : left;
                const mono = new Float32Array(left.length);
                for (let i = 0; i < mono.length; i++) mono[i] = (left[i] + right[i]) / 2;
                tempo.push(mono);
            };
            source.connect(context.destination); source.connect(processor); processor.connect(context.destination);
            this.tapped = element;
            this.untapGraph = () => { processor.onaudioprocess = null; source.disconnect(); processor.disconnect(); };
        } catch (error) { console.warn('[music] beat tap:', error.message); }
    }
    untap() {
        if (this.untapGraph) { try { this.untapGraph(); } catch (_) {} }
        this.untapGraph = null; this.tapped = null; this.tempo = null;
    }
    // Where the audio is now, to the fraction of a second (lyrics need better than the 1 s tick).
    livePosition() {
        if (this.state.airplay) return this.remote.position(true);
        return this.session ? this.offset + this.session.position() : this.state.position;
    }
    toggleLyrics() {
        if (this.lyricsTimer) { clearInterval(this.lyricsTimer); this.lyricsTimer = null; if (this.ui) this.ui.lyrics(null); this.render(); return; }
        if (!this.state.song || !this.state.song.title) return;
        this.lyricsSong = null;
        this.lyricsTimer = setInterval(() => this.drawLyrics(), 200);
        this.drawLyrics();
    }
    drawLyrics() {
        const song = this.state.song;
        if (!this.ui || !song) return;
        const key = song.title + '\n' + song.artist;
        if (key !== this.lyricsSong) { // first open, or AirPlay moved to the next track
            this.lyricsSong = key; this.lyricLines = null; this.lyricsMessage = 'Finding lyrics…';
            // A Plex server's own timed lyrics first, then LRCLIB.
            const own = this.client && this.client.lyrics ? this.client.lyrics(song).catch(() => null) : Promise.resolve(null);
            own.then(lines => lines || lyrics.find(song)).then(lines => {
                if (this.lyricsSong !== key) return;
                this.lyricLines = lines; this.lyricsMessage = lines ? null : 'No timed lyrics for this song';
            }, () => { if (this.lyricsSong === key) this.lyricsMessage = 'Couldn’t reach the lyrics service'; });
        }
        this.ui.lyrics(this.lyricLines ? { lines: this.lyricLines, at: lyrics.current(this.lyricLines, this.livePosition()) } : { message: this.lyricsMessage });
    }
    tick() {
        if (this.state.airplay) { this.state.position = this.remote.position(); this.render(); return; }
        if (!this.session || !this.state.song) return;
        this.state.position = Math.min(this.state.song.duration, this.offset + this.session.position());
        const media = this.session.media;
        if (media && media.readyState >= 2 && this.state.phase === 'playing') {
            try {
                if (!this.canvas) { this.canvas = document.createElement('canvas'); this.canvas.width = 32; this.canvas.height = 18; }
                const context = this.canvas.getContext('2d'); context.drawImage(media, 0, 0, 32, 18);
                this.state.format = this.detector.sample(context.getImageData(0, 0, 32, 18).data, this.state.position, !media.paused && !media.seeking);
            } catch (_) { this.detector.reset(); }
        }
        this.render();
    }
    toggle() {
        if (!this.session) return;
        if (this.state.phase === 'ended') { this.startAt(0); return; }
        if (this.state.phase === 'paused') this.session.show(); else this.session.pause();
    }
    seek(delta) {
        if (!this.state.song || !/^(playing|paused|ended)$/.test(this.state.phase)) return;
        this.startAt(Math.max(0, Math.min(this.state.song.duration - 1, this.state.position + delta)));
    }
    // The volume slider: 0-1 onto Jibo's volume steps, sent only when the step changes.
    setVolume(fraction) {
        try {
            const v = jibo.volume, level = Math.round(v.MIN_VOLUME + fraction * (v.MAX_VOLUME - v.MIN_VOLUME));
            if (level !== v.currentVolume) v.changeVolume('volumeToValue', level);
        } catch (_) {}
    }
    volume(delta) {
        try { const volume = jibo.volume; const level = Math.max(volume.MIN_VOLUME, Math.min(volume.MAX_VOLUME, volume.currentVolume + delta)); volume.changeVolume('volumeToValue', level); } catch (_) {}
    }
    fail(code) {
        if (this.leaving) return;
        // A dropped or stuck stream mid-song: pick the song up where it was (as a skip does)
        // instead of giving up on it. A few times per song, so a dead stream still ends in an error.
        if ((code === 'media_buffer' || code === 'playback_stalled') && this.state.song && !this.state.airplay &&
            this.state.position > 0 && (this.recoveries || 0) < 3) {
            this.recoveries = (this.recoveries || 0) + 1;
            this.startAt(Math.max(0, Math.min(this.state.song.duration - 1, this.state.position)));
            return;
        }
        if (this.session) this.session.stop('error'); this.session = null;
        this.state.phase = 'error';
        this.state.message = code === 'plex_not_linked' ? 'Connect Plex in BEacon first.' : code === 'song_not_found' ? 'I couldn’t find that song.' : /network|timeout/.test(code) ? 'I couldn’t connect to the music service. Try again.' : 'Music is unavailable right now. Try again.';
        this.render();
        if (code === 'song_not_found' || code === 'plex_not_linked') {
            const said = code === 'song_not_found' ? "I couldn't find that song." : 'Connect Plex in BEacon first.';
            // Nothing left to do on this screen: go back a few seconds after saying so, unless a new request came in.
            const done = () => { this.speaking = false; this.exitLater('error', FAIL_EXIT_MS); };
            try { this.speaking = true; Promise.resolve(jibo.tts.speak(said)).catch(() => {}).then(done); } catch (_) { done(); }
        }
    }
    // Leave in ms unless a new request came in, or the player left that phase (resume, replay, next).
    exitLater(phase, ms) {
        const generation = this.generation; clearTimeout(this.exitTimer);
        this.exitTimer = setTimeout(() => { if (generation === this.generation && this.state.phase === phase && !this.leaving) this.leave(); }, ms);
    }
    leave() { if (this.leaving) return; this.leaving = true; this.exit({ noElementsOfSurprise: true }); }
    close(done) {
        done = done || (() => {});
        if (this.closing && this.closing.finished && this.closing.error) this.closing = null; // retry a failed close, don't replay it
        if (this.closing) {
            if (this.closing.finished) done(this.closing.error); else this.closing.callbacks.push(done);
            return;
        }
        const closing = this.closing = { finished: false, error: null, callbacks: [done] };
        ++this.generation; this.leaving = true; clearInterval(this.timer); this.timer = null; clearInterval(this.ramp); clearTimeout(this.turnTimer); clearTimeout(this.exitTimer); this.answering = false; if (this.lyricsTimer && this.ui) this.ui.lyrics(null); clearInterval(this.lyricsTimer); this.lyricsTimer = null;
        this.events.forEach(off => { try { off(); } catch (_) {} }); this.events = [];
        if (this.client) this.client.close(); this.client = null;
        if (this.speaking) { try { Promise.resolve(jibo.tts.stop()).catch(() => {}); } catch (_) {} this.speaking = false; }
        const errors = [], attempt = action => Promise.resolve().then(action).catch(error => errors.push(error));
        const finish = error => {
            closing.finished = true; closing.error = errors[0] || error || null;
            if (!error) { this.view = null; this.ui = null; }
            closing.callbacks.splice(0).forEach(callback => callback(closing.error));
        };
        const dancer = this.dancer; this.dancer = null; this.untap();
        Promise.all([attempt(() => dancer && dancer.stop()), attempt(() => video.shutdown()), attempt(() => service.stop()), attempt(() => { if (this.ui) { this.ui.releaseArtwork(); clearTimeout(this.ui.controlsTimer); this.ui.lastState = null; } })]).then(() => {
            this.session = null; this.canvas = null;
            lifecycle.closeView(jibo.face.views, jibo.face.tween, this.view, require('timers'), 'music', finish);
        }).catch(finish);
    }
    destroy(done) { this.close(error => super.destroy(baseError => done(error || baseError))); }
}
MusicSkill.launchRequest = launchRequest; MusicSkill.musicCommand = musicCommand; MusicSkill.spokenOnly = spokenOnly; MusicSkill.timerRequest = timerRequest;
module.exports = MusicSkill;
