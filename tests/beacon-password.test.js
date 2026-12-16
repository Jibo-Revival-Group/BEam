'use strict';
// BEacon password: off by default; when set, pages show the login form, the API answers 401 until login,
// a 30-day HttpOnly cookie lets the browser in (and, with Remember me, that device's cookie-less requests: BEep's own),
// discovery, JiboSync, Home Assistant setup/pairing and Jibo's own skills (loopback) stay open, and Home Assistant's
// own routes take its pairing secret.
// Settings › About's secret code turns it off.
var assert = require('assert');
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');

process.env.TMPDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'beacon-pw-'));
var password = require('../@be/be/beacon/lib/password');
var code = require('../@be/be/skills/settings/beacon-password-code');
var server = require('../@be/be/beacon/server').create();
// A paired Home Assistant (its pairing secret is what it sends as a Bearer token).
require('../@be/be/beacon/lib/homeassistant').readConfig = function () { return { password: 'ha-pairing-secret-123' }; };

// Requests must come from a LAN address: loopback is Jibo's own skills, which never need the password.
var lan = [].concat.apply([], Object.keys(os.networkInterfaces()).map(function (n) { return os.networkInterfaces()[n]; }))
    .filter(function (a) { return a.family === 'IPv4' && !a.internal; })[0];
if (!lan) { console.log('SKIP no LAN address to test from'); process.exit(0); }

function send(method, pathname, body, cookie, host, extra) {
    return new Promise(function (resolve, reject) {
        var data = body === undefined ? null : JSON.stringify(body);
        var headers = {};
        if (data) { headers['Content-Type'] = 'application/json'; }
        if (cookie) { headers.Cookie = cookie; }
        Object.keys(extra || {}).forEach(function (k) { headers[k] = extra[k]; });
        var req = http.request({ host: host || lan.address, port: server.address().port, path: pathname, method: method, headers: headers }, function (res) {
            var chunks = [];
            res.on('data', function (c) { chunks.push(c); });
            res.on('end', function () { res.text = Buffer.concat(chunks).toString(); resolve(res); });
        });
        req.on('error', reject);
        req.end(data);
    });
}
function sessionOf(res) { var c = res.headers['set-cookie']; return c && c[0].split(';')[0]; }

server.listen(0, '0.0.0.0', function () {
    var cookie;
    Promise.resolve()
        .then(function () { return send('GET', '/api/password'); })
        .then(function (res) { assert.strictEqual(JSON.parse(res.text).enabled, false, 'off by default'); return send('GET', '/api/menu'); })
        .then(function (res) { assert.strictEqual(res.statusCode, 200, 'open while off'); return send('POST', '/api/password', { password: 'abc' }); })
        .then(function (res) { assert.strictEqual(res.statusCode, 400, 'too short'); return send('POST', '/api/password', { password: 'hunter22' }); })
        .then(function (res) {
            assert.strictEqual(res.statusCode, 200);
            assert(/Max-Age=2592000; Path=\/; HttpOnly/.test(res.headers['set-cookie'][0]), 'month-long HttpOnly cookie');
            assert(!/hunter22/.test(fs.readFileSync(path.join(process.env.TMPDIR, 'beam-beacon', 'beacon-password.json'), 'utf8')), 'only a hash is saved');
            cookie = sessionOf(res);
            return send('GET', '/api/menu', undefined, cookie);
        })
        .then(function (res) { assert.strictEqual(res.statusCode, 200, 'the browser that set it stays in'); return send('GET', '/api/phone-battery'); })
        .then(function (res) {
            assert.notStrictEqual(res.statusCode, 401, "that device's cookie-less requests (BEep's own) are let in");
            return send('POST', '/api/logout', {}, cookie);
        })
        .then(function (res) { assert.strictEqual(res.statusCode, 200); return send('GET', '/api/menu'); })
        .then(function (res) { assert.strictEqual(res.statusCode, 401, 'API locked once that device signs out'); return send('GET', '/'); })
        .then(function (res) { assert(/id="login"/.test(res.text), 'page shows the login form'); return send('GET', '/app.css'); })
        .then(function (res) { assert.strictEqual(res.statusCode, 200, 'styles load for the form'); return send('GET', '/api/status'); })
        .then(function (res) { assert.strictEqual(res.statusCode, 200, 'discovery stays open'); return send('GET', '/api/menu', undefined, undefined, '127.0.0.1'); })
        .then(function (res) { assert.strictEqual(res.statusCode, 200, "Jibo's own skills (loopback) stay open"); return send('GET', '/api/setup'); })
        .then(function (res) { assert.strictEqual(res.statusCode, 200, "Home Assistant's setup check stays open"); return send('GET', '/api/telemetry'); })
        .then(function (res) { assert.strictEqual(res.statusCode, 401, 'Home Assistant routes need its pairing secret'); return send('GET', '/api/telemetry', undefined, undefined, undefined, { Authorization: 'Bearer ha-pairing-secret-123' }); })
        .then(function (res) { assert.notStrictEqual(res.statusCode, 401, "Home Assistant's pairing secret works with a BEacon password on"); return send('GET', '/api/speaker', undefined, undefined, undefined, { Authorization: 'Bearer ha-pairing-secret-123' }); })
        .then(function (res) { assert.strictEqual(res.statusCode, 200, "and opens its media player"); return send('GET', '/api/menu', undefined, undefined, undefined, { Authorization: 'Bearer ha-pairing-secret-123' }); })
        .then(function (res) { assert.strictEqual(res.statusCode, 401, 'but only for its own routes'); return send('POST', '/api/login', { password: 'nope' }); })
        .then(function (res) { assert.strictEqual(res.statusCode, 401, 'wrong password'); return send('POST', '/api/login', { password: 'hunter22', remember: false }); })
        .then(function (res) {
            assert.strictEqual(res.statusCode, 200);
            assert(!/Max-Age/.test(res.headers['set-cookie'][0]), 'Remember me off: the cookie ends with the browser session');
            return send('GET', '/api/menu', undefined, sessionOf(res));
        })
        .then(function (res) { assert.strictEqual(res.statusCode, 200, 'a not-remembered login still works'); return send('GET', '/api/menu'); })
        .then(function (res) { assert.strictEqual(res.statusCode, 401, 'and does not remember the device'); return send('POST', '/api/login', { password: 'hunter22' }); })
        .then(function (res) {
            assert.strictEqual(res.statusCode, 200);
            assert(/Max-Age=2592000/.test(res.headers['set-cookie'][0]), 'remembered by default for 30 days');
            var other = sessionOf(res);
            return send('GET', '/', undefined, other).then(function (page) {
                assert(!/id="login"/.test(page.text), 'logged-in page is BEacon');
                return send('POST', '/api/password', { password: 'changed1' }, other);
            });
        })
        .then(function (res) { assert.strictEqual(res.statusCode, 200); return send('POST', '/api/logout', {}, sessionOf(res)); })
        .then(function () { return send('GET', '/api/menu', undefined, cookie); })
        .then(function (res) {
            assert.strictEqual(res.statusCode, 401, 'changing the password logs other browsers out');
            // Settings › About: the code, entered with slow taps in between, turns it off.
            var listeners = {}, fired = 0;
            var doc = { addEventListener: function (t, f) { listeners[t] = f; }, removeEventListener: function (t) { delete listeners[t]; } };
            var holds = [];
            var detach = code.attach(doc, function () { fired++; password.clear(); }, function (on) { holds.push(on); });
            var steps = { up: [0, -200], down: [0, 200], left: [-200, 0], right: [200, 0], tap: [3, 2] };
            var heldDuringDowns = [];
            ['tap'].concat(code.CODE).forEach(function (m) {
                if (m === 'down') { heldDuringDowns.push(holds[holds.length - 1] === true); }
                listeners.mousedown({ clientX: 640, clientY: 360 });
                listeners.mouseup({ clientX: 640 + steps[m][0], clientY: 360 + steps[m][1] });
            });
            assert.deepStrictEqual(heldDuringDowns, [true, true], "About's swipe-down exit is held for both downs of the code");
            assert.strictEqual(fired, 1, 'the code fires once, even after a stray tap');
            return new Promise(function (r) { setTimeout(r, 120); }).then(function () {
                assert.deepStrictEqual(holds, [true, false], 'and released once the last down is handled');
                ['up', 'up', 'down', 'down', 'left', 'right', 'right', 'left', 'tap', 'tap', 'tap'].forEach(function (m) {
                    listeners.mousedown({ clientX: 640, clientY: 360 });
                    listeners.mouseup({ clientX: 640 + steps[m][0], clientY: 360 + steps[m][1] });
                });
                assert.strictEqual(fired, 1, 'a wrong order does nothing');
                detach();
                assert.deepStrictEqual(Object.keys(listeners), [], 'listeners removed when About closes');
                assert.strictEqual(holds[holds.length - 1], false, 'nothing left held');
                return send('GET', '/api/menu');
            });
        })
        .then(function (res) { assert.strictEqual(res.statusCode, 200, 'open again after the code'); return send('POST', '/api/password', { password: null }); })
        .then(function (res) {
            assert.strictEqual(JSON.parse(res.text).enabled, false, 'turning off when already off is fine');
            console.log('PASS BEacon password: off by default, login, 30-day cookie, open routes, About code reset');
            server.close();
        })
        .catch(function (err) { console.error(err); process.exit(1); });
});
