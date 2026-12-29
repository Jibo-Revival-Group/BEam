'use strict';
// Local mode (BEacon's 5x1 / local switch): the on-robot command matcher, the cloud-shaped replies it dispatches, and
// the turn branch itself (Hey Jibo -> local recognizer -> the same skill launch / global the cloud would send, with no
// cloud listen opened), driven through a fake jibo and a fake recognizer process.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');

const DIR = path.join(__dirname, '..', '@be', 'be', 'offline-mode');
const ensureDir = require('../@be/be/beacon/lib/paths').ensureDir;   // Node 6 has no recursive mkdir
const data = JSON.parse(fs.readFileSync(path.join(DIR, 'commands.json'), 'utf8'));
const matcher = require(path.join(DIR, 'matcher')).create(data.rows, data.strip);
const dispatch = require(path.join(DIR, 'dispatch'));
const row = s => data.rows.filter(r => r[0] === s)[0];
const outcome = r => r[4] >= 0 ? 'r' + r[4] : r[2] + ':' + r[1];

// ---- matcher: real Vosk transcripts (this grammar) of 171 commands x 3 Piper voices (clean + 15 dB room noise) and 80
// off-list lines: [heard, command, slot, sentence said] / [heard, null, BEefy's own outcome for the words or null] ----
const transcripts = require('./fixtures/offline-mode-transcripts.json');
let right = 0, positives = 0, falseAccepts = 0;
transcripts.forEach(t => {
    const found = matcher.match(t[0]);
    if (t[1] === null) { falseAccepts += found && (!t[3] || outcome(found.row) !== outcome(row(t[3]))) ? 1 : 0; return; }
    positives++;
    const own = row(t[3]);
    if (found && (own ? outcome(found.row) === outcome(own) : found.row[1] === t[1] && found.row[3] === t[2])) { right++; }
});
assert.strictEqual(falseAccepts, 0, 'off-list speech never runs a command');
assert(right / positives >= 0.95, 'commands understood: ' + right + '/' + positives);
assert.strictEqual(matcher.match('set a timer for five minutes').score, 1);
assert.strictEqual(matcher.match('set timer for five minutes').row[3], '5m', 'one word missing still matches');
assert.strictEqual(matcher.match('turn your volume to for').row[3], '4', 'for/four sound the same');
assert.strictEqual(matcher.match('[unk] set a timer for five minutes'), null, 'anything Vosk could not place is never acted on');
assert.strictEqual(matcher.match(''), null);
// Polite and addressed forms of any command, also where the sentence list doesn't spell them out.
assert.strictEqual(matcher.match('hey gee bo can you please set a timer for seventeen minutes thanks').row[3], '17m');
assert.strictEqual(matcher.match('could you turn the volume to seven please').row[3], '7');
// Nearest sentences of different commands: too unsure ("turn off the volume" is as close to up as to down).
assert.strictEqual(matcher.match('turn off the volume'), null);
assert.strictEqual(matcher.match('go to your room right now'), null);

// ---- dispatch: the cloud's reply shapes ----
const esml = r => r.action.action.config.jcp.config.play.esml;
// Every line BEefy could pick for a sentence: its pick is asked for the first, the second... until none is new.
const nlu = require(path.join(DIR, 'nlu'));
const linesOf = (s, context) => {
    const choose = nlu.choose, all = new Set();
    for (let i = 0, size = 1; i < size && i < 60; i++) {
        nlu.choose = items => { size = Math.max(size, items.length); return items[Math.min(i, items.length - 1)]; };
        all.add(esml(dispatch.reply(data, s, matcher.match(s).row, context)));
    }
    nlu.choose = choose;
    return Array.from(all);
};
// There is no Recipes skill: asking for it gets the original line about recipes, never a launch.
data.rows.filter(x => x[3] === '@be/recipe').forEach(x => {
    const reply = dispatch.reply(data, x[0], x);
    assert.strictEqual(reply.match.skillID, '@be/nimbus', x[0]); assert(/I can't get you recipes/.test(esml(reply)), x[0]);
});
let r = dispatch.reply(data, 'what time is it', row('what time is it'));
assert.deepStrictEqual([r.nlu.intent, r.match.skillID, r.match.onRobot, r.asr.text], ['askForTime', '@be/clock', true, 'what time is it']);
r = dispatch.reply(data, 'set a timer for five minutes', row('set a timer for five minutes'));
assert.deepStrictEqual([r.nlu.intent, r.nlu.entities.minutes, r.match.skillID], ['start', '5', '@be/clock']);
r = dispatch.reply(data, 'count down five minutes', row('count down five minutes'));
assert.deepStrictEqual([r.nlu.intent, r.nlu.entities.minutes], ['start', '5'], 'a timer, like the phrasing the cloud parses best');
r = dispatch.reply(data, 'stop', row('stop'));
assert.strictEqual(r.match, undefined, 'global commands carry no skill');
assert(r.nlu.rules.indexOf('globals/global_commands_launch') >= 0);
r = dispatch.reply(data, "what's your favorite color", row("what's your favorite color"));
assert.strictEqual(r.match.skillID, '@be/nimbus');
assert(linesOf("what's your favorite color").indexOf(esml(r)) >= 0, 'persona answers are the cloud\'s own lines');
// Jokes, facts and stories come from BEefy's fixed lists, so they work offline, with all their variants.
assert(linesOf('tell me a joke').length >= 20, 'every joke BEefy tells');
const jokes = new Set();
for (let i = 0; i < 40; i++) { jokes.add(esml(dispatch.reply(data, 'tell me a joke', row('tell me a joke')))); }
assert(jokes.size > 5, 'a different joke most times, like BEefy');
// Answers that depend on the moment and on Jibo's own data come out right, with the robot's CONTEXT.
const born = { runtime: { location: { iso: '2027-03-10T12:00:00-05:00' }, loop: { jibo: { id: 'j', birthdate: Date.UTC(2020, 0, 5) }, users: [] } } };
assert(linesOf('how old are you', born).some(l => /I'm 2621 days old/.test(l)));
const typed = (s, context) => dispatch.understand(data, s, context || born);
// Zane's exception to BEefy's answers: how long until a holiday is always the clock skill's, however it is asked.
['how many days until christmas', 'how long until christmas', 'how many sleeps until christmas', 'countdown to christmas', 'how much longer do i have to wait until christmas'].forEach(s => {
    const x = typed(s);
    assert.deepStrictEqual([x.nlu.intent, x.nlu.entities, x.match.skillID], ['whenIsHoliday', { domain: 'clock', holiday: 'christmas', skill: '@be/clock' }, '@be/clock'], s);
});
assert(/Friday is in 2 days/.test(esml(typed('how many days until friday'))), 'the clock skill knows no weekdays');
assert(typed('how long is the drive to easter island').nlu.intent !== 'whenIsHoliday');
// BEefy's latest changes (its MisheardCommands and tests): the same intent, skill and entities as BEefy answers.
const launch = (s, intent, skill, entities) => {
    const m = matcher.match(s), y = m && dispatch.reply(data, s, m.row);
    assert(m && m.score === 1, 'understood: ' + s);
    assert.deepStrictEqual([y.nlu.intent, y.match && y.match.skillID], [intent, skill], s);
    Object.keys(entities || {}).forEach(k => assert.strictEqual(y.nlu.entities[k], entities[k], s + ': ' + k));
};
['who am i', "what's my name", 'do you know me'].forEach(s => launch(s, 'launchWhoAmI', '@be/who-am-i'));
launch('set an alarm in five minutes', 'start', '@be/clock', { domain: 'timer', minutes: '5' });
launch('turn the volume to maximum', 'volumeToValue', null, { volumeLevel: '10' });
['is your software up to date', 'did you get an update', 'check for updates'].forEach(s => launch(s, 'updates', '@be/settings'));
['go home', 'show me your skill list', 'what skills do you have'].forEach(s => launch(s, 'launchMainMenu', '@be/main-menu'));
launch('good morning', 'goodMorning', '@be/greetings');
const says = (s, re) => assert(matcher.match(s) && linesOf(s).length === 1 && re.test(linesOf(s)[0]), s);
['burp', 'can you burp', 'do a big burp'].forEach(s => says(s, /not much of a burper\..*filter='burp'/));
['fart', 'can you fart'].forEach(s => says(s, /best I can do\..*filter='fart'/));
['read my messages', 'check my text messages'].forEach(s => says(s, /Sorry, I can't read messages\./));
[["what's the temperature", 'weather'], ['how cold is it outside', 'weather'], ['is there an nfl game tonight', 'sports'],
    ['play my personal report', 'personal_report'], ['read me my briefing', 'personal_report'],
    ['search the internet for the king of spain', 'knowledge'], ['search the internet for how to wire a plug', 'knowledge']
].forEach(x => assert.deepStrictEqual(matcher.match(x[0]).row.slice(1, 3), [x[1], 'internet'], x[0]));
// Chance is never one recorded result: the command and what to roll, for the robot to work out.
[['pick a random number', 'random_number', '1-10'], ['pick a number between one and forty five', 'random_number', '1-45'],
    ['toss the coin', 'flip_coin', ''], ['heads or tails', 'flip_coin', ''], ['roll the dice', 'roll_dice', '1d6'],
    ['roll two dice', 'roll_dice', '2d6'], ['roll a d twenty', 'roll_dice', '1d20'], ['roll a twenty sided die', 'roll_dice', '1d20']
].forEach(x => assert.deepStrictEqual(matcher.match(x[0]).row.slice(1, 4), [x[1], 'local', x[2]], x[0]));
assert.strictEqual(matcher.match('tell me the joke').row[0], 'tell me a joke');   // heard on Jibo
// ...and it does: BEefy's own coin and dice lines, with the picture matching the words.
const chance = s => esml(dispatch.reply(data, s, matcher.match(s).row)), many = s => Array.from({ length: 40 }, () => chance(s));
const coins = many('flip a coin'); assert(coins.some(l => /coin-flip-heads/.test(l)) && coins.some(l => /coin-flip-tails/.test(l)) && !coins.some(l => /\$\{|coin-flip-heads.*[Tt]ails|coin-flip-tails.*[Hh]eads/.test(l)));
many('roll a die').forEach(l => { const m = /roll-die-([1-6])'/.exec(l); assert(m && l.indexOf('${') < 0, l); });
many('roll two dice').forEach(l => { const m = /roll-dice-([1-6])-([1-6])'/.exec(l), it = /It's (\d+)\./.exec(l); assert(m && l.indexOf('${') < 0 && (!it || Number(it[1]) === Number(m[1]) + Number(m[2])), l); });
many('roll a d twenty').concat(many('pick a number between one and forty five')).forEach(l => assert(/\b\d+\./.test(l), l));
// Sentences that carry a time do what they say.
const once = new Set();
data.rows.filter(x => x[1] === 'alarm_value' && !once.has(x[4]) && once.add(x[4])).forEach(x => {
    const e = nlu.answer(data.meanings[x[4]]).listen.nlu.entities;   // BEefy hears no time in "seven oh five" and opens the alarm menu
    assert(e.time ? (e.time + e.ampm).indexOf(x[3]) === 0 : /:05/.test(x[3]), x[0] + ' -> ' + e.time + e.ampm);
});
// What Zane's voice test got wrong: music and sports need the internet and say so.
const live = s => { const m = matcher.match(s); return dispatch.reply(data, s, m && m.row).live; };
assert.deepStrictEqual([live('play some music').kind, live('play some music').what], [undefined, 'play music']);
const redSox = matcher.match('when is the next red sox game').row;
assert.deepStrictEqual([live('when is the next red sox game').kind, live('when is the next red sox game').slot], ['sports', 'red sox']);
assert.strictEqual(matcher.match('did the green bay packers win').row[1], 'sports');
assert.strictEqual(matcher.match("what's the weather in boston").row[1], 'weather');
r = dispatch.reply(data, "what's the weather like", row("what's the weather like"));
assert.deepStrictEqual([r.action, r.live.kind, r.live.what, r.match.cloudSkill], [undefined, 'weather', 'get the weather', 'chitchat-skill'], 'no thinking eye, like the cloud');
assert.deepStrictEqual([dispatch.question('who is ada').match.cloudSkill, dispatch.reply(data, 'news', row('news')).match.cloudSkill], ['answer', 'news'], 'the thinking eye');
assert.strictEqual(live('turn on the lights').what, 'control your smart home');
assert(/<speak>/.test(live('tell me a fun fact').action.action.config.jcp.config.play.esml), 'a recorded fact, should the web have none');
// Why Jibo can't: several lines each for no internet and for local mode, never the same one twice in a row.
[[false, /offline|internet/, /local mode/], [true, /local mode/, /offline|internet/]].forEach(c => {
    let before = '';
    const all = new Set();
    for (let i = 0; i < 60; i++) {
        const line = esml({ action: dispatch.cant('get the weather', c[0]) });
        assert(/can\u2019t get the weather/.test(line) && c[1].test(line) && !c[2].test(line), line);
        assert.notStrictEqual(line, before);
        all.add(before = line);
    }
    assert(all.size >= 4);
});
let joke = '';
for (let i = 0; i < 60; i++) { const next = esml(dispatch.reply(data, 'tell me a joke', row('tell me a joke'))); assert.notStrictEqual(next, joke, 'never the same joke twice in a row'); joke = next; }
// Several parts play as a sequence; text from the web can't break the speech markup; a notice goes at the very end.
const two = dispatch.append(dispatch.action([{ text: 'Q&A <b>' }, { text: 'Bye.', view: { v: 1 } }]), 'And $& more.');
assert.strictEqual(two.action.config.jcp.type, 'SEQUENCE');
assert(/>Q&amp;A &lt;b&gt;</.test(two.action.config.jcp.children[0].config.play.esml));
assert.deepStrictEqual(two.action.config.jcp.children[1].config.display.view.context, { type: 'Javascript', data: { v: 1 }, pause: true });
assert(/Bye\.<\/es> And \$& more\.<\/speak>$/.test(two.action.config.jcp.children[1].config.play.esml));
r = dispatch.reply(data, '[unk] flip the gallery', null);
assert.strictEqual(r.nlu.intent, 'not_understood');
assert.deepStrictEqual([r.match, r.action, r.asr.text, r.nlu.rules[0]], [undefined, undefined, 'flip the gallery', 'launch'], 'no match, like the cloud: @be/idle shows the words and looks confused');
const lost = dispatch.question('who is "flip"').live.action;   // Nimbus is already open for the search
assert(/I don't understand/.test(esml({ action: lost })));
assert.strictEqual(lost.action.config.jcp.config.views.heardTranscript.componentConfigs[0].text, '"who is "flip""', 'heard words on screen');
// Jibo's surprises may follow an answer, but not a report.
assert.deepStrictEqual(['tell me a joke', 'what\'s the weather', 'tell me the news', 'check my calendar', 'play some music'].map(s => !!dispatch.reply(data, s, matcher.match(s).row).match.skipSurprises), [false, true, true, true, false]);
const known = { runtime: { location: { iso: '2027-03-10T12:00:00-05:00' }, perception: { speaker: 'z' }, loop: { users: [{ id: 'z', firstName: 'Zane' }] } } };
assert.strictEqual(typed('give me my personal report', known).live.what, 'get your personal report', 'not just its weather');
assert.deepStrictEqual(dispatch.localReply('nope', ['shared/yes_no']).nlu, { confidence: 0.95, intent: 'no', rules: ['shared/yes_no'], entities: {} });
assert.strictEqual(dispatch.localReply('maybe', ['shared/yes_no']), null);
// Every meaning, and every kind of row without one, is a launch, a global or speech.
// (Each reply takes the engine some 20 ms: every tenth meaning.)
const seen = new Set();
data.rows.filter(x => { const k = x[4] < 0 ? x[1] : x[4]; return !(x[4] % 10 > 0) && !seen.has(k) && seen.add(k); }).forEach(x => {
    const y = dispatch.reply(data, x[0], x);
    assert(y.match && y.match.skillID || y.nlu.rules.indexOf('globals/global_commands_launch') >= 0, x[0]);
    if (y.match && y.match.onRobot === false) { assert(y.action || y.live && y.live.what, 'spoken reply has its SKILL_ACTION, or is looked up: ' + x[0]); }
});

// ---- the turn branch, with a fake jibo and a fake recognizer ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-mode-'));
process.env.TMPDIR = tmp;
process.env.OFFLINE_ASR_DIR = path.join(tmp, 'asr');
['bin', 'lib', 'model'].forEach(d => ensureDir(path.join(tmp, 'asr', d)));
fs.writeFileSync(path.join(tmp, 'asr', 'bin', 'offline-asr'), '');
// Stands in for the loader + offline-asr: answers each listen with the next line of $FAKE_HEARD (commands go to 'cmds').
fs.writeFileSync(path.join(tmp, 'asr', 'lib', 'ld-linux-armhf.so.3'), '#!/bin/sh\necho \'{"event":"ready"}\'\n' +
    'n=0; while read cmd; do echo "$cmd" >> "' + path.join(tmp, 'cmds') + '"; [ "$cmd" = mark ] && continue; [ "$cmd" = cancel ] && continue; n=$((n+1)); t=$(sed -n "${n}p" "' + path.join(tmp, 'heard') + '"); a=;\n' +
    'case "$t" in slow*) sleep 2; t="${t#slow }";; FAILED) a=FAILED; t=;; esac\n' +
    'echo "{\\"event\\":\\"result\\",\\"annotation\\":\\"$a\\",\\"cmd\\":\\"$cmd\\",\\"vosk\\":{\\"text\\":\\"$t\\"}}"; done\n', { mode: 0o755 });
// (Appended to as the test goes: one line per listen; "slow ..." takes a while, "FAILED" is what an older build says to "listen open again".)
const say = lines => fs.appendFileSync(path.join(tmp, 'heard'), lines.join('\n') + '\n');
say(['what time is it', 'nope', 'go to sleep', 'play some music', 'louder']);
const cmds = () => { try { return fs.readFileSync(path.join(tmp, 'cmds'), 'utf8').trim().split('\n'); } catch (err) { return []; } };

const log = [];
const ev = name => { const e = new EventEmitter(); return { on: f => e.on('x', f), emit: d => { log.push(name); e.emit('x', d); } }; };
class ListenResult { constructor(asr, nlu, match) { this.asr = asr; this.nlu = nlu; this.match = match; } }
class LocalTurnRequest {
    constructor(client, id) {
        this.id = id; this.status = 'ACTIVE'; const e = new EventEmitter();
        this.events = { on: f => e.on('x', f), emit: d => e.emit('x', d) };
        this.promise = new Promise(res => { this.resolve = res; this.events.on(event => res(event.data)); }).then(d => { this.status = 'FINISHED'; return d; });
    }
}
let tokens = 0, cloudTurns = 0, cancels = 0;
const sent = [];
const jibo = {
    context: { getContext: () => Promise.resolve({ runtime: { location: { city: 'Springfield', iso: '2027-03-10T12:00:00-05:00' } } }) },
    jetstream: {
        events: {}, types: { ListenResult: ListenResult, HotwordListenMode: { HJ_Only: 1 }, ServiceEventType: { TURN_RESULT: 'TURN_RESULT' },
            TurnResultType: { SUCCEEDED: 'SUCCEEDED', CANCELED: 'CANCELED', FAILED: 'FAILED', TIMEOUT: 'TIMEOUT' } },
        request: { LocalTurnRequest: LocalTurnRequest, RequestStatus: { ACTIVE: 'ACTIVE' } },
        setHotwordMode: () => { tokens++; return { release: () => { tokens--; } }; },
        resetHotwordMode: () => { tokens = 0; return Promise.resolve(); },
        startLocalTurn: () => { cloudTurns++; return Promise.resolve({}); },
        mimicGlobalTurn: () => { cloudTurns++; return Promise.resolve(); },
        getCloudSkillResponse: () => Promise.resolve('cloud'),
        cancelAnyTurn: () => { cancels++; return Promise.resolve(); }
    },
    globalEvents: {
        onMessage: m => sent.push(m), eventsWithHandlers: new Set(['VOLUME', 'SLEEP']),
        _getGlobalEvent: name => ({ sleep: { name: 'SLEEP' }, volume: { name: 'VOLUME' } })[name] || null
    }
};
['hjHeard', 'globalTurnStarted', 'globalTurnResult', 'localTurnStarted', 'localTurnResult', 'sos', 'eos'].forEach(n => { jibo.jetstream.events[n] = ev(n); });
global.be = { currentSkill: { assetPack: '@be/idle' } };
const results = [];
jibo.jetstream.events.globalTurnResult.on(d => results.push(d));

// jibo-common-types (on the robot only): just the global command names route() looks up.
const stub = path.join(tmp, 'modules');
ensureDir(path.join(stub, 'jibo-common-types'));
fs.writeFileSync(path.join(stub, 'jibo-common-types', 'index.js'), "const G = { STOP: 'STOP', SLEEP: 'SLEEP', PAUSE: 'PAUSE', " +
    "HOLDON: 'HOLDON', TURNAROUND: 'TURNAROUND', TURNAWAY: 'TURNAWAY', HELP: 'HELP', WHATCANIDO: 'WHATCANIDO', VOLUME: 'VOLUME' };\n" +
    "module.exports = { GlobalCommand: G, GlobalCommandMap: new Map([['stop', G.STOP], ['sleep', G.SLEEP], ['volume', G.VOLUME]]) };\n");
require('module').globalPaths.push(stub);

// Stand-ins for 5x1's /health and the internet check (status codes set per step), the system manager's wpa_supplicant
// relay, BEnch's Bluetooth daemon, and the web.
const http = require('http'), net = require('net');
const net5x1 = { hub: 200, internet: 204, health: 0 }, wpa = [], bt = [], radios = { up: false };
const serve = (handler) => new Promise(res => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => res(s.address().port)); });
const btSocket = path.join(tmp, 'bt.sock');
process.env.JIBO_BLUETOOTH_SOCKET = btSocket;
net.createServer(c => c.on('data', d => { const cmd = String(d).trim(); bt.push(cmd); c.end(JSON.stringify({ enabled: true, ok: true })); })).listen(btSocket);
const web = require(path.join(DIR, 'web')), asked = [];
let answers = {};   // url part -> JSON body
web.fetch = (url) => {
    asked.push(decodeURIComponent(url));
    const key = Object.keys(answers).filter(k => decodeURIComponent(url).indexOf(k) >= 0)[0];
    return key ? Promise.resolve(JSON.stringify(answers[key])) : Promise.reject(new Error('no such service'));
};
const wait = ms => new Promise(res => setTimeout(res, ms));
const until = (test, what, ms) => {
    const t0 = Date.now();
    const poll = () => test() ? Promise.resolve() : Date.now() - t0 > (ms || 4000) ? Promise.reject(new Error('timed out: ' + what)) : wait(20).then(poll);
    return poll();
};
const settingsPath = path.join(tmp, 'beam-beacon', 'offline-mode.json');
const saved = () => JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
const speech = act => { const jcp = act.action.config.jcp; return (jcp.children || [jcp]).map(c => c.config.play.esml).join(' '); };
let offline;
// "Hey Jibo" + what the recognizer hears -> what Jibo says (the n-th launch from now, for replies that take two).
// The modules with the sentences and BEefy's engine.
const loaded = () => Object.keys(require.cache).filter(id => /offline-mode\/(?:nlu|dispatch|matcher)/.test(id)), inMemory = () => loaded().length;
const ask = (lines, n) => {
    const before = sent.length;
    say([].concat(lines));
    jibo.jetstream.events.hjHeard.emit();
    return until(() => sent.length >= before + (n || 1), 'an answer to ' + lines, 9000)
        .then(() => jibo.jetstream.getCloudSkillResponse(sent[before + (n || 1) - 1].result.transID)).then(a => a === 'cloud' ? sent[before] : speech(a));
};
const LOCAL = /local mode/, OFFLINE = /offline|internet/;
Promise.all([
    serve((req, res) => {
        if (/health/.test(req.url)) { net5x1.health++; }
        const code = /health/.test(req.url) ? net5x1.hub : net5x1.internet;
        if (!code) { return req.socket.destroy(); }
        res.statusCode = code; res.end();
    }),
    serve((req, res) => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { wpa.push(JSON.parse(b).command);
        res.statusCode = radios.up ? 200 : 500; res.end(JSON.stringify({ response: 'OK\n' })); }); })
]).then(ports => {
    process.env.OFFLINE_HUB_URL = 'http://127.0.0.1:' + ports[0] + '/health';
    process.env.OFFLINE_INTERNET_URL = 'http://127.0.0.1:' + ports[0] + '/generate_204';
    process.env.OFFLINE_SYSTEM_MANAGER_PORT = String(ports[1]);
    process.env.OFFLINE_START_DELAY_MS = '1';
    process.env.OFFLINE_CHECK_MS = '1200';
    process.env.OFFLINE_RADIO_RETRY_MS = '50';
    process.env.OFFLINE_WIFI_STATE = path.join(tmp, 'wifi');
    fs.writeFileSync(process.env.OFFLINE_WIFI_STATE, 'up\n');
    // The first test version's Offline mode switch being on means local mode.
    ensureDir(path.dirname(settingsPath));
    fs.writeFileSync(settingsPath, JSON.stringify({ enabled: true }));
    loaded().forEach(id => { delete require.cache[id]; });   // the tests above used them
    offline = require(path.join(DIR, 'index.js'));
    assert.strictEqual(offline.mode(), 'local', 'old Offline mode on -> local');
    fs.writeFileSync(settingsPath, JSON.stringify({ speech: 'jibo' }));
    assert.strictEqual(offline.mode(), 'local', 'saved by the version before');
    fs.unlinkSync(settingsPath);
    assert.strictEqual(offline.mode(), '5x1', 'the default');
    // Airplane mode was on when this version arrived, and the system manager isn't up yet at first.
    fs.writeFileSync(settingsPath, JSON.stringify({ speech: 'cloud', airplane: true, radios: { wifi: true, bluetooth: true } }));
    offline.start(jibo);
    return until(() => wpa.length >= 2, 'tries again');
}).then(() => {
    assert.strictEqual(saved().airplane, true, 'not forgotten before the radios are back');
    radios.up = true;
    return until(() => saved().airplane === undefined, 'airplane mode left');
}).then(() => {
    assert.deepStrictEqual(saved(), { speech: 'cloud' });
    assert.deepStrictEqual([wpa[0], bt[0]], ['RECONNECT', 'on'], 'Wi-Fi and Bluetooth back as they were');
    const times = wpa.length;
    return wait(150).then(() => assert.strictEqual(wpa.length, times, 'only once'));
}).then(() => {
    assert.strictEqual(tokens, 0, '5x1 by default: hotword stays normal, turns go to the cloud');
    jibo.jetstream.startLocalTurn({});
    assert.strictEqual(cloudTurns, 1, '5x1: local turns go to the cloud as before');
    // Without the recognizer's files local mode can't be chosen.
    fs.renameSync(path.join(tmp, 'asr', 'model'), path.join(tmp, 'asr', 'gone'));
    return offline.setMode('local').then(() => assert.fail('must reject'), err => { assert.strictEqual(err.status, 409); assert(/speech files/.test(err.message)); });
}).then(() => {
    fs.renameSync(path.join(tmp, 'asr', 'gone'), path.join(tmp, 'asr', 'model'));
    assert.strictEqual(offline.mode(), '5x1');
    return offline.setMode('airplane').then(() => assert.fail('must reject'), err => assert.strictEqual(err.status, 400));
}).then(() => until(() => net5x1.health > 0, 'the background check in 5x1 mode', 3000)).then(() => offline.status()).then(s => {
    assert.deepStrictEqual([s.running, inMemory()], [false, 0], 'nothing is loaded while 5x1 answers');
    return offline.setMode('local');
}).then(s => {
    assert.deepStrictEqual(Object.keys(s), ['mode', 'installed', 'running', 'outage', 'recent']);
    assert.deepStrictEqual([s.mode, s.installed, s.outage, offline.mode()], ['local', true, null, 'local']);
    assert.strictEqual(tokens, 1, 'local: jetstream only listens for "Hey Jibo" (HJ_Only), no cloud listen');
    net5x1.health = 0;   // from here on 5x1 must not be asked for anything
    net5x1.hub = 502;
    // Idle clears all hotword tokens whenever it comes back: local mode takes its own again.
    return jibo.jetstream.resetHotwordMode().then(() => assert.strictEqual(tokens, 1, 'HJ_Only again after idle\'s reset'));
}).then(() => {
    assert.deepStrictEqual(saved(), { speech: 'jibo' });
    const running = () => offline.status().then(s => s.running || wait(50).then(running));
    return running();
}).then(() => {
    log.length = 0;
    // "Hey Jibo, what time is it" -> the cloud's launch of @be/clock, as SSM would relaunch it from idle.
    jibo.jetstream.events.hjHeard.emit();
    return until(() => sent.length === 1, 'clock launch');
}).then(() => {
    assert.strictEqual(sent[0].message, 'skill-relaunch');
    assert.deepStrictEqual([sent[0].result.nlu.intent, sent[0].result.match.skillID], ['askForTime', '@be/clock']);
    assert.strictEqual(results[0].status, 'SUCCEEDED');
    assert(results[0].result instanceof ListenResult && results[0].result.transID.indexOf('tid-offline-') === 0);
    assert.deepStrictEqual(log.slice(0, 4), ['hjHeard', 'globalTurnStarted', 'eos', 'globalTurnResult']);
    // A skill's yes/no question is answered on the robot too.
    return jibo.jetstream.startLocalTurn({ nluRules: ['shared/yes_no'] }).then(req => req.promise);
}).then(turn => {
    assert.strictEqual(cloudTurns, 1, 'local: no cloud local turn');
    assert.deepStrictEqual([turn.status, turn.result.nlu.intent, turn.result.asr.text], ['SUCCEEDED', 'no', 'nope']);
    // "go to sleep": a global the current skill handles -> 'global', like SSM's onGlobalParse.
    jibo.jetstream.events.hjHeard.emit();
    return until(() => sent.length === 2, 'sleep global');
}).then(() => {
    assert.deepStrictEqual([sent[1].message, sent[1].result.nlu.intent], ['skill-relaunch', 'sleep'], 'sleep comes with @be/idle, so it is a launch');
    // "play some music": needs 5x1. The internet works, so it is local mode that stands in the way.
    jibo.jetstream.events.hjHeard.emit();
    return until(() => sent.length === 3, 'music line');
}).then(() => {
    assert.deepStrictEqual([sent[2].result.match.skillID, sent[2].result.match.onRobot], ['@be/nimbus', false]);
    return jibo.jetstream.getCloudSkillResponse(sent[2].result.transID);
}).then(action => {
    assert(/can\u2019t play music/.test(speech(action)) && LOCAL.test(speech(action)) && !OFFLINE.test(speech(action)), speech(action));
    // Menu tiles' text turns stay on the robot as well.
    return jibo.jetstream.mimicGlobalTurn({ clientASR: 'Take a picture!' });
}).then(() => {
    assert.strictEqual(cloudTurns, 1);
    assert.deepStrictEqual([sent[3].result.nlu.intent, sent[3].result.match.skillID], ['createOnePhoto', '@be/create']);
    // A skill's other follow-up (settings' volume screen): no-input for the skill, and the command it heard runs.
    return jibo.jetstream.startLocalTurn({ nluRules: ['settings/volume_control', 'globals/gui_nav'] }).then(req => req.promise);
}).then(turn => {
    assert.deepStrictEqual([turn.status, turn.result.asr.annotation], ['SUCCEEDED', 'SOS_TIMEOUT']);
    return until(() => sent.length === 5, 'volume up from the follow-up');
}).then(() => {
    assert.strictEqual(sent[4].message, 'global', 'a global the current skill handles');
    assert(/^volume/.test(sent[4].result.nlu.intent), sent[4].result.nlu.intent);
    // An answer to Jibo's own greeting goes back to the greeting; no second greeting starts from it.
    say(['hi', '[unk] great', 'not great']);
    const answerTo = rule => jibo.jetstream.startLocalTurn({ nluRules: [rule, 'globals/gui_nav'] }).then(req => req.promise).then(t => [t.result.nlu.intent, t.result.match.rule]);
    return answerTo('greetings/proactive_general_statement').then(r => {
        assert.deepStrictEqual(r, ['returned', 'greetings/proactive_general_statement']);
        return answerTo('greetings/proactive_general_question');
    });
}).then(r => {
    assert.deepStrictEqual(r, ['bad', 'greetings/proactive_general_question'], 'heard again with any words');
    assert.strictEqual(sent.length, 5);
    return offline.status();
}).then(s => {
    assert.strictEqual(s.recent.length, 5);
    assert.strictEqual(offline.recent, s.recent, 'the last turns, readable over CDP');

    // ---- free questions: heard again with the whole vocabulary, looked up, never run as a command ----
    answers = { 'action=wbsearchentities&language=en&type=item&limit=1&search=france': { search: [{ id: 'Q142', label: 'France' }] }, 'entity=Q142&property=P36':
        { claims: { P36: [{ rank: 'normal', mainsnak: { datavalue: { value: { id: 'Q90' } } } }] } }, 'ids=Q90': { entities: { Q90: { labels: { en: { value: 'Paris' } } } } } };
    return ask(['what is the capital of friends', 'what is the capital of france']);
}).then(text => {
    assert(/The capital of France is Paris\./.test(text), text);
    assert.deepStrictEqual(cmds().slice(-2), ['listen commands', 'listen open again']);
    assert.strictEqual(offline.recent[offline.recent.length - 1].question, 'what is the capital of france');
    return ask(['what is the capital of friends', 'how many feet are in two miles']);
}).then(text => {
    assert(/10,?560/.test(text), 'BEefy\'s engine answers what needs no lookup: ' + text);
    return ask('where are you');
}).then(text => {
    assert(/Springfield/.test(text), 'from the robot\'s own context: ' + text);
    return ask(['what is the capital of friends', 'go to sleep']);
}).then(text => {
    assert(/I don't understand/.test(text), 'a command in the open words is never run');
    return ask(['what is the capital of france', 'FAILED']);
}).then(text => {
    assert(/Paris/.test(text), 'an older recognizer without the open pass: its first words are looked up');
    const listens = cmds().length;
    const before = results.length, launches = sent.length;
    say(['i think we should painter kitchen yellow']);
    jibo.jetstream.events.hjHeard.emit();
    return until(() => results.length > before, 'the turn\'s result').then(() => wait(100)).then(() => {
        const x = results[before].result;   // what jibo.js needs for noGlobalMatch, which @be/idle answers
        assert.deepStrictEqual([results[before].status, x.match, x.nlu.rules.indexOf('launch') >= 0, x.asr.annotation, x.asr.text], ['SUCCEEDED', undefined, true, undefined, 'i think we should painter kitchen yellow']);
        assert.deepStrictEqual([sent.length, cmds().length], [launches, listens + 1], 'nothing launched; not a question: not heard again');
    });
}).then(() => ask(['what is the capital of friends', 'slow what is the capital of france'])).then(text => {
    assert(/Paris/.test(text), 'a slow second listen says nothing first, like the cloud: ' + text);
    // A new "Hey Jibo" during a slow second listen: heard at once, the old question is dropped.
    const before = sent.length, listens = cmds().length;
    say(['what is the capital of friends', 'slow what is the capital of france', 'what time is it']);
    jibo.jetstream.events.hjHeard.emit();
    return until(() => cmds().length === listens + 2, 'second listen').then(() => {
        jibo.jetstream.events.hjHeard.emit();
        return until(() => sent.length === before + 2, 'the new turn', 5000);
    }).then(() => wait(300)).then(() => { assert.strictEqual(sent.length, before + 2); assert.strictEqual(sent[before + 1].result.match.skillID, '@be/clock'); });
}).then(() => {
    // Every service fails while the internet works: a friendly line about the service, not about being offline.
    answers = {};
    return ask('did the celtics win last night');
}).then(text => {
    assert(/Celtics|scores/i.test(text) && !OFFLINE.test(text), text);
    net5x1.internet = 0;
    return ask('did the celtics win last night');
}).then(text => {
    assert(OFFLINE.test(text) && !LOCAL.test(text), 'truly offline, found out at that moment: ' + text);
    return ask('play some music');
}).then(text => {
    assert(OFFLINE.test(text) && !LOCAL.test(text), text);
    return ask('tell me a fun fact');
}).then(text => {
    assert(!OFFLINE.test(text) && /<speak>/.test(text), 'a recorded fact');
    net5x1.internet = 204;
    assert.strictEqual(net5x1.health, 0, 'local mode never contacts 5x1, not even /health');
    assert(asked.length && asked.every(u => !/5x1|jibo/i.test(u)), 'nor does a lookup');
    return offline.setMode('5x1');
}).then(s => {
    assert.strictEqual(s.mode, '5x1');
    assert.strictEqual(tokens, 0, '5x1 again: hotword back to normal');
    jibo.jetstream.mimicGlobalTurn({ clientASR: 'what time is it' });
    assert.strictEqual(cloudTurns, 2, '5x1 again: turns go to the cloud');

    // ---- 5x1 mode, and 5x1 fails a turn: the same recording is heard on Jibo, the cloud's failure never shows ----
    results.length = 0; sent.length = 0;
    say(['what time is it', 'play some music', 'tell me a joke', 'tell me a joke']);
    jibo.jetstream.events.hjHeard.emit();
    jibo.jetstream.events.globalTurnStarted.emit();
    return until(() => cmds().slice(-1)[0] === 'mark', 'mark at Hey Jibo');
}).then(() => {
    jibo.jetstream.events.globalTurnResult.emit({ global: true, status: 'FAILED', transID: 'tid-cloud-1', message: 'Connection refused' });
    return until(() => sent.length === 1, 'clock launch from the recording');
}).then(() => {
    assert.strictEqual(cmds().slice(-1)[0], 'listen commands mark', 'heard again from "Hey Jibo" on');
    assert(results.every(r => r.status === 'SUCCEEDED'), 'the cloud\'s FAILED is not passed on (no "lone Hey Jibo")');
    assert.deepStrictEqual([sent[0].result.match.skillID, offline.outage, tokens], ['@be/clock', 'servers', 1], 'local speech on for the outage');
    // The clock speaks for itself, so the notice follows it.
    return until(() => sent.length === 2, 'notice after the clock', 6000);
}).then(() => {
    assert.strictEqual(sent[1].result.match.skillID, '@be/nimbus');
    return jibo.jetstream.getCloudSkillResponse(sent[1].result.transID);
}).then(action => {
    assert(/because I can\u2019t reach the five ex one servers\./.test(speech(action)));
    // Next turn of the same outage: straight to Jibo, no notice again. 5x1 is down but the internet works: local mode wording.
    jibo.jetstream.events.hjHeard.emit();
    return until(() => sent.length === 3, 'music line');
}).then(() => jibo.jetstream.getCloudSkillResponse(sent[2].result.transID)).then(action => {
    assert(!/because I can\u2019t reach/.test(speech(action)), 'notice only once per outage');
    assert(LOCAL.test(speech(action)) && !OFFLINE.test(speech(action)), speech(action));
    // 5x1 answers again: back to the cloud.
    net5x1.hub = 200;
    return until(() => tokens === 0 && offline.outage === null, 'recovery', 3000);
}).then(() => {
    // A new outage, this time no internet, found by the background check: nothing is said until a turn.
    net5x1.hub = 0; net5x1.internet = 500;
    return until(() => offline.outage === 'internet', 'background check', 3000);
}).then(() => {
    assert.strictEqual(sent.length, 3, 'a switch without a turn says nothing');
    assert.strictEqual(tokens, 1);
    jibo.jetstream.events.hjHeard.emit();
    return until(() => sent.length === 4, 'joke');
}).then(() => jibo.jetstream.getCloudSkillResponse(sent[3].result.transID)).then(action => {
    assert(/because I\u2019m not connected to the internet\.<\/speak>$/.test(speech(action)), 'appended to the reply');
    // Back again, then a cloud turn that never connects: heard on Jibo after a few seconds, its late failure dropped.
    net5x1.hub = 200; net5x1.internet = 204;
    return until(() => tokens === 0, 'recovery 2', 3000);
}).then(() => {
    net5x1.hub = 502;
    cancels = 0;
    jibo.jetstream.events.hjHeard.emit();
    return until(() => sent.length === 5, 'joke after the no-answer timeout', 6000);
}).then(() => {
    assert.strictEqual(cancels, 1, 'the stalled cloud turn is cancelled');
    const before = results.length;
    jibo.jetstream.events.globalTurnResult.emit({ global: true, status: 'FAILED', transID: 'tid-cloud-2' });
    assert.strictEqual(results.length, before, 'its late answer is dropped');
    return jibo.jetstream.getCloudSkillResponse(sent[4].result.transID);
}).then(action => {
    assert(/five ex one/.test(speech(action)));

    // ---- in 5x1 mode local speech is only in memory while it may be needed (a "minute" is 1.2 s here) ----
    net5x1.hub = 200;
    return until(() => tokens === 0, 'recovery 3', 3000);
}).then(() => {
    assert(inMemory() > 0, 'still loaded right after 5x1 came back');
    return until(() => inMemory() === 0, 'unloaded after half a minute', 3000);
}).then(() => offline.status()).then(s => {
    assert.strictEqual(s.running, false);
    fs.writeFileSync(process.env.OFFLINE_WIFI_STATE, 'down\n');
    return wait(900);
}).then(() => {
    assert.deepStrictEqual([offline.outage, inMemory()], [null, 0], 'Wi-Fi off for less than a minute');
    return until(() => tokens === 1, 'loaded once Wi-Fi is off for a minute', 3000);
}).then(() => {
    assert.strictEqual(offline.outage, 'internet');
    fs.writeFileSync(process.env.OFFLINE_WIFI_STATE, 'up\n');
    return until(() => tokens === 0 && inMemory() === 0, 'unloaded after Wi-Fi is back', 4000);
}).then(() => {
    // One failed check is no outage, two are.
    net5x1.hub = 502; net5x1.health = 0;
    return until(() => net5x1.health === 1, 'a failed check', 3000).then(() => wait(60)).then(() => { assert.deepStrictEqual([offline.outage, inMemory()], [null, 0]); return until(() => tokens === 1, 'the second', 3000); });
}).then(() => {
    assert.strictEqual(offline.outage, 'servers');
    // Chosen during an outage: the outage is no longer the reason. And with the files gone, still never the cloud.
    return offline.setMode('local');
}).then(s => {
    assert.deepStrictEqual([s.outage, tokens], [null, 1]);
    fs.renameSync(path.join(tmp, 'asr', 'model'), path.join(tmp, 'asr', 'gone'));
    jibo.jetstream.events.hjHeard.emit();
    return until(() => sent.length === 6, 'missing files line');
}).then(() => jibo.jetstream.getCloudSkillResponse(sent[5].result.transID)).then(action => {
    assert(/speech files/.test(speech(action)));
    console.log('offline-mode: ok (' + right + '/' + positives + ' commands, ' + falseAccepts + ' false accepts)');
    process.exit(0);
}).catch(err => { console.error(err); process.exit(1); });
