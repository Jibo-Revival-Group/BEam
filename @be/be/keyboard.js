'use strict';

// Jibo's on-screen keyboard (Settings › New Wi-Fi's, from JiboTube's search keyboard), shared as
// `be.keyboard` so every skill gets the same one: full screen, black, optional prompt, text field.
// Shift and a second symbol page because passwords are case-sensitive and use more symbols.
const draw = require('./keyboard-draw');

const FONT = 'Proxima Nova Soft';
const COLOR = { bg: 0x000000, surface: 0x0F252D, raised: 0x17363F, raisedHi: 0x22505B, text: 0xFFFFFF,
    text3: 0xA2BEC7, accent: 0x2FD0C0, accentDark: 0x0E6E67, accentHi: 0x6FF0E2, onAccent: 0x03211E, disabled: 0x7D9AA2 };
const TYPE = { title: 32, body: 24 };
const LETTERS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const SYMBOLS = ['1234567890', '-/:;()&@"', '.,?!\'#+'];
const MORE = ['[]{}#%^*+=', '_\\|~<>$€£', '.,?!\'`•'];
const LEFT = 26, W = 1228;
const KEYS = { y: [248, 348, 448], h: 88, w: 112, gap: 12 };
KEYS.start = [LEFT, LEFT + (KEYS.w + KEYS.gap) / 2, LEFT + 1.5 * (KEYS.w + KEYS.gap)];
const SPECIAL_Y = 548, SPECIAL_H = 96, SIDE = KEYS.start[2] - KEYS.start[0] - KEYS.gap, GO = 300;
const PROMPT_Y = 88;
const FIELD = { x: LEFT, y: 128, w: W, h: 88 };
const MAX = 63; // default length limit; also the longest WPA passphrase

function hex(value) { return '#' + ('000000' + value.toString(16)).slice(-6); }

// What the keys type and show, from the keyboard state.
function page(state) { return state.symbols ? (state.more ? MORE : SYMBOLS) : LETTERS; }
function keyText(state, r, c) {
    const ch = page(state)[r][c];
    return state.symbols || !state.shift ? ch : ch.toUpperCase();
}

// Applies one key to the state; returns the new state (pure, so it can be tested off the robot).
function press(state, key, max) {
    max = max || MAX;
    const s = { text: state.text, shift: state.shift, symbols: state.symbols, more: state.more };
    if (key === 'shift') { if (s.symbols) s.more = !s.more; else s.shift = !s.shift; }
    else if (key === 'symbols') { s.symbols = !s.symbols; s.more = false; }
    else if (key === 'backspace') s.text = s.text.slice(0, -1);
    else if (key === 'clear') s.text = '';
    else if (key === 'space') { if (s.text.length < max) s.text += ' '; }
    else if (key && key.length && s.text.length < max) { s.text += key; if (!s.symbols) s.shift = false; }
    return s;
}

/**
 * Shows the keyboard full screen over the current view.
 * options (all optional): { prompt, placeholder, text, min, max } — min/max are length limits (max 63 by default).
 * Resolves with the typed text on Done, or null when swiped down or closed from outside;
 * the view underneath is current again by then.
 */
function open(options) {
    options = options || {};
    const views = require('jibo').face.views;
    const min = options.min || 0, max = options.max || MAX;
    const placeholder = options.placeholder ? String(options.placeholder) : '';
    let state = { text: String(options.text || '').slice(0, max), shift: false, symbols: false, more: false };
    const components = [], buttons = {}, shapes = {};
    let pressed = '', view = null, result = null, closing = false, settle = null;
    const done = new Promise((resolve) => { settle = resolve; });
    const finish = () => settle(result); // a promise settles once, so later calls are no-ops

    const label = (id, x, y, width, text, size, color, align, bold) => {
        const anchor = align === 'left' ? 0 : 0.5;
        components.push({ type: 'Label', id: id, text: text || '', position: { x: x, y: y }, targetAnchor: { x: anchor, y: 0.5 },
            bounds: { width: width, height: Math.ceil(size * 1.55) },
            style: { fontSize: size, fontFamily: FONT, fill: hex(color), align: align || 'center', fontWeight: bold ? 'bold' : 'normal' } });
    };
    const button = (id, x, y, w, h, look, action) => {
        buttons[id] = { x: x, y: y, w: w, h: h, look: look, action: action };
        components.push({ type: 'Button', id: id, assets: [], position: { x: x, y: y }, hitArea: { x: 0, y: 0, width: w, height: h },
            action: { type: views.ActionData.CALLBACK, data: { callback: () => tap(id) } } });
    };
    const ready = () => state.text.length >= min;
    const close = (value) => {
        if (closing) return;
        closing = true;
        result = value;
        views.changeView({ remove: true }, () => {
            // Back on the idle eye the SDK rebuilds it without its tap action; idle re-arms it.
            const under = views.currentView, be = global.be;
            if (under && under.id === 'eyeView' && be && be.idle && be.currentSkill === be.idle) be.idle.forceEyeView();
            finish();
        }, finish);
    };

    if (options.prompt) label('prompt', LEFT, PROMPT_Y, W, String(options.prompt), TYPE.title, COLOR.text, 'left', true);
    button('field', FIELD.x, FIELD.y, FIELD.w - 100, FIELD.h, () => ({ style: 'keyAlt' }), () => {});
    label('text', FIELD.x + 24, FIELD.y + FIELD.h / 2, FIELD.w - 140, '', TYPE.title, COLOR.text3, 'left');
    button('clear', FIELD.x + FIELD.w - 88, FIELD.y, 88, FIELD.h, () => ({ style: 'key', icon: 'close' }), () => update('clear'));
    LETTERS.forEach((letters, r) => letters.split('').forEach((letter, c) => {
        const x = KEYS.start[r] + c * (KEYS.w + KEYS.gap), y = KEYS.y[r], id = 'key' + r + '_' + c;
        button(id, x, y, KEYS.w, KEYS.h, () => ({ style: 'key' }), () => update(keyText(state, r, c)));
        label(id + 'Text', x + KEYS.w / 2, y + KEYS.h / 2, KEYS.w - 8, letter, TYPE.title, COLOR.text);
    }));
    // Shift and Backspace sit either side of the last letter row, as on a phone.
    button('keyShift', LEFT, KEYS.y[2], SIDE, KEYS.h,
        () => ({ style: state.shift && !state.symbols ? 'key' : 'keyAlt', icon: state.symbols ? '' : 'up' }), () => update('shift'));
    label('keyShiftText', LEFT + SIDE / 2, KEYS.y[2] + KEYS.h / 2, 120, '', TYPE.body, COLOR.text);
    button('keyBack', LEFT + W - SIDE, KEYS.y[2], SIDE, KEYS.h, () => ({ style: 'keyAlt', icon: 'backspace' }), () => update('backspace'));
    button('keySymbols', LEFT, SPECIAL_Y, SIDE, SPECIAL_H, () => ({ style: 'keyAlt' }), () => update('symbols'));
    label('keySymbolsText', LEFT + SIDE / 2, SPECIAL_Y + SPECIAL_H / 2, SIDE - 16, '123', TYPE.body, COLOR.text);
    const spaceX = LEFT + SIDE + KEYS.gap, spaceW = W - SIDE - GO - 2 * KEYS.gap;
    button('keySpace', spaceX, SPECIAL_Y, spaceW, SPECIAL_H, () => ({ style: 'keyAlt' }), () => update('space'));
    label('keySpaceText', spaceX + spaceW / 2, SPECIAL_Y + SPECIAL_H / 2, spaceW - 24, 'Space', TYPE.body, COLOR.text);
    button('keyGo', LEFT + W - GO, SPECIAL_Y, GO, SPECIAL_H, () => ({ style: 'primary', icon: 'check', iconLeft: true, disabled: !ready() }),
        () => { if (ready()) close(state.text); });
    label('keyGoText', LEFT + W - GO / 2 + 18, SPECIAL_Y + SPECIAL_H / 2, GO - 64, 'Done', TYPE.body, COLOR.onAccent, 'center', true);

    function paint(id) {
        const b = buttons[id], g = shapes[id];
        if (!b || !g) return;
        const look = b.look(), w = b.w, h = b.h, down = pressed === id && !look.disabled;
        g.clear();
        if (look.style === 'key' || look.style === 'keyAlt') {
            draw.roundedRect(g, 0, 0, w, h, 12, down ? COLOR.raisedHi : look.style === 'key' ? COLOR.raised : COLOR.surface, 1);
            if (look.icon) draw.icon(g, look.icon, w / 2 - 17, h / 2 - 17, 34, COLOR.text);
        } else if (look.style === 'primary') {
            draw.roundedRect(g, 0, 0, w, h, 16, look.disabled ? COLOR.accentDark : down ? COLOR.accentHi : COLOR.accent, 1);
            draw.icon(g, look.icon, look.iconLeft ? 22 : w / 2 - 17, h / 2 - 17, 34, look.disabled ? COLOR.disabled : COLOR.onAccent);
        }
    }
    function setText(id, text, color) {
        const c = view && view.getComponentById(id);
        if (!c) return;
        if (c.text !== text) c.text = text;
        if (color !== undefined && c.style) c.style.fill = hex(color);
    }
    function refresh() {
        LETTERS.forEach((letters, r) => letters.split('').forEach((l, c) => setText('key' + r + '_' + c + 'Text', keyText(state, r, c))));
        setText('keyShiftText', state.symbols ? (state.more ? '123' : '#+=') : '');
        setText('keySymbolsText', state.symbols ? 'ABC' : '123');
        setText('text', state.text || placeholder, state.text ? COLOR.text : COLOR.text3);
        setText('keyGoText', 'Done', ready() ? COLOR.onAccent : COLOR.text);
        Object.keys(buttons).forEach(paint);
    }
    function update(key) { state = press(state, key, max); refresh(); }
    function tap(id) { pressed = ''; if (!closing && buttons[id]) buttons[id].action(); }

    view = views.createView('View', { viewConfig: { type: 'View', id: 'keyboard', ignoreSwipeDown: true }, componentConfigs: components }, false);
    view.on(views.LOADED, () => {
        const bg = new PIXI.Graphics();
        bg.beginFill(COLOR.bg, 1).drawRect(0, 0, 1280, 720).endFill();
        view.stage.addChildAt(bg, 0);
        Object.keys(buttons).forEach((id) => {
            const component = view.getComponentById(id);
            if (!component || !component.display) return;
            const g = new PIXI.Graphics();
            component.display.addChildAt(g, 0);
            shapes[id] = g;
            if (typeof component.display.on === 'function') {
                ['mousedown', 'touchstart'].forEach(n => component.display.on(n, () => { pressed = id; paint(id); }));
                ['mouseup', 'mouseupoutside', 'mouseout', 'touchend', 'touchendoutside'].forEach(n => component.display.on(n, () => {
                    if (pressed === id) { pressed = ''; paint(id); }
                }));
            }
        });
        refresh();
    });
    // Closed from outside (the skill closed, "Hey Jibo, stop"): resolve rather than hang.
    view.on(views.CLOSED, () => { closing = true; finish(); });
    views.changeView({ addView: view }, () => {
        view.addAction(views.ActionData.CALLBACK, { callback: () => close(null) }, true, false, views.GESTURE.SWIPE_DOWN);
    }, () => { closing = true; finish(); });
    return done;
}

module.exports = { open: open, press: press, keyText: keyText, MAX: MAX };
