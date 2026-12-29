'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os'), Module = require('module');
const menu = require('../@be/be/beacon/lib/menu-layout');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-runtime-'));
const layout = menu.create({ root, skills: { inventory: () => ({ skills: [] }) } });
const source = fs.readFileSync(path.resolve(__dirname, '../@be/be/skills/main-menu/index.js'), 'utf8');
const flowText = source.slice(source.indexOf("'use strict';"), source.indexOf('},{}],2:[function'));
const flowModule = { exports: {} };
// Fake renderer: the view the menu shows becomes currentView; the back icon goes on its stage.
const listeners = [], views = { currentView: null, events: { view: { on: f => listeners.push(f), removeListener: f => listeners.splice(listeners.indexOf(f), 1) } } };
global.PIXI = { Rectangle: function () {}, Sprite: { fromImage: src => ({ src, scale: { set(s) { this.s = s; } }, handlers: {}, on(e, f) { this.handlers[e] = f; } }) } };
function show(config, state) {
    const stage = [], actions = [];
    views.currentView = { id: config.viewConfig.id, state: state || "opened", stage: { children: stage, addChild: c => stage.push(c) }, once() {}, _list: null, actionHandler: a => actions.push(a) };
    listeners.slice().forEach(f => f());
    return { stage, actions };
}
// The menu's own files run as shipped, with jibo stubbed.
const hands = {};
global.window = { addEventListener(name, f) { hands[name] = f; }, removeEventListener() {} };
const load = Module._load; let touch;
Module._load = function (name) { return name === 'jibo' ? { face: { views } } : load.apply(this, arguments); };
try { touch = require('../@be/be/skills/main-menu/menu-touch'); } finally { Module._load = load; }
new Function('require', 'module', 'exports', flowText)(name => {
    if (name === 'jibo') { return { face: { views } }; }
    if (name === './menu-touch') { return touch; }
    assert.strictEqual(name, '../../beacon/lib/menu-layout'); return layout;
}, flowModule, flowModule.exports);
const skill = {}, blackboard = { skill, log: { debug() {}, warn() {} } }, flow = flowModule.exports(blackboard);
const mainId = 'b32b43a7-5ff2-44c8-a7b3-f7691433934b', node = flow[mainId]();
const transitions = [];
function selected(id) { return node.options.onItemChosen({ entities: { destination: id } }, { getComponentByIndex: () => ({ getComponentById: () => ({ id }), actionHandler() {} }) }, value => transitions.push(value)); }
try {
    let initial; node.options.getConfig(c => { initial = c; }); assert(initial.viewConfig.list.some(b => b.id === '__folder:folder-fun'));
    assert.strictEqual(selected('__folder:folder-fun'), '__menu');
    assert.strictEqual(show(initial).stage.length, 0, 'the top menu has no back icon');
    let folder; node.options.getConfig(c => { folder = c; }); assert.notStrictEqual(folder.viewConfig.id, initial.viewConfig.id, 'SDK must create a fresh folder view');
    assert(!folder.viewConfig.list.some(b => b.id === '__back'), 'Back is not a list button');
    assert.strictEqual(show(folder, 'loaded').stage.length, 0, 'not before the list is on the stage');
    const shown = show(folder), icon = shown.stage[shown.stage.length - 1];
    assert(icon && /resources\/icons\/back\.png$/.test(icon.src) && icon.x < 200 && icon.y < 100, 'small back icon at the top left, added last (on top)');
    icon.handlers.tap(); assert.strictEqual(shown.actions[0].data.utterance.entities.destination, '__back');
    assert.strictEqual(listeners.length, 0, 'listener removed once attached');
    assert(folder.viewConfig.list.some(b => b.id === 'dance')); assert.strictEqual(selected('dance'), 'dance');
    assert.strictEqual(selected('__back'), '__menu'); let back; node.options.getConfig(c => { back = c; }); assert.strictEqual(back.viewConfig.id, initial.viewConfig.id);
    // A press on row 358 comes from the panel itself and must not start a hold; a finger one row up does.
    views.currentView._list = { elementDimensions: { width: 300, height: 300 }, componentList: [{ id: 'dance', display: { x: 500, y: 200 } }] };
    const later = global.setTimeout; let holds = 0; global.setTimeout = () => { holds++; };
    try {
        hands.mousedown({ clientX: 600, clientY: 358 }); assert.strictEqual(holds, 0, 'phantom press');
        hands.mousedown({ clientX: 600, clientY: 357 }); assert.strictEqual(holds, 1, 'real press');
    } finally { global.setTimeout = later; }
    // Holding a tile leaves the menu step for the tips step, which goes back to the menu or closes.
    assert.strictEqual(selected('__tips:clock'), '__tips'); assert.strictEqual(skill._beamHeld, 'clock');
    const tips = flow[node.transitions.find(t => t.value === '__tips').to](); assert(tips.transitions.some(t => t.value === '__menu' && t.to === mainId)); assert(tips.transitions.every(t => flow[t.to]));
    tips.options.onStop(); // closing before it started is safe
    assert(node.transitions.some(t => t.value === '__menu' && t.to === mainId)); assert(node.exceptions.some(t => t.value === '__menu' && t.to === mainId));
    selected('__folder:folder-fun'); assert.strictEqual(node.options.onMenuClosed(false, null, () => {}, '~InteractionError.MenuClosed'), '__menu'); assert.strictEqual(skill._beamMenuStack.length, 0);
    const tree = layout.inventory().tree; tree.reverse(); layout.save(tree); let edited; node.options.getConfig(c => { edited = c; }); assert.notStrictEqual(edited.viewConfig.id, initial.viewConfig.id, 'SDK must refresh changed layouts');
    // Run the actual shipped MainMenu redirect method with a minimal BeSkill facade.
    const start = source.indexOf('"use strict";', source.indexOf('},{}],2:[function'));
    const end = source.indexOf('},{"./flows/main":1', start);
    const skillModule = { exports: {} }; let redirected;
    const jibo = { face: { views: { TRANSITION: { UP: 'up' }, changeView: (opts, callback) => callback() } } };
    class BeSkill { constructor() { this.log = { debug() {}, warn() {}, info() {} }; } redirect(id, opts) { redirected = { id, opts }; } }
    new Function('require', 'module', 'exports', source.slice(start, end))(name => name === '@be/be-framework' ? { BeSkill } : name === 'jibo' ? jibo : name === './flows/main' ? flowModule.exports : require(name), skillModule, skillModule.exports);
    const main = new skillModule.exports(); main.redirectToSkill('@be/bad-apple'); assert.strictEqual(redirected.id, '@be/bad-apple');
    main.skillChosen = false; main.redirectToSkill('clock'); assert.strictEqual(redirected.id, '@be/clock');
    // All cloud menu buttons use the same synthetic-turn path. Runtime context
    // is attached by JetStream and must be honored by the cloud before execution.
    let cloudRequest, listenDisabled = 0;
    jibo.embodied = { listen: { disableOnce() { listenDisabled++; } } };
    jibo.jetstream = { mimicGlobalTurn(options) { cloudRequest = options; return Promise.resolve(); } };
    const cloudButtons = {
        'full-report': 'personal report',
        weather: 'tell me about the weather',
        news: 'tell me about the news',
        calendar: 'tell me about my calendar',
        commute: 'what does my commute look like',
        joke: 'tell me a joke',
        dance: 'do a dance',
        surprise: 'surprise me'
    };
    Object.keys(cloudButtons).forEach(button => {
        main.skillChosen = false;
        assert.strictEqual(main.redirectToSkill(button), true);
        assert.deepStrictEqual(cloudRequest, { clientASR: cloudButtons[button] });
    });
    assert.strictEqual(listenDisabled, Object.keys(cloudButtons).length);
    console.log('Shipped main-menu folder/back routing, layout refresh, skill redirects and cloud button requests passed');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
