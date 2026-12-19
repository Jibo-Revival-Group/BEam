'use strict';
// BEacon People shows face/voice from the models on the robot (identity service + jetstream speakers), not only the
// node's enrolled flag, which SSM never set for people added after it booted. The flag is the fallback.
// Node 6: /root/node6/node-v6.17.1-linux-x64/bin/node tests/people-enrolled.test.js
const assert = require('assert');
const Module = require('module');

function member (id, enrolled) {
    return { id: id, data: { firstName: id, type: 'member', enrolled: enrolled }, getAssets: () => [] };
}
const loop = [member('new', { face: false, voice: false }), member('stale', { face: true, voice: true })];
let services = true;
const fakeJibo = {
    kb: { onInit: () => Promise.resolve(), loop: {
        loadRoot: (cb) => cb(null, { data: { id: 'loop' } }),
        loadLoop: (cb) => cb(null, loop)
    } },
    ics: { getIdentityList: (cb) => services ? cb(null, { face: [{ name: 'new', examples: 5 }] }) : cb('down') },
    jetstream: { getEnrolledSpeakers: () => services ? Promise.resolve(['new']) : Promise.reject(new Error('down')) }
};
const load = Module._load;
Module._load = function (request) { return request === 'jibo' ? fakeJibo : load.apply(this, arguments); };
const people = require('../@be/be/beacon/lib/people');

const flags = (snapshot) => snapshot.members.map((m) => m.id + ':' + m.enrolled.face + '/' + m.enrolled.voice);
people.list().then((snapshot) => {
    assert.deepStrictEqual(flags(snapshot), ['new:true/true', 'stale:false/false'], 'models on the robot win');
    services = false;
    return people.list();
}).then((snapshot) => {
    assert.deepStrictEqual(flags(snapshot), ['new:false/false', 'stale:true/true'], 'flag when the services fail');
    console.log('PASS People enrollment comes from the robot\'s face/voice models');
}).catch((err) => { console.error(err); process.exit(1); });
