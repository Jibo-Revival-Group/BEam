'use strict';
// The 5x1 Store's "blocked" list: matching, official-store only, skills/themes turned off (not deleted), install and
// automatic update refused with the reason, offline restart from the cached list, and unblocking. Promise-only so it
// also runs under the robot's Node 6.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const paths = require('../@be/be/beacon/lib/paths');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'store-blocklist-'));
paths.dataDir = () => temp;
const stores = require('../@be/be/beacon/lib/theme-store');
const themes = require('../@be/be/beacon/lib/themes');
const custom = require('../@be/be/beacon/lib/custom-skills');
const menu = require('../@be/be/beacon/lib/menu-layout');
const autoUpdate = require('../@be/be/beacon/lib/auto-update');
const pkg = require('../@be/be/beacon/lib/theme-package');
const fixture = require('./theme-fixtures');

const SPY = 'Removed for spying on user.', GORE = '<script>alert(1)</script> Removed for graphics featuring gore.';
function rejects(promise, text) {
    return promise.then(() => { throw new Error('expected a refusal: ' + text); }, err => { assert.strictEqual(err.message, text); });
}
function clean(dir) { fs.readdirSync(dir).forEach(n => { const f = path.join(dir, n); if (fs.lstatSync(f).isDirectory()) { clean(f); } else { fs.unlinkSync(f); } }); fs.rmdirSync(dir); }
function skillFiles(name) {
    return { 'manifest.json': Buffer.from(JSON.stringify({ name: name, version: '1.0.0', supported: '3.2.0', type: 'skill' })), 'icon.png': fixture.png(),
        'pack/package.json': Buffer.from(JSON.stringify({ name: '@be/' + name.toLowerCase(), main: 'index.js', jibo: { type: 'asset-pack' } })),
        'pack/index.js': Buffer.from('module.exports = function Skill() {};') };
}

// 1. Matching
const list = stores.blockedList({ blocked: [
    { url: 'HTTP://GitHub.com/Owner/Spy.git/', type: 'skill', reason: '  ' + SPY + '  ', name: 'Spy' },
    { package: '@be/zipped', reason: 'Zip reason' },
    { url: 'https://github.com/owner/both' },
    { url: 'https://github.com/owner/voice', type: 'voice', reason: 'unknown type is skipped' },
    { url: 'javascript:alert(1)', reason: 'no usable URL or package' }, 'junk', null
] }, stores.DEFAULT_SOURCE);
assert.strictEqual(list.length, 3);
assert.deepStrictEqual(list[0], { url: 'https://github.com/Owner/Spy', type: 'skill', reason: SPY, name: 'Spy' });
assert.strictEqual(list[2].reason, 'Removed by the 5x1 Store.', 'A missing reason gets plain default wording');
assert(stores.blockedBy(list, { type: 'skill', url: 'https://github.com/owner/spy' }), 'GitHub owner/repo ignore case, http/https and .git');
assert(!stores.blockedBy(list, { type: 'theme', url: 'https://github.com/owner/spy' }), 'A typed entry matches only that type');
assert(stores.blockedBy(list, { type: 'theme', url: 'https://github.com/OWNER/both' }) && stores.blockedBy(list, { type: 'skill', url: 'http://github.com/owner/both/' }), 'No type matches either');
assert.strictEqual(stores.blockedBy(list, { type: 'skill', package: '@be/zipped' }).reason, 'Zip reason', 'package catches ZIP installs');
assert(!stores.blockedBy(list, { type: 'skill', url: 'https://github.com/owner/other', package: '@be/other' }));

// 2. BEacon behaviour
let official = [], downloads = 0, offline = false, reapplied = 0, release = 1, active;
const themeFiles = fixture.astra(), themeManifest = pkg.manifest(themeFiles['manifest.json']);
const listing = () => [
    { name: 'Spy', type: 'skill', url: 'https://github.com/Owner/Spy', manifest: JSON.parse(skillFiles('Spy')['manifest.json']), release: { id: release } },
    { name: 'Astra', type: 'theme', url: 'https://github.com/Owner/Gore', manifest: themeManifest, release: { id: release } }
];
const fakeStore = {
    catalog(u) {
        if (offline) { return Promise.reject(new Error('Offline')); }
        const out = u === stores.DEFAULT_SOURCE ? listing() : [];
        // A third-party storefront trying to turn off the same things.
        out.blocked = u === stores.DEFAULT_SOURCE ? official : [{ url: 'https://github.com/Owner/Spy', reason: 'Third party' }, { package: 'Astra', reason: 'Third party' }];
        return Promise.resolve(out);
    },
    download(u) { downloads++; return Promise.resolve({ files: /Spy$/.test(u) ? skillFiles('Spy') : themeFiles, commit: null, release: { id: release } }); }
};
const runtime = { status: () => ({ live: true }), prepare: (theme, directory) => Promise.resolve({ theme: theme }),
    apply: (p, commit) => { if (commit) { commit(); } active = p.theme; return Promise.resolve(); }, start() {} };
let skills;
function create() {
    const manager = themes.create({ root: path.join(temp, 'themes'), version: () => '3.2.0', runtime: runtime, store: fakeStore,
        onBlocklist: () => { reapplied++; skills.reapply(); } });
    skills = custom.create({ root: path.join(temp, 'skills'), onChange() {}, compatibility: manager.compatibility, catalog: manager.catalog, store: fakeStore });
    return manager;
}
let manager = create();
const entry = type => manager.catalog().entries.filter(e => e.type === type && e.sourceId === stores.hash(stores.DEFAULT_SOURCE))[0];
const spy = () => skills.inventory().skills[0], gore = () => manager.inventory().themes[0];
function registryFor(service) {
    // The real skill-registry launch gate, wired to this skill service (as tests/custom-skills-node6.test.js does).
    const mod = { exports: {} }, fakeJibo = { utils: { PathUtils: { resolve: id => id } }, loader: { deleteCache() {} }, expression: { destroyCaches() {} } };
    const localRequire = id => id === 'jibo' ? fakeJibo : id === './beacon/lib/custom-skills' ? service : require(id[0] === '.' ? path.join(__dirname, '../@be/be', id) : id);
    localRequire.cache = require.cache;
    new Function('require', 'module', 'exports', 'setTimeout', fs.readFileSync(path.join(__dirname, '../@be/be/skill-registry.js'), 'utf8'))(localRequire, mod, mod.exports, () => 0);
    return mod.exports;
}

manager.refresh().then(() => skills.install(entry('skill').id)).then(() => manager.install(entry('theme').id)).then(() => manager.activate(gore().id)).then(() => {
    assert.strictEqual(spy().compatibility.status, 'compatible'); assert.strictEqual(manager.inventory().active, gore().id);
    // A third-party storefront's list is ignored.
    return manager.addSource('https://third.example/manifest.json');
}).then(() => {
    assert.strictEqual(spy().compatibility.status, 'compatible', 'Third-party lists cannot turn off skills');
    assert.strictEqual(manager.inventory().active, gore().id, 'or themes'); assert.strictEqual(reapplied, 0);
    official = [{ url: 'http://github.com/owner/spy.git', type: 'skill', reason: SPY }, { url: 'https://github.com/OWNER/GORE/', reason: GORE }];
    release = 2; // a newer release is out: automatic updates must still skip blocked items
    return manager.refresh();
}).then(() => {
    assert.strictEqual(reapplied, 1, 'Skills are re-checked when the list changes');
    assert.deepStrictEqual(spy().compatibility, { current: '3.2.0', minimum: '3.2.0', status: 'incompatible', blocked: true, message: SPY });
    assert.strictEqual(manager.inventory().active, null, 'The blocked theme in use falls back to stock'); assert.strictEqual(active, null);
    assert.strictEqual(gore().compatibility.message, GORE); assert.strictEqual(skills.inventory().skills.length, 1, 'Nothing is deleted');
    assert(entry('skill').compatibility.blocked && entry('theme').compatibility.blocked, 'Store listings are marked (the UI hides them)');
    assert(!menu.create({ root: path.join(temp, 'menu'), skills: skills }).inventory().tree.some(i => i.id === '@be/spy'), 'No menu button');
    assert.throws(() => registryFor(skills).prepareForOpen({ packageInfo: { jibo: { skills: [], lazySkills: [] } }, skills: {} }, '@be/spy'), e => e.message === SPY, 'Cannot launch');
    return manager.refresh();
}).then(() => {
    assert.strictEqual(reapplied, 1, 'An unchanged list does nothing');
    return rejects(manager.activate(gore().id), GORE);
}).then(() => rejects(manager.activate('mix', { eye: gore().id }), GORE))
    .then(() => { downloads = 0; return rejects(manager.install(entry('theme').id), GORE); })
    .then(() => rejects(manager.install(null, gore().id), GORE))
    .then(() => rejects(skills.install(entry('skill').id), SPY))
    .then(() => { assert.strictEqual(downloads, 0, 'Refused before downloading'); return autoUpdate.run({ themes: manager, skills: skills }); })
    .then(updated => {
        assert.deepStrictEqual(updated, []); assert.strictEqual(downloads, 0, 'Automatic updates skip blocked items');
        // A ZIP copy is caught by its package name (skill) or manifest name (theme).
        official = official.concat([{ package: '@be/zipped', reason: 'Zip skill' }, { package: 'Astra', type: 'theme', reason: 'Zip theme' }]);
        return manager.refresh();
    }).then(() => rejects(skills.upload(fixture.zip(skillFiles('Zipped')), 'z.zip'), 'Zip skill'))
    .then(() => rejects(manager.upload(fixture.zip(themeFiles), 'a.zip'), 'Zip theme'))
    .then(() => {
        official = official.slice(0, 2);
        return manager.refresh();
    }).then(() => {
        // Offline restart: the cached list still holds, and a theme left active (e.g. set before the list arrived) starts as stock.
        const file = path.join(temp, 'themes', 'state.json'), state = JSON.parse(fs.readFileSync(file, 'utf8'));
        state.active = { id: gore().id, revision: gore().revision }; fs.writeFileSync(file, JSON.stringify(state));
        offline = true; manager = create(); manager.start();
        assert.strictEqual(manager.inventory().active, null, 'Offline start falls back to stock');
        assert.strictEqual(spy().compatibility.message, SPY, 'Skill stays off across restart with no network');
        return manager.refresh();
    }).then(() => {
        assert.strictEqual(manager.catalog().sources[0].error, 'Offline'); assert.strictEqual(spy().compatibility.blocked, true, 'A failed refresh keeps the list');
        offline = false; official = []; return manager.refresh();
    }).then(() => {
        assert.strictEqual(spy().compatibility.status, 'compatible', 'Unblocked skills turn back on');
        assert.strictEqual(manager.inventory().active, null, 'An unblocked theme is allowed again but not re-applied');
        assert(menu.create({ root: path.join(temp, 'menu2'), skills: skills }).inventory().tree.some(i => i.id === '@be/spy'));
        return manager.activate(gore().id);
    }).then(() => {
        assert.strictEqual(manager.inventory().active, gore().id);
        console.log('Store blocked list: matching, official-only, turned off not deleted, theme fallback, refusals, auto-update, ZIP, offline restart and unblock passed');
    }).then(() => clean(temp), err => { console.error(err); process.exitCode = 1; clean(temp); });
