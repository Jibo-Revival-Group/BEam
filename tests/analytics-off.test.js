'use strict';
// Jibo Inc.'s usage tracking (Segment) is off: an event works from the very start (one before the tracker was ready
// failed idle's first open at boot), and the library that sent it is gone.
const assert = require('assert'), fs = require('fs'), path = require('path');
const be = path.join(__dirname, '..', '@be', 'be');
const source = fs.readFileSync(path.join(be, 'skills', 'be-framework', 'lib', 'be-framework.js'), 'utf8');
const at = source.indexOf('class Analytics {'), end = source.indexOf('exports.default = Analytics;', at);
const log = { debug() {} };
const Analytics = new Function('jibo', 'conversion', 'EVENTS', source.slice(at, end) + 'return Analytics;')(
    { log: { createChild: () => log }, lps: { identity: { getActiveSpeaker: () => null } } }, { renameSkill: s => s }, {});
new Analytics().skillEvent('Skill Entry');
assert(!/analytics-node|new SegmentAnalytics/.test(source));
assert(!fs.existsSync(path.join(be, 'node_modules', '@jibo', 'analytics-node')));
console.log('analytics-off: ok');
