'use strict';

// More › Beta updates: off by default, kept in Knowledge (where BEnch's updater reads it), never switched during an
// update, and guarded like the other settings. Runs under Node 6 too.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const paths = require('../@be/be/beacon/lib/paths');
assert.strictEqual(paths.ROBOT_KNOWLEDGE, '/opt/jibo/Knowledge', 'BEnch jibo-ota-updater/src/channel.js reads <this>/beacon/beta-updates.json');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-updates-'));
paths.dataDir = () => temporary;
const themes = require('../@be/be/beacon/lib/themes');
const beta = require('../@be/be/beacon/lib/beta-updates');
const password = require('../@be/be/beacon/lib/password');
const file = path.join(temporary, 'beta-updates.json');

const scheduler = (backing, download) => ({ scheduler: { backupStatus: done => done(null, backing), otaDownloadStatus: done => done(null, download) } });
const refused = (promise, status) => promise.then(() => assert.fail('accepted'), error => assert.strictEqual(error.status, status, error.stack));

assert.strictEqual(beta.get(), false, 'off by default');
['', '{', 'null', '[]', '{"enabled":"true"}', '{"enabled":1}'].forEach(damaged => {
    fs.writeFileSync(file, damaged);
    assert.strictEqual(beta.get(), false, 'damaged file: ' + damaged);
});
fs.unlinkSync(file);

// The updater's side of the setting (BEnch), when it is checked out next to this one.
const channelFile = ['BEnch', path.basename(path.join(__dirname, '..')).replace('BEam', 'BEnch')]
    .map(name => path.join(__dirname, '../..', name, 'usr/lib/node_modules/@jibo/jibo-ota-updater/src/channel.js')).filter(fs.existsSync)[0];

let release = '3.3.0';
themes.tbdVersion = () => release;
let server;
function send(method, body, headers) {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/api/beta-updates', method: method,
            headers: Object.assign({ 'Content-Type': 'application/json' }, headers) }, res => {
            let text = ''; res.on('data', c => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
        });
        req.on('error', reject); req.end(body && JSON.stringify(body));
    });
}

refused(beta.set('yes'), 400)
    .then(() => refused(beta.set(true, scheduler(true, null)), 409))
    .then(() => refused(beta.set(true, scheduler(false, { updates: [1] })), 409))
    .then(() => { assert.strictEqual(beta.get(), false, 'refused switches change nothing'); return beta.set(true, scheduler(false, null)); })
    .then(status => {
        assert.deepStrictEqual(status, { available: true, enabled: true, version: '3.3.0', beta: false });
        assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"enabled":true}\n');
        if (channelFile) {
            const channel = require(channelFile);
            assert.strictEqual(channel.settingFile, '/opt/jibo/Knowledge/beacon/beta-updates.json');
            channel.settingFile = file; channel.releaseFile = '/none';
            assert.strictEqual(channel.filter('fcs'), 'beta', 'the updater understands what BEacon saved');
        }
        return beta.set(false, { scheduler: { backupStatus: () => { throw new Error('no SSM'); }, otaDownloadStatus: done => done(new Error('no SSM')) } });
    })
    .then(status => {
        assert.strictEqual(status.enabled, false, 'can be turned off while SSM is down');
        release = '3.3.0-beta.2';
        assert.strictEqual(beta.status().beta, true);
        // An os whose updater ignores the setting: the page hides the switch.
        const onRobot = paths.onRobot; paths.onRobot = () => true;
        assert.strictEqual(beta.status().available, false);
        paths.onRobot = onRobot;
        server = require('../@be/be/beacon/server').create();
        return new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    })
    .then(() => send('GET'))
    .then(res => assert.deepStrictEqual(res, { status: 200, body: { available: true, enabled: false, version: '3.3.0-beta.2', beta: true } }))
    .then(() => send('POST', { enabled: true }, { Origin: 'http://evil.example' }))
    .then(res => { assert.strictEqual(res.status, 403, 'not from another site'); return send('POST', {}); })
    .then(res => { assert.strictEqual(res.status, 400); assert.strictEqual(beta.get(), false); return send('POST', { enabled: true }); })
    .then(res => {
        assert.strictEqual(res.body.enabled, true); assert.strictEqual(beta.get(), true);
        // A visitor from the tailnet with a BEacon password set.
        password.enabled = () => true; password.check = () => false;
        const visitor = { 'X-Beacon-Tailnet': '1', 'X-Forwarded-For': '100.64.0.9' };
        return send('POST', { enabled: false }, visitor);
    })
    .then(res => { assert.strictEqual(res.status, 401, JSON.stringify(res)); assert.strictEqual(beta.get(), true, 'locked by the password'); })
    .then(() => {
        console.log('PASS beta updates: off by default and when damaged, saved for the updater, refused during an update and without the password');
        process.exit(0);
    })
    .catch(error => { console.error(error); process.exit(1); });
