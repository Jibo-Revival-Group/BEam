'use strict';
// Do Not Disturb (shortcut shade): the setting persists, and while it is on only unsolicited launches are silenced.
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jibo-dnd-'));
function load() {
    const loaded = { exports: {} };
    new Function('require', 'module', 'exports', fs.readFileSync(path.join(__dirname, '../@be/be/beacon/lib/dnd.js'), 'utf8'))(
        name => name === './paths' ? { dataDir: () => directory, ensureDir() {} } : require(name), loaded, loaded.exports);
    return loaded.exports;
}
try {
    const dnd = load();
    const greeting = { nlu: { skill: '@be/greetings', intent: 'proactiveGreeting' } };
    const cloudOffer = { asr: { text: '' }, nlu: {}, match: { skillID: '@be/nimbus', isProactive: true } };
    const heyJibo = { asr: { text: 'tell me a joke' }, nlu: { intent: 'joke' }, match: { skillID: '@be/nimbus', onRobot: false } };
    const alarm = { nlu: { intent: 'finished', entities: { domain: 'alarm' } }, match: { skillID: '@be/clock' } };

    assert.strictEqual(dnd.get(), false, 'off until switched on');
    assert.strictEqual(dnd.silences(greeting), false, 'greetings run while off');
    dnd.set(true);
    assert.strictEqual(load().get(), true, 'on survives a restart');
    assert.strictEqual(dnd.silences(greeting), true, 'walk-up greeting silenced');
    assert.strictEqual(dnd.silences(cloudOffer), true, 'proactive cloud launch silenced');
    assert.strictEqual(dnd.silences(heyJibo), false, 'Hey Jibo answers still run');
    assert.strictEqual(dnd.silences(alarm), false, 'alarms and timers still ring');
    assert.strictEqual(dnd.silences(undefined), false);
    dnd.set(false);
    assert.strictEqual(load().get(), false);
    const on = { privacyController: { enabled: true } }, off = { privacyController: { enabled: false } };
    assert.strictEqual(dnd.silences(greeting, on), true, 'privacy mode silences the walk-up greeting');
    assert.strictEqual(dnd.silences(cloudOffer, on), true);
    assert.strictEqual(dnd.silences(alarm, on), false, 'alarms still ring in privacy mode');
    assert.strictEqual(dnd.silences(greeting, off), false);
    for (const value of [undefined, null, 'true', 1]) assert.throws(() => dnd.set(value), error => error.status === 400);
    fs.writeFileSync(path.join(directory, 'dnd.json'), 'invalid');
    assert.strictEqual(dnd.get(), false, 'a corrupt file reads as off');

    // Be gates every unsolicited path on it: Elements of Surprise after a skill, action-system and cloud launches.
    // (skill-registry replaces Be's own relaunch and action-system handlers at boot, so the launch gates live there.)
    const be = fs.readFileSync(path.join(__dirname, '../@be/be/lib/Be.js'), 'utf8');
    assert(/const skipEoS = [^\n]*\|\| require\('\.\.\/beacon\/lib\/dnd'\)\.quiet\(jibo\);/.test(be), 'no surprises while DND is on');
    const registry = fs.readFileSync(path.join(__dirname, '../@be/be/skill-registry.js'), 'utf8');
    assert(/skillRelaunch\.on\(\(data\) => {\s*if \(require\('\.\/beacon\/lib\/dnd'\)\.silences\(data, jibo\)\)/.test(registry), 'cloud launches checked');
    assert(/return new Promise\(\(resolve\) => {\s*if \(require\('\.\/beacon\/lib\/dnd'\)\.silences\(skillData, jibo\)\)/.test(registry), 'action-system switches checked');
    const shade = fs.readFileSync(path.join(__dirname, '../@be/be/skills/idle/shortcuts.js'), 'utf8');
    assert(/label: 'Do Not Disturb', go: \(\) => this\.toggleDnd\(\)/.test(shade), 'shade has the toggle');
    assert(fs.existsSync(path.join(__dirname, '../@be/be/skills/idle/res/dnd.png')), 'moon glyph ships');
    console.log('Do Not Disturb persistence, proactive-only silencing and Be/shade wiring passed');
} finally { fs.rmSync(directory, { recursive: true, force: true }); }
