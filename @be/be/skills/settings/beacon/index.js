'use strict';
// Settings › More Settings: BEacon on Jibo's own screen, in big cards. Every setting is read and saved through BEacon's own
// API (requests from Jibo himself need no login), so the web page and this never disagree. docs/beacon.md has the details.
const http = require('http');
const jibo = require('jibo');
const password = require('../../../beacon/lib/password');
const screens = require('./screens');
const ui = require('./ui');
const BACK = require('./parts').BACK;

const PORT = Number(process.env.BEACON_PORT) || 8123, KEEP = 30, FRESH = 60000, WIDEST = 1000;

function request(method, path, body) {
    return new Promise((resolve, reject) => {
        const jpeg = Buffer.isBuffer(body), data = body === undefined ? null : jpeg ? body : JSON.stringify(body);
        const req = http.request({ host: '127.0.0.1', port: PORT, method: method, path: path, headers: data ? { 'Content-Type': jpeg ? 'image/jpeg' : 'application/json', 'Content-Length': Buffer.byteLength(data) } : {} }, res => {
            const chunks = []; res.on('data', c => chunks.push(c)); res.on('error', reject);
            res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(chunks) }));
        });
        req.setTimeout(150000, () => req.abort()); // a skill download answers only when it is done
        req.on('error', () => reject(new Error('BEacon isn\u2019t answering. Try again in a moment.'))); req.end(data);
    });
}

class App {
    // host: { id, address(), redirect(skill, options), returned(view), leave() } from Settings.
    constructor(view, host, log) {
        this.host = host; this.log = log; this.stack = []; this.pictures = {}; this.order = []; this.token = 0; this.state = {};
        this.ui = new ui.UI(view, path => this.image(path), () => this.leave());
        this.screens = screens(this);
        this.image(BACK).catch(() => {}); // ready before the first page that has one
        ui.fonts().then(() => { if (!this.closed) { this.go(password.enabled() ? 'unlock' : 'home'); } });
    }
    api(method, path, body) {
        return request(method, '/api/' + path, body).then(res => {
            let data = null; try { data = JSON.parse(res.body.toString('utf8')); } catch (err) { /* not JSON */ }
            if (res.status < 400) { return data; }
            const err = new Error((data && data.error) || 'That didn\u2019t work (' + res.status + ').'); err.status = res.status; err.detail = data && data.detail; throw err;
        });
    }
    get(path) { return this.api('GET', path); }
    // Pictures come through a blob, so drawing them never locks the canvas. The last few are kept, already decoded and no
    // larger than needed: a Store banner can be many times the size of the screen.
    image(path) {
        if (this.pictures[path]) { return this.pictures[path]; }
        const wait = this.pictures[path] = request('GET', path).then(res => new Promise((resolve, reject) => {
            if (res.status !== 200) { reject(new Error('no picture')); return; }
            const image = new window.Image(), url = window.URL.createObjectURL(new window.Blob([res.body], { type: res.type }));
            image.onload = () => {
                window.URL.revokeObjectURL(url); const k = Math.min(1, WIDEST / image.width), small = document.createElement('canvas'); small.width = Math.max(1, Math.round(image.width * k)); small.height = Math.max(1, Math.round(image.height * k));
                small.getContext('2d').drawImage(image, 0, 0, small.width, small.height); resolve(small);
            }; image.onerror = () => { window.URL.revokeObjectURL(url); reject(new Error('bad picture')); }; image.src = url;
        }));
        wait.catch(() => { delete this.pictures[path]; }); // tried again the next time it is shown
        this.order.push(path); if (this.order.length > KEEP) { delete this.pictures[this.order.shift()]; }
        return wait;
    }
    // People come with calendars, addresses and news topics, some of it from the cloud: kept for a minute, and after each change.
    people() { const p = this.state.people; return p && Date.now() - this.state.peopleAt < FRESH ? Promise.resolve(p) : this.get('people').then(d => this.keep(d)); }
    keep(data) { this.state.people = data; this.state.peopleAt = Date.now(); return data; }
    link(hash) { return 'http://' + (this.host.address() || 'jibo.local') + ':' + PORT + '/#' + hash; }

    // Screens are functions that return a screen, or a promise of one. The stack remembers each one's argument and scroll.
    go(name, arg) { this.remember(); this.stack.push({ name: name, arg: arg }); this.open('in'); }
    swap(name, arg) { this.stack[this.stack.length - 1] = { name: name, arg: arg }; this.open('in'); } // instead of this one
    back(steps) { if (this.stack.length <= (steps || 1)) { this.leave(); return; } this.stack.length -= steps || 1; this.open('back'); }
    refresh() { this.open(); }
    // Jibo's live camera window is drawn over the screen by his media service, so it has to be switched off when leaving.
    finder(box) {
        if (!box && !this.finding) { return; } this.finding = !!box;
        jibo.media.setViewfinder(!!box, box || {}, err => { if (err) { this.log.warn('BEacon camera window', err); } });
    }
    // A square photo from the middle of what Jibo sees; nothing is kept in his gallery.
    snap() {
        jibo.sound.play('Shutter_01');
        return new Promise((resolve, reject) => jibo.media.takePhoto((err, taken) => {
            const failed = () => reject(new Error('Jibo couldn\u2019t take a photo. Try again.')); if (err || !taken) { failed(); return; }
            const image = new window.Image(); image.onerror = failed; image.src = taken.url;
            image.onload = () => {
                const c = document.createElement('canvas'), side = Math.min(image.width, image.height); c.width = c.height = 384;
                c.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 384, 384); resolve(c);
            };
        }));
    }
    remember() { const top = this.stack[this.stack.length - 1]; if (top && this.ui.screen) { top.start = this.ui.screen.to; } }
    open(how) {
        const top = this.stack[this.stack.length - 1], token = ++this.token, slow = setTimeout(() => { if (token === this.token) { this.ui.toast('One moment\u2026', 60000); } }, 400);
        const done = () => { clearTimeout(slow); if (token !== this.token || this.closed) { return false; } this.ui.toast(); return true; };
        return Promise.resolve().then(() => this.screens[top.name](top.arg)).then(screen => {
            if (!done()) { return; } if (how) { screen.start = top.start || 0; } screen.back = screen.back || (() => this.back()); this.ui.show(screen, how); this.finder(screen.finder);
        }).catch(err => {
            if (!done()) { return; } this.log.warn('BEacon screen ' + top.name, err);
            if (how === 'in' && this.stack.length > 1) { this.stack.pop(); }
            this.ui.toast(err.message);
        });
    }
    // Saves something, then shows the screen again as it is now. Taps wait until it has answered.
    save(work, then) {
        if (this.saving) { return; } this.saving = true;
        const slow = setTimeout(() => this.ui.toast('One moment\u2026', 60000), 400);
        const end = () => { this.saving = false; clearTimeout(slow); this.ui.toast(); };
        Promise.resolve().then(work).then(value => { end(); if (!this.closed) { if (then) { then(value); } else { this.refresh(); } } },
            err => { end(); if (!this.closed) { this.log.warn('BEacon save', err); this.refresh(); this.ui.toast(err.message); } });
    }
    // Jibo's own keyboard. Resolves only when something was typed and Done pressed.
    type(options, use) {
        this.ui.hold();
        global.be.keyboard.open(options).then(text => {
            if (this.closed) { return; } const view = jibo.face.views.currentView;
            if (!view || !view.stage || view.id !== this.host.id) { this.leave(); return; }
            this.host.returned(view); this.ui.resume(view); if (text !== null) { use(text.trim()); }
        });
    }
    launch(skill, options) { this.host.redirect(skill, options || {}); }
    leave() { if (!this.closed && !this.left) { this.left = true; this.host.leave(); } }
    close() { this.closed = true; this.finder(null); this.ui.close(); }
}
module.exports = App;
