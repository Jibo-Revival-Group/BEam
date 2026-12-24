'use strict';
// Local mode: after "Hey Jibo" the turn is understood on the robot (Vosk with a closed command grammar, then matcher.js +
// dispatch.js) and never sent to the 5x1 servers; what needs the web is looked up from here (web.js). That happens always
// in local mode (BEacon's 5x1 / local switch, setMode), and in 5x1 mode (the default) while Jibo has no internet or 5x1
// can't be reached. In 5x1 mode the recognizer and its data are only in memory for that: tick() loads them when 5x1 fails two
// checks or the Wi-Fi is off for a minute, and unloads them once 5x1 has answered for half a minute. While they are loaded,
// a cloud turn that fails or gets no answer is heard again from the recognizer's recording.
//
// How a turn is branched: jetstream's hotword mode is held at HJ_Only, so jetstream still detects "Hey Jibo" (hjHeard)
// but opens no cloud listen; this module listens instead and then emits what jetstream and SSM would have emitted for
// the cloud's reply (globalTurnResult, then the skill-launch / skill-relaunch / global message on jibo.globalEvents).
// Skills' own follow-up listens (startLocalTurn) and mimicGlobalTurn are answered here too while it is on.
module.exports = global.beOfflineMode || (global.beOfflineMode = create());

function create() {
    const fs = require('fs'), path = require('path'), childProcess = require('child_process');
    const ASR_DIR = process.env.OFFLINE_ASR_DIR || path.join(__dirname, 'asr');
    const DATA = path.join(__dirname, 'commands.json');
    let jibo = null, helper = null, helperLines = null, restartTimer = null, hotwordToken = null;
    let data = null, matcher = null, inFlight = null, busy = false, turnCount = 0, nextFile = null;
    let context = {};    // who is there, where Jibo is, his mood: what the cloud gets with every turn
    let latest = null;   // the last turn after "Hey Jibo": a slow answer to an older one is dropped
    let outage = null, noticeDue = false, checkTimer = null, watch = null;   // outage: null | 'internet' | 'servers'
    const pendingActions = {}, recent = [];   // offline SKILL_ACTIONs by transID; the last turns (for checks over CDP)
    const NO_START_MS = 3000, NO_ANSWER_MS = 15000;   // a cloud turn that hasn't connected / answered by then is heard here
    const CHECK_MS = Number(process.env.OFFLINE_CHECK_MS) || 60000;   // is 5x1 up? Every CHECK_MS / 6 while in doubt
    let askedAt = 0, failures = 0, upSince = 0, wifiOffSince = 0;
    const NOTICE = { internet: 'I\u2019m not connected to the internet.', servers: 'I can\u2019t reach the five ex one servers.' };
    const NOTICES = ['Oh, and by the way, I had to process what you said locally, because ', 'By the way, I switched to local mode, because ',
        'Just so you know, I worked that one out on my own, because '];
    const NO_FILES = ['I\u2019m in local mode, but my speech files are missing. You can switch me back to five ex one in BEacon.',
        'I can\u2019t understand you in local mode, because my speech files aren\u2019t installed. BEacon can switch me back to five ex one.'];
    const LOOKUP_MS = 7200;   // Nimbus gives up on an answer 8 s after it opens

    function settingsFile() { return path.join(require('../beacon/lib/paths').dataDir(), 'offline-mode.json'); }
    function settings() { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch (err) { return {}; } }
    function save(changes) {
        const file = settingsFile(), s = Object.assign(settings(), changes);
        delete s.enabled;
        fs.writeFileSync(file + '.tmp', JSON.stringify(s) + '\n');
        fs.renameSync(file + '.tmp', file);
    }
    // Saved as speech 'cloud' (5x1, the default) or 'jibo'; the first test version's { enabled: true } is local too.
    function mode() { const s = settings(); return s.speech === 'jibo' || (!s.speech && s.enabled === true) ? 'local' : '5x1'; }
    function forced() { return mode() === 'local'; }
    function installed() { return fs.existsSync(path.join(ASR_DIR, 'bin', 'offline-asr')) && fs.existsSync(path.join(ASR_DIR, 'model')); }
    function log() { console.log.apply(console, ['[offline-mode]'].concat(Array.prototype.slice.call(arguments))); }

    function load() {
        if (!data) {
            data = JSON.parse(fs.readFileSync(DATA, 'utf8'));
            matcher = require('./matcher').create(data.rows, data.strip);
            const mine = data;
            matcher.warm(() => { if (data === mine) { require('./nlu').warm(); } });   // not if unloaded meanwhile
        }
        return data;
    }
    // Gives the memory back: the recognizer's, and the sentences and BEefy's engine in Be.
    function unload() {
        log('5x1 is back: local speech unloaded');
        const proc = helper;
        helper = data = matcher = null;
        if (proc) { proc.kill(); }
        require('./nlu').close();
        const mine = id => id.indexOf(__dirname + path.sep) === 0 && id !== __filename;
        Object.keys(require.cache).filter(mine).forEach(id => { delete require.cache[id]; });
        module.children = module.children.filter(m => !mine(m.id));
    }
    // Vosk grammars: every command sentence, and the answers to a yes/no question; anything else becomes [unk].
    function grammarFiles() {
        const dir = require('os').tmpdir(), d = load();
        const commands = path.join(dir, 'offline-mode-commands.json'), yesno = path.join(dir, 'offline-mode-yesno.json');
        fs.writeFileSync(commands, JSON.stringify(d.rows.map(r => r[0]).concat('[unk]')));
        fs.writeFileSync(yesno, JSON.stringify(Object.keys(require('./dispatch').YES_NO).concat('[unk]')));
        return [commands, yesno];
    }

    // ---- the recognizer process (offline-asr.c) ----
    function startHelper() {
        if (helper || !installed()) { return; }
        const lib = path.join(ASR_DIR, 'lib');
        // Vosk needs a newer glibc than Jibo's, so it runs under the Ubuntu loader shipped next to it.
        helper = childProcess.spawn(path.join(lib, 'ld-linux-armhf.so.3'), ['--library-path', lib, path.join(ASR_DIR, 'bin', 'offline-asr'),
            path.join(ASR_DIR, 'model')].concat(grammarFiles()), { stdio: ['pipe', 'pipe', 'pipe'] });
        helper.ready = false;
        let buffer = '';
        helper.stdout.on('data', chunk => {
            buffer += chunk;
            let i;
            while ((i = buffer.indexOf('\n')) >= 0) {
                const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
                let msg; try { msg = JSON.parse(line); } catch (err) { continue; }
                if (msg.event === 'ready') { helper.ready = true; log('recognizer ready'); apply(); }
                else if (msg.event === 'sos') { try { jibo.jetstream.events.sos.emit(); } catch (err) { /* only for the listening animation */ } }
                else if (msg.event === 'result' && inFlight) { const done = inFlight; inFlight = null; done(msg); }
            }
        });
        helper.stderr.on('data', chunk => log('recognizer:', String(chunk).trim()));
        const proc = helper;
        proc.on('exit', code => {
            if (helper === proc) { helper = null; }
            if (inFlight) { const done = inFlight; inFlight = null; done({ annotation: 'FAILED', vosk: {} }); }
            log('recognizer exited', code);
            clearTimeout(restartTimer); restartTimer = setTimeout(() => { if (data) { startHelper(); } }, 5000);
        });
        proc.on('error', err => log('recognizer failed to start:', err.message));
    }
    // One listen at a time; a new one first cancels the old (its result comes back as CANCELED).
    function listen(grammar, file) {   // file: a 16 kHz recording, 'mark' (the mic from the last "Hey Jibo") or 'again' (what the last listen heard)
        if (file !== 'again') { file = nextFile || file; nextFile = null; }
        const go = () => new Promise(resolve => {
            if (!helper || !helper.ready) { return resolve({ annotation: 'FAILED', vosk: {} }); }
            inFlight = resolve;
            helper.stdin.write('listen ' + grammar + (file ? ' ' + file : '') + '\n');
        });
        if (!inFlight) { return go(); }
        const previous = inFlight;
        return new Promise(resolve => {
            inFlight = msg => { previous(msg); go().then(resolve); };
            helper.stdin.write('cancel\n');
        });
    }
    // Asked for as the turn starts, like the cloud's; the answer is there long before the words are.
    function readContext() {
        return Promise.resolve().then(() => jibo.context.getContext()).then(c => { context = c || {}; }).catch(err => log('no context:', err && err.message || err));
    }
    function cancelListen() { if (inFlight && helper) { helper.stdin.write('cancel\n'); } }

    // ---- turns ----
    function listenResult(json, transID) {
        const ListenResult = jibo.jetstream.types.ListenResult;
        const r = new ListenResult(json.asr, json.nlu, json.match || undefined);
        r.transID = transID;
        return r;
    }
    function noInput(rules) {
        return { asr: { text: '', confidence: 1, final: true, annotation: 'SOS_TIMEOUT' }, nlu: { intent: '', entities: {}, rules: rules || [] } };
    }
    // What SSM does with a cloud result (jibo-ssm GlobalManagerService handleSkillLaunch / onGlobalParse).
    function route(json) {
        const events = jibo.globalEvents, be = global.be;
        const send = (message, result) => events.onMessage({ status: 'OK', message: message, id: '', result: JSON.parse(JSON.stringify(result || {})), moreinfo: '' });
        const launch = (result) => {
            const current = be && be.currentSkill, name = current && (current.assetPack || current.name) || '';
            send(name === result.match.skillID || name.indexOf('@be/') === 0 ? 'skill-relaunch' : 'skill-launch', result);
        };
        if (json.match && json.match.skillID) { return launch(json); }
        if ((json.nlu.rules || []).indexOf('globals/global_commands_launch') < 0) { return; }
        const types = require('jibo-common-types');
        const intent = /^volume/.test(json.nlu.intent) ? 'volume' : json.nlu.intent;
        const command = types.GlobalCommandMap.get(intent);
        if (!command) { return; }
        const event = events._getGlobalEvent(intent);
        if (event && events.eventsWithHandlers.has(event.name)) { return send('global', { asr: json.asr, nlu: json.nlu }); }
        const G = types.GlobalCommand;
        const idle = [G.STOP, G.SLEEP, G.PAUSE, G.HOLDON, G.TURNAROUND, G.TURNAWAY], tips = [G.HELP, G.WHATCANIDO];
        const skill = idle.indexOf(command) >= 0 ? '@be/idle' : tips.indexOf(command) >= 0 ? '@be/friendly-tips' : null;
        if (skill) { return launch({ asr: json.asr, nlu: json.nlu, match: { skillID: skill, onRobot: true } }); }
        send('non-interrupting-global', {});
    }
    function remember(turn) { if (recent.push(Object.assign({ at: new Date().toISOString() }, turn)) > 20) { recent.shift(); } }
    // heard: { text, annotation, typed: these are the very words, not a recognizer's }
    function answer(heard, transID, late) {
        const dispatch = require('./dispatch');
        let json, found = null;
        if (heard.annotation || !heard.text.replace(/\[unk\]/g, '').trim()) {
            json = noInput();   // like the cloud's SOS_TIMEOUT (also when the recognizer failed): stock "lone Hey Jibo"
        } else {
            found = matcher.match(heard.text);
            json = heard.typed && !(found && found.score === 1) ? dispatch.understand(load(), heard.text, context) : dispatch.reply(load(), heard.text, found && found.row, context);
            remember({ heard: heard.text, command: found ? found.row[1] : null,
                score: found ? Number(found.score.toFixed(2)) : 0, intent: json.nlu.intent, skill: json.match && json.match.skillID });
            log('heard', JSON.stringify(heard.text), '->', found ? found.row[1] : 'no match', json.nlu.intent);
        }
        present(json, transID, late);
    }
    // Sends a reply on as the cloud's: the turn's result, then the launch. late: Jibo already said something for this turn.
    // Like the cloud, it waits for a finished reply; only a question opens Nimbus first, which shows the search.
    function present(json, transID, late) {
        const dispatch = require('./dispatch'), notice = !json.asr.annotation && json.nlu.intent !== 'not_understood' && takeNotice(), live = json.live;
        const spoken = live ? lookUp(live) : json.action && { action: json.action };
        delete json.action; delete json.live;
        if (spoken) {
            pendingActions[transID] = Promise.resolve(spoken).then(r => {
                // Lines like "I'm offline, so I can't get the weather" already say why.
                return notice && !r.cant ? dispatch.append(r.action, notice) : r.action;
            });
        }
        const send = () => {
            if (!late) { jibo.jetstream.events.globalTurnResult.emit({ status: 'SUCCEEDED', global: true, transID: transID, result: listenResult(json, transID) }); }
            if (!json.asr.annotation) { route(Object.assign({ transID: transID }, json)); }
            if (notice && !spoken) { sayAfterSkill(notice); }
        };
        if (!late) { latest = transID; }
        if (!live || live.kind === 'question') { return send(); }
        pendingActions[transID].then(() => { if (latest === transID) { send(); } else { delete pendingActions[transID]; } });
    }
    // An answer from the web, or why there is none: asked at this moment, no internet and local mode are told apart.
    // -> Promise of { action, cant }
    function lookUp(live) {
        const dispatch = require('./dispatch');
        if (live.kind === 'fact' && outage === 'internet') { return Promise.resolve({ action: live.action }); }
        const online = internet(), until = Date.now() + LOOKUP_MS, isQuestion = require('./web').isQuestion;
        return Promise.resolve(live.words === undefined ? live.text : live.words).then(words => {
            if (words === null) { return { action: dispatch.action([{ text: 'I can\u2019t find anything.' }]) }; }   // still listening
            if (live.words) {   // BEefy's engine answers what it knows by itself (sums, questions to Jibo); a robot command is never run
                const own = isQuestion(words) ? dispatch.understand(load(), words, context) : live;
                if (!own.live) { return { action: own.nlu && own.nlu.intent !== 'not_understood' && own.action || live.action }; }
                live = own.live;
            }
            const act = r => r.action || dispatch.action(r.parts);
            return Promise.resolve(live.kind ? require('./web').answer(live.kind, words, live.slot, home(), until) : null).then(r => {
                if (r && !r.failed) { return { action: act(r) }; }
                return online.then(up => !r && live.action ? { action: live.action }
                    : up && r ? { action: act(r) } : { action: dispatch.cant(live.what, up), cant: true });
            });
        });
    }
    function home() {   // what Jibo knows of here, and its offset from UTC in ms
        const h = jibo.utils && jibo.utils.Location && jibo.utils.Location.jiboHome || {}, zone = h.timezone;
        return { context: context, offset: zone && isFinite(zone.offsetUTC) ? zone.offsetUTC : -new Date().getTimezoneOffset() * 60000 };
    }
    // The outage notice, only on the first reply heard here after local speech switched itself on.
    function takeNotice() {
        if (!outage || !noticeDue || forced()) { return null; }
        noticeDue = false;
        return require('./dispatch').pick('notice', NOTICES) + NOTICE[outage];
    }
    // Runs `then` once Jibo is back to idle from what he is about to do; `giveUp` if he is still busy after 30 s.
    function afterSkill(then, giveUp) {
        const t0 = Date.now();
        let left = false;
        const timer = setInterval(() => {
            const skill = global.be && global.be.currentSkill && global.be.currentSkill.assetPack;
            const idle = !skill || skill === '@be/idle', waited = Date.now() - t0;
            left = left || !idle;
            if (idle && (left || waited > 3000)) { clearInterval(timer); then(); }
            else if (waited > 30000) { clearInterval(timer); if (giveUp) { giveUp(); } }
        }, 250);
    }
    // A skill launch says its own words: the notice follows it, or comes with the next reply (music, a game...).
    function sayAfterSkill(text) {
        afterSkill(() => present(require('./dispatch').say('', 'offline_notice', text), nextTransID(), true), () => { noticeDue = !!outage; });
    }
    function nextTransID() { return 'tid-offline-' + Date.now().toString(16) + '-' + (++turnCount); }
    // from: 'mark' to hear a cloud turn again from the recording; before: wait for this too (the outage check).
    function globalTurn(from, before) {
        if (busy) { return; }
        const transID = latest = nextTransID();
        readContext();
        jibo.jetstream.events.globalTurnStarted.emit();
        if (!installed()) {   // local mode without its files: still never the cloud
            return present(require('./dispatch').say('', 'local_mode', require('./dispatch').pick('no-files', NO_FILES)), transID);
        }
        busy = true;
        Promise.all([listen('commands', from), before]).then(r => {
            const msg = r[0], text = (msg.vosk && msg.vosk.text) || '';
            jibo.jetstream.events.eos.emit();
            if (!msg.annotation && isFreeQuestion(text)) { hearQuestion(text, transID); } else { answer({ text: text, annotation: msg.annotation }, transID); }
        }).catch(err => log('turn failed:', err && err.stack || err)).then(() => { busy = false; });
    }
    // The command grammar bends free questions into its own words but keeps how they start: "what is the capital of
    // friends". Such a turn, or one only close to a known question ("... of florence"), is worth hearing again.
    function isFreeQuestion(text) {
        if (outage === 'internet' || !require('./web').isQuestion(text)) { return false; }
        const found = matcher.match(text);
        return !found || found.row[1] === 'knowledge' && found.score < 1;
    }
    // Hears the same recording once more with the whole vocabulary, behind the thinking eye. Those words are only looked
    // up, never run as a command. Not part of `busy`: a new "Hey Jibo" cancels it. An older recognizer without this
    // answers FAILED at once.
    function hearQuestion(text, transID) {
        const json = require('./dispatch').question(text);
        json.live.words = new Promise(resolve => {
            setTimeout(() => resolve(null), LOOKUP_MS - 1000);
            listen('open', 'again').then(msg => {
                if (msg.annotation === 'CANCELED') { return; }   // the new turn's reply replaces this one
                // Nothing from the second listen (an older recognizer): the first one's words are all there is.
                const words = msg.vosk && msg.vosk.text || (/\[unk\]/.test(text) ? '' : text);
                log('heard again', JSON.stringify(words));
                recent[recent.length - 1].question = words;
                resolve(words);
            });
        });
        remember({ heard: text, command: null, score: 0, intent: json.nlu.intent, skill: json.match.skillID });
        present(json, transID);
    }
    // Skills' own listens (follow-up questions). Yes/no questions are answered on the robot; anything else is no-input.
    function localTurn(options) {
        const js = jibo.jetstream, dispatch = require('./dispatch');
        const rules = options && (options.nluRules || options.rules) || [];
        const transID = nextTransID();
        const dummyClient = { _requests: new Map(), forceEndTurns() {} };
        const request = new js.request.LocalTurnRequest(dummyClient, transID);
        const finish = (status, json) => {
            if (request.status !== js.request.RequestStatus.ACTIVE) { return; }
            const turn = { status: status, global: false, transID: transID };
            if (json) { turn.result = listenResult(json, transID); }
            js.events.localTurnResult.emit(turn);
            request.events.emit({ type: js.types.ServiceEventType.TURN_RESULT, requestID: transID, transID: transID, data: turn });
        };
        request.cancel = () => {
            if (request.status !== js.request.RequestStatus.ACTIVE) { return Promise.resolve(false); }
            cancelListen();
            request.resolve({ status: js.types.TurnResultType.CANCELED, global: false });
            return Promise.resolve(true);
        };
        request.update = () => Promise.resolve();
        setTimeout(() => {
            js.events.localTurnStarted.emit(transID);
            const yesno = rules.some(r => /yes_no/.test(r));
            // Other follow-ups (menus, settings, volume...) hear the command list: the skill gets no-input, and a command
            // said there ("louder", "stop", "what time is it") runs as if said after "Hey Jibo".
            const greeting = rules.some(r => /^greetings\//.test(r));
            listen(yesno ? 'yesno' : 'commands').then(msg => {
                // What people answer Jibo's own greeting with ("not great") is mostly no command: heard again with any words.
                const said = (msg.vosk && msg.vosk.text) || '', exact = matcher.match(said);
                return greeting && said && !msg.annotation && !(exact && exact.score === 1) ? listen('open', 'again') : msg;
            }).then(msg => {
                if (msg.annotation === 'CANCELED') { return; }
                js.events.eos.emit();
                const text = (msg.vosk && msg.vosk.text) || '';
                if (greeting && text && !msg.annotation) {
                    const reply = require('./nlu').followUp(text, rules, context);
                    log('heard', JSON.stringify(text), 'for the greeting ->', reply.nlu.intent);
                    if (reply.nlu.rules.indexOf('globals/global_commands_launch') < 0) { return finish(js.types.TurnResultType.SUCCEEDED, reply); }
                }
                finish(js.types.TurnResultType.SUCCEEDED, yesno && dispatch.localReply(text, rules) || noInput(rules));
                if (!yesno && text && !msg.annotation && matcher.match(text)) { answer({ text: text }, nextTransID()); }
            });
        }, 0);
        return Promise.resolve(request);
    }

    // ---- 5x1 cloud with local speech as the fallback ----
    // A cloud turn after "Hey Jibo": if it fails, or hasn't connected / answered in time, the recognizer hears it again
    // from its recording and local speech takes over until 5x1 answers again.
    function watchCloud() {
        if (!helper || !helper.ready || busy || !data) { return; }
        helper.stdin.write('mark\n');
        const w = watch = { at: Date.now() };
        w.timer = setTimeout(() => takeOver(w), NO_START_MS);
    }
    function takeOver(w) {
        if (watch !== w || w.taken) { return; }
        w.taken = true;
        clearTimeout(w.timer);
        log('5x1 did not answer: hearing this turn on Jibo');
        // Never both: the cloud turn is dropped (and its late answer too, in hook()).
        Promise.resolve().then(() => jibo.jetstream.cancelAnyTurn()).catch(err => log('cancel failed:', err && err.message || err));
        globalTurn('mark', check().then(reason => setOutage(reason || 'servers')));
    }
    // Is 5x1 up? -> null, or why not: 'servers' (the internet works) or 'internet'. Never asked in local mode.
    function check() {
        let hub = {};
        try { hub = JSON.parse(fs.readFileSync(path.join(require('../beacon/lib/paths').dataDir(), 'hub.json'), 'utf8')) || {}; } catch (err) { /* default hub */ }
        const hubUrl = process.env.OFFLINE_HUB_URL || 'https://' + (hub.hostname || 'api.5x1.com') + ':' + (hub.port || 443) + '/health';
        return httpStatus(hubUrl).then(code => code && code < 500 ? null : internet().then(up => up ? 'servers' : 'internet'));
    }
    function internet() { return httpStatus(process.env.OFFLINE_INTERNET_URL || 'http://connectivitycheck.gstatic.com/generate_204').then(code => code === 204); }
    function httpStatus(url) {   // -> the HTTP status, or 0 when nothing answers
        return new Promise(resolve => {
            const options = require('url').parse(url);
            options.rejectUnauthorized = false;   // only asks whether the server answers; nothing is sent (self-hosted hubs)
            const done = code => { clearTimeout(timer); resolve(code); };
            const req = require(options.protocol === 'https:' ? 'https' : 'http').get(options, res => { res.resume(); done(res.statusCode); });
            const timer = setTimeout(() => { req.abort(); done(0); }, 2500);   // the turn being taken over waits for this
            req.on('error', () => done(0));
        });
    }
    function wifi() { try { return !/down|dormant/.test(fs.readFileSync(process.env.OFFLINE_WIFI_STATE || '/sys/class/net/wlan0/operstate', 'utf8')); } catch (err) { return true; } }
    // 5x1 mode, every CHECK_MS / 6: decides when local speech is loaded and unloaded (see the top).
    function tick() {
        const now = Date.now();
        if (!wifi()) {
            wifiOffSince = wifiOffSince || now; upSince = 0;
            if (now - wifiOffSince > CHECK_MS) { setOutage('internet'); }
            return again();
        }
        wifiOffSince = 0;
        if (!data && !failures && now - askedAt < CHECK_MS) { return again(); }
        askedAt = now;
        check().then(reason => {
            if (forced()) { return; }
            failures = reason ? failures + 1 : 0;
            upSince = reason ? 0 : upSince || now;
            if (!reason && outage || reason && (outage || failures > 1)) { setOutage(reason); }
            if (data && !reason && now - upSince > CHECK_MS / 2 && !busy && !(watch && !watch.taken) && !inFlight) { unload(); }
        }).catch(err => log('check failed:', err && err.stack || err)).then(again);
    }
    function again() { clearTimeout(checkTimer); if (!forced()) { checkTimer = setTimeout(tick, CHECK_MS / 6); } }
    function setOutage(reason) {
        if (forced()) { reason = null; }   // switched to local mode meanwhile
        if (reason !== outage) { log(reason ? 'no 5x1 (' + reason + '): local speech on' : '5x1 answers again'); }
        noticeDue = reason ? noticeDue || !outage : false;
        outage = reason;
        apply();
    }

    // ---- leftovers of the removed Airplane mode ----
    // It was on when this version arrived: put Wi-Fi and Bluetooth back as they were, then forget it. The saved state goes
    // only once both are back; until then this tries again.
    function leaveAirplaneMode() {
        const s = settings(), was = s.radios || {};
        if (s.airplane === undefined && s.radios === undefined) { return; }
        const back = s.airplane !== true ? [] : [was.wifi === false ? null : wifiReconnect(), was.bluetooth ? require('../beacon/lib/bluetooth').setEnabled(true) : null];
        Promise.all(back).then(() => { save({ airplane: undefined, radios: undefined }); log('airplane mode is gone: radios are back as they were'); })
            .catch(err => { log('a radio did not come back yet:', err && err.message || err); setTimeout(leaveAirplaneMode, Number(process.env.OFFLINE_RADIO_RETRY_MS) || 30000); });
    }
    function wifiReconnect() {   // through the system manager (root): Be can't run wpa_cli itself
        return new Promise((resolve, reject) => {
            const body = JSON.stringify({ command: 'RECONNECT' });
            const req = require('http').request({ host: '127.0.0.1', port: Number(process.env.OFFLINE_SYSTEM_MANAGER_PORT) || 8585,
                path: '/wifi/wpa', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, res => {
                res.resume();
                if (res.statusCode === 200) { resolve(); } else { reject(new Error('Wi-Fi: HTTP ' + res.statusCode)); }
            });
            req.on('error', reject);
            req.setTimeout(5000, () => req.abort());
            req.end(body);
        });
    }

    // ---- hooks into jetstream (wrapped once, active only while turns are local) ----
    function hook() {
        const js = jibo.jetstream;
        if (js._beamOfflineMode) { return; }
        js._beamOfflineMode = true;
        js.events.hjHeard.on(() => { if (hotwordToken) { globalTurn(); } else { watchCloud(); } });
        js.events.globalTurnStarted.on(() => {   // the cloud turn connected: now give it until NO_ANSWER_MS
            const w = watch;
            if (!w || w.taken || w.started) { return; }
            w.started = true;
            clearTimeout(w.timer);
            w.timer = setTimeout(() => takeOver(w), Math.max(0, NO_ANSWER_MS - (Date.now() - w.at)));
        });
        const results = js.events.globalTurnResult, emitResult = results.emit;
        results.emit = function (turn) {
            const w = watch;
            if (!w || !turn || String(turn.transID).indexOf('tid-offline-') === 0) { return emitResult.apply(this, arguments); }
            if (w.taken) {
                watch = null;
                // shortcut: drops the first cloud result within 70 s (jetstream's connect timeout is 60 s); upgrade if
                // cancelAnyTurn turns out not to end a stalled turn quietly.
                if (Date.now() - w.at < 70000) { log('dropped 5x1\'s late answer'); return; }
                return emitResult.apply(this, arguments);
            }
            clearTimeout(w.timer);
            const T = js.types.TurnResultType;
            if (turn.status === T.FAILED || turn.status === T.TIMEOUT) { takeOver(w); watch = null; return; }   // final: nothing late
            watch = null;
            return emitResult.apply(this, arguments);
        };
        const startLocalTurn = js.startLocalTurn, mimicGlobalTurn = js.mimicGlobalTurn, getCloudSkillResponse = js.getCloudSkillResponse;
        const resetHotwordMode = js.resetHotwordMode;
        // Idle drops every hotword token each time it comes back; take ours again or jetstream would open cloud listens.
        js.resetHotwordMode = function () {
            return resetHotwordMode.apply(this, arguments).then(result => {
                if (hotwordToken) { hotwordToken = js.setHotwordMode(js.types.HotwordListenMode.HJ_Only); }
                return result;
            });
        };
        js.startLocalTurn = function (options) { return hotwordToken ? localTurn(options) : startLocalTurn.apply(this, arguments); };
        // The main menu's cloud tiles send text turns: answer them here too.
        js.mimicGlobalTurn = function (options) {
            if (!hotwordToken || !options || typeof options.clientASR !== 'string') { return mimicGlobalTurn.apply(this, arguments); }
            const text = options.clientASR.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').trim();   // the real words: nothing to hear again
            load();
            return readContext().then(() => answer({ text: text, typed: true }, nextTransID()));
        };
        // Nimbus asks for the cloud's spoken reply by transID; offline replies are kept here.
        js.getCloudSkillResponse = function (transID) {
            if (pendingActions[transID]) { const a = pendingActions[transID]; delete pendingActions[transID]; return Promise.resolve(a); }
            return getCloudSkillResponse.apply(this, arguments);
        };
    }

    function apply() {
        if (!jibo) { return; }
        const js = jibo.jetstream;
        if (installed() && (forced() || outage)) { load(); startHelper(); }
        // During an outage turns move here once the recognizer is ready.
        const local = forced() || !!outage && !!(helper && helper.ready);
        if (local && !hotwordToken) { hotwordToken = js.setHotwordMode(js.types.HotwordListenMode.HJ_Only); log('on: turns stay on the robot'); }
        if (!local && hotwordToken) { hotwordToken.release(); hotwordToken = null; log('off: turns go to the 5x1 servers'); }
    }
    function status() {
        return Promise.resolve({ mode: mode(), installed: installed(), running: !!(helper && helper.ready), outage: outage, recent: recent });
    }

    return {
        /** Called once in Be's renderer (index.html). */
        start(jiboModule) {
            jibo = jiboModule;
            try {
                hook();
                leaveAirplaneMode();
                if (forced()) { apply(); } else { setTimeout(again, Number(process.env.OFFLINE_START_DELAY_MS) || 30000); }
            } catch (err) { log('could not start:', err && err.stack || err); }
        },
        /** '5x1' (the default) or 'local'. */
        mode: mode,
        /** -> Promise of status(); rejects with err.status 400 / 409. */
        setMode(next) {
            const fail = (message, code) => Promise.reject(Object.assign(new Error(message), { status: code }));
            if (next !== '5x1' && next !== 'local') { return fail('mode must be "5x1" or "local"', 400); }
            if (next === 'local' && !installed()) { return fail('Local mode needs its speech files, and they aren\u2019t installed on this Jibo.', 409); }
            return Promise.resolve().then(() => {
                save({ speech: next === 'local' ? 'jibo' : 'cloud' });
                if (next === 'local') { outage = null; noticeDue = false; }
                askedAt = failures = upSince = wifiOffSince = 0;
                apply();
                again();
                return status();
            });
        },
        /** -> Promise of { mode, installed, running, outage: null | 'internet' | 'servers', recent }. */
        status: status,
        get outage() { return outage; },   // readable over CDP
        recent: recent,   // the last turns, readable over CDP (which can't return status()'s promise)
        // For tests on the robot: the next listen (after "Hey Jibo", or a skill's yes/no question) hears this 16 kHz
        // mono WAV/raw file instead of the mic.
        testNextTurn(file) { nextFile = file; }
    };
}
