'use strict';
// Removing someone in BEacon forgets their face: the identity service drops them (whichever identifier runs) and
// jibo-sync-helper (127.0.0.1:8494, faked here) drops the DeepID copy. Neither failing blocks the removal.
// Node 6: /root/node6/node-v6.17.1-linux-x64/bin/node tests/people-forget-face.test.js
const assert = require('assert');
const http = require('http');
const Module = require('module');

const calls = [];
function member (id) {
    return { id: id, data: { firstName: id, type: 'member' }, getAssets: () => [], save: (cb) => cb() };
}
const nodes = { gone: member('gone'), never: member('never') };
const fakeJibo = {
    kb: { onInit: () => Promise.resolve(), loop: {
        getUserNodeById: (id, cb) => cb(null, nodes[id] || null),
        loadRoot: (cb) => cb(null, { data: { id: 'loop' }, removeEdges: () => calls.push('edges'), save: (cb2) => cb2() }),
        loadLoop: (cb) => cb(null, Object.keys(nodes).map((k) => nodes[k]))
    } },
    ics: { removeIdentity: (data, cb) => { calls.push('identity remove ' + JSON.stringify(data)); cb(data.name === 'never' ? 'no such subject' : null); } }
};
const load = Module._load;
Module._load = function (request) { return request === 'jibo' ? fakeJibo : load.apply(this, arguments); };
const people = require('../@be/be/beacon/lib/people');

const helper = http.createServer((req, res) => { calls.push('helper ' + req.method + ' ' + req.url); res.end('{}'); });
helper.listen(8494, '127.0.0.1', () => {
    people.removeMember('gone').then(() => {
        assert.strictEqual(nodes.gone.data.status, 'removed');
        assert.deepStrictEqual(calls, ['edges', 'identity remove {"name":"gone","kind":"face"}', 'helper POST /face-gone?id=gone'],
            'face forgotten after the removal is saved');
        calls.length = 0;
        helper.close();
        // Never enrolled (the service says so) and no helper listening: still removed.
        return people.removeMember('never');
    }).then(() => {
        assert.strictEqual(nodes.never.data.status, 'removed');
        assert.deepStrictEqual(calls, ['edges', 'identity remove {"name":"never","kind":"face"}']);
        console.log('PASS People removal forgets the face');
    }).catch((err) => { console.error(err); process.exit(1); });
});
