'use strict';
// Background Store refreshes save every banner to disk, and a refresh that finds the same release keeps it.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const themes = require('../@be/be/beacon/lib/themes');
const fixture = require('./theme-fixtures');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jibo-banner-preload-'));
const files = fixture.astra();
let release = { id: 1, tag: 'v1.0.0' }, fetched = 0, shrunk = 0;
const entry = () => ({ name: 'Astra', type: 'theme', url: 'https://github.com/x/Astra', manifest: JSON.parse(files['manifest.json']),
    bannerUrl: 'https://raw.githubusercontent.com/x/Astra/' + release.tag + '/banner.png', release: release });
const store = { catalog: () => Promise.resolve([entry()]), download: () => Promise.resolve({ files }),
    banner: () => { fetched++; return Promise.resolve(fixture.png()); } };
const runtime = { status: () => ({ live: true }), start() {}, prepare: theme => Promise.resolve({ theme }),
    apply: () => Promise.resolve(), discard() {} };
// Stands in for the renderer's canvas: a smaller JPEG.
const shrink = buf => { shrunk++; return Promise.resolve({ buf: Buffer.from('small'), ext: 'jpg' }); };
const manager = themes.create({ root, runtime, store, shrink, version: () => '3.2.2' });
const settle = () => new Promise(resolve => setTimeout(resolve, 50));

async function run() {
    await manager.refresh(null, true); await settle();
    assert.strictEqual(fetched, 1, 'a background refresh downloads the banner');
    const id = manager.catalog().entries[0].id, saved = await manager.banner(id);
    assert.strictEqual(shrunk, 1, 'the downloaded banner gets a small copy, once');
    assert(/\.small\.jpg$/.test(saved), 'the Store gets the small copy'); assert.strictEqual(fs.readFileSync(saved).toString(), 'small');
    await manager.refresh(); assert.strictEqual(await manager.banner(id), saved); assert.strictEqual(shrunk, 1);
    assert.strictEqual(fetched, 1, 'same release: the saved banner is reused');
    release = { id: 2, tag: 'v1.1.0' }; await manager.refresh(); await settle();
    assert.strictEqual(fetched, 1, 'a refresh from the page does not download banners');
    const fresh = await manager.banner(manager.catalog().entries[0].id);
    assert(/\.png$/.test(fresh) && fresh !== saved, 'a banner without its small copy yet is served as it is'); assert.strictEqual(fetched, 2, 'new release: new banner');
    await settle(); assert(/\.small\.jpg$/.test(await manager.banner(manager.catalog().entries[0].id)), 'its small copy follows in the background');
    console.log('theme banner preload tests passed');
}
run().catch(err => { console.error(err); process.exitCode = 1; });
