'use strict';
// Privacy mode: while it holds a Disabled token nothing can switch "Hey Jibo" back on, and nothing turns him to people.
const assert = require('assert'), fs = require('fs'), path = require('path');
const be = name => fs.readFileSync(path.join(__dirname, '../@be/be', name), 'utf8');

function hotword() { // jetstream-client's HotwordMode with a recorded service
    const source = be('node_modules/@jibo/jetstream-client/lib/jetstream-client.js');
    const start = source.lastIndexOf('"use strict";', source.indexOf('const ACTIVE_TOKENS'));
    const code = source.slice(start, source.indexOf('\n},{', start));
    const HotwordListenMode = {}, modes = [], loaded = {};
    ['Disabled', 'HJ_Only', 'ASR_Only', 'Custom_NLU_Only', 'Custom_NLU_Added', 'Normal'].forEach((name, i) => { HotwordListenMode[name] = i; HotwordListenMode[i] = name; });
    const HJMode = { IGNORE_HJ: 'IGNORE_HJ', ONLY_HJ: 'ONLY_HJ', NORMAL_HJ: 'NORMAL_HJ' };
    const api = { events: { connect: { on() {} }, globalTurnResult: { on() {}, off() {} } }, setHJMode: mode => { modes.push(mode); return Promise.resolve(); },
        subscribeGlobal: () => Promise.resolve({ unsubscribe: () => Promise.resolve() }) };
    new Function('require', 'module', 'exports', code)(name => name === './Api' ? api : name === './Types' ? { HotwordListenMode, HJMode, TurnResultType: {} }
        : { Event: function () { this.emit = this.removeAllListeners = () => {}; } }, { exports: loaded }, loaded);
    loaded.init({ createChild: () => ({ warn() {}, info() {} }) });
    return { modes, M: HotwordListenMode, set: (mode, rules) => { const token = loaded.generateToken(mode, rules); return token.activated.then(() => token); } };
}
const last = list => list[list.length - 1];

let h = hotword(), privacy;
h.set(h.M.Disabled).then(token => { privacy = token; return h.set(h.M.HJ_Only); })         // an outage starts local mode
    .then(() => { assert.strictEqual(last(h.modes), 'IGNORE_HJ', 'local mode does not end privacy'); return h.set(h.M.Custom_NLU_Added, ['radio']); })
    .then(() => { assert.strictEqual(last(h.modes), 'IGNORE_HJ', 'nor does the radio'); return privacy.release(); })
    .then(() => {
        assert.strictEqual(last(h.modes), 'ONLY_HJ', 'local mode stays local after privacy, never NORMAL_HJ');
        h = hotword(); return h.set(h.M.Disabled);
    }).then(token => token.release()).then(() => {
        assert.strictEqual(last(h.modes), 'NORMAL_HJ', '5x1 mode listens again');

        const settings = be('skills/settings/index.js'), from = settings.indexOf('class PrivacyController {');
        const seen = [], AttentionMode = { OFF: 'OFF', ENGAGED: 'ENGAGED' };
        const jibo = { expression: { AttentionMode, setAttentionMode: mode => seen.push(mode), pushAttentionMode: mode => seen.push(mode) } };
        const Controller = new Function('jibo', 'PRIVACY_MIN_BRIGHTNESS', settings.slice(from, settings.indexOf('\n}\n', from) + 3) + 'return PrivacyController;')(jibo, 0.2);
        const controller = new Controller({ createChild: () => ({}) });
        jibo.expression.setAttentionMode('ENGAGED'); controller.enabled = true;
        jibo.expression.setAttentionMode('ENGAGED'); jibo.expression.pushAttentionMode('ENGAGED'); controller.enabled = false;
        jibo.expression.setAttentionMode('ENGAGED');
        assert.deepStrictEqual(seen, ['ENGAGED', 'OFF', 'OFF', 'ENGAGED']);

        const action = be('node_modules/jibo-action-system/lib/jibo-action-system.js');
        const body = action.slice(action.indexOf('    checkInhibitors() {'), action.indexOf('    sendTrigger(proactiveRequest) {'));
        const check = new Function('return ({' + body + '}).checkInhibitors;')(), yes = { evaluate: () => true };
        const detector = enabled => ({ parent: { jibo: { privacyController: { enabled } } }, signalHJStatus: yes, signalJiboStatus: yes, signalSkillStatus: yes,
            signalNoMatchStatus: yes, signalRateLimiterStatus: yes, checkEnvironmentInhibitors: () => true });
        assert.strictEqual(check.call(detector(false)), true);
        assert.strictEqual(check.call(detector(true)), false, 'no arrival is sent to the server');
        console.log('privacy mode: hotword, attention and arrivals passed');
    }).catch(err => { console.error(err); process.exit(1); });
