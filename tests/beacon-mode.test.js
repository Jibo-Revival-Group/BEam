'use strict';
// GET/POST /api/mode: reaches the offline-mode module running in this process, checks the choice, keeps 409s. Node 6 and up.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
process.env.TMPDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'beacon-mode-'));
let mode = '5x1', installed = true; const asked = [];
const status = () => Promise.resolve({ mode: mode, installed: installed, running: true, outage: null, recent: [{ heard: 'private words' }] });
global.beOfflineMode = { mode: () => mode, status: status, setMode(m) {
    asked.push(m); if (m === 'local' && !installed) { return Promise.reject(Object.assign(new Error('Local isn\u2019t installed.'), { status: 409 })); } mode = m; return status();
} };
const server = require('../@be/be/beacon/server').create();
function call(method, body) {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/api/mode', method: method, headers: { 'Content-Type': 'application/json' } }, res => {
            let text = ''; res.on('data', c => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(text) }));
        }); req.on('error', reject); req.end(body);
    });
}
const facts = m => ({ status: 200, data: { mode: m, installed: true, running: true, outage: null } });
server.listen(0, '127.0.0.1', () => {
    call('GET').then(r => { assert.deepStrictEqual(r, facts('5x1'), 'and none of the words he heard'); return call('POST', '{"mode":"local"}'); })
        .then(r => { assert.deepStrictEqual(r, facts('local')); return call('GET'); }).then(r => { assert.deepStrictEqual(r, facts('local')); return Promise.all(['{"mode":"cloud"}', '{}', 'null', '{"mode":["local"]}'].map(b => call('POST', b))); })
        .then(all => { all.forEach(r => assert.strictEqual(r.status, 400)); assert.deepStrictEqual(asked, ['local']); return call('POST', '{"mode":"5x1"}'); })
        .then(r => { assert.deepStrictEqual(r, facts('5x1')); installed = false; return call('POST', '{"mode":"local"}'); })
        .then(r => { assert.strictEqual(r.status, 409); assert.ok(/installed/.test(r.data.error)); console.log('PASS /api/mode'); process.exit(0); })
        .catch(err => { console.error(err); process.exit(1); });
});
