'use strict';
// Switching to Local asks first, on the web page and on Jibo's screen; going back to 5x1 doesn't.
const assert = require('assert'), fs = require('fs'), path = require('path');
const read = name => fs.readFileSync(path.join(__dirname, '../@be/be', name), 'utf8');
const settle = () => new Promise(done => setTimeout(done, 20));

function web(answer) {
    const element = value => { const on = {}, at = { 'data-value': value }; return { on: on, style: { setProperty() {} }, classList: { add() {}, remove() {}, toggle() {} }, clientWidth: 440, textContent: '',
        setAttribute(k, v) { at[k] = v; }, getAttribute: k => at[k] || null, appendChild: n => n, addEventListener(k, f) { on[k] = f; }, focus() {}, closest() { return this; } }; };
    const buttons = [element('5x1'), element('local')], root = element(), card = element(), note = element(), posts = [], asked = [];
    root.querySelectorAll = () => buttons; root.querySelector = element;
    card.querySelectorAll = () => read('beacon/public/index.html').match(/data-layer="[^"]+/g).map(found => found.slice(12)).map(name => { const n = element(); n.setAttribute('data-layer', name); return n; });
    const window = { matchMedia: () => ({ matches: true }), addEventListener() {}, BEaconDialog: { ask: o => { asked.push(o); return Promise.resolve(answer); } } };
    const document = { getElementById: id => ({ 'mode-card': card, 'mode-switch': root, 'mode-note': note })[id], createElement: element };
    new Function('window', 'document', 'performance', 'requestAnimationFrame', read('beacon/public/mode-switch.js'))(window, document, { now: Date.now }, () => 0);
    let mode = '5x1';
    const api = (method, url, body) => { if (body) { posts.push(body.mode); mode = body.mode; } return Promise.resolve({ mode: mode, installed: true, running: true, outage: null }); };
    return window.BEaconMode.create(api).load().then(() => { root.on.click({ target: buttons[1] }); return settle(); })
        .then(() => { root.on.click({ target: buttons[0] }); return settle(); }).then(() => ({ posts: posts, asked: asked.length }));
}

function robot() {
    const Module = require('module'), load = Module._load, posts = [], asked = [];
    const parts = { title: () => ({}), back: () => ({}) };
    Module._load = function (name) { return name === './ui' || /menu-art$/.test(name) ? { sound() {} } : name === './parts' ? parts : load.apply(this, arguments); };
    const screen = require('../@be/be/skills/settings/beacon/mode'); Module._load = load;
    const app = { go: (name, o) => asked.push([name, o]), ui: { toast() {} }, get: () => new Promise(() => {}), api: (m, u, b) => { posts.push(b.mode); return new Promise(() => {}); } };
    const open = mode => screen(app, { mode: mode, installed: true, running: true }, () => {});
    const tap = (s, x) => Array.prototype.concat.apply([], s.nodes).filter(n => n.tap)[0].tap(x);
    tap(open('5x1'), 700);
    assert.deepStrictEqual([posts, asked.length, asked[0][0]], [[], 1, 'confirm']);
    open('5x1').tick(16); assert.deepStrictEqual(posts, [], 'Stay on 5x1 changes nothing');
    asked[0][1].run(); open('5x1').tick(16); assert.deepStrictEqual(posts, ['local']);
    open('5x1').tick(16); assert.deepStrictEqual(posts, ['local'], 'yes counts once');
    tap(open('local'), 100); assert.deepStrictEqual([posts, asked.length], [['local', '5x1'], 1]);
}

robot();
web(null).then(r => { assert.deepStrictEqual(r, { posts: [], asked: 1 }); return web({}); })
    .then(r => { assert.deepStrictEqual(r, { posts: ['local', '5x1'], asked: 1 }); console.log('PASS Local asks first'); })
    .catch(err => { console.error(err); process.exit(1); });
