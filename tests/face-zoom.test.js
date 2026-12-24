'use strict';
// Regular-camera face ID second opinion (@be/be/lib/face-zoom.js) and its DataConverter hook (jibo-service-clients).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const faceZoom = require('../@be/be/lib/face-zoom');

const nm = path.join(__dirname, '../@be/be/node_modules');
const bundle = fs.readFileSync(path.join(nm, 'jibo-service-clients/lib/jibo-service-clients.js'), 'utf8');
const start = bundle.indexOf('exports.EXTRA_LPS_PROPERTIES');
const src = bundle.slice(bundle.lastIndexOf('[function(require,module,exports){', start) + 34, bundle.indexOf('exports.DataConverter = DataConverter;', start) + 38);
const mod = { exports: {} };
new Function('require', 'module', 'exports', src)((n) => require(path.join(nm, n)), mod, mod.exports);
const quiet = { info() {}, warn() {}, debug() {}, createChild() { return quiet; } };

const ZANE = 'baedb604', ZOE = 'd5c56f88';
let clock = 1000;
// scores[i]: the identity service's hypotheses for face i in the regular photo (it finds the faces itself).
function deps(scores, extra) {
    const calls = { photo: 0, recognize: [] };
    return { calls, d: Object.assign({
        photo: () => { calls.photo++; return Promise.resolve(Buffer.from('jpeg')); },
        recognize: (jpeg, detection) => {
            calls.recognize.push(detection);
            if (!detection.kind) { return Promise.resolve(scores.length === 1 ? { hypotheses: scores[0] } : { detections: scores.map((s, i) => ({ face: i })) }); }
            return Promise.resolve({ hypotheses: scores[detection.face] });
        },
        isPrivate: () => false,
        now: () => clock
    }, extra) };
}
const h = (name, confidence) => ({ name, kind: 'face', confidence });

const steps = [
    // Confident, unused name: named, from one look at the whole photo.
    () => { const t = deps([[h(ZOE, 0.5), h(ZANE, 0.71)]]);
        return faceZoom(t.d)([]).then((r) => { assert.deepStrictEqual(r, { name: ZANE, confidence: 0.71 }); assert.deepStrictEqual(t.calls.recognize, [faceZoom.WHOLE_PHOTO]); }); },
    // The 0.58 bar is not lowered.
    () => faceZoom(deps([[h(ZANE, 0.58)]]).d)([]).then((r) => assert.strictEqual(r, null)),
    // Someone in view already has that name: that face is them, not the unnamed person.
    () => faceZoom(deps([[h(ZANE, 0.9)]]).d)([ZANE]).then((r) => assert.strictEqual(r, null)),
    // Two faces: the named person's face is skipped, the other one names the unnamed person.
    () => { const t = deps([[h(ZANE, 0.9)], [h(ZOE, 0.75)]]);
        return faceZoom(t.d)([ZANE]).then((r) => { assert.deepStrictEqual(r, { name: ZOE, confidence: 0.75 }); assert.deepStrictEqual(t.calls.recognize.slice(1), [{ face: 0, kind: 'face' }, { face: 1, kind: 'face' }]); }); },
    // Two new names at once: ambiguous, no name.
    () => faceZoom(deps([[h(ZANE, 0.9)], [h(ZOE, 0.75)]]).d)([]).then((r) => assert.strictEqual(r, null)),
    // Privacy mode: no photo at all.
    () => { const t = deps([[h(ZANE, 0.9)]], { isPrivate: () => true });
        return faceZoom(t.d)([]).then((r) => { assert.strictEqual(r, null); assert.strictEqual(t.calls.photo, 0); }); },
    // Errors give no name; misses back off (6 s, 12 s, ...), and a quiet spell starts fresh.
    () => { const t = deps([], { recognize: () => Promise.reject(new Error('boom')) });
        const look = faceZoom(t.d);
        return look([]).then((r) => { assert.strictEqual(r, null); clock += 3000; return look([]); })
            .then(() => { assert.strictEqual(t.calls.photo, 1, 'waits after a miss'); clock += 3001; return look([]); })
            .then(() => { assert.strictEqual(t.calls.photo, 2); clock += 6000; return look([]); })
            .then(() => { assert.strictEqual(t.calls.photo, 2, 'second miss waits longer'); clock += 6001; return look([]); })
            .then(() => { assert.strictEqual(t.calls.photo, 3); clock += 60000; return look([]); })
            .then(() => assert.strictEqual(t.calls.photo, 4, 'fresh start after nobody unnamed was in view')); },
    // DataConverter: one unnamed visible person gets the answer as a carried name on the next update (idAcquired).
    () => { const events = {}; const fired = [];
        for (const n of ['idAcquired', 'idLost', 'visibleFaceStarted', 'visibleFaceStopped', 'hjEvent']) { events[n] = { emit: (p) => fired.push([n, p && p.name]) }; }
        const dc = new mod.exports.DataConverter(events); dc.init(quiet);
        const asked = [];
        dc.secondOpinion = (names) => { asked.push(names); return Promise.resolve({ name: ZANE, confidence: 0.7 }); };
        const p = (id, name) => ({ id, description: 'person', in_fov: true, position: { x: Math.cos(id), y: Math.sin(id), z: 0 },   // 1 rad apart: no carry-over between them
            id_summary: { name, kind: name === 'NOT_TRAINED' ? '' : 'face' }, identity_inputs: name === 'NOT_TRAINED' ? [] : [{ hypotheses: [h(name, 0.7)] }] });
        dc.extractEntities([p(5, 'NOT_TRAINED'), p(6, ZOE)]);
        assert.deepStrictEqual(asked, [[ZOE]]);
        return Promise.resolve().then(() => {
            dc.extractEntities([p(5, 'NOT_TRAINED'), p(6, ZOE)]);
            assert.strictEqual(dc.entities.get(5).id_summary.name, ZANE);
            assert.ok(fired.some((f) => f[0] === 'idAcquired' && f[1] === ZANE));
            dc.extractEntities([p(5, 'NOT_TRAINED'), p(6, 'NOT_TRAINED'), p(7, 'NOT_TRAINED')]);
            assert.strictEqual(asked.length, 1, 'not asked while two people are unnamed');
        }); }
];
steps.reduce((chain, step) => chain.then(step), Promise.resolve())
    .then(() => console.log('Face zoom tests passed'), (e) => { console.error(e); process.exit(1); });
