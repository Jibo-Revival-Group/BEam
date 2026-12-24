'use strict';

// Jibo's on-screen keyboard (Settings › New Wi-Fi's, from JiboTube's search keyboard), shared as
// `be.keyboard` so every skill gets the same one: full screen, black, optional prompt, text field.
// Shift and a second symbol page because passwords are case-sensitive and use more symbols.
const draw = require('./keyboard-draw');

// Jibo's own (unthemed) look: black, bold white Proxima Nova Soft titled at MenuView's 80, keys in the stock
// grey button gradient (Clock's Cancel), Done in the stock confirm green, timer-chevron cyan for controls,
// the timer's lavender grey for hints.
const FONT = 'Proxima Nova Soft';
const COLOR = { bg: 0x000000, key: [0x545469, 0x2A2938], keyAlt: [0x2A2938, 0x17161F], keyDown: [0x6E6E85, 0x3E3D50],
    go: [0xA3FF4A, 0x2A7922], ring: 0x00D4F0, text: 0xFFFFFF, text3: 0x6E6E80, accent: 0x00D4F0 };
const TYPE = { title: 80, field: 48, letter: 64, caption: 38 };
const LETTERS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const SYMBOLS = ['1234567890', '-/:;()&@"', '.,?!\'#+'];
const MORE = ['[]{}#%^*+=', '_\\|~<>$€£', '.,?!\'`•'];
const LEFT = 26, W = 1228;
const KEYS = { y: [240, 348, 456], h: 96, w: 112, gap: 12, r: 28 };
KEYS.start = [LEFT, LEFT + (KEYS.w + KEYS.gap) / 2, LEFT + 1.5 * (KEYS.w + KEYS.gap)];
const SPECIAL_Y = 564, SPECIAL_H = 104, SIDE = KEYS.start[2] - KEYS.start[0] - KEYS.gap, GO = 300;
const PROMPT_Y = 58;
const FIELD = { x: LEFT, y: 120, w: W, h: 96 };
const WORDS = { y: 14, h: 88, w: (W - 2 * KEYS.gap) / 3 }; // three suggested words, where the prompt is until there are some
const DRAG = 70; // a finger that went this far is swiping a word, not tapping a key
const LIFT = 6; // Proxima's line box sits low: raise centred glyphs so their ink is optically centred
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
    const s = { text: state.text, shift: state.shift, symbols: state.symbols, more: state.more,
        finished: !!state.finished && (key === 'shift' || key === 'symbols') };
    if (key === 'shift') { if (s.symbols) s.more = !s.more; else s.shift = !s.shift; }
    else if (key === 'symbols') { s.symbols = !s.symbols; s.more = false; }
    else if (key === 'backspace') s.text = s.text.slice(0, -1);
    else if (key === 'clear') s.text = '';
    else if (key === 'space') { if (s.text.length < max) s.text += ' '; }
    else if (key && key.length && s.text.length < max) { s.text += key; if (!s.symbols) s.shift = false; }
    return s;
}

// Puts a whole word in: instead of the letters typed so far (or the word just swiped), else after a space. A finished word is
// followed by a space only once something comes after it, so Done never returns one too many.
function putWord(state, word, max, replace) {
    let text = replace ? state.text.slice(0, -replace) : state.text;
    if (text && !/\s$/.test(text)) text += ' ';
    if (state.shift) word = word[0].toUpperCase() + word.slice(1);
    if ((text + word).length > max) return state;
    return { text: text + word, shift: false, symbols: state.symbols, more: state.more, finished: true };
}

/**
 * Shows the keyboard full screen over the current view.
 * options (all optional): { prompt, placeholder, text, min, max, words } — min/max are length limits (max 63 by default).
 * words: false turns off swipe typing and suggested words: use it for passwords, keys and links.
 * Resolves with the typed text on Done, or null when swiped down or closed from outside;
 * the view underneath is current again by then.
 */
function open(options) {
    options = options || {};
    const views = require('jibo').face.views;
    const min = options.min || 0, max = options.max || MAX;
    const placeholder = options.placeholder ? String(options.placeholder) : '';
    const wordy = options.words !== false;
    let words = [], swiped = '', finger = null, dragged = false, trail = null, unlisten = null;
    let state = { text: String(options.text || '').slice(0, max), shift: false, symbols: false, more: false };
    const components = [], buttons = {}, shapes = {};
    let pressed = '', view = null, result = null, closing = false, settle = null;
    const done = new Promise((resolve) => { settle = resolve; });
    const finish = () => { if (unlisten) { unlisten(); unlisten = null; } settle(result); }; // a promise settles once, so later calls are no-ops

    const label = (id, x, y, width, text, size, color, align) => {
        const anchor = align === 'left' ? 0 : 0.5;
        components.push({ type: 'Label', id: id, text: text || '', position: { x: x, y: y - LIFT }, targetAnchor: { x: anchor, y: 0.5 },
            bounds: { width: width, height: Math.ceil(size * 1.55) },
            style: { fontSize: size, fontFamily: FONT, fill: hex(color), align: align || 'center', fontWeight: 'bold' } });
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

    // shortcut: average bold glyph ~0.5 em, so long prompts ("Password for <long SSID>") shrink to fit; measure if it ever clips.
    const prompt = options.prompt ? String(options.prompt) : '';
    if (prompt) label('prompt', 640, PROMPT_Y, W, prompt, Math.min(TYPE.title, Math.floor(W / (0.5 * prompt.length))), COLOR.text);
    if (wordy) [0, 1, 2].forEach((i) => {
        const x = LEFT + i * (WORDS.w + KEYS.gap);
        button('word' + i, x, WORDS.y, WORDS.w, WORDS.h, () => ({ style: 'keyAlt', hidden: !words[i] }), () => { if (words[i]) choose(words[i]); });
        label('word' + i + 'Text', x + WORDS.w / 2, WORDS.y + WORDS.h / 2, WORDS.w - 24, '', TYPE.field, COLOR.text);
    });
    button('field', FIELD.x, FIELD.y, FIELD.w - FIELD.h - KEYS.gap, FIELD.h, () => ({ style: 'field' }), () => {});
    label('text', FIELD.x + 30, FIELD.y + FIELD.h / 2, FIELD.w - FIELD.h - 60, '', TYPE.field, COLOR.text3, 'left');
    button('clear', FIELD.x + FIELD.w - FIELD.h, FIELD.y, FIELD.h, FIELD.h, () => ({ style: 'keyAlt', icon: 'close' }), () => update('clear'));
    LETTERS.forEach((letters, r) => letters.split('').forEach((letter, c) => {
        const x = KEYS.start[r] + c * (KEYS.w + KEYS.gap), y = KEYS.y[r], id = 'key' + r + '_' + c;
        button(id, x, y, KEYS.w, KEYS.h, () => ({ style: 'key' }), () => update(keyText(state, r, c)));
        label(id + 'Text', x + KEYS.w / 2, y + KEYS.h / 2, KEYS.w - 8, letter, TYPE.letter, COLOR.text);
    }));
    // Shift and Backspace sit either side of the last letter row, as on a phone.
    button('keyShift', LEFT, KEYS.y[2], SIDE, KEYS.h,
        () => ({ style: 'keyAlt', icon: state.symbols ? '' : state.shift ? 'shiftOn' : 'shift' }),
        () => update('shift'));
    label('keyShiftText', LEFT + SIDE / 2, KEYS.y[2] + KEYS.h / 2, SIDE - 16, '#+=', TYPE.caption, COLOR.accent);
    button('keyBack', LEFT + W - SIDE, KEYS.y[2], SIDE, KEYS.h, () => ({ style: 'keyAlt', icon: 'backspace' }), () => update('backspace'));
    button('keySymbols', LEFT, SPECIAL_Y, SIDE, SPECIAL_H, () => ({ style: 'keyAlt' }), () => update('symbols'));
    label('keySymbolsText', LEFT + SIDE / 2, SPECIAL_Y + SPECIAL_H / 2, SIDE - 16, '123', TYPE.caption, COLOR.accent);
    const spaceX = LEFT + SIDE + KEYS.gap, spaceW = W - SIDE - GO - 2 * KEYS.gap;
    button('keySpace', spaceX, SPECIAL_Y, spaceW, SPECIAL_H, () => ({ style: 'key' }), () => update('space'));
    label('keySpaceText', spaceX + spaceW / 2, SPECIAL_Y + SPECIAL_H / 2, spaceW - 24, 'space', TYPE.caption, COLOR.text3);
    // Done: a check beside its caption, turning the stock confirm green once the text is long enough.
    button('keyGo', LEFT + W - GO, SPECIAL_Y, GO, SPECIAL_H, () => ({ style: ready() ? 'go' : 'keyAlt', icon: 'check', iconX: 86 }),
        () => { if (ready()) close(state.text); });
    label('keyGoText', LEFT + W - GO / 2 + 27, SPECIAL_Y + SPECIAL_H / 2, GO - 110, 'Done', TYPE.caption, COLOR.text3);

    // A key is a grey plate with a top-to-bottom gradient (cyan ring while pressed), then a drawn glyph.
    function paint(id) {
        const b = buttons[id], g = shapes[id];
        if (!b || !g) return;
        const look = b.look(), w = b.w, h = b.h, down = pressed === id && look.style !== 'field', r = id === 'field' ? h / 2 : KEYS.r;
        const face = COLOR[down && look.style !== 'go' ? 'keyDown' : look.style === 'field' ? 'keyAlt' : look.style];
        g.clear();
        if (look.hidden) return;
        if (down) draw.roundedRect(g, 0, 0, w, h, r, COLOR.ring, 1);
        draw.roundedRect(g, down ? 3 : 0, down ? 3 : 0, down ? w - 6 : w, down ? h - 6 : h, down ? r - 3 : r, face[0], 1, face[1]);
        const color = look.style === 'go' ? COLOR.text : look.style === 'keyAlt' && id === 'keyGo' ? COLOR.text3 : look.style === 'keyAlt' ? COLOR.accent : COLOR.text;
        if (look.icon) draw.icon(g, look.icon, (look.iconX || w / 2) - 22, h / 2 - 22, 44, color);
    }
    function setText(id, text, color) {
        const c = view && view.getComponentById(id);
        if (!c) return;
        if (c.text !== text) c.text = text;
        // OOBE's SDK 9 Label keeps its own copy of the style on textDisplay.
        if (color !== undefined) [c.style, c.textDisplay && c.textDisplay.style].forEach((style) => { if (style) style.fill = hex(color); });
    }
    function refresh() {
        LETTERS.forEach((letters, r) => letters.split('').forEach((l, c) => setText('key' + r + '_' + c + 'Text', keyText(state, r, c))));
        setText('keyShiftText', state.symbols ? (state.more ? '123' : '#+=') : '');
        setText('keySymbolsText', state.symbols ? 'ABC' : '123');
        if (wordy) [0, 1, 2].forEach(i => setText('word' + i + 'Text', words[i] || ''));
        setText('prompt', words.length ? '' : prompt);
        setText('text', state.text || placeholder, state.text ? COLOR.text : COLOR.text3);
        setText('keyGoText', 'Done', ready() ? COLOR.text : COLOR.text3);
        Object.keys(buttons).forEach(paint);
    }
    const fits = list => list.filter(w => w.length <= max).slice(0, 3);
    function update(key) {
        if (key === 'backspace' && swiped) state = Object.assign({}, state, { text: state.text.slice(0, -swiped.length), finished: false }); // a wrong swipe goes in one tap
        else state = press(state.finished && /^[a-z0-9]$/i.test(key) ? press(state, 'space', max) : state, key, max);
        swiped = ''; words = wordy ? fits(require('./keyboard-words').suggest(state.text, state.finished)) : []; refresh();
    }
    function choose(word) {
        const typed = swiped ? swiped.length : state.finished ? 0 : /[a-z']*$/i.exec(state.text)[0].length;
        if (swiped && /^[A-Z]/.test(swiped)) word = word[0].toUpperCase() + word.slice(1);
        state = putWord(state, word, max, typed); swiped = ''; words = fits(require('./keyboard-words').suggest(state.text, true)); refresh();
    }
    function tap(id) { pressed = ''; if (!closing && !dragged && buttons[id]) buttons[id].action(); }

    // Swipe typing. The finger is followed on the window, as the menu does, because Jibo's buttons only know taps.
    const centres = {};
    LETTERS.forEach((letters, r) => letters.split('').forEach((l, c) => { centres[l] = { x: KEYS.start[r] + c * (KEYS.w + KEYS.gap) + KEYS.w / 2, y: KEYS.y[r] + KEYS.h / 2 }; }));
    function down(x, y) {
        dragged = false;
        const onLetters = y >= KEYS.y[0] && y < KEYS.y[2] + KEYS.h && Object.keys(centres).some(l => Math.abs(centres[l].x - x) <= KEYS.w / 2 + KEYS.gap);
        finger = views.currentView === view && !closing && !state.symbols && onLetters ? [{ x: x, y: y }] : null;
    }
    function move(x, y) {
        if (!finger) return;
        const last = finger[finger.length - 1], first = finger[0];
        if (Math.hypot(x - last.x, y - last.y) < 8) return;
        finger.push({ x: x, y: y });
        if (!dragged && Math.hypot(x - first.x, y - first.y) > DRAG) { dragged = true; const id = pressed; pressed = ''; paint(id); }
        if (dragged && trail) {
            trail.clear(); trail.lineStyle(14, COLOR.accent, 0.8).moveTo(first.x, first.y);
            finger.forEach(p => trail.lineTo(p.x, p.y));
        }
    }
    function up(x, y) {
        const path = finger; finger = null; if (trail) trail.clear();
        if (!path || !dragged || closing) return;
        path.push({ x: x, y: y });
        const found = require('./keyboard-words').swipe(path, centres, KEYS.w + KEYS.gap); if (!found.length) return;
        const before = state, upper = state.shift; state = putWord(state, found[0], max, 0); if (state === before) return; // no room
        swiped = upper ? found[0][0].toUpperCase() + found[0].slice(1) : found[0]; words = fits(found.slice(1)); refresh();
    }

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
        if (wordy) {
            trail = new PIXI.Graphics(); view.stage.addChild(trail);
            unlisten = require('./skills/main-menu/menu-touch').listen(down, move, up);
            setTimeout(() => require('./keyboard-words').suggest('x'), 500); // reads the word list (0.3 s) before the first key, not after it
        }
        refresh();
    });
    // Closed from outside (the skill closed, "Hey Jibo, stop"): resolve rather than hang.
    view.on(views.CLOSED, () => { closing = true; finish(); });
    views.changeView({ addView: view }, () => {
        // OOBE's SDK 9 has only SWIPE
        view.addAction(views.ActionData.CALLBACK, { callback: () => { if (!dragged) close(null); } }, true, false, views.GESTURE ? views.GESTURE.SWIPE_DOWN : views.SWIPE);
    }, () => { closing = true; finish(); });
    return done;
}

module.exports = { open: open, press: press, putWord: putWord, keyText: keyText, MAX: MAX };
