'use strict';
// BEacon on Jibo's screen: every screen builds from real-shaped data, uses icons that exist, and fits; the QR codes and the
// PIN's five tries work. Runs under host Node and the robot's Node 6.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');
process.env.TMPDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jibo-beacon-'));
const DIR = path.join(__dirname, '../@be/be/skills/settings/beacon');

// Just enough of Jibo and a canvas to lay screens out: letters are half as wide as they are tall.
const ctx = () => new Proxy({ measureText: function (t) { return { width: t.length * Number(/(\d+)px/.exec(this.font)[1]) * 0.5 }; }, createLinearGradient: () => ({ addColorStop: () => {} }), createRadialGradient: () => ({ addColorStop: () => {} }) },
    { get: (t, k) => k in t ? t[k] : () => {}, set: (t, k, v) => { t[k] = v; return true; } });
global.window = { Path2D: function (d) { assert.ok(d, 'an icon that is missing from icons.json'); }, addEventListener: () => {}, removeEventListener: () => {} };
global.document = { createElement: () => ({ getContext: ctx }) };
const load = Module._load; Module._load = function (name) { return name === 'jibo' ? { face: { views: {} }, sound: { exists: () => false } } : load.apply(this, arguments); };

const password = require('../@be/be/beacon/lib/password'), ui = require(DIR + '/ui'), makeScreens = require(DIR + '/screens'), qr = require(DIR + '/qr');
const release = id => ({ id: id, tag: 'v' + id }), manifest = (name, more) => Object.assign({ name: name, version: '1.0.0', type: 'skill', buttonColor: ['#FFD400', '#8A6F00'] }, more);
const entry = (id, name, more) => Object.assign({ id: id, sourceId: 's', type: 'skill', name: name, url: 'https://github.com/a/' + id, manifest: manifest(name), developer: 'someone', stars: 1, bannerUrl: 'x', release: release(2), readme: '# ' + name + '\n\nHello **there**.\n\n- one\n- two', compatibility: { status: 'compatible' } }, more);
const here = (id, name, more) => Object.assign({ id: id, packageName: '@be/' + id, manifest: manifest(name), images: {}, readme: '# x\n\nText', origin: { url: 'https://github.com/a/' + id, release: release(1), developer: 'someone' }, compatibility: { status: 'compatible' } }, more);
const settings = [{ id: 'a', type: 'boolean', label: 'Switch' }, { id: 'b', type: 'text', label: 'Words', maxLength: 20 }, { id: 'c', type: 'slider', label: 'Speed', min: 0, max: 1, step: 0.1 }, { id: 'd', type: 'image', label: 'Picture' }];
const member = (id, name, more) => Object.assign({ id: id, firstName: name, lastName: 'Lee', writtenName: name, type: 'member', canEdit: true, canRemove: true, canSetOwner: true, birthday: '2000-02-29', enrolled: { face: true }, calendar: { configured: true }, homeAddress: '1 Main St, Boston', workAddress: '2 Main St, Boston', disabledNewsTopics: ['world'] }, more);
const API = {
    store: { sources: [{ id: 's', url: 'https://store.5x1.com/manifest.json' }, { id: 'other', url: 'https://example.com/x.json' }], entries: [entry('one', 'One'), entry('two', 'A Skill With Quite A Long Name', { manifest: manifest('Two', { permissions: ['microphone', 'run-programs', 'new-thing'] }) }), entry('look', 'Look', { type: 'theme', burnInWarning: true }), entry('far', 'Far', { sourceId: 'other' })] },
    'skills/custom': { skills: [here('one', 'One', { manifest: manifest('One', { settings: settings }) }), here('zip', 'Zip', { origin: { kind: 'zip' }, compatibility: { status: 'incompatible', message: 'Made for an older Jibo' } })] },
    themes: { active: 'look', themes: [here('look', 'Look', { active: true }), here('old', 'Old', { active: false })] },
    people: { newsTopics: ['general', 'world', 'nation', 'business', 'technology', 'entertainment', 'science', 'sports', 'health'], members: [member('j', 'Jibo', { isJibo: true }), member('p1', 'Sam', { type: 'owner', canRemove: false }), member('p2', 'Alexandria-Josephine', { hasPhoto: true, photoUrl: '/x', birthday: null, calendar: null, homeAddress: null, workAddress: null, enrolled: null, disabledNewsTopics: undefined })] },
    'wake-time': { time: '07:23' }, menu: { favorite: 'clock', skills: [{ id: 'clock', label: 'Clock', iconUrl: '/x' }] }, 'skill-offers': { enabled: true }, captions: { enabled: false }, 'auto-update': { enabled: false }, 'bluetooth/chime': { sound: 'jibo', hasCustom: false },
    plex: { linked: true, library: { title: 'Music' } }, 'plex/libraries': { items: [{ title: 'Music', server: 'Home', key: '1' }] }, 'agent/settings': { provider: 'free', ready: true, memory: true, nickname: '' }, 'agent/memory': { entries: [{ id: 'a', text: 'Sam likes jazz' }, { id: 'b', text: 'x'.repeat(300) }] },
    'jibosync/status': { inCluster: true, robotId: 'Me-Too-Three-Four', last: { robots: [{ robotId: 'Eggshell-Mind-Zest-Twill', status: 'synced' }, { robotId: 'A-B-C-D', status: 'not in cluster' }] } }, tailscale: { enabled: true, authUrl: 'https://login.tailscale.com/a/ga044f9e88' }, 'camera-stream/settings': { enabled: false },
    'advanced-security': { enabled: false }, mode: { mode: '5x1', installed: true, running: true, outage: null }, units: { temperature: 'celsius' }, location: { location: { city: 'Boston' } }, 'skills/settings': { settings: settings, values: { a: true, b: '', c: 0.3, d: null } }
};
const app = { stack: [], state: {}, token: 1, job: { name: 'One', kind: 'skill', colors: ['#111111', '#222222'], percent: 10 }, ui: { toast: () => {} }, get: name => { const d = API[name.split('?')[0]]; return d ? Promise.resolve(JSON.parse(JSON.stringify(d))) : Promise.reject(new Error('no ' + name)); }, link: h => 'http://192.168.100.168:8123/#' + h };
app.people = () => app.get('people'); ['go', 'swap', 'back', 'leave', 'refresh', 'launch', 'save', 'type'].forEach(k => { app[k] = () => {}; });
const screens = makeScreens(app), seen = [];
function check(name, arg) {
    return Promise.resolve(screens[name](arg)).then(s => {
        seen.push(name); assert.ok(/^#[0-9a-f]{6}$/i.test(s.color), name + ' has a colour'); assert.strictEqual(typeof (s.back || app.back), 'function');
        s.nodes.forEach(n => {
            assert.ok([n.x, n.y, n.w, n.h].every(isFinite) && n.w > 0 && n.h > 0, name + ': a box without a size');
            if (!n.strip) { assert.ok(n.x >= 0 && n.y >= 0 && n.x + n.w <= ui.W && n.y + n.h <= ui.H, name + ': outside the screen ' + [n.x, n.y, n.w, n.h]); }
            if (n.tap && !n.strip) { assert.ok(n.w >= 90 && n.h >= 90, name + ': too small to tap ' + [n.w, n.h]); }
            n.repaint = () => {}; n.paint(ctx(), n.w, n.h, {});
        });
        return s;
    });
}
const skill = key => ({ kind: 'skill', key: key }), theme = key => ({ kind: 'theme', key: key });
const all = [['home'], ['phone'], ['store'], ['browse', { kind: 'skill' }], ['browse', { kind: 'theme' }], ['browse', { kind: 'skill', find: 'zzz' }], ['mine'], ['item', skill('one')], ['item', skill('two')], ['item', skill('zip')], ['item', theme('look')], ['item', theme('old')], ['about', skill('two')], ['asks', skill('two')], ['asks', skill('far')], ['marks', Object.assign({ then: 'use' }, theme('look'))],
    ['installing'], ['installed', { kind: 'skill', url: 'https://github.com/a/one' }], ['installed', { kind: 'theme', url: 'https://github.com/a/look' }], ['remove', skill('one')], ['remove', theme('look')], ['settings', { key: 'one' }], ['store-link'], ['slider', { name: 'Speed', setting: settings[2], value: 0.3, colors: ['#111111', '#222222'] }],
    ['people'], ['person', 'p1'], ['person', 'p2'], ['photo', 'p1'], ['photo-link', 'p1'], ['camera', 'p1'], ['shot', { id: 'p1', shot: { width: 384, height: 384 } }], ['learn', 'p2'], ['birthday', 'p1'], ['birthday', 'p2'], ['reports'], ['reports', 'p2'], ['news', 'p1'], ['news', 'p2'], ['weather', 'p1'], ['town', 'p1'], ['calendar', 'p1'], ['calendar', 'p2'], ['calendar-link', 'p1'], ['commute', 'p1'], ['commute', 'p2'], ['address', { id: 'p1', what: 'home' }], ['address', { id: 'p2', what: 'work' }], ['address-link', 'mbr-3a15342551d1477ba1ddd5d769c06d23'],
    ['jibo'], ['wake'], ['favorite'], ['chime'], ['chime-link'], ['music'], ['musicOff'], ['libraries'], ['chat'], ['ai'], ['ai-link'], ['memory'], ['connect'], ['sync'], ['anywhere'], ['privacy'], ['shield'], ['mode'], ['pin'], ['newPin'], ['newPin', '123456'], ['confirm', { section: 'jibo', side: { icon: 'lock' }, title: 'Sure?', yes: 'Yes', run: () => {} }]];
const run = all.reduce((chain, a) => chain.then(() => check(a[0], a[1])), Promise.resolve());

run.then(() => check('photo', 'p2')).then(s => {
    // Tapping through the photo screen never clears a photo: Clear only opens a question.
    const went = [], go = app.go, save = app.save; app.go = name => went.push(name); app.save = () => assert.fail('changed something without asking');
    s.nodes.filter(n => n.strip).forEach(n => n.tap()); app.go = go; app.save = save; assert.deepStrictEqual(went, ['camera', 'photo-link', 'confirm']);
}).then(() => {
    // The PIN: six numbers get the number pad, five wrong ones wait, other places aren't locked out with it.
    return password.set('135790').then(() => {
        assert.ok(password.enabled() && password.isPin());
        const miss = () => password.verify('000000', password.JIBO).then(() => assert.fail('let in'), err => err.status);
        return check('unlock').then(() => Promise.all([1, 2, 3, 4, 5, 6, 7].map(miss))); // all at once, like a script would
    }).then(got => {
        assert.deepStrictEqual(got, [401, 401, 401, 401, 401, 429, 429]); assert.strictEqual(password.triesLeft(password.JIBO), 0);
        return password.verify('135790', password.JIBO).then(() => assert.fail('locked, even with the right PIN'), err => assert.strictEqual(err.status, 429));
    }).then(() => check('unlock', true)).then(() => password.login('135790', { headers: {}, socket: { remoteAddress: '192.168.1.5' } })).then(id => {
        const phone = { headers: { cookie: 'beacon_session=' + id }, socket: { remoteAddress: '192.168.1.5' } }; assert.ok(password.check(phone));
        password.signOutAll(); assert.ok(!password.check(phone) && password.enabled());
        return password.set('letters too');
    }).then(() => { assert.ok(!password.isPin()); return check('unlock'); }).then(() => password.clear());
}).then(() => {
    API.plex = { code: 'WXYZ' }; return check('plex-code');
}).then(() => {
    // The 5x1 / Local switch: tap, drag, a failed save, and Local without its files.
    const sent = [], said = [], run = (s, ms) => { for (let t = 0; t < ms; t += 16) { s.tick(16); } }, later = () => new Promise(r => setTimeout(r, 0));
    const start = () => check('mode').then(s => { // pretend sprites, as drawn by ui.js
        s.nodes.forEach(n => { n.sprite = { transform: {}, scale: { set: function (x, y) { this.x = x; this.y = y; } } }; }); s.touch = s.nodes.filter(n => n.drag)[0]; s.thumb = s.nodes[s.nodes.findIndex(n => n.w === 368)]; run(s, 100); return s; });
    let fail = null; app.api = (method, name, body) => { sent.push(body.mode); return fail ? Promise.reject(fail) : Promise.resolve({ mode: body.mode, installed: true, running: true, outage: null }); }; app.ui = { toast: t => said.push(t) };
    let warned = null; app.go = (name, o) => { warned = o; };
    return start().then(s => {
        const left = s.thumb.sprite.x; s.touch.tap(100); run(s, 3000); assert.deepStrictEqual(sent, [], 'already on 5x1'); assert.strictEqual(s.thumb.sprite.x, left);
        s.touch.tap(700); assert.deepStrictEqual(sent, [], 'asks first'); warned.run(); // Use Local, which goes back to the switch
        return start().then(again => { s = again; return later(); }).then(() => { run(s, 3000); assert.deepStrictEqual(sent, ['local']); assert.strictEqual(s.thumb.sprite.x, left + 400); fail = new Error('no');
            for (let i = 0; i < 20; i++) { s.touch.drag(-20); s.tick(16); } s.touch.drop(); return later(); }).then(() => { run(s, 3000);
            assert.deepStrictEqual(sent, ['local', '5x1']); assert.ok(/still using Local/.test(said.pop())); assert.strictEqual(s.thumb.sprite.x, left + 400, 'snaps back'); });
    }).then(() => { API.mode = { mode: '5x1', installed: false, running: false, outage: null }; return start(); }).then(s => {
        const left = s.thumb.sprite.x; for (let i = 0; i < 40; i++) { s.touch.drag(20); s.tick(16); } assert.ok(s.thumb.sprite.x < left + 100, 'holds back'); s.touch.drop(); s.touch.tap(700); run(s, 3000);
        assert.strictEqual(sent.length, 2); assert.ok(/files aren/.test(said.pop())); assert.strictEqual(s.thumb.sprite.x, left);
        API.mode = { mode: '5x1', installed: true, running: true, outage: 'servers' }; return check('mode');
    }).then(() => { API.mode = { mode: 'local', installed: true, running: false, outage: null }; return check('mode'); });
}).then(() => {
    Object.keys(screens).forEach(n => assert.ok(seen.indexOf(n) >= 0, n + ' is not tested'));
    // The matrix was checked against real decoders; this keeps it from changing by accident.
    const rows = qr.matrix('http://192.168.7.168:8123/#store'), print = rows.map(r => r.map(d => d ? 1 : 0).join('')).join('\n');
    assert.strictEqual(rows.length, 25); assert.strictEqual(require('crypto').createHash('sha256').update(print).digest('hex').slice(0, 16), '13db812ff54019b8');
    assert.throws(() => qr.matrix('x'.repeat(107)), /Too long/);
    console.log('jibo-beacon: ' + seen.length + ' screens ok'); process.exit(0);
}).catch(err => { console.error(err); process.exit(1); });
