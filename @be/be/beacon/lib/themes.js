'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const url = require('url');
const paths = require('./paths');
const packages = require('./theme-package');
const stores = require('./theme-store');
const runtime = require('./theme-runtime');
const animationAssets = require('./theme-animation-assets');
const operations = require('./theme-operation');
const eye3d = require('./eye3d');

// Storefront listings refresh every 30 minutes (background timer in index.js and an open Store tab).
const REFRESH_MS = 30 * 60 * 1000;
const SKILL_MINIMUM = '3.2.0'; // custom skills must declare "supported" of at least this
function compare(a, b) {
    function parts(v) { const p = v.split('+')[0].split('-'); return { nums: p[0].split('.').map(Number), pre: p.slice(1).join('-') }; }
    const x = parts(a); const y = parts(b);
    for (let i = 0; i < 3; i++) { if (x.nums[i] !== y.nums[i]) { return x.nums[i] < y.nums[i] ? -1 : 1; } }
    if (x.pre === y.pre) { return 0; } if (!x.pre) { return 1; } if (!y.pre) { return -1; }
    const xx = x.pre.split('.'); const yy = y.pre.split('.');
    for (let i = 0; i < Math.max(xx.length, yy.length); i++) {
        if (xx[i] === undefined) { return -1; } if (yy[i] === undefined) { return 1; }
        if (xx[i] === yy[i]) { continue; }
        const xn = /^\d+$/.test(xx[i]); const yn = /^\d+$/.test(yy[i]);
        if (xn && yn) { return Number(xx[i]) < Number(yy[i]) ? -1 : 1; }
        if (xn !== yn) { return xn ? -1 : 1; } return xx[i] < yy[i] ? -1 : 1;
    }
    return 0;
}
function tbdVersion() {
    const candidates = [path.join(paths.REPO_ROOT, 'jibo-tbd', 'package.json'),
        '/opt/jibo/Jibo/Skills/jibo-tbd/package.json', '/opt/jibo/Jibo/Skills/@jibo/jibo-tbd/package.json',
        path.join(paths.BE_ROOT, 'node_modules', 'jibo-tbd', 'package.json')];
    if (paths.onRobot()) { candidates.shift(); }
    for (let i = 0; i < candidates.length; i++) {
        try { const v = JSON.parse(fs.readFileSync(candidates[i], 'utf8')).version; if (/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(v)) { return v; } } catch (err) { /* try next installed path */ }
    }
    return null;
}
const LOCAL_SOURCE = 'local:added';
// "owner/repo" (lowercase) of a GitHub listing, the key BEaker counts stars under.
function repoName(value) {
    const m = /^https?:\/\/github\.com\/([^/]+)\/([^/?#]+?)(?:\.git)?\/?$/i.exec(value || '');
    return m ? (m[1] + '/' + m[2]).toLowerCase() : null;
}
function removeTree(dir) {
    if (!fs.existsSync(dir)) { return; }
    fs.readdirSync(dir).forEach(n => { const f = path.join(dir, n); if (fs.lstatSync(f).isDirectory()) { removeTree(f); } else { fs.unlinkSync(f); } });
    fs.rmdirSync(dir);
}
function create(options) {
    const opts = options || {}; const root = opts.root || path.join(paths.dataDir(), 'themes');
    const store = opts.store || stores.create(); const renderer = opts.runtime || runtime; const builtinEye = opts.eye3d || eye3d;
    // Stars go to BEaker signed as this robot and named the way BEefy knows it (like BEacon's calendar settings);
    // BEaker and BEefy check it's a real robot before counting it.
    const vote = opts.vote || ((repo, starred) => {
        const calendars = require('./calendars');
        return require('./people').list().then(snapshot => calendars.callCloud('StoreVote', { repo: repo, starred: starred }, calendars.robotIdFrom(snapshot)));
    });
    const version = opts.version || tbdVersion; let queue = Promise.resolve(); let downloading = false;
    let downloadProgress = { state: 'idle' };
    function progress(id) { return Object.assign({}, !id || downloadProgress.id === id ? downloadProgress : { id: id, state: 'idle' }); }
    let bannerQueue = Promise.resolve(), shrinkQueue = Promise.resolve(); const shrink = opts.shrink || require('./banner-shrink'); const bannerPending = Object.create(null), shrinking = Object.create(null), refreshingSources = Object.create(null), latestRefresh = Object.create(null);
    function atomic(file, data) {
        paths.ensureDir(path.dirname(file)); const temp = file + '.tmp-' + crypto.randomBytes(6).toString('hex');
        try { fs.writeFileSync(temp, JSON.stringify(data, null, 2)); fs.renameSync(temp, file); }
        finally { if (fs.existsSync(temp)) { fs.unlinkSync(temp); } }
    }
    function defaults() { return { themes: [], active: null, migratedEye: false, catalogVersion: 2,
        sources: [{ id: stores.hash(stores.DEFAULT_SOURCE), url: stores.DEFAULT_SOURCE, entries: [], refreshedAt: null, error: null }] }; }
    function read() {
        const file = path.join(root, 'state.json');
        if (!fs.existsSync(file)) { return defaults(); }
        try {
            const s = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (!Array.isArray(s.themes) || !Array.isArray(s.sources)) { throw new Error(); } return s;
        } catch (err) { throw packages.fail('Theme state is unreadable; restore state.json before changing themes'); }
    }
    function save(s) { atomic(path.join(root, 'state.json'), s); blockCache = listFrom(s); }
    // The 5x1 Store's "blocked" list, as last fetched (kept in state.json, so it holds offline and across restarts).
    // Only the official store's list counts: another storefront must not be able to turn off other people's skills.
    let blockCache = null;
    function listFrom(s) { const official = s.sources.filter(v => v.url === stores.DEFAULT_SOURCE)[0]; return official && official.blocked || []; }
    function blocklist() { if (!blockCache) { try { blockCache = listFrom(read()); } catch (err) { return []; } } return blockCache; }
    // item: an installed theme/skill, a Store listing, or { manifest, origin } for one being installed.
    function blockFor(item) {
        const m = item.manifest || {}, type = item.type || m.type;
        return stores.blockedBy(blocklist(), { type: type, url: item.url || item.origin && item.origin.url, package: item.packageName || (type === 'theme' ? m.name : undefined) });
    }
    // A theme in use (or part of the mix in use) that the Store has blocked.
    function activeBlocked(s) {
        const a = s.active; if (!a || a.builtin) { return false; }
        const ids = a.mix ? [a.mix.eye, a.mix.menu, a.mix.extras] : [a.id];
        return s.themes.some(t => ids.indexOf(t.id) >= 0 && !!blockFor(t));
    }
    function mutate(fn, timeout) {
        const result = queue.then(() => operations.run('Theme operation', opts.operationTimeout || timeout || 30000, fn));
        queue = result.catch(() => {}); return result;
    }
    function dir(revision) {
        if (!/^[a-f0-9]{24}$/.test(revision || '')) { throw packages.fail('Invalid theme revision'); }
        return path.join(root, 'packages', revision);
    }
    function compat(manifest, item) {
        const current = version(); const minimum = manifest && manifest.supported;
        // Turned off by the 5x1 Store: same as incompatible everywhere (no launch, menu button, apply or install), with the Store's reason.
        const block = item && blockFor(item);
        if (block) { return { current: current, minimum: minimum || null, status: 'incompatible', blocked: true, message: block.reason }; }
        // Skills made for 3.2.0 (permissions, settings) or later only: older ones stay installed but turned off.
        if (manifest.type === 'skill' && (!minimum || compare(minimum, SKILL_MINIMUM) < 0)) {
            return { current: current, minimum: minimum || null, status: 'incompatible', outdated: true,
                message: manifest.name + ' was made for an older Jibo and is turned off. Its developer needs to update it for ' + SKILL_MINIMUM + ' or newer.' };
        }
        return { current: current, minimum: minimum, status: !minimum ? 'compatible' : !current ? 'unverified' : compare(current, minimum) >= 0 ? 'compatible' : 'incompatible' };
    }
    function check(m, item) { const c = compat(m, item); if (c.status === 'incompatible') { throw packages.fail(c.blocked ? c.message : m.name + ' needs version ' + c.minimum + ' or newer (installed: ' + c.current + ')'); } }
    function inventory() {
        const s = read(); return { active: s.active ? s.active.id : null, mix: s.active && s.active.mix ? Object.assign({ parts: s.active.parts }, s.active.mix) : null,
            jiboTbdVersion: version(), live: renderer.status(),
            themes: s.themes.map(t => Object.assign({}, t, { compatibility: compat(t.manifest, t), active: !!(s.active && s.active.id === t.id),
                pending: !!(s.active && s.active.id === t.id && s.active.revision !== t.revision) })) };
    }
    function catalog() {
        const s = read(); const entries = [];
        s.sources.forEach(source => (source.entries || []).forEach(e => {
            if (e.stock) { return; }
            const id = stores.hash(source.id + ':' + e.url);
            entries.push(Object.assign({}, e, { id: id, sourceId: source.id, starred: (s.starred || []).indexOf(repoName(e.url)) >= 0,
                compatibility: e.manifest || blockFor(e) ? compat(e.manifest, e) : null }));
        }));
        return { sources: s.sources, entries: entries, jiboTbdVersion: version(), catalogVersion: s.catalogVersion || 1 };
    }
    function refreshSources(id, automatic) {
        const s = read(); let selected = id ? s.sources.filter(v => v.id === id) : s.sources;
        if (id && !selected.length) { throw packages.fail('Storefront not found'); }
        // Local listings (voices added by themes) have nothing to download.
        selected = selected.filter(source => !source.local);
        if (!selected.length) { return Promise.resolve(catalog()); }
        if (automatic === true) {
            selected = selected.filter(source => { const time = Date.parse(source.attemptedAt || source.refreshedAt || ''); return !refreshingSources[source.id] && (!isFinite(time) || Date.now() - time >= REFRESH_MS - 60 * 1000); }); // a minute of slack so a 30-minute timer never skips a turn
            if (!selected.length) { return Promise.resolve(catalog()); }
        }
        // Fetch outside the mutation queue so a slow storefront cannot block offline theme use.
        const refresh = {};
        selected.forEach(source => { latestRefresh[source.id] = refresh; refreshingSources[source.id] = (refreshingSources[source.id] || 0) + 1; });
        function release() {
            selected.forEach(source => {
                if (--refreshingSources[source.id] === 0) { delete refreshingSources[source.id]; }
                if (latestRefresh[source.id] === refresh) { delete latestRefresh[source.id]; }
            });
        }
        const results = []; let before;
        return operations.run('Storefront refresh', opts.refreshTimeout || 120000, operation => selected.reduce((chain, source) => chain.then(() => {
            operation.check(); return Promise.resolve().then(() => store.catalog(source.url, operation)).then(entries => {
                operation.check();
                results.push({ id: source.id, entries: entries, blocked: entries.blocked || [], refreshedAt: new Date().toISOString(), error: null });
            }).catch(err => { operation.check(); results.push({ id: source.id, error: err.message }); });
        }), Promise.resolve())).catch(err => {
            selected.forEach(source => { if (!results.some(r => r.id === source.id)) { results.push({ id: source.id, error: err.message }); } });
        }).then(() => mutate(() => {
            const fresh = read(); before = JSON.stringify(listFrom(fresh));
            results.forEach(result => {
                const source = fresh.sources.filter(v => v.id === result.id)[0];
                // A slower tab must not replace the newest refresh's data or error.
                if (source && latestRefresh[result.id] === refresh) { Object.assign(source, result, { attemptedAt: new Date().toISOString() }); }
            });
            if (!id) { fresh.catalogVersion = 2; }
            save(fresh); return catalog();
        })).then(value => {
            release();
            // Background refreshes fetch every banner now, so the Store shows them from disk at once.
            if (automatic === true) { value.entries.forEach(entry => { banner(entry.id).catch(() => {}); }); }
            return enforce(JSON.stringify(blocklist()) !== before).then(() => value);
        }, err => { release(); throw err; });
    }
    // After a refresh: a blocked theme in use goes back to the stock look (as removing it would), and when the list
    // changed, skills follow it (menu buttons, background scripts). Unblocked items simply work again; nothing is re-applied.
    function enforce(changed) {
        return (activeBlocked(read()) ? activate(null) : Promise.resolve())
            .then(() => { if (changed) { (opts.onBlocklist || (() => require('./custom-skills').reapply()))(); } })
            .catch(err => console.warn('[themes] applying the Store blocked list failed:', err && err.message));
    }
    function addSource(value) {
        return mutate(() => {
            const u = stores.normalize(value); const s = read();
            let source = s.sources.filter(v => v.url === u)[0];
            if (!source) {
                if (s.sources.length >= 20) { throw packages.fail('At most 20 storefronts are supported'); }
                source = { id: stores.hash(u), url: u, entries: [], refreshedAt: null, error: null }; s.sources.push(source); save(s);
            }
            return source.id;
        }).then(refreshSources);
    }
    // List a package (e.g. a theme's voice) in the Store when no storefront offers it yet.
    function addLocalEntry(value) {
        let u; try { u = stores.normalize(value); } catch (err) { return Promise.reject(err); }
        if (catalog().entries.some(e => e.url === u)) { return Promise.resolve(catalog()); }
        return Promise.resolve().then(() => store.detail(u)).then(d => mutate(() => {
            const s = read(); let source = s.sources.filter(v => v.url === LOCAL_SOURCE)[0];
            if (!source) {
                source = { id: stores.hash(LOCAL_SOURCE), url: LOCAL_SOURCE, name: 'Added by themes', local: true, entries: [], refreshedAt: new Date().toISOString(), error: null };
                s.sources.push(source);
            }
            if (!source.entries.some(e => e.url === u)) { source.entries.push(Object.assign({ type: d.manifest.type, url: u }, d, { name: d.manifest.name })); }
            save(s); return catalog();
        }));
    }
    // Star (or unstar) a 5x1 Store listing from BEacon, no GitHub account needed.
    function star(id, starred) {
        const entry = catalog().entries.filter(v => v.id === id)[0]; const repo = entry && repoName(entry.url);
        if (!repo) { return Promise.reject(packages.fail('Only GitHub listings can be starred')); }
        return Promise.resolve().then(() => vote(repo, starred === true)).catch(() => { throw packages.fail('Unable to star'); }).then(result => mutate(() => {
            const s = read(); s.starred = (s.starred || []).filter(r => r !== repo).concat(starred === true ? [repo] : []);
            s.sources.forEach(source => (source.entries || []).forEach(e => { if (repoName(e.url) === repo && typeof result.stars === 'number') { e.stars = result.stars; } }));
            save(s); if (store.forget) { store.forget(); } return catalog();
        }));
    }
    function removeSource(id) { return mutate(() => { const s = read(); s.sources = s.sources.filter(v => v.id !== id); save(s); return catalog(); }); }
    function installFiles(files, origin, operation) {
        return packages.validate(files).then(theme => {
            operation.check();
            animationAssets.plan(theme);
            check(theme.manifest, { manifest: theme.manifest, origin: origin });
            const s = read(); const revision = crypto.randomBytes(12).toString('hex'); const dest = dir(revision);
            const staged = Object.assign({}, theme, { revision: revision, origin: origin, readmeUrl: origin.readmeUrl || null, installedAt: new Date().toISOString() });
            try {
                paths.ensureDir(dest);
                Object.keys(files).forEach(n => { if (!packages.accepted(n)) { return; } const f = path.join(dest, n); paths.ensureDir(path.dirname(f)); fs.writeFileSync(f, files[n]); });
                atomic(path.join(dest, 'theme.json'), staged);
                const old = s.themes.filter(t => t.id === theme.id)[0];
                // A name identifies a theme. Cross-source replacements require explicit user intent.
                if (old && origin.url && old.origin && old.origin.url && old.origin.url !== origin.url) { throw packages.fail('A theme with this name is already installed from another source; remove it first'); }
                s.themes = s.themes.filter(t => t.id !== theme.id).concat(staged); save(s);
                if (old && (!s.active || s.active.revision !== old.revision)) { try { removeTree(dir(old.revision)); } catch (err) { /* orphan cleanup can wait */ } }
                return { installed: staged.id, themes: inventory() };
            } catch (err) { try { removeTree(dest); } catch (ignored) { /* preserve the installation error */ } throw err; }
        });
    }
    function upload(buf, name) { return mutate(operation => packages.unzip(buf).then(files => installFiles(files, { kind: 'zip', name: String(name || 'theme.zip').slice(0, 180) }, operation)), 120000); }
    function install(entryId, themeId, requestId) {
        if (requestId !== undefined && (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(requestId))) {
            return Promise.reject(packages.fail('Invalid download request ID'));
        }
        if (downloading) { return Promise.reject(packages.fail('A theme download is already in progress. Please wait and retry.')); }
        downloading = true;
        downloadProgress = { id: requestId || crypto.randomBytes(12).toString('hex'), entryId: entryId || null,
            themeId: themeId || null, state: 'resolving', received: 0, total: null, percent: null, error: null };
        const result = operations.run('Theme download', opts.downloadTimeout || 120000, operation => {
            operation.progress = update => { operation.check(); Object.assign(downloadProgress, update); };
            let origin;
            if (themeId) {
                const t = read().themes.filter(v => v.id === themeId)[0];
                if (!t || !t.origin || !t.origin.url) { throw packages.fail('Upload a replacement ZIP to update this theme'); }
                origin = t.origin;
            } else {
                const entry = catalog().entries.filter(v => v.id === entryId)[0];
                if (!entry || entry.error) { throw packages.fail('Refresh this storefront before installing its theme'); }
                origin = { kind: 'store', url: entry.url, sourceId: entry.sourceId, developer: entry.developer, stars: entry.stars };
            }
            const block = blockFor({ type: 'theme', url: origin.url });
            if (block) { throw packages.fail(block.reason); }
            return Promise.resolve().then(() => store.download(origin.url, operation)).then(result => {
                operation.check();
                operation.progress({ state: 'validating', percent: null });
                return mutate(commit => {
                    operation.check();
                    operation.progress({ state: 'installing', percent: null });
                    return installFiles(result.files, Object.assign({}, origin, { commit: result.commit, release: result.release || null, readmeUrl: result.readmeUrl }),
                        { check: () => { operation.check(); commit.check(); } });
                }, 120000);
            });
        });
        return result.then(value => {
            downloadProgress.state = 'complete'; downloadProgress.percent = 100; downloading = false; return value;
        }, err => { downloadProgress.state = 'failed'; downloadProgress.error = err.message; downloading = false; throw err; });
    }
    // The 3D eye: the built-in 3D Eye theme, or a theme whose face.json sets "eye3d": true; otherwise off.
    function eyeMode(builtin, theme) {
        try {
            const themed = theme && builtinEye.themeOptions(theme, dir(theme.revision));
            if (builtin || themed) { builtinEye.start(themed || null); } else { builtinEye.stop(); }
        } catch (err) { console.warn('[themes] 3D eye:', err.message); }
    }
    // Built-in themes (only the 3D Eye) ship with Jibo: no package, the stock look underneath, saved as { id, builtin }.
    function activeTheme(s) {
        if (!s.active || s.active.builtin) { return null; }
        return JSON.parse(fs.readFileSync(path.join(dir(s.active.revision), 'theme.json'), 'utf8'));
    }
    // Advanced mode: one theme for the eye (face/: eye, background, 3D mode), one for menus (menu/, icons/) and one for
    // everything else (atex/ animation art, asfx/ sounds). Each part is null (stock), an installed theme's ID, or for the
    // eye the built-in 3D Eye. The parts are linked into a package of their own, so the renderer sees one ordinary theme.
    const PARTS = { eye: /^face\//, menu: /^(menu|icons)\//, extras: /^(atex|asfx)\// };
    function compose(mix, s) {
        if (!mix || typeof mix !== 'object' || Array.isArray(mix) || Object.keys(mix).some(k => !PARTS[k])) { throw packages.fail('Choose themes for eye, menu and extras'); }
        const pick = {};
        Object.keys(PARTS).forEach(part => {
            const id = mix[part] === undefined ? null : mix[part];
            if (id === null || (part === 'eye' && id === builtinEye.ID)) { pick[part] = id; return; }
            const t = s.themes.filter(v => v.id === id)[0]; if (!t) { throw packages.fail('Theme not found for ' + part); }
            check(t.manifest, t); pick[part] = t;
        });
        const names = Object.keys(PARTS).map(part => pick[part] && pick[part].manifest ? pick[part].manifest.name : pick[part] ? '3D Eye' : 'None');
        const revision = crypto.randomBytes(12).toString('hex'), dest = dir(revision);
        const theme = { id: 'mix', revision: revision, manifest: { name: 'Mixed', version: '1.0.0', type: 'theme' },
            face: { backgroundColor: '#000000', eyeSize: 100, eyes: [{ x: 0, y: 0 }], eye3d: false },
            menu: { menuType: 'native', buttonColors: false, backgroundColor: '#000000', buttonSize: 42, iconSize: 70, textSize: 15,
                iconPlacement: { x: 0, y: 0 }, textPlacement: { x: 0, y: -40 } },
            images: {}, animationAssets: [], icons: [], hasFace: false, hasMenu: false, readme: '',
            mix: { eye: pick.eye && pick.eye.id || pick.eye, menu: pick.menu && pick.menu.id, extras: pick.extras && pick.extras.id }, parts: names };
        try {
            Object.keys(PARTS).forEach(part => {
                const t = pick[part]; if (!t || !t.revision) { return; }
                const from = dir(t.revision), files = [];
                (function walk(rel) {
                    fs.readdirSync(path.join(from, rel)).forEach(n => {
                        const r = rel ? rel + '/' + n : n, full = path.join(from, r);
                        if (fs.lstatSync(full).isDirectory()) { walk(r); } else if (PARTS[part].test(r)) { files.push(r); }
                    });
                })('');
                files.forEach(r => {
                    const to = path.join(dest, r); paths.ensureDir(path.dirname(to));
                    try { fs.linkSync(path.join(from, r), to); } catch (err) { fs.writeFileSync(to, fs.readFileSync(path.join(from, r))); }
                });
                Object.keys(t.images || {}).filter(n => PARTS[part].test(n)).forEach(n => { theme.images[n] = t.images[n]; });
                if (part === 'eye') { theme.face = t.face; theme.hasFace = t.hasFace; }
                if (part === 'menu') { theme.menu = t.menu; theme.hasMenu = t.hasMenu; theme.icons = t.icons || []; }
                if (part === 'extras') { theme.animationAssets = t.animationAssets || []; }
                const supported = t.manifest.supported;
                if (supported && (!theme.manifest.supported || compare(supported, theme.manifest.supported) > 0)) { theme.manifest.supported = supported; }
            });
            atomic(path.join(dest, 'theme.json'), theme);
        } catch (err) { try { removeTree(dest); } catch (ignored) { /* report the copy failure */ } throw err; }
        return theme;
    }
    function activate(id, mix) {
        return mutate(operation => {
            const builtin = id === builtinEye.ID, mixed = id === 'mix';
            if (id !== null && !builtin && !mixed && (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id))) { throw packages.fail('Use a theme ID or null for None'); }
            const s = read(); const theme = mixed ? compose(mix, s) : id && !builtin ? s.themes.filter(t => t.id === id)[0] : null;
            if (id && !builtin && !theme) { throw packages.fail('Theme not found'); } if (theme && !mixed) { check(theme.manifest, theme); }
            const old = s.active, eyeBuiltin = builtin || !!(mixed && theme.mix.eye === builtinEye.ID);
            function dropMix() { if (mixed) { try { removeTree(dir(theme.revision)); } catch (err) { /* retained orphan */ } } }
            return renderer.prepare(theme, theme && dir(theme.revision)).then(prepared => {
                try { operation.check(); } catch (err) { if (renderer.discard) { renderer.discard(prepared); } throw err; }
                return renderer.apply(prepared, () => {
                    operation.check();
                    s.active = mixed ? { id: 'mix', revision: theme.revision, mix: theme.mix, parts: theme.parts } :
                        theme ? { id: theme.id, revision: theme.revision } : builtin ? { id: builtinEye.ID, builtin: true } : null; save(s);
                }).then(() => {
                    eyeMode(eyeBuiltin, theme);
                    if (old && old.revision && !s.themes.some(t => t.revision === old.revision)) { try { removeTree(dir(old.revision)); } catch (err) { /* retained orphan */ } }
                    return inventory();
                });
            }).catch(err => { if (!s.active || s.active.revision !== (theme && theme.revision)) { dropMix(); } throw err; });
        });
    }
    function remove(id) {
        // Activate before acquiring the removal lock to avoid queue recursion.
        return (read().active && read().active.id === id ? activate(null) : Promise.resolve()).then(() => mutate(() => {
            const s = read();
            if (s.active && s.active.id === id) { throw packages.fail('Select None before removing this theme'); }
            const t = s.themes.filter(v => v.id === id)[0]; s.themes = s.themes.filter(v => v.id !== id); save(s);
            if (t) { try { removeTree(dir(t.revision)); } catch (err) { /* retained orphan */ } } return inventory();
        }));
    }
    function asset(id, name) {
        if (!packages.accepted(name) || !/\.(png|svg)$/.test(name)) { throw packages.fail('Unknown theme asset'); }
        const t = read().themes.filter(v => v.id === id)[0]; if (!t) { throw packages.fail('Theme not found'); }
        return path.join(dir(t.revision), name);
    }
    function details(id) {
        const t = read().themes.filter(v => v.id === id)[0];
        if (t) {
            let readmeUrl = t.readmeUrl || (t.origin && t.origin.readmeUrl) || null;
            // Older installed packages predate README URL metadata.
            if (!readmeUrl && t.origin && t.origin.url) {
                const repo = /^https:\/\/github\.com\/([^/]+)\/([^/]+)$/.exec(t.origin.url);
                if (repo && /^[a-f0-9]{40}$/i.test(t.origin.commit || '')) {
                    readmeUrl = 'https://raw.githubusercontent.com/' + repo[1] + '/' + repo[2] + '/' + t.origin.commit + '/README.md';
                } else if (!repo) { readmeUrl = url.resolve(t.origin.url, 'README.md'); }
            }
            return Promise.resolve(Object.assign({}, t, { readmeUrl: readmeUrl, compatibility: compat(t.manifest, t) }));
        }
        const entry = catalog().entries.filter(v => v.id === id)[0]; if (!entry) { return Promise.reject(packages.fail('Store entry not found')); }
        return Promise.resolve(entry);
    }
    function banner(id) {
        const entry = catalog().entries.filter(v => v.id === id)[0];
        if (!entry || !entry.bannerUrl) { return Promise.resolve(null); }
        const source = read().sources.filter(v => v.id === entry.sourceId)[0];
        // Keyed by release, so a refresh that finds the same release keeps the saved banner.
        const key = stores.hash(entry.bannerUrl + ':' + (entry.release && entry.release.id || entry.commit || source.refreshedAt || ''));
        const file = path.join(root, 'banners', key + '.png'); const missing = file + '.missing';
        if (fs.existsSync(file)) { return Promise.resolve(small(file)); }
        if (fs.existsSync(missing)) { return Promise.resolve(null); }
        if (bannerPending[key]) { return bannerPending[key]; }
        // Bound image decoding/network memory without blocking theme mutations.
        const pending = bannerQueue.then(() => operations.run('Theme banner download', opts.bannerTimeout || 30000, operation =>
            Promise.resolve().then(() => store.banner(entry.bannerUrl, operation)).then(buf => {
            operation.check();
            paths.ensureDir(path.dirname(file));
            if (!buf) { fs.writeFileSync(missing, ''); }
            else {
                const temp = file + '.tmp-' + crypto.randomBytes(6).toString('hex');
                try { fs.writeFileSync(temp, buf); fs.renameSync(temp, file); }
                finally { if (fs.existsSync(temp)) { fs.unlinkSync(temp); } }
            }
            // Keep the browser cache on disk bounded across storefront updates.
            const cached = fs.readdirSync(path.dirname(file)).filter(n => /\.(?:png|jpg)(?:\.missing)?$/.test(n)).map(n => {
                const p = path.join(root, 'banners', n); const stat = fs.statSync(p); return { path: p, size: stat.size, time: stat.mtime.getTime() };
            }).sort((a, b) => a.time - b.time);
            let size = cached.reduce((total, item) => total + item.size, 0);
            cached.forEach((item, i) => {
                if (item.path !== file && (size > 64 * 1024 * 1024 || i < cached.length - 2048)) { fs.unlinkSync(item.path); size -= item.size; }
            });
            return buf ? small(file) : null;
        })));
        bannerQueue = pending.catch(() => {});
        bannerPending[key] = pending.then(value => { delete bannerPending[key]; return value; }, err => { delete bannerPending[key]; throw err; });
        return bannerPending[key];
    }
    // The small copy is made in the background (one at a time: decoding full-HD PNGs is memory-hungry), so a
    // banner without one yet is served as it is instead of making the Store wait.
    function small(file) {
        const done = ['.small.jpg', '.small.png'].map(ext => file.replace(/\.png$/, ext)).filter(f => fs.existsSync(f))[0];
        if (done) { return done; }
        if (!shrinking[file]) {
            shrinking[file] = shrinkQueue = shrinkQueue.then(() => shrink(fs.readFileSync(file))).then(out => {
                if (!out) { return; }
                const target = file.replace(/\.png$/, '.small.' + out.ext), temp = target + '.tmp-' + crypto.randomBytes(6).toString('hex');
                fs.writeFileSync(temp, out.buf); fs.renameSync(temp, target);
            }).catch(() => {}).then(() => { delete shrinking[file]; });
        }
        return file;
    }
    function migrate() {
        const s = read(); if (s.migratedEye) { return; }
        const eyeDirs = [path.join(paths.dataDir(), 'eye'), path.join(paths.dataDirLegacy(), 'eye')];
        const custom = eyeDirs.some(d => {
            if (paths.isFile(path.join(d, 'custom.png'))) { return true; }
            try { return !!JSON.parse(fs.readFileSync(path.join(d, 'state.json'), 'utf8')).custom; } catch (err) { return false; }
        });
        if (custom) {
            const original = paths.pristineEye(); if (!paths.isFile(original)) { throw packages.fail('Stock eye is missing; cannot migrate custom eyes'); }
            const buf = fs.readFileSync(original);
            paths.eyeTextures().forEach(f => { try { fs.chmodSync(f, 0o666); } catch (err) { /* write reports failure */ } fs.writeFileSync(f, buf); });
        }
        s.migratedEye = true; save(s);
    }
    function start() {
        try { migrate(); } catch (err) { console.warn('[themes] eye migration failed:', err.message); return; }
        // Offline start: a theme the Store blocked (cached list) starts as the stock look, before the renderer applies anything.
        try {
            const s = read();
            if (activeBlocked(s)) {
                const old = s.active; s.active = null; save(s);
                if (old.revision && !s.themes.some(t => t.revision === old.revision)) { removeTree(dir(old.revision)); }
            }
        } catch (err) { console.warn('[themes] Store blocked list at start:', err.message); }
        renderer.start(() => mutate(operation => {
            const s = read(); const theme = activeTheme(s); if (theme) { check(theme.manifest); }
            return renderer.prepare(theme, theme && dir(theme.revision)).then(p => {
                try { operation.check(); } catch (err) { if (renderer.discard) { renderer.discard(p); } throw err; }
                return renderer.apply(p).then(value => {
                    eyeMode(!!(s.active && (s.active.builtin || s.active.mix && s.active.mix.eye === builtinEye.ID)), theme); return value;
                });
            });
        }));
    }
    return { inventory: inventory, catalog: catalog, addSource: addSource, removeSource: removeSource, addLocalEntry: addLocalEntry, star: star,
        refresh: refreshSources, details: details, banner: banner, upload: upload, install: install,
        activate: activate, remove: remove, asset: asset, start: start, compatibility: compat, progress: progress };
}
const instance = create();
module.exports = Object.assign(instance, { create: create, compare: compare, SKILL_MINIMUM: SKILL_MINIMUM, tbdVersion: tbdVersion, REFRESH_MS: REFRESH_MS });
