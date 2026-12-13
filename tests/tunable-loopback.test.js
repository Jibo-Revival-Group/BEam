'use strict';
// jibo-tunable (Be's debug tuning page, 3333 + websocket 3334) answers only on the robot itself: from the network
// anyone could change Be's tunables and press its debug buttons (e.g. Idle's Clear KBModel).
var assert = require('assert');
var net = require('net');
var os = require('os');
global.window = global; // the bundle looks for a browser window first
var Tunable = require('../@be/be/node_modules/jibo-tunable').Tunable;

var lan = [].concat.apply([], Object.keys(os.networkInterfaces()).map(function (n) { return os.networkInterfaces()[n]; }))
    .filter(function (a) { return a.family === 'IPv4' && !a.internal; })[0];
if (!lan) { console.log('SKIP no LAN address to test from'); process.exit(0); }

function reach(port, host) {
    return new Promise(function (resolve) {
        var s = net.connect(port, host);
        s.on('connect', function () { s.destroy(); resolve(true); });
        s.on('error', function () { resolve(false); });
    });
}

var probe = net.createServer().listen(0, '127.0.0.1', function () {
    var port = probe.address().port;
    probe.close(function () {
        Tunable.initializeServer(port);
        setTimeout(function () {
            Promise.all([reach(port, '127.0.0.1'), reach(port + 1, '127.0.0.1'), reach(port, lan.address), reach(port + 1, lan.address)]).then(function (r) {
                assert.deepStrictEqual(r, [true, true, false, false], 'page and websocket on loopback only');
                Tunable.close();
                console.log('PASS jibo-tunable is loopback-only');
                process.exit(0);
            }).catch(function (err) { console.error(err); process.exit(1); });
        }, 300);
    });
});
