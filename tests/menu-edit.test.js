'use strict';
// Editing the main menu on Jibo: the saved layout (Fun stuff's lock and one-time reset, folders) and README parsing.
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
const menu = require('../@be/be/beacon/lib/menu-layout'), readme = require('../@be/be/skills/main-menu/menu-readme');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-edit-')), FUN = 'folder-fun';
const custom = { inventory: () => ({ skills: [{ id: 'beam-one', packageName: '@be/one', revision: 'r', compatibility: {}, manifest: { name: 'One', version: '1.2.0', buttonColor: ['#111111', '#222222'] }, origin: { developer: 'Zane V' }, readme: '# One' }] }), asset: () => '/skills/one/icon.png' };
let n = 0;
function open(tree, raw) {
    const root = path.join(temp, String(++n)); fs.mkdirSync(root);
    if (tree || raw) { fs.writeFileSync(path.join(root, 'layout.json'), raw || JSON.stringify({ tree })); }
    const l = menu.create({ root, skills: custom }); l.root = root; l.file = name => path.join(root, name || 'layout.json'); return l;
}
const ids = list => list.map(x => x.id), clone = x => JSON.parse(JSON.stringify(x)), all = tree => [].concat(...tree.map(x => x.children ? all(x.children) : [x.id])).sort();
const tree = l => l.inventory().tree, fun = t => t.find(x => x.id === FUN);
const folder = (id, children, extra) => Object.assign({ type: 'folder', id, name: 'Mine', colors: ['#123456', '#234567'], icon: 'resources/icons/fun-stuff.png', children }, extra), skill = id => ({ type: 'skill', id });
const quiet = work => { const warn = console.warn; console.warn = () => {}; try { return work(); } finally { console.warn = warn; } };
try {
    const stock = tree(open()), everything = all(stock), FUNNY = fun(stock);

    // One-time reset
    let l = open(stock); assert.deepStrictEqual(tree(l), stock, 'an untouched layout stays as it is');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(l.file('layout.before-reset.json'))).tree, stock, 'the old file is kept once');

    l = open(stock.filter(x => x.id !== FUN).concat(FUNNY.children)); // folder gone, its skills loose on the menu
    assert.deepStrictEqual(tree(l), stock, 'missing: back in its stock place, nothing doubled');

    let t = clone(stock); const out = fun(t).children.splice(0, 2); t.unshift(out[0]); t.push(folder('folder-mine', [out[1], t.splice(t.findIndex(x => x.id === 'clock'), 1)[0]]));
    l = open(t); assert.deepStrictEqual(fun(tree(l)), FUNNY, 'moved out: restored in order'); assert.deepStrictEqual(all(tree(l)), everything);
    assert.deepStrictEqual(ids(tree(l).find(x => x.id === 'folder-mine').children), ['clock'], 'the owner keeps the rest');

    t = clone(stock); t.push(folder('folder-mine', fun(t).children.splice(0, 2)));
    assert(!tree(open(t)).some(x => x.id === 'folder-mine'), 'a folder holding only Fun stuff’s skills goes with them');

    t = clone(stock); fun(t).children = [FUNNY.children[0]]; assert.deepStrictEqual(fun(tree(open(t))), FUNNY, 'removed items come back');

    t = clone(stock).filter(x => x.id !== 'clock' && x.id !== 'radio'); fun(t).children.unshift(skill('clock')); fun(t).children.push(skill('radio')); l = open(t);
    const at = ids(tree(l)).indexOf(FUN); assert.deepStrictEqual(ids(tree(l)).slice(at, at + 3), [FUN, 'clock', 'radio'], 'added skills move to the main menu, beside it'); assert.deepStrictEqual(all(tree(l)), everything);

    t = clone(stock); Object.assign(fun(t), { name: 'Games', icon: 'resources/icons/clock.png', colors: ['#000000', '#111111'] });
    assert.deepStrictEqual(fun(tree(open(t))), FUNNY, 'custom icon, name and colours go back');

    t = clone(stock); const inner = t.splice(t.findIndex(x => x.id === FUN), 1)[0]; t.unshift(folder('folder-outer', [skill(t.splice(t.findIndex(x => x.id === 'clock'), 1)[0].id), inner]));
    assert.deepStrictEqual(ids(tree(open(t))[0].children), ['clock', FUN], 'moved into another folder: stays there');

    l = open(clone(stock).reverse()); const first = tree(l); assert.deepStrictEqual(first, clone(stock).reverse(), 'the owner’s order is kept'); const saved = fs.readFileSync(l.file(), 'utf8');
    const again = menu.create({ root: l.root, skills: custom }); assert.deepStrictEqual(again.inventory().tree, first); assert.strictEqual(fs.readFileSync(l.file(), 'utf8'), saved, 'runs once'); assert(JSON.parse(saved).funReset);

    ['not json', '{}', '{"tree":7}', '[]', 'null'].forEach(raw => quiet(() => { const bad = open(null, raw); assert.deepStrictEqual(tree(bad), stock, 'unreadable: ' + raw); assert.strictEqual(fs.readFileSync(bad.file('layout.unreadable.json'), 'utf8'), raw); assert(bad.view(null).viewConfig.list.length); }));
    l = open([null, { type: 'folder', id: 'bad id', children: [skill('clock')] }, skill('gone'), 5].concat(stock.filter(x => x.id !== 'clock'))); assert.deepStrictEqual(all(tree(l)), everything, 'a damaged folder is repaired, not lost'); l.view(null);

    // Recipes was built in until 3.3: its button goes, a folder keeps its name and its pizza icon, a folder with nothing else goes.
    l = open([skill('recipe'), folder('folder-food', [skill('recipe'), skill('clock')], { icon: 'resources/icons/pizza.png' })].concat(stock.filter(x => x.id !== 'clock')));
    assert(!all(tree(l)).includes('recipe')); assert.deepStrictEqual(tree(l)[0], folder('folder-food', [skill('clock')], { icon: 'resources/icons/pizza.png' }));
    l = open([folder('folder-food', [skill('recipe')])].concat(stock)); assert.deepStrictEqual(tree(l), stock);

    // Fun stuff's lock
    l = open(); const change = work => { const c = clone(tree(l)); work(c); return () => l.save(c); };
    [c => { fun(c).name = 'X'; }, c => { fun(c).colors[0] = '#000000'; }, c => { fun(c).children.reverse(); }, c => { fun(c).minis = true; }, c => { c.push(fun(c).children.pop()); }, c => { fun(c).children.push(c.shift()); }, c => { c.splice(c.indexOf(fun(c)), 1); }].forEach(work => assert.throws(change(work)));
    assert.throws(() => l.rename(FUN, 'X'), /Fun stuff/); assert.throws(() => l.group('clock', FUN), /Fun stuff/); assert.throws(() => l.takeOut('dance', FUN), /Fun stuff/); assert.throws(() => l.group('dance', 'clock'), /Fun stuff/); assert.throws(() => l.order(FUN, ids(FUNNY.children).reverse()), /Fun stuff/);
    assert.deepStrictEqual(tree(l), stock); l.order(null, [FUN].concat(ids(stock).filter(id => id !== FUN))); assert.strictEqual(tree(l)[0].id, FUN, 'but it can move');

    // Folders
    l = open(); l.group('clock', 'radio'); let mine = tree(l).find(x => x.name === 'New folder'); assert.deepStrictEqual(ids(mine.children), ['radio', 'clock']); assert(mine.minis);
    assert.strictEqual(ids(tree(l).filter(x => x.id !== 'clock')).indexOf(mine.id), ids(stock.filter(x => x.id !== 'clock')).indexOf('radio'), 'the folder takes the other skill’s place');
    const button = l.view(null).viewConfig.list.find(b => b.id === '__folder:' + mine.id); assert(!button.iconSrc); assert.deepStrictEqual(button.minis.map(b => b.label), ['Radio', 'Clock']); assert.deepStrictEqual(button.colors, ['0x58586D', '0x282735']);
    l.group('gallery', mine.id); l.rename(mine.id, ' Tools '); l.order(mine.id, ['gallery', 'clock', 'radio']); mine = tree(l).find(x => x.id === mine.id); assert.strictEqual(mine.name, 'Tools'); assert.deepStrictEqual(ids(mine.children), ['gallery', 'clock', 'radio']);
    assert.throws(() => l.rename(mine.id, 'x'.repeat(81))); assert.throws(() => l.rename(mine.id, ' ')); assert.throws(() => l.group(mine.id, 'settings'), /Only skills/); assert.throws(() => l.group('settings', 'settings'), /Only skills/);
    l.takeOut('clock', mine.id); assert.strictEqual(ids(tree(l))[ids(tree(l)).indexOf(mine.id) + 1], 'clock'); assert(l.has(mine.id));
    l.takeOut('gallery', mine.id); l.takeOut('radio', mine.id); assert(!l.has(mine.id), 'an emptied folder disappears'); assert.deepStrictEqual(all(tree(l)), everything);

    // About
    assert.deepStrictEqual(l.about('@be/one'), { name: 'One', customId: 'beam-one', author: 'Zane V', version: '1.2.0', readme: '# One', dir: '/skills/one' });
    const builtIn = l.about('clock'); assert.strictEqual(builtIn.author, 'Jibo Inc.'); assert.strictEqual(builtIn.version, null);
    l.inventory().skills.filter(s => !s.customId).forEach(s => assert(readme.parse(l.about(s.id).readme, '').length > 1, 'no About text for ' + s.id)); assert.strictEqual(l.about('nope'), null);

    // README
    const blocks = readme.parse(['# My Skill', '<p align="center"><img src="x.png"></p>', '![badge](https://img.shields.io/a.svg)', 'Say **hello** to [Jibo](https://x.y) and', '`run` it &amp; *smile*.', '', '## Use', '- one', '  more', '  - two', '3. three', '', '```js', 'secret()', '```', '![shot](./docs/a%20b.png)', '![no](../../etc/x.png)', '<!-- hidden', 'x -->', '| A | B |', '|---|---|', '| c | d |'].join('\n'), 'My Skill');
    const flat = blocks.map(b => b.type === 'image' ? 'image ' + b.src : [b.type, b.mark, b.runs.map(r => r.bold ? '<' + r.text + '>' : r.text).join('')].filter(x => x).join(' '));
    assert.deepStrictEqual(flat, ['paragraph Say <hello> to Jibo and run it & smile.', 'heading Use', 'item \u2022 one more', 'item \u2022 two', 'item 3. three', 'image docs/a%20b.png', 'paragraph A \u2022 B', 'paragraph c \u2022 d']);
    ['', null, '# My Skill', '<div></div>', '```\nx\n```', '```\nnever closed'].forEach(text => assert.deepStrictEqual(readme.parse(text, 'My Skill'), []));
    assert.doesNotThrow(() => readme.parse('![x](%E0%A4%A.png)', ''));
    const lines = readme.wrap([{ text: 'aaa ' }, { text: 'bbb', bold: true }, { text: ' ccc' }], 7, t => t.length); assert.deepStrictEqual(lines.map(x => x.map(p => p.text).join('').trim()), ['aaa bbb', 'ccc']);

    // Touch: a nudge from the panel's second driver (one axis only) is dropped, a straight swipe gets through.
    const Module = require('module'), load = Module._load; let steady, About; Module._load = function (name) { return name === 'jibo' ? {} : load.apply(this, arguments); };
    try { steady = require('../@be/be/skills/main-menu/menu-touch').steady; About = require('../@be/be/skills/main-menu/menu-about'); } finally { Module._load = load; }
    let s = steady(); s(858, 599, true); assert.deepStrictEqual(s(858, 646), { x: 858, y: 599 }); assert.deepStrictEqual(s(833, 599), { x: 833, y: 599 });
    s = steady(); s(900, 300, true); s(860, 300); s(820, 300); assert(s(780, 300).x <= 820, 'a level swipe is one point behind at most');
    // About lays out a README with pictures between its text.
    global.window = { Image: function () {} }; global.document = { createElement: () => ({ getContext: () => ({ measureText: t => ({ width: t.length * 20 }) }) }) };
    const pieces = About.prototype.arrange.call({}, readme.parse('Hello\n\n![a](a%20b.png)\n\n- one', ''), '/skills/one x');
    assert.deepStrictEqual(pieces.map(p => p.image ? p.image.src : p.mark + p.parts.map(x => x.text).join('')), ['Hello', 'file:///skills/one%20x/a%20b.png', '\u2022one']);
    console.log('Menu editing: Fun stuff reset and lock, folders, About, README and touch filtering passed');
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
