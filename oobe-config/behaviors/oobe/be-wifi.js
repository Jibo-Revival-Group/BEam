'use strict';

// 5x1: OOBE's Wi-Fi screens are Settings › New Wi-Fi's: the same MenuView network list and Be's shared keyboard
// (@be/be/keyboard.js), drawn by OOBE's own jibo SDK face (Be isn't running in OOBE). If BEam's keyboard can't
// be loaded or the face can't show it, setup falls back to network-picker.js (the DOM copy) so it never gets stuck.
const fs = require('fs');
const path = require('path');
const Module = require('module');
const fallback = require('./network-picker');

const BE = path.resolve(__dirname, '../../../@be/be');   // oobe-config and @be sit side by side in Skills
const SIGNAL = path.join(BE, 'skills/settings/assets/wifi/images/icons/');
const METRO = [0x58586D, 0x282735];                      // Settings' COLORS.metro
const LIST_ID = 'wifiNewList';

// Be's keyboard module, compiled so its require('jibo') gets OOBE's SDK; null when BEam has none or it won't load.
function loadKeyboard() {
    try {
        const file = path.join(BE, 'keyboard.js');
        const m = new Module(file, module);
        m.filename = file;
        m.paths = module.paths;
        m._compile(fs.readFileSync(file, 'utf8'), file);
        return typeof m.exports.open === 'function' ? m.exports : null;
    } catch (err) { return null; }
}

// Settings' list entries for scanned networks, then OOBE's two extras (no QR code here; typing works without BEnch).
function listConfig(networks) {
    const icon = (signal) => SIGNAL + (signal >= -55 ? 'signal_hi' : signal >= -70 ? 'signal_md' : 'signal_lo') + '.png';
    const list = networks.slice(0, 12).map((net, i) => ({ id: 'scan' + i, label: net.ssid, iconSrc: icon(net.signal), colors: METRO,
        action: { type: 'event', data: { event: 'pickNetwork', index: i } } }));
    list.push({ id: 'typeName', label: 'Type a name', iconSrc: 'core://resources/actionIcons/edit.png', colors: [0x25F2FB, 0x107799],
        action: { type: 'event', data: { event: 'typeName' } } });
    list.push({ id: 'scanAgain', label: 'Scan again', iconSrc: 'core://resources/actionIcons/restart.png', colors: [0x25F2FB, 0x107799],
        action: { type: 'event', data: { event: 'scanAgain' } } });
    return { viewConfig: { title: networks.length ? 'New Wi-Fi' : 'No networks found', id: LIST_ID,
        listDefault: { menuButtonType: 'ActionBigButton' }, list: list } };
}

/**
 * Same contract as network-picker.pick: callback({ ssid, password }) once a network is chosen.
 * deps (tests only): { jibo, keyboard, scan, fallback, document }.
 */
function pick(callback, log, deps) {
    deps = deps || {};
    const doc = deps.document || global.document;
    const scan = deps.scan || fallback.scan;
    const useFallback = deps.fallback || fallback.pick;
    const keyboard = deps.keyboard !== undefined ? deps.keyboard : loadKeyboard();
    let face = null, layer = null, answered = false;
    const warn = (msg, err) => { if (log && log.warn) log.warn(msg, err || ''); };
    const hide = () => { if (layer) layer.style.display = 'none'; if (face) face.paused = true; };
    const done = (ssid, password) => {
        if (answered) return;
        answered = true;
        hide();
        callback({ ssid: ssid, password: password || '' });
    };
    const fail = (err) => {
        if (answered) return;
        answered = true;
        warn('Settings Wi-Fi screens unavailable, using the built-in picker', err);
        hide();
        useFallback(callback);
    };
    if (!keyboard) return fail(new Error('no @be/be/keyboard.js'));

    try {
        face = (deps.jibo || require('jibo')).face;
        const views = face.views;
        // OOBE initialises the SDK without a face: give it one in a layer over the OOBE canvas, once.
        layer = face.view.parentNode;
        if (!layer) {
            layer = doc.createElement('div');
            layer.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:720px;z-index:10;display:none;';
            doc.body.appendChild(layer);
            face.init(layer);
        }
        face.paused = false;

        const typed = (ssid, password, networks) => {
            // Typed networks may be open (empty password); a WPA password is 8-63 characters.
            if (password === null) show(networks);
            else if (password.length && password.length < 8) keyboard.open({ prompt: 'Password for ' + ssid, placeholder: 'Password', text: password, max: 63, words: false })
                .then((again) => typed(ssid, again, networks));
            else done(ssid, password);
        };
        const bind = (view, networks) => {
            view.on('pickNetwork', (data) => {
                const net = networks[data.index];
                if (!net) return;
                if (!net.secure) return done(net.ssid, '');
                keyboard.open({ prompt: 'Password for ' + net.ssid, placeholder: 'Password', min: 8, max: 63, words: false }).then((password) => {
                    if (password !== null) return done(net.ssid, password);
                    // Returning to a view drops its listeners, so they are bound again (as Settings does).
                    const current = views.currentView;
                    if (current && current.id === LIST_ID && !current.listenerCount('pickNetwork')) bind(current, networks);
                });
            });
            view.on('typeName', () => keyboard.open({ prompt: 'Wi-Fi network name', placeholder: 'Network name', min: 1, max: 32, words: false })
                .then((ssid) => {
                    if (ssid === null) return show(networks);
                    keyboard.open({ prompt: 'Password for ' + ssid, placeholder: 'Password, or empty if none', max: 63, words: false })
                        .then((password) => typed(ssid, password, networks));
                }));
            view.on('scanAgain', () => scan(show));
        };
        const show = (networks) => {
            if (answered) return;
            try {
                const view = views.createView('MenuView', listConfig(networks), false);
                bind(view, networks);
                views.changeView({ addView: view, removeAll: true }, () => { layer.style.display = ''; }, fail);
            } catch (err) { fail(err); }
        };
        scan(show);
    } catch (err) { fail(err); }
}

module.exports = { pick: pick, loadKeyboard: loadKeyboard, listConfig: listConfig };
