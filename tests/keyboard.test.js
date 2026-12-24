'use strict';
// be.keyboard: the shared on-screen keyboard (was Settings › New Wi-Fi's). Keys, then open() with a fake view system.
const assert = require('assert');
const Module = require('module');
const EventEmitter = require('events');

// Fake jibo.face.views: enough of createView/changeView/components to drive taps and swipes.
const views = { ActionData: { CALLBACK: 'callback' }, GESTURE: { SWIPE_DOWN: 'swipeDown' }, LOADED: 'loaded', CLOSED: 'closed',
    stack: [{ id: 'under' }] };
function graphics() { return new Proxy({}, { get: (t, k, g) => () => g }); }  // every Graphics call is chainable
const handlers = {};
global.window = { addEventListener: (n, f) => { handlers[n] = f; }, removeEventListener: (n) => { delete handlers[n]; } };
global.PIXI = { Graphics: graphics, Sprite: { fromImage: () => ({}) } };
views.createView = (type, config) => {
    const view = new EventEmitter();
    view.id = config.viewConfig.id;
    view.config = config;
    view.stage = { addChildAt() {}, addChild() {} };
    view.actions = [];
    view.components = {};
    config.componentConfigs.forEach((c) => {
        view.components[c.id] = { text: c.text, style: { fill: c.style && c.style.fill }, config: c, display: { addChildAt() {}, on() {} } };
    });
    view.getComponentById = (id) => view.components[id];
    view.addAction = (type, data, a, b, gesture) => view.actions.push({ gesture: gesture, callback: data.callback });
    return view;
};
views.changeView = (opts, ready) => {
    if (opts.addView) { views.stack.push(opts.addView); opts.addView.emit('loaded'); }
    if (opts.remove) { views.stack.pop().emit('closed'); }
    views.currentView = views.stack[views.stack.length - 1];
    setTimeout(ready, 0);
};
const load = Module._load;
Module._load = function (request) {
    return request === 'jibo' ? { face: { views: views } } : load.apply(this, arguments);
};
const kb = require('../@be/be/keyboard');

// Keys: Shift, symbols, second symbol page, backspace, clear, length limit.
let s = { text: '', shift: false, symbols: false, more: false };
const key = (name) => { s = kb.press(s, name); };
const tap = (r, c) => { s = kb.press(s, kb.keyText(s, r, c)); };   // what the key shows is what it types
key('shift'); tap(0, 0); tap(1, 0);           // Shift applies to one letter, like a phone
assert.strictEqual(s.text, 'Qa');
key('symbols'); tap(0, 0);                     // 1
key('shift'); tap(1, 6);                       // second page: $
key('symbols'); key('space'); key('backspace');
assert.strictEqual(s.text, 'Qa1$');
assert.strictEqual(kb.keyText(s, 0, 0), 'q', 'back to lower-case letters after the symbols page');
for (let i = 0; i < 80; i++) key('x');
assert.strictEqual(s.text.length, kb.MAX, 'default limit is 63 characters (longest WPA passphrase)');
key('clear');
assert.strictEqual(s.text, '');
assert.strictEqual(kb.press({ text: 'abc' }, 'x', 3).text, 'abc', 'max option');

const release = (id) => views.currentView.components[id].config.action.data.callback();
const press = (id) => { if (handlers.mousedown) { handlers.mousedown({ clientX: 0, clientY: 0 }); handlers.mouseup({ clientX: 0, clientY: 0 }); } release(id); };
const text = () => views.currentView.components.text;

(async () => {
    // Prompt, placeholder, prefilled text; typing; Done.
    let p = kb.open({ prompt: 'Search', placeholder: 'Type a video', text: 'cat' });
    let v = views.currentView;
    assert.strictEqual(v.id, 'keyboard');
    assert.ok(v.config.viewConfig.ignoreSwipeDown, 'swipe down cancels instead of leaving the skill');
    assert.strictEqual(v.components.prompt.text, 'Search');
    assert.strictEqual(text().text, 'cat', 'prefilled');
    press('key0_4'); press('keySpace'); press('key0_0');      // t, space, q
    assert.strictEqual(text().text, 'catt q');
    press('clear');
    assert.strictEqual(text().text, 'Type a video', 'placeholder when empty');
    assert.strictEqual(text().style.fill, '#6e6e80', 'placeholder is grey');
    press('key2_2');                                          // c
    await new Promise((r) => setTimeout(r, 5));               // ready callback adds the swipe action
    press('keyGo');
    assert.strictEqual(await p, 'c');
    assert.strictEqual(views.currentView.id, 'under', 'the view underneath is current again');

    // Swipe typing and suggested words. The finger's route goes past each letter's key, a little off centre.
    const rows = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'], start = [82, 144, 268];
    const at = (l, i) => { const r = rows.findIndex(x => x.indexOf(l) >= 0); return { x: start[r] + rows[r].indexOf(l) * 124 + (i % 2 ? 18 : -18), y: [288, 396, 504][r] + (i % 3 ? 14 : -14) }; };
    const fire = (n, q) => handlers[n]({ clientX: q.x, clientY: q.y });
    const slide = (word) => {
        const stops = word.split('').map(at); fire('mousedown', stops[0]);
        stops.slice(1).forEach((b, i) => { const a = stops[i]; for (let k = 1; k <= 8; k++) fire('mousemove', { x: a.x + (b.x - a.x) * k / 8, y: a.y + (b.y - a.y) * k / 8 }); });
        fire('mouseup', stops[stops.length - 1]);
    };
    const word = (i) => views.currentView.components['word' + i + 'Text'].text;
    p = kb.open({ prompt: 'Search', max: 20 }); v = views.currentView; await new Promise((r) => setTimeout(r, 5));
    let right = 0; const tries = ['hello', 'music', 'weather', 'jibo', 'dance', 'birthday', 'thanks', 'dont', 'kitchen', 'question'];
    tries.forEach((w) => { slide(w); if (text().text.toLowerCase().replace("'", '') === w) right++; press('keyBack'); assert.strictEqual(text().text, '', 'backspace undoes a swipe'); });
    press('key0_0'); assert.strictEqual(text().text, 'q', 'no space left behind'); press('clear');
    assert.ok(right >= 9, 'swipes read right: ' + right);
    press('keyShift'); slide('hello'); assert.strictEqual(text().text, 'Hello');
    release('key0_0'); assert.strictEqual(text().text, 'Hello', 'the end of a swipe is not a tap');
    v.actions[0].callback(); assert.strictEqual(views.currentView, v, 'nor a swipe down');
    slide('music'); assert.strictEqual(text().text, 'Hello music', 'a space between words');
    slide('birthday'); assert.strictEqual(text().text, 'Hello music birthday'); slide('music'); assert.strictEqual(text().text, 'Hello music birthday', 'max');
    press('clear'); fire('mousedown', at('h', 0)); fire('mouseup', at('h', 0)); press('clear'); assert.strictEqual(v.components.prompt.text, 'Search', 'prompt while there are no words');
    press('key0_4'); press('key1_5'); press('key1_0'); press('key2_5');                     // than
    assert.strictEqual(v.components.prompt.text, ''); assert.strictEqual(word(0), 'thank');
    press('word0'); assert.strictEqual(text().text, 'thank'); assert.strictEqual(word(0), 'you', 'then what may come next');
    press('word0'); assert.strictEqual(text().text, 'thank you'); press('key1_0'); assert.strictEqual(text().text, 'thank you a', 'a space before the next word');
    press('keyGo'); assert.strictEqual(await p, 'thank you a'); assert.deepStrictEqual(Object.keys(handlers), [], 'stops listening');
    p = kb.open({ words: false }); assert.ok(!views.currentView.components.word0 && !handlers.mousedown, 'off for passwords');
    press('key0_4'); press('keyGo'); assert.strictEqual(await p, 't');

    // No prompt; min length keeps Done disabled; swipe down -> null.
    p = kb.open({ min: 8 });
    v = views.currentView;
    assert.ok(!v.components.prompt, 'no prompt label');
    assert.strictEqual(text().text, '');
    press('key0_0'); press('keyGo');
    assert.strictEqual(views.currentView, v, 'Done does nothing below min');
    await new Promise((r) => setTimeout(r, 5));
    v.actions.filter((a) => a.gesture === 'swipeDown')[0].callback();
    assert.strictEqual(await p, null);
    assert.strictEqual(views.currentView.id, 'under');

    // Closed from outside (skill closed) -> null instead of hanging.
    p = kb.open();
    views.changeView({ remove: true }, () => {});
    assert.strictEqual(await p, null);

    // Closed back onto the idle eye: idle re-arms the eye's tap (the SDK drops it).
    let rearmed = 0;
    const idle = { forceEyeView: () => { rearmed++; } };
    global.be = { idle: idle, currentSkill: idle };
    views.stack = [{ id: 'eyeView' }];
    p = kb.open();
    await new Promise((r) => setTimeout(r, 5));
    views.currentView.actions[0].callback();
    assert.strictEqual(await p, null);
    await new Promise((r) => setTimeout(r, 5));               // re-armed in changeView's ready callback
    assert.strictEqual(rearmed, 1);
    // OOBE's SDK 9: views has SWIPE (no GESTURE), and a Label's PIXI text keeps its own copy of the style.
    delete global.be;
    views.stack = [{ id: 'under' }];
    const gesture = views.GESTURE;
    delete views.GESTURE;
    views.SWIPE = 'swipeDown';
    p = kb.open({ min: 1 });
    v = views.currentView;
    text().textDisplay = { style: {} };
    press('key0_0');
    assert.strictEqual(text().textDisplay.style.fill, '#ffffff', 'typed text is white on SDK 9 too');
    await new Promise((r) => setTimeout(r, 5));
    v.actions.filter((a) => a.gesture === 'swipeDown')[0].callback();
    assert.strictEqual(await p, null, 'swipe down cancels on SDK 9 too');
    views.GESTURE = gesture;
    console.log('PASS keyboard: keys, prompt/placeholder/prefill, Done, min/max, swipe-down and outside close -> null, eye re-armed, OOBE SDK 9');
})().catch((err) => { console.error(err); process.exit(1); });
