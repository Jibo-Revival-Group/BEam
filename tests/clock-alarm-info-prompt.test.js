'use strict';
// "What alarms do I have?": every AlarmTimer_Info prompt must render. Alarm lines use
// ${promptTime.prefixOnAt()}, which threw when promptTime was passed as a plain string, so Jibo said nothing.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const clockDir = path.join(__dirname, '../@be/be/skills/clock');

// The query flow is browserify module 26 of the clock bundle; run it on its own.
const bundle = fs.readFileSync(path.join(clockDir, 'index.js'), 'utf8');
const start = bundle.indexOf('26:[function(require,module,exports){');
const end = bundle.indexOf('\n},{', start);
assert(start > 0 && end > start, 'alarmTimerQuery flow found in the bundle');
const mod = { exports: {} };
vm.runInThisContext('(function(require,module,exports){' + bundle.slice(start + 38, end) + '\n})')(require, mod, mod.exports);

const prompts = JSON.parse(fs.readFileSync(path.join(clockDir, 'mims/AlarmTimer_Info.mim'), 'utf8')).prompts;
function render(alarmTimer) {
    const node = mod.exports({ alarmTimer })['2d757df8-2544-4a53-be9b-69a8f2eb1325']();
    const data = node.options.getPromptData();
    // Same evaluation as jibo's Mim.getPromptText.
    return prompts.filter(p => vm.runInNewContext(p.condition, { domain: data.domain }))
        .map(p => vm.runInContext('`' + p.prompt + '`', vm.createContext(Object.assign({}, data))));
}

const oneTime = { toString: (o) => (o && o.prefixOnAt ? 'at ' : '') + '6:15 PM' + (o && o.weeHoursAreTonight ? '' : '?'),
    prefixOnAt(o) { return this.toString(Object.assign({ prefixOnAt: true }, o)); } };
assert.deepStrictEqual(render({ _domain: 'alarm', promptTime: oneTime }),
    ["It'll go off at 6:15 PM.", "It's set to go off at 6:15 PM.", 'Still set for 6:15 PM.']);
const repeating = { toString: () => '7 AM every weekday' };
assert.deepStrictEqual(render({ _domain: 'alarm', promptTime: repeating }),
    ["It'll go off at 7 AM every weekday.", "It's set to go off at 7 AM every weekday.", 'Still set for 7 AM every weekday.']);
assert.deepStrictEqual(render({ _domain: 'timer', promptTime: '2 minutes ' }),
    ["It'll go off in 2 minutes .", '2 minutes  left.', "It'll be done in 2 minutes ."]);
console.log('PASS clock alarm info prompts render');
