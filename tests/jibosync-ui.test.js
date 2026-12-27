'use strict';
// JiboSync on BEacon's page: what the status answer turns into in words. All names are made up.
// Node 6: /root/node6/node-v6.17.1-linux-x64/bin/node tests/jibosync-ui.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const app = fs.readFileSync(path.join(__dirname, '../@be/be/beacon/public/app.js'), 'utf8');
const code = app.slice(app.indexOf('    function jiboSyncView ('), app.indexOf('    function jiboSyncRow ('));
const ui = new Function(code + '\nreturn { view: jiboSyncView, ago: jiboSyncAgo };')();

const V = { os: 'Release-13.1.0', services: '13.1.0', beam: '3.10.0' };
const robot = (id, status, more) => Object.assign({ robotId: id, address: '10.0.0.2', status: status }, more);
const status = (robots, more) => Object.assign({ inCluster: true, syncing: false, robotId: 'Maple-Kite-Lemon-Drum', versions: V, last: { robots: robots, errors: [], imported: 0, removed: 0 } }, more);
const other = beam => robot('B-C', 'different version', { versions: { os: V.os, services: V.services, beam: beam } });
const title = data => ui.view(data).title;

let v = ui.view(status([robot('Cedar-Moon', 'synced'), robot('Far-Away', 'not in cluster')]));
assert.strictEqual(v.title, 'All up to date');
assert.deepStrictEqual(v.group.map(r => [r.name, !!r.self, r.pill]), [['Maple Kite Lemon Drum', true, 'Up to date'], ['Cedar Moon', false, 'Up to date']]);
assert.deepStrictEqual(v.nearby.map(r => [r.id, r.name]), [['Far-Away', 'Far Away']], 'the button still sends the real id');

// Whoever has the older version is the one to update; 3.9 is older than 3.10.
v = ui.view(status([robot('A', 'synced'), other('3.9.9')]));
assert.deepStrictEqual([v.title, v.group[0].pill, v.group[2].pill], ['One Jibo needs an update', 'Up to date', 'Needs an update']);
v = ui.view(status([other('3.11.0')]));
assert.deepStrictEqual([v.title, v.group[0].pill, v.group[1].pill], ['This Jibo needs an update', 'Needs an update', 'Newer version']);
v = ui.view(status([robot('B', 'different version', { versions: { os: null, services: V.services, beam: V.beam } })]));
assert.deepStrictEqual([v.title, v.group[1].pill], ['Your group needs attention', 'Different version'], 'an unreadable version blames nobody');
assert.strictEqual(ui.view(status([robot('B', 'different version')])).group[1].pill, 'Different version');

assert.strictEqual(title(status([robot('A', 'unreachable')])), 'One Jibo can’t be reached');
assert.strictEqual(title(status([robot('A', 'unreachable'), other('3.9.9')])), 'Your group needs attention');
assert.strictEqual(title(status([])), 'No other Jibo answered', 'an empty group is never "up to date"');
assert.strictEqual(title(status([], { syncing: true })), 'Syncing…');
assert.strictEqual(title(status([], { last: null })), 'Ready to sync');

v = ui.view(status([robot('A', 'synced')], { last: { robots: [robot('A', 'synced')], errors: ['face: ECONNRESET'], imported: 1, removed: 0, settings: 2 } }));
assert.strictEqual(v.title, 'Some things weren’t shared');
assert(!v.group.some(r => r.pill === 'Up to date'));
assert(v.facts.indexOf('Problem: face: ECONNRESET') >= 0 && v.facts.indexOf('Last sync: 1 person updated, 2 report settings updated') >= 0);
assert(v.text.indexOf('ECONNRESET') < 0, 'raw errors stay in Details');

const out = { inCluster: false };
assert.strictEqual(title(status([], Object.assign({ last: null }, out))), 'Not in a group');
assert.strictEqual(title(status([], out)), 'No other Jibos found');
v = ui.view(status([robot('A', 'synced')], out));
assert.deepStrictEqual([v.title, v.group.length, v.nearby.length], ['Found 1 Jibo', 0, 1], 'after Leave the old group is only nearby');

const now = 1e12;
assert.deepStrictEqual([-5000, 59e3, 60e3, 7200e3, 172800e3].map(ms => ui.ago(now - ms, now)), ['just now', 'just now', '1 minute ago', '2 hours ago', '2 days ago']);
console.log('JiboSync page words passed');
