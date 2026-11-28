'use strict';
// A member whose photo file is already gone (ENOENT) can still get a new photo, lose the photo or be removed.
const assert = require('assert');
const Module = require('module');

function enoent () { const e = new Error('ENOENT: no such file or directory, unlink'); e.code = 'ENOENT'; return e; }
function member (id, removeErr) {
    const node = { id: id, data: { firstName: id, type: 'member', faceEnrolled: true }, assets: ['old.photo'], saved: 0, created: 0,
        getAssets: () => node.assets.map((f) => ({ filename: () => f })),
        removeAsset: (asset, cb) => { node.assets.splice(node.assets.indexOf(asset.filename()), 1); cb(removeErr); },
        createAsset: () => ({ save: (buf, cb) => { node.created++; node.assets.push('new.photo'); cb(); } }),
        save: (cb) => { node.saved++; cb(); } };
    return node;
}
const nodes = { wife: member('wife', enoent()), gone: member('gone', enoent()), cleared: member('cleared', enoent()),
    locked: member('locked', Object.assign(new Error('EACCES'), { code: 'EACCES' })) };
const fakeJibo = { kb: { onInit: () => Promise.resolve(), loop: {
    getUserNodeById: (id, cb) => cb(null, nodes[id] || null),
    loadRoot: (cb) => cb(null, { data: { id: 'loop' }, removeEdges: () => {}, save: (cb2) => cb2() }),
    loadLoop: (cb) => cb(null, Object.keys(nodes).map((k) => nodes[k]))
} } };
const load = Module._load;
Module._load = function (request) { return request === 'jibo' ? fakeJibo : load.apply(this, arguments); };
const people = require('../@be/be/beacon/lib/people');
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

people.setPhoto('wife', jpeg).then(() => {
    assert.deepStrictEqual(nodes.wife.assets, ['new.photo'], 'the stale record is gone and the new photo is saved');
    assert.strictEqual(nodes.wife.data.faceEnrolled, true, 'face/voice data is untouched');
    return people.clearPhoto('cleared');
}).then(() => {
    assert.deepStrictEqual(nodes.cleared.assets, []);
    assert.ok(nodes.cleared.saved > 0);
    return people.removeMember('gone');
}).then(() => {
    assert.strictEqual(nodes.gone.data.status, 'removed');
    return people.setPhoto('locked', jpeg).then(() => assert.fail('other errors must still fail'), (err) => assert.strictEqual(err.code, 'EACCES'));
}).then(() => console.log('PASS People photo/remove survive a missing photo file'))
  .catch((err) => { console.error(err); process.exit(1); });
