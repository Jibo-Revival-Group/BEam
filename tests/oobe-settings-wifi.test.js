'use strict';
// 5x1 OOBE: Wi-Fi uses Settings › New Wi-Fi's list and Be's shared keyboard, else the DOM picker. Node 6 syntax.
var assert = require('assert');
var EventEmitter = require('events');
var fs = require('fs');
var path = require('path');

var dir = path.join(__dirname, '../oobe-config/behaviors/oobe');
var wifi = require(path.join(dir, 'be-wifi'));
var picker = require(path.join(dir, 'network-picker'));
var keyboardFile = path.join(__dirname, '../@be/be/keyboard.js');
var NETS = [{ ssid: 'Home', signal: -50, secure: true }, { ssid: 'Cafe', signal: -65, secure: false }, { ssid: 'Far', signal: -80, secure: true }];

// Loads BEam's real keyboard, and returns null when BEam has none (older BEam, missing files).
var kb = wifi.loadKeyboard();
assert.ok(kb && typeof kb.open === 'function', 'loads @be/be/keyboard.js beside oobe-config');
var read = fs.readFileSync;
fs.readFileSync = function (file) { if (file === keyboardFile) throw new Error('ENOENT'); return read.apply(fs, arguments); };
assert.strictEqual(wifi.loadKeyboard(), null, 'no keyboard.js -> null');
fs.readFileSync = read;

// Settings' list: signal icons, at most 12 networks, then Type a name and Scan again.
var config = wifi.listConfig(NETS).viewConfig;
assert.strictEqual(config.title, 'New Wi-Fi');
assert.strictEqual(config.id, 'wifiNewList');
assert.strictEqual(config.listDefault.menuButtonType, 'ActionBigButton');
assert.deepStrictEqual(config.list.map(function (i) { return path.basename(i.iconSrc); }),
    ['signal_hi.png', 'signal_md.png', 'signal_lo.png', 'edit.png', 'restart.png']);
assert.ok(fs.existsSync(config.list[0].iconSrc), 'signal icons come from Settings\' assets');
assert.deepStrictEqual(config.list.slice(3).map(function (i) { return i.label; }), ['Type a name', 'Scan again']);
assert.strictEqual(wifi.listConfig([]).viewConfig.title, 'No networks found');
assert.strictEqual(wifi.listConfig(new Array(20).fill(NETS[0])).viewConfig.list.length, 14);

// A fake OOBE face (SDK 9: views exist, the face isn't attached until the picker needs it).
function fakeFace() {
    var face = { view: { parentNode: null }, inits: 0, paused: true };
    var views = face.views = { stack: [] };
    face.init = function (layer) { face.inits++; face.view.parentNode = layer; };
    views.createView = function (type, cfg) { var v = new EventEmitter(); v.type = type; v.id = cfg.viewConfig.id; v.config = cfg; return v; };
    views.changeView = function (opts, done) { views.stack = [opts.addView]; views.currentView = opts.addView; done(); };
    return face;
}
function fakeDocument() {
    return { body: { children: [], appendChild: function (c) { this.children.push(c); } }, createElement: function () { return { style: {} }; } };
}
// A keyboard that answers each open() with the next scripted value.
function fakeKeyboard(answers) {
    var k = { calls: [] };
    k.open = function (opts) { k.calls.push(opts); return Promise.resolve(answers.shift()); };
    return k;
}
function run(answers, act, check) {
    var face = fakeFace(), doc = fakeDocument(), keyboard = fakeKeyboard(answers), result = null, fellBack = false;
    wifi.pick(function (choice) { result = choice; }, null, { jibo: { face: face }, keyboard: keyboard, document: doc,
        scan: function (cb) { cb(NETS); }, fallback: function () { fellBack = true; } });
    var list = face.views.currentView;
    act(list, face);
    return new Promise(function (resolve) { setTimeout(resolve, 10); }).then(function () {
        assert.ok(!fellBack, 'no fallback');
        check(result, keyboard, face, doc, list);
    });
}

// Fallbacks: no keyboard, or the face can't be used -> network-picker.pick with the same callback.
var warned = [];
var log = { warn: function (msg) { warned.push(msg); } };
var cb = function () {};
var fallbackArg = null;
wifi.pick(cb, log, { keyboard: null, fallback: function (c) { fallbackArg = c; } });
assert.strictEqual(fallbackArg, cb, 'no keyboard -> built-in picker');
fallbackArg = null;
wifi.pick(cb, log, { keyboard: fakeKeyboard([]), jibo: { face: null }, fallback: function (c) { fallbackArg = c; } });
assert.strictEqual(fallbackArg, cb, 'face unusable -> built-in picker');
fallbackArg = null;
var badFace = fakeFace();
badFace.views.changeView = function (opts, done, failed) { failed(new Error('view failed')); };
wifi.pick(cb, log, { keyboard: fakeKeyboard([]), jibo: { face: badFace }, document: fakeDocument(),
    scan: function (c) { c(NETS); }, fallback: function (c) { fallbackArg = c; } });
assert.strictEqual(fallbackArg, cb, 'list view fails to open -> built-in picker');
assert.strictEqual(badFace.view.parentNode.style.display, 'none', 'face layer hidden before the built-in picker shows');
assert.strictEqual(warned.length, 3, 'each fallback is logged');
assert.ok(typeof picker.scan === 'function', 'network-picker shares its scan');

run(['hunter22'], function (list) { list.emit('pickNetwork', { index: 0 }); }, function (result, keyboard, face, doc, list) {
    assert.deepStrictEqual(result, { ssid: 'Home', password: 'hunter22' }, 'secured network: password from the keyboard');
    assert.deepStrictEqual(keyboard.calls[0], { prompt: 'Password for Home', placeholder: 'Password', min: 8, max: 63, words: false }, 'Settings\' prompt');
    assert.strictEqual(face.inits, 1, 'face attached once');
    assert.strictEqual(doc.body.children.length, 1);
    assert.strictEqual(face.view.parentNode.style.display, 'none', 'layer hidden after picking');
    assert.strictEqual(face.paused, true);
    assert.strictEqual(list.type, 'MenuView');
}).then(function () {
    return run([], function (list) { list.emit('pickNetwork', { index: 1 }); }, function (result, keyboard) {
        assert.deepStrictEqual(result, { ssid: 'Cafe', password: '' }, 'open network: no keyboard');
        assert.strictEqual(keyboard.calls.length, 0);
    });
}).then(function () {
    // Swiping the keyboard away goes back to the list; listeners kept by SDK 9 aren't bound twice.
    return run([null], function (list) { list.emit('pickNetwork', { index: 0 }); }, function (result, keyboard, face, doc, list) {
        assert.strictEqual(result, null);
        assert.strictEqual(list.listenerCount('pickNetwork'), 1);
    });
}).then(function () {
    // Type a name: open network (empty password); a 1-7 character password is asked again.
    return run(['Attic', 'abc', ''], function (list) { list.emit('typeName'); }, function (result, keyboard) {
        assert.deepStrictEqual(result, { ssid: 'Attic', password: '' });
        assert.strictEqual(keyboard.calls[0].prompt, 'Wi-Fi network name');
        assert.strictEqual(keyboard.calls[2].text, 'abc', 'short password re-prompted with what was typed');
    });
}).then(function () {
    return run([], function (list, face) { list.emit('scanAgain'); assert.notStrictEqual(face.views.currentView, list, 'rescanned list'); },
        function (result) { assert.strictEqual(result, null); });
}).then(function () {
    console.log('PASS oobe-settings-wifi: Be keyboard loads or falls back, Settings list, {ssid,password} contract');
}).catch(function (err) { console.error(err); process.exit(1); });
