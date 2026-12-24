'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
class Node {
    constructor(tag) { this.tagName = tag; this.children = []; this.events = {}; this.attrs = {}; this._text = ''; }
    set textContent(text) { this._text = String(text); this.children = []; }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    appendChild(node) { this.children.push(node); node.parentNode = this; return node; }
    addEventListener(type, handler) { this.events[type] = handler; }
    setAttribute(name, value) { this.attrs[name] = value; }
    removeAttribute(name) { delete this.attrs[name]; if (name === 'value') delete this.value; }
    focus() { document.activeElement = this; }
    click() { this.clicked = true; }
    contains(node) { return this === node || this.children.some(c => c.contains(node)); }
    querySelectorAll(selector) { return all(this).filter(c => c.tagName === 'button' || c.tagName === 'a' && c.href); }
}
function all(node) { return node.children.reduce((list, c) => list.concat(c, all(c)), []); }
const ids = {}; const body = new Node('body');
for (const id of ['store-sort-field', 'store-sort-order', 'store-content', 'themes-summary', 'theme-file', 'edit-main-menu', 'store-skill-list', 'upload-store-zip', 'store-sources', 'store-list', 'store-switch', 'store-tab-themes', 'store-tab-skills', 'store-themes', 'store-skills', 'store-options', 'store-options-menu', 'store-options-button', 'manage-storefronts', 'store-management', 'close-store-management', 'theme-details', 'theme-details-title', 'theme-details-meta', 'theme-details-readme', 'theme-details-about', 'store-tab-voices', 'store-voices', 'store-voice-list', 'voices-summary', 'voice-offer', 'voice-offer-text', 'voice-offer-yes', 'voice-offer-no', 'skill-settings', 'skill-settings-close']) {
    ids[id] = body.appendChild(new Node('div'));
}
ids['store-sort-field'].value = 'votes';
const close = ids['theme-details'].appendChild(new Node('button'));
ids['store-options-menu'].hidden = true; ids['store-management'].hidden = true;
ids['store-options'].appendChild(ids['store-options-button']); ids['store-options'].appendChild(ids['store-options-menu']);
ids['store-options-menu'].appendChild(ids['manage-storefronts']); ids['store-management'].appendChild(ids['close-store-management']);
const documentEvents = {};
const document = { body, activeElement: close, createElement: tag => new Node(tag), createTextNode: text => Object.assign(new Node('#text'), { textContent: text }),
    addEventListener: (type, handler) => documentEvents[type] = handler,
    querySelectorAll: () => [],
    querySelector: selector => selector === '#theme-details [data-action="close-theme-details"]' ? close : ids[selector.slice(1)] };
const asked = [];   // BEacon's popup (dialog.js): answers Remove / Add with the stored link
const timers = []; const window = { clearInterval: () => {}, setInterval: (fn, delay) => { timers.push({ fn, delay }); return timers.length; },
    BEaconDialog: { ask: options => { asked.push(options); return Promise.resolve({ checked: false, value: 'https://github.com/ZaneThePython/Astra' }); } } }; const calls = [], errors = [], messages = [];
const theme = { id: 'theme-id', revision: 'revision', manifest: { name: 'Astra', version: '1.0.0', supported: '3.1.6' }, compatibility: { status: 'compatible' },
    images: { 'face/eye.png': { width: 500, height: 500 } }, active: false, pending: false, origin: { kind: 'zip' } };
let inventory = { active: null, live: { live: true }, themes: [theme] };
const catalog = { sources: [{ id: 'source-id', url: 'https://example.com/manifest.json', refreshedAt: '2026-10-10T12:00:00Z' }],
    entries: [{ id: 'entry-id', name: 'Astra', description: 'A description', bannerUrl: 'https://example.com/banner.png', manifest: theme.manifest, compatibility: { status: 'compatible' } }] };
async function api(method, url, data) {
    calls.push({ method, url, data });
    if (url === '/api/themes') return inventory;
    if (url === '/api/store') return catalog;
    if (url.startsWith('/api/store/details')) return { manifest: theme.manifest, readmeUrl: 'https://raw.githubusercontent.com/owner/Astra/commit/README.md',
        readme: '# Astra\n\n<script>alert(1)</script>\n\n[bad](javascript:alert) [safe](https://example.com)\n\n![Preview](https://example.com/preview.png)\n\n![Relative](images/preview.png)\n\n```\n<img onerror=alert(1)>\n```' };
    if (url === '/api/themes/apply') { inventory = Object.assign({}, inventory, { active: data.id, themes: inventory.themes.map(t => Object.assign({}, t, { active: t.id === data.id })) }); return inventory; }
    if (url === '/api/store/refresh') return catalog;
    return {};
}
let fetchMode = 'ok'; let apiMode = 'ok'; let installResolve, installReject, progressData;
const fetch = (url, options) => {
    calls.push({ method: options.method, url });
    if (fetchMode === 'throw') throw new Error('Connection failed');
    if (fetchMode === 'hang') return new Promise(() => {});
    return Promise.resolve({ ok: fetchMode !== 'error', status: fetchMode === 'error' ? 500 : 200,
        text: () => Promise.resolve(fetchMode === 'invalid' ? '<html>bad gateway</html>' : JSON.stringify(fetchMode === 'error' ? { error: 'Disk full' } : { installed: theme.id })) });
};
new Function('window', 'document', 'fetch', 'confirm', fs.readFileSync(path.join(__dirname, '../@be/be/beacon/public/themes.js'), 'utf8'))(window, document, fetch, () => true);
const ui = window.BEaconThemes.create({ api: (method, url, data) => {
    if (apiMode === 'progress' && url === '/api/themes/install') {
        progressData = { id: data.requestId, state: 'downloading', received: 5120, total: 10240, percent: 50 };
        return new Promise((resolve, reject) => { installResolve = resolve; installReject = reject; });
    }
    if (url.startsWith('/api/themes/progress')) return Promise.resolve(progressData || { state: 'idle' });
    if (apiMode === 'hang') return new Promise(() => {});
    if (apiMode === 'error') return Promise.reject(new Error('Connection lost'));
    return api(method, url, data);
}, requestTimeout: 100, progressPollInterval: 5, toast: text => messages.push(text), reportError: error => errors.push(error), prompt: () => Promise.resolve('https://github.com/ZaneThePython/Astra') });
async function run() {
    await ui.loadStore(false);
    assert(!calls.some(call => call.url.indexOf('/api/github') === 0), 'The Store needs no GitHub sign-in');
    assert.strictEqual(timers.length, 1); assert.strictEqual(timers[0].delay, 1800000, 'Refresh every 30 minutes');
    assert.strictEqual(ids['store-list'].children.length, 4, 'Installed/catalog matches appear once, alongside None, the built-in 3D Eye and the mix card');
    const stock = ids['store-list'].children[0]; assert(stock.textContent.includes('None'));
    assert.strictEqual(all(stock).find(n => n.tagName === 'img').src, 'theme-none.svg');
    assert(all(stock).find(n => n.tagName === 'button').disabled, 'None is initially active');
    assert.strictEqual(ids['store-skills'].hidden, true); assert.strictEqual(ids['store-tab-themes'].attrs['aria-selected'], 'true');
    const eye = ids['store-list'].children[1]; assert(eye.textContent.includes('3D Eye') && eye.textContent.includes('Built in'));
    const eyeBanner = all(eye).find(n => n.tagName === 'img'); assert.strictEqual(eyeBanner.src, 'theme-3d-eye.png', 'The 3D Eye banner is the real eye'); assert.strictEqual(eyeBanner.className, 'store-banner-image');
    assert(!all(eye).find(n => n.tagName === 'button').disabled, 'The 3D Eye is not active while None is');
    assert(!all(eye).some(n => n.textContent === 'Remove' || n.textContent === 'Details'), 'The built-in theme cannot be removed');
    const card = ids['store-list'].children[2]; assert.strictEqual(card.className, 'store-card');
    assert(all(card).some(n => n.tagName === 'h3' && n.textContent === 'Astra'));
    const banner = all(card).find(n => n.tagName === 'img'); assert(banner.src.startsWith('/api/store/banner?id=entry-id'));
    banner.onerror(); assert.strictEqual(banner.hidden, true, 'Missing or invalid banners retain a fallback');
    const beforeSwitch = calls.length; ids['store-tab-skills'].onclick();
    assert(ids['store-switch'].className.includes('is-skills')); assert.strictEqual(ids['store-themes'].hidden, true);
    assert.strictEqual(ids['store-skills'].hidden, false); assert.strictEqual(calls.length, beforeSwitch, 'Skills tab has no install API calls');
    await ui.loadStore(false); assert.strictEqual(ids['store-skills'].hidden, false, 'Refresh preserves the selected tab');
    assert.strictEqual(ids['store-tab-voices'].hidden, true, 'Voices tab hidden while voices are off');
    ids['store-tab-skills'].events.keydown({ key: 'ArrowLeft', preventDefault() {} });
    assert.strictEqual(ids['store-themes'].hidden, false); assert.strictEqual(document.activeElement, ids['store-tab-themes']);
    const remove = all(ids['store-list']).find(n => n.tagName === 'button' && n.textContent === 'Remove');
    assert(remove && !remove.disabled, 'Matching installed version offers Remove');
    await remove.onclick(); assert(calls.some(c => c.method === 'DELETE' && c.url === '/api/themes?id=theme-id'));
    assert.deepStrictEqual([asked[asked.length - 1].title, asked[asked.length - 1].cancel, asked[asked.length - 1].ok, asked[asked.length - 1].check], ['Remove Astra?', 'Keep', 'Remove', null], 'themes have no saved data to ask about');
    catalog.entries[0].release = { id: 20, tag: 'v2.0.0' };
    theme.origin = Object.assign({}, theme.origin, { release: { id: 10, tag: 'v1.0.0' } });
    await ui.loadStore(false);
    assert(all(ids['store-list']).some(n => n.textContent === 'Update'), 'New release offers Update without a manifest-version change');
    // An update that can't install (needs a newer version) still leaves a working Remove button.
    catalog.entries[0].compatibility = { status: 'incompatible' };
    await ui.loadStore(false);
    const blockedUpdate = all(ids['store-list']).find(n => n.tagName === 'button' && n.textContent === 'Update');
    const removeBeside = all(ids['store-list']).find(n => n.tagName === 'button' && n.textContent === 'Remove');
    assert(blockedUpdate && blockedUpdate.disabled, 'Blocked update is disabled');
    assert(removeBeside && !removeBeside.disabled, 'Remove is offered next to a blocked update');
    const deletesBefore = calls.filter(c => c.method === 'DELETE').length;
    await removeBeside.onclick(); assert.strictEqual(calls.filter(c => c.method === 'DELETE').length, deletesBefore + 1, 'Remove deletes the installed item');
    delete catalog.entries[0].compatibility;
    theme.origin.release = { id: 20, tag: 'v2.0.0' };
    await ui.loadStore(false);
    assert(all(ids['store-list']).some(n => n.textContent === 'Remove'), 'Current installed release does not offer Update');
    // Installed a newer release than a stale Store listing shows: no "update" back to the older one.
    theme.origin.release = { id: 30, tag: 'v2.0.1' }; theme.manifest = Object.assign({}, theme.manifest, { version: '2.0.1' });
    await ui.loadStore(false);
    assert(!all(ids['store-list']).some(n => n.textContent === 'Update'), 'Older Store listing does not offer Update');
    theme.origin.release = { id: 20, tag: 'v2.0.0' }; theme.manifest = Object.assign({}, theme.manifest, { version: catalog.entries[0].manifest ? catalog.entries[0].manifest.version : theme.manifest.version });
    // Opening the Store asks for a quiet, server-throttled refresh so listings do not go stale.
    const refreshesBefore = calls.filter(c => c.url === '/api/store/refresh').length;
    await ui.loadStore(); await new Promise(r => setTimeout(r, 0));
    assert(calls.filter(c => c.url === '/api/store/refresh' && c.data && c.data.automatic === true).length > 0 && calls.filter(c => c.url === '/api/store/refresh').length > refreshesBefore, 'Opening the Store refreshes stale listings');
    delete catalog.entries[0].release;
    catalog.entries[0].manifest = Object.assign({}, theme.manifest, { version: '1.1.0' });
    await ui.loadStore(false);
    const install = all(ids['store-list']).find(n => n.tagName === 'button' && n.textContent === 'Update');
    await install.onclick(); assert(calls.some(c => c.url === '/api/themes/install' && c.data.entryId === 'entry-id'));
    const messagesBeforeRefresh = messages.length;
    await timers[0].fn(); assert(calls.some(c => c.url === '/api/store/refresh'));
    assert.strictEqual(messages.length, messagesBeforeRefresh, 'Periodic refresh is quiet');
    assert.strictEqual(timers.length, 1, 'Only one refresh timer across reloads');
    ids['store-options-button'].onclick(); assert.strictEqual(ids['store-options-menu'].hidden, false);
    assert.strictEqual(ids['store-options-button'].attrs['aria-expanded'], 'true');
    documentEvents.click({ target: body }); assert.strictEqual(ids['store-options-menu'].hidden, true);
    ids['store-options-button'].onclick(); ids['manage-storefronts'].onclick();
    assert.strictEqual(ids['store-management'].hidden, false); assert.strictEqual(ids['store-options-menu'].hidden, true);
    ids['store-management'].events.click({ target: ids['close-store-management'] });
    assert.strictEqual(ids['store-management'].hidden, false, 'Clicks inside management do not dismiss it');
    ids['store-management'].events.keydown({ key: 'Escape' });
    assert.strictEqual(ids['store-management'].hidden, true, 'Escape closes management');
    assert.strictEqual(document.activeElement, ids['store-options-button']);
    ids['store-options-button'].onclick(); ids['upload-store-zip'].onclick();
    assert(ids['theme-file'].clicked); assert.strictEqual(ids['store-options-menu'].hidden, true);
    await ui.upload({ name: 'Astra.zip', size: 100 });
    assert(calls.some(c => c.url.startsWith('/api/store/upload')));
    assert(!calls.some(c => c.url === '/api/themes/apply'), 'Upload/install must not activate a theme');
    await ui.addSource(); assert(calls.some(c => c.url === '/api/store/sources' && c.data.url === 'https://github.com/ZaneThePython/Astra'));
    const details = all(ids['store-list']).find(n => n.tagName === 'button' && n.textContent === 'Details');
    await details.onclick();
    assert.strictEqual(ids['theme-details'].hidden, false);
    assert(ids['theme-details-meta'].textContent.includes('Needs version 3.1.6 or newer'));
    assert(!ids['theme-details-meta'].textContent.includes('jibo-tbd'));
    ids['theme-details'].events.click({ target: close }); assert.strictEqual(ids['theme-details'].hidden, false);
    ids['theme-details'].events.click({ target: ids['theme-details'] }); assert.strictEqual(ids['theme-details'].hidden, true);
    await details.onclick();
    const nodes = all(ids['theme-details-readme']);
    assert(!nodes.some(n => n.tagName === 'script'));
    const readmeImages = nodes.filter(n => n.tagName === 'img'); assert.strictEqual(readmeImages.length, 2);
    assert.strictEqual(readmeImages[0].src, 'https://example.com/preview.png'); assert.strictEqual(readmeImages[0].alt, 'Preview');
    assert.strictEqual(readmeImages[1].src, 'https://raw.githubusercontent.com/owner/Astra/commit/images/preview.png');
    assert.strictEqual(readmeImages[0].loading, 'lazy'); readmeImages[0].onerror(); assert(readmeImages[0].hidden);
    assert.strictEqual(nodes.filter(n => n.tagName === 'a').length, 1);
    assert.strictEqual(nodes.find(n => n.tagName === 'a').href, 'https://example.com');
    assert(ids['theme-details-readme'].textContent.includes('<script>alert(1)</script>'));
    ids['theme-details'].events.keydown({ key: 'Escape' }); assert.strictEqual(ids['theme-details'].hidden, true);
    const apply = all(ids['store-list']).find(n => n.className === 'btn btn-primary store-apply');
    await apply.onclick(); assert(calls.some(c => c.url === '/api/themes/apply' && c.data.id === theme.id));
    assert(all(ids['store-list']).some(n => n.className === 'btn btn-primary store-apply' && n.textContent === 'Active' && n.disabled));
    const noneApply = all(ids['store-list'].children[0]).find(n => n.tagName === 'button' && n.textContent === 'Apply');
    await noneApply.onclick(); assert(calls.some(c => c.url === '/api/themes/apply' && c.data.id === null));
    const eyeApply = all(ids['store-list'].children[1]).find(n => n.tagName === 'button' && n.textContent === 'Apply');
    await eyeApply.onclick(); assert(calls.some(c => c.url === '/api/themes/apply' && c.data.id === '3d-eye'));
    assert.strictEqual(ids['themes-summary'].textContent, 'Active theme: 3D Eye');
    assert(all(ids['store-list'].children[1]).find(n => n.tagName === 'button' && n.textContent === 'Active').disabled, '3D Eye shows as Active');
    assert(!all(ids['store-list'].children[0]).find(n => n.tagName === 'button').disabled, 'None is offered again');
    const entries = catalog.entries; catalog.entries = [];
    inventory = Object.assign({}, inventory, { themes: [theme, Object.assign({}, theme, { id: 'local-zip', manifest: { name: 'ZIP Only', version: '1.0.0' }, images: { 'banner.png': {} }, readme: '# ZIP Only\n\nLocal description.' })] });
    await ui.loadStore(false);
    assert.strictEqual(ids['store-list'].children.length, 5, 'Installed themes remain without their storefront');
    // Advanced: mix the eye, menus and sounds from different themes.
    const mixCard = ids['store-list'].children[4]; assert(mixCard.textContent.includes('Advanced: mix themes'));
    const selects = all(mixCard).filter(n => n.tagName === 'select');
    assert.deepStrictEqual(selects.map(n => n.id), ['theme-mix-eye', 'theme-mix-menu', 'theme-mix-extras']);
    assert.deepStrictEqual(selects[0].children.map(o => o.textContent), ['None', '3D Eye', 'Astra', 'ZIP Only'], 'the eye can also be the 3D Eye');
    assert.deepStrictEqual(selects[1].children.map(o => o.textContent), ['None', 'Astra', 'ZIP Only']);
    selects[0].value = '3d-eye'; selects[1].value = 'local-zip'; selects[2].value = 'theme-id';
    await all(mixCard).find(n => n.tagName === 'button').onclick();
    assert(calls.some(c => c.url === '/api/themes/apply' && c.data.id === 'mix' && JSON.stringify(c.data.mix) === JSON.stringify({ eye: '3d-eye', menu: 'local-zip', extras: 'theme-id' })));
    const localCard = ids['store-list'].children[3]; assert(localCard.textContent.includes('ZIP Only') && localCard.textContent.includes('Local description.'));
    assert(all(localCard).find(n => n.tagName === 'img').src.includes('/api/themes/asset?id=local-zip&name=banner.png'));
    assert(all(localCard).some(n => n.textContent === 'Remove') && all(localCard).some(n => n.textContent === 'Apply'));
    catalog.entries = entries;
    await ui.upload({ name: 'bad.txt', size: 10 }); assert.strictEqual(errors.length, 1);
    await ui.upload({ name: 'big.zip', size: 33 * 1024 * 1024 }); assert.strictEqual(errors.length, 2);
    for (fetchMode of ['throw', 'error', 'invalid', 'hang']) {
        const before = errors.length;
        await ui.upload({ name: 'Astra.zip', size: 100 });
        assert.strictEqual(errors.length, before + 1, 'Upload failure is reported: ' + fetchMode);
        assert(/ZIP upload (failed|timed out)/.test(errors[errors.length - 1].message));
        fetchMode = 'ok'; const callsBefore = calls.length;
        await ui.upload({ name: 'Astra.zip', size: 100 });
        assert(calls.length > callsBefore, 'Upload unlocks after failure');
    }
    apiMode = 'hang'; await assert.rejects(ui.refreshStore(), /timed out/);
    apiMode = 'ok'; await ui.refreshStore();
    apiMode = 'error'; await assert.rejects(ui.refreshStore(), /Connection lost/);
    apiMode = 'ok'; await ui.refreshStore();
    const retryButton = all(ids['store-list']).find(n => n.className === 'btn btn-primary store-apply' && !n.disabled);
    apiMode = 'hang'; await retryButton.onclick(); assert.strictEqual(retryButton.disabled, false, 'Failed actions release buttons');
    apiMode = 'ok'; await retryButton.onclick();
    catalog.sources[0].error = 'Unable to download manifest';
    const beforeStoreError = errors.length; await ui.refreshStore();
    assert.strictEqual(errors.length, beforeStoreError + 1, 'Source errors returned with cached entries are reported');
    assert(errors[errors.length - 1].message.includes('Unable to download manifest'));
    delete catalog.sources[0].error;
    apiMode = 'progress'; await ui.loadStore(false);
    let progressButton = all(ids['store-list']).find(n => n.textContent === 'Update' && n.tagName === 'button');
    const runningInstall = progressButton.onclick();
    await new Promise(resolve => setTimeout(resolve, 15));
    let progressBar = all(ids['store-list']).find(n => n.tagName === 'progress');
    assert.strictEqual(progressBar.value, 50, 'Download bytes update the card progress bar');
    assert(ids['store-list'].textContent.includes('Downloading… 50%'));
    await ui.loadStore(false);
    progressButton = all(ids['store-list']).find(n => n.textContent === 'Update' && n.tagName === 'button');
    assert(progressButton.disabled, 'Refresh preserves the in-progress button state');
    progressData = Object.assign({}, progressData, { total: null, percent: null, received: 1024 * 1024 });
    await new Promise(resolve => setTimeout(resolve, 15));
    progressBar = all(ids['store-list']).find(n => n.tagName === 'progress');
    assert.strictEqual(progressBar.value, undefined, 'Unknown totals use indeterminate progress');
    assert(ids['store-list'].textContent.includes('1.0 MB'));
    installReject(new Error('Download interrupted')); await runningInstall;
    assert(!progressButton.disabled, 'Interrupted downloads release refreshed buttons');
    assert(ids['store-list'].textContent.includes('Download failed'));
    const retryInstall = progressButton.onclick(); await new Promise(resolve => setTimeout(resolve, 10));
    installResolve({ installed: theme.id }); await retryInstall;
    assert(!all(ids['store-list']).some(n => n.tagName === 'progress'), 'Successful installation clears download progress');
    apiMode = 'ok';
    const imageTest = new Node('div');
    window.BEaconThemes.markdown(imageTest, 'Before ![](https://example.com/empty.png) after\n\n' +
        '- ![Local eye](./face/eye.png)\n\n![Unsafe](javascript:alert) ![Data](data:image/png;base64,test) ![File](file:///tmp/x.png)\n\n' +
        '![Unresolved](missing.png)\n\n`![Code](https://example.com/code.png)`\n\n```\n![Fenced](https://example.com/fenced.png)\n```',
        { images: { 'face/eye.png': {} }, assetBase: '/api/themes/asset?id=theme-id&name=' });
    const safeImages = all(imageTest).filter(n => n.tagName === 'img'); assert.strictEqual(safeImages.length, 2);
    assert.strictEqual(safeImages[0].alt, '');
    assert.strictEqual(safeImages[1].src, '/api/themes/asset?id=theme-id&name=face%2Feye.png');
    assert(imageTest.textContent.includes('Unsafe') && imageTest.textContent.includes('Unresolved'));
    const html = fs.readFileSync(path.join(__dirname, '../@be/be/beacon/public/index.html'), 'utf8');
    const app = fs.readFileSync(path.join(__dirname, '../@be/be/beacon/public/app.js'), 'utf8');
    assert(html.includes('data-panel="store"'));
    assert(!/data-panel="(?:themes|skills)"|panel-themes|panel-skills|themes-list|skills-list|theme-drop/.test(html + app));
    assert(html.includes('Upload ZIP') && app.includes("name === 'themes' || name === 'skills'"));
    assert(html.indexOf('src="themes.js"') < html.indexOf('src="app.js"'));
    assert(!/panel-eye|eye-file|\/api\/eye/.test(html + app));
    assert(html.includes('potential malware') && html.includes('store-skill-list') && html.includes('role="tablist"'));
    const css = fs.readFileSync(path.join(__dirname, '../@be/be/beacon/public/app.css'), 'utf8');
    assert(css.includes('transform: translateX(100%)') && css.includes('prefers-reduced-motion'));
    assert(css.includes('main.is-store { max-width: none') && app.includes("classList.toggle('is-store', name === 'store')"));
    // 5x1 Store listings: a star button (BEaker counts it), and "Sort by <field> going <order>".
    catalog.sources = [{ id: 'official', url: 'https://store.5x1.com/manifest.json', refreshedAt: '2026-10-10T12:00:00Z' }];
    catalog.entries = [{ id: 'few', sourceId: 'official', name: 'Few', url: 'https://github.com/a/few', stars: 2, starred: true, manifest: { name: 'Few', version: '1.0.0' }, compatibility: { status: 'compatible' } },
        { id: 'many', sourceId: 'official', name: 'Many', url: 'https://github.com/a/many', stars: 9, manifest: { name: 'Many', version: '1.0.0' }, compatibility: { status: 'compatible' } }];
    inventory = { active: null, live: { live: true }, themes: [] };
    await ui.loadStore(false);
    const names = () => ids['store-list'].children.map(c => (all(c).find(n => n.className === 'store-card-name') || {}).textContent).filter(Boolean);
    assert.deepStrictEqual(ids['store-sort-order'].children.map(o => o.textContent), ['highest to lowest', 'lowest to highest']);
    ids['store-sort-order'].value = 'desc';
    await ui.loadStore(false); assert.deepStrictEqual(names().slice(0, 4), ['None', '3D Eye', 'Many', 'Few'], 'votes, highest first; stock choices stay first');
    ids['store-sort-order'].value = 'asc'; ids['store-sort-order'].onchange(); assert.deepStrictEqual(names().slice(2, 4), ['Few', 'Many']);
    ids['store-sort-field'].value = 'name'; ids['store-sort-field'].onchange();
    assert.deepStrictEqual(ids['store-sort-order'].children.map(o => o.textContent), ['A to Z', 'Z to A'], 'name has its own orders');
    ids['store-sort-order'].value = 'desc'; ids['store-sort-order'].onchange(); assert.deepStrictEqual(names().slice(2, 4), ['Many', 'Few']);
    const stars = all(ids['store-list']).filter(n => n.className === 'store-star');
    assert.strictEqual(stars.length, 2); assert.strictEqual(stars[0].textContent, '☆ 9'); assert.strictEqual(stars[1].textContent, '★ 2');
    assert.strictEqual(stars[1].attrs['aria-pressed'], 'true'); assert.strictEqual(stars[0].attrs['aria-label'], 'Star Many (9 stars)');
    calls.length = 0; await stars[0].onclick();
    assert.deepStrictEqual(calls.filter(c => c.url === '/api/store/star').map(c => c.data), [{ id: 'many', starred: true }]);
    ids['store-sort-field'].value = 'votes';
    // Blocked by the 5x1 Store: the listing is hidden; the installed theme is greyed out, says why (as plain text) and can be removed.
    const reason = '<img src=x onerror=alert(1)> Removed for graphics featuring gore.';
    const goryTheme = Object.assign({}, theme, { id: 'gory-id', manifest: { name: 'Gory', version: '1.0.0' }, origin: { kind: 'store', url: 'https://github.com/a/gory' },
        compatibility: { status: 'incompatible', blocked: true, message: reason } });
    inventory = { active: null, live: { live: true }, themes: [goryTheme] };
    catalog.entries.push({ id: 'gory', sourceId: 'official', name: 'Gory', url: 'https://github.com/a/gory', manifest: goryTheme.manifest, compatibility: goryTheme.compatibility },
        { id: 'hidden', sourceId: 'official', name: 'Hidden', url: 'https://github.com/a/hidden', manifest: { name: 'Hidden', version: '1.0.0' }, compatibility: { status: 'incompatible', blocked: true, message: 'x' } });
    await ui.loadStore(false);
    assert(!names().includes('Hidden'), 'Blocked listings are hidden');
    const gory = ids['store-list'].children.filter(c => all(c).some(n => n.className === 'store-card-name' && n.textContent === 'Gory'));
    assert.strictEqual(gory.length, 1, 'An installed blocked theme shows once'); assert(gory[0].className.includes('store-card-blocked'));
    assert(all(gory[0]).some(n => n.textContent === 'Turned off by the 5x1 Store'));
    assert(all(gory[0]).some(n => n.tagName === 'p' && n.textContent === reason && !n.children.length), 'The reason is literal text');
    assert(!all(gory[0]).some(n => n.tagName === 'img' && n.src === 'x'), 'HTML in the reason is never parsed');
    const goryButtons = all(gory[0]).filter(n => n.tagName === 'button');
    assert(goryButtons.some(b => b.textContent === 'Remove' && !b.disabled), 'Remove stays available');
    assert(goryButtons.some(b => b.textContent === 'Apply' && b.disabled), 'A blocked theme cannot be applied');
    console.log('Theme/store UI flows, separate upload/apply, source input, README sanitization and modal dismissal passed');
}
run().catch(e => { console.error(e); process.exitCode = 1; });
