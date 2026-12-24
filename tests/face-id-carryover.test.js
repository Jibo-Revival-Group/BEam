'use strict';
// A face LPS had named keeps its name when LPS replaces its entity after a small head move (DataConverter in
// jibo-service-clients). Runs the bundled DataConverter module with the real jibo-common-types.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const nm = path.join(__dirname, '../@be/be/node_modules');
const bundle = fs.readFileSync(path.join(nm, 'jibo-service-clients/lib/jibo-service-clients.js'), 'utf8');
const start = bundle.indexOf('exports.EXTRA_LPS_PROPERTIES');
const src = bundle.slice(bundle.lastIndexOf('[function(require,module,exports){', start) + 34, bundle.indexOf('exports.DataConverter = DataConverter;', start) + 38);
const mod = { exports: {} };
new Function('require', 'module', 'exports', src)((n) => require(path.join(nm, n)), mod, mod.exports);
const DataConverter = mod.exports.DataConverter;

const quiet = { info() {}, warn() {}, debug() {}, createChild() { return quiet; } };
function converter () {
    const events = {};
    const fired = [];
    for (const n of ['idAcquired', 'idLost', 'visibleFaceStarted', 'visibleFaceStopped', 'hjEvent']) events[n] = { emit: (p) => fired.push([n, p && p.name]) };
    const dc = new DataConverter(events);
    dc.init(quiet);
    dc.MS_IDENTITY_DECAY = 20;
    return { dc, fired };
}
function person (id, name, pos, inFov) {
    const named = name !== 'NOT_TRAINED' && name !== 'UNKNOWN';
    return {
        id, description: 'person', in_fov: inFov !== false, position: pos,
        id_summary: { name, kind: named ? 'face' : '' },
        identity_inputs: named ? [{ hypotheses: [{ name, kind: 'face', confidence: 0.7 }] }] : []
    };
}
const names = (dc) => Array.from(dc.people.values()).map((e) => e.id + ':' + e.id_summary.name);
const here = { x: 1, y: 0.1, z: 0.3 };
const nearby = { x: 1, y: 0.2, z: 0.3 };          // ~0.1 rad away: a small head move
const across = { x: 0.2, y: 1, z: 0.3 };          // ~1.3 rad away: somewhere else in the room

// 1. Zane's entity 72 is replaced by a new unnamed entity 78 beside it: 78 keeps Zane, no idLost.
let { dc, fired } = converter();
dc.extractEntities([person(72, 'zane', here)]);
dc.extractEntities([person(72, 'zane', here, false), person(78, 'NOT_TRAINED', nearby)]);
assert.deepStrictEqual(names(dc), ['72:zane', '78:zane']);
dc.extractEntities([person(78, 'NOT_TRAINED', nearby)]);          // 72 deleted while 78 still carries the name
dc.extractEntities([person(78, 'NOT_TRAINED', nearby)]);
assert.deepStrictEqual(names(dc), ['78:zane']);
setTimeout(() => {
    assert.deepStrictEqual(fired.filter((f) => f[0] === 'idLost'), [], 'no idLost while 78 carries the name');
    assert.strictEqual(fired.filter((f) => f[0] === 'idAcquired').length, 1, 'one idAcquired, no re-greeting');

    // 2. LPS names the carried entity someone else: that confident answer wins.
    dc.extractEntities([person(78, 'zoe', nearby)]);
    assert.deepStrictEqual(names(dc), ['78:zoe']);
    dc.extractEntities([person(78, 'NOT_TRAINED', nearby)]);
    assert.deepStrictEqual(names(dc), ['78:NOT_TRAINED'], 'an overruled carry does not come back');

    // 3. Too far away, or too late: a new unnamed entity stays unnamed.
    ({ dc } = converter());
    dc.extractEntities([person(1, 'zane', here)]);
    dc.extractEntities([person(2, 'NOT_TRAINED', across)]);
    assert.deepStrictEqual(names(dc), ['2:NOT_TRAINED']);
    ({ dc } = converter());
    dc.extractEntities([person(1, 'zane', here)]);
    dc._lastNamedFace.at -= mod.exports.CARRY_ID_MS + 1;
    dc.extractEntities([person(2, 'NOT_TRAINED', nearby)]);
    assert.deepStrictEqual(names(dc), ['2:NOT_TRAINED']);

    // 4. Only one new entity inherits a name.
    ({ dc } = converter());
    dc.extractEntities([person(1, 'zane', here)]);
    dc.extractEntities([person(2, 'NOT_TRAINED', nearby), person(3, 'NOT_TRAINED', nearby)]);
    assert.deepStrictEqual(names(dc), ['2:zane', '3:NOT_TRAINED']);
    console.log('Face ID carry-over tests passed');
}, 60);
