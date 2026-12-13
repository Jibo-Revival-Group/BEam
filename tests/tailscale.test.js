'use strict';
// Tailscale (More › Remote access): beacon-tailnet is only kept when its SHA256 matches the pinned one, and a
// tailnet visitor (proxied on loopback with X-Beacon-Tailnet) is held to the BEacon password like any other device,
// while Jibo's own loopback requests stay open.
var assert = require('assert');
var crypto = require('crypto');
var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');

process.env.TMPDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'beacon-ts-'));
var good = Buffer.from('#!/bin/sh\necho fake beacon-tailnet\n');
var files = { '/good': good, '/bad': Buffer.from('not it') };
var host = http.createServer(function (req, res) { var b = files[req.url]; res.writeHead(b ? 200 : 404); res.end(b || ''); });

function load(url) {
    process.env.BEACON_TAILNET_URL = url;
    process.env.BEACON_TAILNET_SHA256 = crypto.createHash('sha256').update(good).digest('hex');
    delete require.cache[require.resolve('../@be/be/beacon/lib/tailscale')];
    return require('../@be/be/beacon/lib/tailscale');
}

function get(server, pathname, headers) {
    return new Promise(function (resolve, reject) {
        http.get({ host: '127.0.0.1', port: server.address().port, path: pathname, headers: headers || {}, agent: false }, function (res) {
            res.resume(); res.on('end', function () { resolve(res.statusCode); });
        }).on('error', reject);
    });
}

host.listen(0, '127.0.0.1', function () {
    var base = 'http://127.0.0.1:' + host.address().port;
    var ts = load(base + '/bad');
    ts.ensureBinary().then(function () { assert.fail('a download that doesn\'t match must be refused'); }, function (err) {
        assert.ok(/didn’t match/.test(err.message), err.message);
        ts = load(base + '/good');
        return ts.ensureBinary();
    }).then(function (file) {
        assert.ok(fs.readFileSync(file).equals(good), 'the matching download is saved');
        assert.ok(fs.statSync(file).mode & 0o100, 'and can run');
        assert.strictEqual(ts.status().state, 'Off');
        assert.strictEqual(ts.remoteUrl(), null);

        require('../@be/be/beacon/lib/password').set('secret-pass');
        var server = require('../@be/be/beacon/server').create();
        return new Promise(function (resolve) { server.listen(0, '127.0.0.1', function () { resolve(server); }); });
    }).then(function (server) {
        var visitor = { 'X-Beacon-Tailnet': '1', 'X-Forwarded-For': '100.101.102.103' };
        return get(server, '/api/advanced-security').then(function (code) {
            assert.strictEqual(code, 200, 'Jibo\'s own (loopback) requests need no password');
            return get(server, '/api/advanced-security', visitor);
        }).then(function (code) {
            assert.strictEqual(code, 401, 'a tailnet visitor needs the password');
            return get(server, '/api/status', visitor);
        }).then(function (code) {
            assert.strictEqual(code, 200, 'discovery stays open for BEep');
            return get(server, '/api/jibosync/info', visitor);
        }).then(function (code) {
            assert.strictEqual(code, 403, 'JiboSync only answers robots on the Wi-Fi');
            return get(server, '/api/advanced-security', { 'X-Beacon-Tailnet': '1', 'X-Forwarded-For': 'fd7a:115c:a1e0::1234:5678' });
        }).then(function (code) {
            assert.strictEqual(code, 401, 'a tailnet visitor over IPv6 needs the password too');
            return get(server, '/api/jibosync/info', { 'X-Beacon-Tailnet': '1', 'X-Forwarded-For': 'fd7a:115c:a1e0::1234:5678' });
        }).then(function (code) {
            assert.strictEqual(code, 403, 'and is not on the Wi-Fi');
            return get(server, '/api/advanced-security', { 'X-Beacon-Tailnet': '1', 'X-Forwarded-For': '127.0.0.1' });
        }).then(function (code) {
            assert.strictEqual(code, 401, 'a proxied visitor never counts as loopback');
            server.close(); host.close();
            console.log('tailscale tests passed');
        });
    }).catch(function (err) { console.error(err); process.exitCode = 1; host.close(); process.exit(1); });
});
