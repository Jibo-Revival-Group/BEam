'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
const custom = require('../@be/be/beacon/lib/custom-skills');
const fixture = require('./theme-fixtures');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'beam-skill-remove-'));
const files = { 'manifest.json': Buffer.from(JSON.stringify({ name: 'Test Skill', version: '1.0.0', supported: '3.1.6', type: 'skill' })),
    'icon.png': fixture.png(), 'banner.png': fixture.png(),
    'test-skill/package.json': Buffer.from(JSON.stringify({ name: '@be/test-skill', main: 'index.js', jibo: { type: 'asset-pack' } })),
    'test-skill/index.js': Buffer.from('module.exports = function Skill() {};') };
const kbRoot = path.join(root, 'kb'), data = path.join(kbRoot, 'test-skill'), other = path.join(kbRoot, 'other-skill');
const service = custom.create({ root: path.join(root, 'skills'), kbRoot, onChange() {}, timeout: 2000, compatibility: () => ({ status: 'compatible' }),
    catalog: () => ({ entries: [] }), store: {} });
function packages() { return fs.readdirSync(path.join(root, 'skills', 'packages')).length; }
function seed() { [data, other].forEach(d => { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'settings.json'), '{"key":"x"}'); }); }
(async () => {
    seed(); await service.upload(fixture.zip(files)); assert.strictEqual(packages(), 1);
    await service.remove(service.inventory().skills[0].id);
    assert.strictEqual(packages(), 0, 'code folder deleted on remove');
    assert(fs.existsSync(path.join(data, 'settings.json')), 'settings kept by default');
    await service.upload(fixture.zip(files)); await service.remove(service.inventory().skills[0].id, true);
    assert(!fs.existsSync(data), 'settings deleted when asked');
    assert(fs.existsSync(path.join(other, 'settings.json')), "other skills' data untouched");
    fs.rmSync(root, { recursive: true, force: true }); console.log('skill-remove-data ok');
})().catch(e => { console.error(e); process.exit(1); });
