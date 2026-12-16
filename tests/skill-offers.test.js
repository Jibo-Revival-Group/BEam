'use strict';
// Custom skills' proactive offers: manifest "proactive" lines checked at install (plain text only, with an owner switch
// added to the skill's Settings), chosen only right after a greeting, once a day per line and person, one offer per
// person every 4 hours, never when the owner turned them off, and yes opens the skill (@be/surprises-custom).
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');
const lib = path.resolve(__dirname, '../@be/be/beacon/lib'), paths = require(lib + '/paths');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-offers-'));
paths.dataDir = () => { const dir = path.join(temporary, 'beacon'); paths.ensureDir(dir); return dir; };
const offers = require(lib + '/skill-offers'), packages = require(lib + '/theme-package'), settings = require(lib + '/skill-settings');

// --- manifest check
const manifestOf = extra => packages.manifest(Buffer.from(JSON.stringify(Object.assign({ name: 'Wordle', version: '1.0.0', type: 'skill' }, extra))));
const wordle = manifestOf({ settings: [{ id: 'hard', type: 'boolean', label: 'Hard mode' }],
    proactive: [{ say: 'Hey! Want to play your daily Wordle?', hours: [8, 21], entities: { mode: 'daily' } }, { say: 'Zane, ready for Wordle?', person: 'Zane' }] });
assert.deepStrictEqual(wordle.proactive[0], { say: 'Hey! Want to play your daily Wordle?', hours: [8, 21], entities: { mode: 'daily' } });
assert.deepStrictEqual(wordle.settings.map(s => s.id), ['hard', offers.SETTING], 'the owner switch is added after the skill\'s own settings');
assert.strictEqual(manifestOf({ proactive: [{ say: 'Wordle time?' }] }).settings.length, 1, 'a skill without settings gets just the switch');
assert.strictEqual(manifestOf({}).proactive, undefined);
[[], [{}], [{ say: '<break time="5s"/>hi' }], [{ say: 'Hi ${name}' }], [{ say: 'Hi & bye' }], [{ say: 'x'.repeat(101) }],
    [{ say: 'a' }, { say: 'b' }, { say: 'c' }, { say: 'd' }], [{ say: 'Hi', hours: [9] }], [{ say: 'Hi', hours: [9, 9] }], [{ say: 'Hi', hours: [9, 25] }],
    [{ say: 'Hi', person: '' }], [{ say: 'Hi', entities: { a: 1 } }], [{ say: 'Hi', entities: ['a'] }], 'Hi']
    .forEach(bad => assert.throws(() => manifestOf({ proactive: bad }), /proactive/, JSON.stringify(bad)));
assert.throws(() => manifestOf({ settings: [{ id: offers.SETTING, type: 'boolean', label: 'X' }], proactive: [{ say: 'Hi' }] }), /reserved/);

// --- choice rules
const item = (name, manifest, extra) => Object.assign({ packageName: '@be/' + name, manifest: manifest, compatibility: { status: 'compatible' } }, extra);
const skills = [item('wordle', wordle)];
const at = (d, h, m) => new Date(2026, 11, d, h, m || 0);
const ctx = (now, extra) => Object.assign({ lastSkill: '@be/greetings', personId: 'zane-id', personName: 'Zane', now: now }, extra);
let state = {};
const pickNow = (now, extra) => offers.choose(skills, state, ctx(now, extra));
const take = (now, extra) => { const p = pickNow(now, extra); assert(p, 'an offer'); offers.mark(state, p, now.getTime()); return p; };

assert.strictEqual(pickNow(at(16, 9), { lastSkill: '@be/clock' }), null, 'only right after a greeting');
assert.strictEqual(pickNow(at(16, 9), { lastSkill: undefined }), null);
let p = take(at(16, 9));
assert.strictEqual(p.skill, '@be/wordle'); assert.strictEqual(p.offer.say, 'Hey! Want to play your daily Wordle?');
assert.strictEqual(pickNow(at(16, 12, 59)), null, 'one skill offer per person every 4 hours');
p = take(at(16, 13, 1));
assert.strictEqual(p.offer.say, 'Zane, ready for Wordle?', 'the other line, since the first was asked today');
assert.strictEqual(pickNow(at(16, 20)), null, 'each line at most once a day per person');
assert(pickNow(at(16, 20), { personId: 'kid-id', personName: 'Ada' }), 'someone else still gets an offer');
assert.strictEqual(pickNow(at(16, 20), { personId: 'kid-id', personName: 'Ada' }).offer.say, 'Hey! Want to play your daily Wordle?', 'the Zane-only line is not for Ada');
assert.strictEqual(pickNow(at(17, 7), { personId: 'kid-id', personName: 'Ada' }), null, 'hours [8, 21): not at 7:00');
assert.strictEqual(pickNow(at(17, 21), { personId: 'kid-id', personName: 'Ada' }), null, 'not at 21:00');
assert.strictEqual(pickNow(at(17, 8)).offer.say, 'Hey! Want to play your daily Wordle?', 'next day, oldest line first');
state = {};
assert.strictEqual(pickNow(at(17, 23), { personId: null, personName: '' }), null, 'unknown person: no Zane line, outside hours');
const night = manifestOf({ proactive: [{ say: 'Late Wordle?', hours: [21, 2] }] });
assert(offers.choose([item('late', night)], {}, ctx(at(17, 1))), 'a window can wrap past midnight');
assert.strictEqual(offers.choose([item('late', night)], {}, ctx(at(17, 3))), null);

// Skills take turns: the longest-unasked line wins.
const two = [item('wordle', wordle), item('trivia', manifestOf({ proactive: [{ say: 'Trivia time?' }] }))];
state = { offered: { '@be/wordle#0@zane-id': at(15, 9).getTime() } };
assert.strictEqual(offers.choose(two, state, ctx(at(16, 9))).skill, '@be/wordle', 'a never-asked line beats one asked yesterday');
state = { offered: { '@be/wordle#0@zane-id': at(15, 9).getTime(), '@be/wordle#1@zane-id': at(15, 10).getTime() } };
assert.strictEqual(offers.choose(two, state, ctx(at(16, 9))).skill, '@be/trivia');

// Off switches: incompatible skill, the skill's own Settings switch, a skill's quietUntil, the owner's global switch.
state = {};
assert.strictEqual(offers.choose([item('wordle', wordle, { compatibility: { status: 'incompatible' } })], state, ctx(at(16, 9))), null);
settings.save(skills[0], { [offers.SETTING]: false });
assert.strictEqual(pickNow(at(16, 9)), null, 'owner turned this skill\'s suggestions off');
settings.save(skills[0], { [offers.SETTING]: true });
fs.writeFileSync(path.join(settings.folder(skills[0]), 'proactive.json'), JSON.stringify({ quietUntil: at(17, 0).getTime() }));
assert.strictEqual(pickNow(at(16, 9)), null, 'the skill hushed itself until midnight');
assert(pickNow(at(17, 9)), 'and is back the next day');
assert.strictEqual(offers.enabled(), true, 'on by default');
assert.deepStrictEqual(offers.setEnabled(false), { enabled: false });
assert.strictEqual(pickNow(at(17, 9)), null, 'global switch off');
assert.throws(() => offers.setEnabled('no'), e => e.status === 400);
offers.setEnabled(true);
fs.unlinkSync(path.join(settings.folder(skills[0]), 'proactive.json'));

// --- @be/surprises-custom: bids only with an offer; says the line; yes opens the skill, no does nothing.
const node = { data: null, saves: 0, save() { this.saves++; return Promise.resolve(); } };
const IN_PROGRESS = 'IN_PROGRESS', SUCCEEDED = 'SUCCEEDED';
const mims = [], ticks = [];
const jibo = {
    kb: { createModel: m => { assert.strictEqual(m, '/surprises-custom'); return { loadRoot: () => Promise.resolve(node) }; },
        loop: { getSpokenNameById: (id, cb) => cb(null, id === 'zane-id' ? 'Zane' : null) } },
    lps: { identity: { getActiveSpeaker: () => ({ idInfo: { id: 'zane-id' } }) } },
    bt: { Status: { IN_PROGRESS, SUCCEEDED }, behaviors: { Mim: class {
        constructor(options) { this.options = options; this.status = IN_PROGRESS; mims.push(this); }
        start() {} update() { return this.status; } stop() { this.stopped = true; }
        answer(intent) { this.options.onSuccess({ asrResults: { intent } }); this.status = SUCCEEDED; }
    } } },
    timer: { on: (e, f) => ticks.push(f), removeListener: (e, f) => ticks.splice(ticks.indexOf(f), 1) }
};
class SurpriseElement { constructor(o) { this.assetPack = o && o.assetPack; this.log = { info() {}, warn() {}, error() {} }; }
    exit() { this.exited = true; } redirect(name, options) { this.redirected = [name, options]; } }
const load = Module._load;
Module._load = function (name) {
    if (name === 'jibo') { return jibo; }
    if (name === '@be/surprises') { return { SurpriseElement }; }
    return load.apply(this, arguments);
};
const custom = require(lib + '/custom-skills');
custom.inventory = () => ({ skills: [item('wordle', manifestOf({ proactive: [{ say: 'Hey! Want to play your daily Wordle?', entities: { mode: 'daily' } }] }))] });
const Skill = require('../@be/be/skills/surprises-custom');
const skill = new Skill({ assetPack: '@be/surprises-custom' });
assert.strictEqual(skill.getCategoryPriority(), 1, 'below every stock offer (WOTD 5, report and date fact 10)');
const settle = () => new Promise(resolve => setImmediate(resolve));
function offer(answer) {
    skill.exited = false; skill.redirected = null;
    return skill.getContextualPriority({ lastSkill: '@be/greetings' }).then(bid => {
        assert.strictEqual(bid, 1);
        skill.open();
        return settle();
    }).then(() => {
        const mim = mims[mims.length - 1];
        assert.deepStrictEqual(mim.options.mimConfig.prompts.map(x => x.prompt), ['Hey! Want to play your daily Wordle?']);
        assert.strictEqual(mim.options.mimConfig.gui.data.title, 'Hey! Want to play your daily Wordle?');
        assert.strictEqual(mim.options.mimConfig.rule_name, 'shared/yes_no', 'the stock yes/no listen');
        ticks[0](); assert(!skill.exited && !skill.redirected, 'still asking');
        mim.answer(answer); ticks[0]();
        assert.strictEqual(ticks.length, 0); assert(mim.stopped);
    });
}
Promise.resolve()
    .then(() => skill.getContextualPriority({ lastSkill: '@be/clock' })).then(bid => assert.strictEqual(bid, 0, 'not after other skills'))
    .then(() => { global.beAirplay = { state: { playing: true } }; return skill.getContextualPriority({ lastSkill: '@be/greetings' }); })
    .then(bid => { assert.strictEqual(bid, 0, 'not over AirPlay'); delete global.beAirplay; })
    .then(() => offer('no')).then(() => {
        assert.strictEqual(skill.exited, true); assert.strictEqual(skill.redirected, null, 'no opens nothing');
        assert.strictEqual(node.saves, 1, 'asked = counted');
        return skill.getContextualPriority({ lastSkill: '@be/greetings' });
    }).then(bid => {
        assert.strictEqual(bid, 0, 'asked today already');
        node.data = {};
        return offer('yes');
    }).then(() => {
        assert.deepStrictEqual(skill.redirected, ['@be/wordle', { asr: { text: '' }, nlu: { intent: 'proactive', entities: { mode: 'daily' } },
            match: { skillID: '@be/wordle', onRobot: true, skipSurprises: true } }], 'yes opens the skill with the line\'s entities');
        assert(!skill.exited);
        // Registered with the other surprise categories so @be/surprises asks it.
        const be = path.join(__dirname, '../@be/be');
        assert(require(path.join(be, 'package.json')).jibo.lazySkills.indexOf('@be/surprises-custom') !== -1);
        assert(/EOS_BOOTSTRAP = \[[^\]]*'@be\/surprises-custom'/.test(fs.readFileSync(path.join(be, 'skill-registry.js'), 'utf8')));
        fs.rmSync(temporary, { recursive: true, force: true });
        console.log('skill offers ok');
    }).catch(err => { console.error(err); process.exit(1); });
