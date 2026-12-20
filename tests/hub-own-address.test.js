'use strict';
// BEacon refuses Jibo's own address as the 5x1 Hub (it would cut him off from 5x1).
const assert = require('assert'), os = require('os');
const system = require('../@be/be/beacon/lib/system');
const own = [];
Object.keys(os.networkInterfaces()).forEach((n) => (os.networkInterfaces()[n] || []).forEach((a) => { if (a.family === 'IPv4') { own.push(a.address); } }));
['localhost', '127.0.0.1', '127.1.2.3', '0.0.0.0', os.hostname(), os.hostname().toUpperCase() + '.local'].concat(own).forEach((h) => {
    assert.throws(() => system.setServer({ hostname: h, port: 443 }), (e) => e.status === 400 && /own address/.test(e.message), h);
});
// Anything else passes validation (off the robot it then stops at the on-robot check, not the own-address one).
['192.0.2.10', 'hub.example.com', 'api.5x1.com'].forEach((h) => {
    assert.throws(() => system.setServer({ hostname: h, port: 443 }), (e) => !/own address/.test(e.message), h);
});
console.log('hub-own-address ok');
