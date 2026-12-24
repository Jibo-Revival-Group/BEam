'use strict';
// Local mode's language engine (offline-mode/nlu, translated from BEefy) against what a real BEefy answered: the same intent,
// skill, entities and line. fixtures/local-mode-nlu.json: [text, local time, intent, skill, entities, line], recorded with
// tools/offline-mode/record-cloud.py from sentences on and off the recognizer's list, and with an invented household.
const assert = require('assert'), path = require('path');
const nlu = require(path.join(__dirname, '..', '@be', 'be', 'offline-mode', 'nlu')), fixture = require('./fixtures/local-mode-nlu.json');
const pick = nlu.choose;
nlu.choose = items => items[0];   // the recorder's BEefy takes the first line of every list
const check = (x, context) => {
    const r = nlu.answer(x[0], context), match = r.listen.match || {};
    const jcp = match.onRobot === false && r.action ? r.action.action.config.jcp : null, line = jcp && (jcp.children || [jcp])[0].config.play.esml;
    assert.deepStrictEqual([r.listen.nlu.intent, match.skillID || null, r.listen.nlu.entities, line], x.slice(2), x[0]);
};
fixture.onList.concat(fixture.offList).forEach(x => check(x, { runtime: { location: { iso: x[1] } } }));
fixture.household.forEach(x => check(x, { runtime: fixture.context }));
// The random pick: every item comes, never the same twice in a row, the heavy one most.
nlu.choose = pick;
let before = null;
const count = { a: 0, b: 0, c: 0 };
for (let i = 0; i < 600; i++) { const x = pick(['a', 'b', 'c'], y => y === 'a' ? 10 : 1); assert.notStrictEqual(x, before); count[before = x]++; }
assert(count.a > count.b && count.a > count.c && count.b && count.c, JSON.stringify(count));
// The answer to Jibo's own greeting is the greeting's, by the rule that heard it; a robot command stays the robot's.
[['proactive_general_statement', 'hi', 'returned'], ['proactive_general_question', 'not great', 'bad'], ['proactive_morning_question', 'hi', 'returned'], ['greetings_hello', 'hi', 'hello']].forEach(c => {
    const rule = 'greetings/' + c[0], r = require('../@be/be/offline-mode/nlu').followUp(c[1], [rule, 'globals/gui_nav', 'globals/mim_repeat'], {});
    require('assert').deepStrictEqual([r.nlu.intent, r.nlu.rules, r.match.rule, r.match.skillID], [c[2], [rule], rule, null]);
});
require('assert').deepStrictEqual(require('../@be/be/offline-mode/nlu').followUp('stop', ['greetings/proactive_general_question'], {}).nlu.rules, ['globals/global_commands_launch']);
console.log('local-mode-nlu: ok (' + (fixture.onList.length + fixture.offList.length + fixture.household.length) + ' replies like BEefy\'s)');
