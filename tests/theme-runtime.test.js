'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const pkg = require('../@be/be/beacon/lib/theme-package');
const fixture = require('./theme-fixtures');

// Exercise native shipped Eye/EyeMesh/MenuButton/MenuView methods with a CPU PIXI
// surface. Services/WebGL are unavailable on a development machine.
class Point {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
    set(x, y = x) { this.x = x; this.y = y; }
    copy(p) { this.x = p.x; this.y = p.y; }
    clone() { return new Point(this.x, this.y); }
}
class Container {
    constructor() { this.children = []; this.scale = new Point(1, 1); this.position = new Point(); this.visible = true; this.alpha = 1; this.x = 0; this.y = 0; }
    addChild(child) { if (child.parent) child.parent.removeChild(child); this.children.push(child); child.parent = this; return child; }
    addChildAt(child, index) { this.addChild(child); this.children.splice(this.children.indexOf(child), 1); this.children.splice(index, 0, child); return child; }
    removeChild(child) { this.children = this.children.filter(c => c !== child); child.parent = null; }
    removeChildren() { this.children.slice().forEach(c => this.removeChild(c)); }
    destroy(options) { if (options && options.children) this.children.slice().forEach(c => c.destroy(options)); this.destroyed = true; }
    containerUpdateTransform() {}
}
class Mesh extends Container { constructor(texture) { super(); this.texture = texture; } }
Mesh.DRAW_MODES = { TRIANGLES: 0 };
class Sprite extends Container {
    get texture() { return this._texture; }
    set texture(value) { this._texture = value; }
    constructor(texture) { super(); this.texture = texture; this.anchor = new Point(); this.width = texture ? texture.width : 1; this.height = texture ? texture.height : 1; }
}
class Text extends Sprite { constructor(text, style) { super(); this.text = text; this.style = style; this.height = style.fontSize; this.width = text.length * style.fontSize / 2; } }
class Graphics extends Container {
    beginFill(color) { this.color = color; }
    drawRect(x, y, w, h) { this.width = w; this.height = h; }
    drawRoundedRect(x, y, w, h) { this.drawRect(x, y, w, h); }
    endFill() {}
    generateTexture() { return texture('stock-art', this.width || 330, this.height || 300); }
}
function texture(name, width = 720, height = 720) { return { name, width, height, baseTexture: { imageUrl: name } }; }
const pixi = { Container, Point, Sprite, Text, Graphics, filters: { ColorMatrixFilter: class {} }, mesh: { Mesh }, Rectangle: class { constructor(x,y,width,height) { Object.assign(this, { x,y,width,height }); } } };
const bundle = fs.readFileSync(path.join(__dirname, '../@be/be/node_modules/jibo/lib/jibo.js'), 'utf8');
function native(id, dependencies, source = bundle) {
    const marker = '}],' + id + ':[function(require,module,exports){';
    const start = source.indexOf(marker) + marker.length; const end = source.indexOf('\n},{', start);
    assert(start > marker.length && end > start);
    const module = { exports: {} };
    new Function('require', 'module', 'exports', 'PIXI', 'setInterval', source.slice(start, end))(name => {
        assert(name in dependencies, 'Missing native dependency ' + name); return dependencies[name];
    }, module, module.exports, pixi, () => 0);
    return module.exports.default;
}
const log = { default: { debug() {}, warn() {}, info() {}, createChild() { return this; } }, simplifyTexture: v => v };
const jibo = { face: { plugins: { prepare: { upload(callback) { if (typeof callback === 'function') callback(); } } } } };
const Runtime = { default: { instance: jibo } };
const Layer = native(109, { '../../Runtime': Runtime, 'jibo-plugins': { PathUtils: { isImage: value => /\.png$/i.test(value) } }, './log': log });
const EyeMesh = native(114, {});
const AbstractEye = native(108, { './EyeMesh': { default: EyeMesh }, './AbstractLayer': { default: Layer }, './log': log });
const Eye = native(112, { './AbstractEye': { default: AbstractEye }, 'jibo-keyframes': { conversion: { toPixelsX: v => v, toPixelsY: v => v } }, '../FaceRenderer': { default: { WIDTH: 1280, HEIGHT: 720 } } });
const Background = native(110, { './AbstractLayer': { default: Layer }, './log': log });
class Filter { constructor() { this.lightPosition = new Point(); } }
const EyeContainer = native(113, { './Background': { default: Background }, './Eye': { default: Eye },
    './EyeOverlay': { default: Layer }, './DOFValues': {}, '../animation/KeysAnimation': {},
    '../FaceRenderer': { default: { WIDTH: 1280, HEIGHT: 720 } }, './filters/glow/GlowFilter': { default: Filter },
    './filters/light/LightFilter': { default: Filter }, '../../Runtime': Runtime, 'jibo-plugins': {}, path });
EyeContainer.prototype._getDefaultTextures = () => ['eye', 'eyeOverlay', 'background'].map(id => ({ id, src: 'stock-' + id + '.png' }));
EyeContainer.prototype.getTexture = value => value === '/skill/special.png' ? texture('special-animation') : null;
class StandardButton {
    constructor() { this._assets = {}; this._assetDescriptors = []; this.targetPosition = new Point(); this.member = { targetPosition: new Point() }; this.display = new Container(); }
    assignConfig(c) { this.id = c.id; this.action = c.action; }
    addAssetDescriptor() {}
    addAssetDescriptorObject() {}
    addAction() {}
    addToContent(icon, container) { if (icon instanceof Sprite) icon.anchor.set(0.5); container.addChild(icon); }
    setupHitArea(bounds) { this.display.hitArea = bounds; }
    setupInteractions() { this.display.interactive = true; }
    emptyDisplay() { this.display.children.slice().forEach(c => c.destroy({ children: true })); this.display.removeChildren(); }
    destroy() { this.display.destroy({ children: true }); }
    setTargetPosition(x,y) { this.targetPosition.set(x,y); this.display.x = x; this.display.y = y; }
    getSubcomponent() { return this.member; }
}
const Button = native(141, { './StandardButton': { default: StandardButton }, '../../../Runtime': Runtime,
    '../../animation/Timeline': { default: class {} }, '../../tween/TweenManager': { default: { stop() {} } },
    '../actions/ActionData': { default: { SOUND: 'sound' } }, './log': log, path });
class Label {
    constructor() { this.display = new Container(); this.targetPosition = new Point(); }
    getTextDimensions() { return { height: 50 }; }
    setTargetPosition(x,y) { this.targetPosition.set(x,y); }
    setTargetAnchor() {}
    close(callback) { this.display.alpha = 0; if (callback) callback(); }
    open() { this.display.alpha = 1; }
}
class List {
    constructor(buttons) { this.componentList = buttons; this.elementDimensions = { width: 330, height: 300 }; this.elementsPerPage = 3; this.elementBuffer = 30; this._pageIndex = 0; this.axisPosition = 0; this.noPan = false; }
    get elementSpacing() { return this._elementSpacing; }
    get listStartPosition() { return this._listStartPosition; }
    get pageIndex() { return this._pageIndex; }
    calculateReferenceValues() { this._elementSpacing = this.elementDimensions.width + this.elementBuffer; this._listStartPosition = new Point((1280 - this.elementsPerPage * this.elementSpacing) / 2, this.axisPosition - this.elementDimensions.height / 2); }
    setActivePage(i) { this._pageIndex = i; }
    getPagesCount() { return Math.ceil(this.componentList.length / this.elementsPerPage); }
    getStartIndexByPage(i) { return i * this.elementsPerPage; }
    getElementsByPage() { return this.componentList.slice(this.getStartIndexByPage(this.pageIndex), this.getStartIndexByPage(this.pageIndex) + this.elementsPerPage); }
    ready() {}
    createDisplay(stage, assets) { this.container = stage; this.calculateReferenceValues(); this.componentList.forEach(b => { b._assets = assets; b.setupDisplay(assets); stage.addChild(b.display); }); }
}
class View {
    constructor() { this._stage = new Container(); }
    createDisplay(stage, assets) { this._list.createDisplay(stage, assets); }
    ready() {}
    destroy() {}
}
const Menu = native(153, { './View': { default: View }, './log': log, '../../../Runtime': Runtime,
    '../components/List': { default: List }, '../components/Label': { default: Label }, '../components/ListProgress': { default: class {} },
    '../components/MenuButton': { default: Button }, '../../FaceRenderer': { default: { WIDTH: 1280, HEIGHT: 720 } },
    './EyeView': { default: class {} }, '../ViewManager': { default: {}, TRANSITION: {} } });
const assets = { icon: texture('skill-icon', 100, 100), skillButton: { library: { stage: class extends Container {
    constructor() { super(); this.content = new Container(); this.content.background = new Graphics(); this.content.gradient = { children: [{}] };
        this.content.background.children.push({ tint: 0 }); this.content.icon = new Container(); this.content.addChild(this.content.icon); this.addChild(this.content); }
} } } };
function menu() {
    const v = new Menu(); const buttons = [];
    for (let i = 0; i < 4; i++) { const b = new Button(); b.assignConfig({ id: String(i), label: 'Skill ' + i, iconSrc: 'icon', colors: [0x222222, 0xffffff], action: { destination: 'skill-' + i } }); buttons.push(b); }
    v._list = new List(buttons); v._list.calculateReferenceValues(); v._buttonLabels = [new Label(), new Label(), new Label()]; v._title = new Label(); v._assets = assets; return v;
}
let c = new EyeContainer();
c.eye.init(texture('animation-utilities/Default_Eye.png')); c.background.init(texture('animation-utilities/JiBO_BG_00.png'));
c._getDefaultTextures = () => [{ id: 'background', src: 'stock-background.png' }];
c.getTexture = value => value === '/skill/special.png' ? texture('special-animation') : null;
jibo.face.eye = c;
jibo.face.views = { MenuButton: Button, MenuView: Menu, currentView: menu(), viewsInProcess: true, _viewProcess: { _activeViews: [] } };
const nativeMenu = jibo.face.views.currentView; nativeMenu.loaded();
const caches = []; let loadError = false; let pendingRecovery = null;
jibo.loader = { addCache(id) { caches.push(id); }, deleteCache() {}, load(descriptors, options) {
    // A layer loading one texture on demand (stock Layer._loadTexture).
    if (!Array.isArray(descriptors)) { const request = descriptors, load = { tokens: [request.src], cancel() { load.cancelled = true; } }; setImmediate(() => { if (!load.cancelled) { request.complete(null, texture(request.src)); } }); return load; }
    if (descriptors.some(d => d.id === 'eyeOverlay')) { pendingRecovery = () => options.complete(null, {
        eye: texture('animation-utilities/Default_Eye.png'), eyeOverlay: texture('stock-overlay'),
        background: texture('animation-utilities/JiBO_BG_00.png') }); return; }
    if (loadError) { options.complete(new Error('GPU load failed')); return; }
    const out = {}; descriptors.forEach(d => { out[d.id] = texture(d.id, d.id === 'menu/button.png' ? 500 : 720, d.id === 'menu/button.png' ? 500 : 720); }); options.complete(null, out);
} };
class Sound {
    constructor() {
        this.src = '/opt/be/node_modules/jibo-anim-db-animations/audio/device/ds_bloop_01.mp3';
        const nodes = { bufferSource: { buffer: { name: 'stock' }, playbackRate: { value: 1 }, loop: false } };
        this._chain = { nodes: () => nodes, cloneBufferSource: () => ({ buffer: nodes.bufferSource.buffer }) };
    }
    play() { return this._chain.cloneBufferSource(); }
}
jibo.sound = { Sound };
const loaded = { exports: {} };
new Function('require', 'module', 'exports', 'window', 'PIXI', fs.readFileSync(path.join(__dirname, '../@be/be/beacon/lib/theme-runtime.js'), 'utf8'))(
    name => name === 'jibo' ? jibo : name === './paths' ? { pristineEye: () => 'pristine.png' } : name === './theme-package' ? pkg : name === './theme-icons' ? require('../@be/be/beacon/lib/theme-icons') : name === './theme-animation-assets' ? require('../@be/be/beacon/lib/theme-animation-assets') : name === './theme-menu-scroll' ? require('../@be/be/beacon/lib/theme-menu-scroll') : require(name), loaded, loaded.exports, {}, pixi);
const runtime = loaded.exports;
function dofs(height = 720) {
    const values = { eyeTextureInfixBn_r: '/animations/White_Eye.png', eyeSubRootBn_t: 20, eyeSubRootBn_t_2: 10, eyeSubRootBn_r: 0.1,
        eye_redChannelBn_r: 1, eye_greenChannelBn_r: 1, eye_blueChannelBn_r: 1,
        screenBG_redChannelBn_r: 0, screenBG_greenChannelBn_r: 0, screenBG_blueChannelBn_r: 0, screenBGTextureInfixBn_r: '' };
    for (let i = 0; i < 9; i++) { values['vertexJoint' + (i + 1) + '_t'] = (i % 3 - 1) * 360; values['vertexJoint' + (i + 1) + '_t_2'] = (Math.floor(i / 3) - 1) * height / 2; }
    return values;
}
function recover() {
    // Native FaceRenderer.update replaces the container, then calls async init.
    c = new EyeContainer(); jibo.face.eye = c; c.init();
    assert(!c.eye.initialized, 'Stock textures are still loading');
    pendingRecovery(); pendingRecovery = null;
    assert(c._beamThemeHooked, 'Replacement container receives active theme hooks');
}
async function run() {
    const theme = await pkg.validate(fixture.astra());
    const iconTheme = await pkg.validate({ 'manifest.json': fixture.astra()['manifest.json'], 'icons/bad-apple.png': fixture.png() });
    assets['icon.png'] = assets.icon;
    const customIconButton = new Button(); customIconButton.assignConfig({id:'@be/bad-apple',iconSrc:'/custom-package/icon.png'});
    assets['/custom-package/icon.png'] = assets.icon;
    customIconButton.setupDisplay(assets);
    nativeMenu._list.componentList.push(customIconButton);
    await runtime.apply(await runtime.prepare(iconTheme, '/tmp/theme'));
    assert.strictEqual(customIconButton._content.icon.children[0].texture.name, 'icons/bad-apple.png', 'Custom skill root icon uses its package name');
    assert(!customIconButton._beamThemeDisplay, 'Icon-only themes preserve menu layout');
    const iconScope = runtime.enterSkill({}, false);
    assert.strictEqual(customIconButton._content.icon.children[0].texture.name, 'skill-icon', 'Skill opt-out restores authored icons');
    runtime.leaveSkill(iconScope);
    assert.strictEqual(customIconButton._content.icon.children[0].texture.name, 'icons/bad-apple.png');
    await runtime.apply(await runtime.prepare(null));
    assert.strictEqual(customIconButton._content.icon.children[0].texture.name, 'skill-icon');
    nativeMenu._list.componentList.pop(); customIconButton.destroy();
    const animationTheme = await pkg.validate(Object.assign({}, fixture.astra(), { 'atex/blackeye_blur1.png': fixture.png(), 'atex/White_Eye.png': fixture.png() }));
    await runtime.apply(await runtime.prepare(animationTheme, '/tmp/theme'));
    // Animation PNGs aren't preloaded (large hand-drawn sets); the layer loads the theme's file on demand.
    const loadedSrc = value => { const load = jibo.loader.load; let src = null;
        jibo.loader.load = request => { src = request.src; return { tokens: [] }; };
        try { c.eye._loadTexture(value); } finally { jibo.loader.load = load; c.eye._load = null; } return src; };
    assert.strictEqual(c.getTexture('/animations/blackeye_blur1.png'), null, 'Animation frames are not preloaded');
    assert.strictEqual(loadedSrc('/animations/blackeye_blur1.png'), '/tmp/theme/atex/blackeye_blur1.png');
    assert.strictEqual(loadedSrc('/animations/White_Eye.png'), '/tmp/theme/atex/White_Eye.png', 'Explicit animation overrides take priority over stock aliases');
    assert.strictEqual(c.eye._isDefaultTexture(c.eye._defaultTexture, '/animations/White_Eye.png'), false, 'An overridden stock eye alias loads the theme frame');
    assert.strictEqual(c.getTexture('/skill/special.png').name, 'special-animation', 'Other skill assets remain unchanged');
    assert.strictEqual(loadedSrc('/skill/other.png'), '/skill/other.png', 'Other skill assets load unchanged');
    recover();
    assert.strictEqual(loadedSrc('/animations/blackeye_blur1.png'), '/tmp/theme/atex/blackeye_blur1.png', 'Animation overrides survive renderer recovery');
    await runtime.apply(await runtime.prepare(null));
    assert.strictEqual(loadedSrc('/animations/blackeye_blur1.png'), '/animations/blackeye_blur1.png', 'None removes overrides and delegates to the stock animation');
    c._currentDofValues = dofs();
    const withSound = await runtime.prepare(Object.assign({}, animationTheme, { face: Object.assign({}, animationTheme.face, { eyeSize: 300 }) }), '/tmp/theme');
    withSound.animationAssets.push({ name: 'asfx/ds_bloop_01.mp3', type: 'asfx', target: 'device/ds_bloop_01.mp3' });
    withSound.audio['asfx/ds_bloop_01.mp3'] = { name: 'themed' };
    await runtime.apply(withSound);
    const sound = new Sound(); assert.strictEqual(sound.play().buffer.name, 'themed');
    const scope = runtime.enterSkill({ assetPack: '@be/quizzical' }, false);
    c._currentDofValues = dofs(); c.eye.display(1, dofs());
    assert.strictEqual(c.eye.eyeMesh.texture.name, 'face/eye.png', 'Opt-out retains the selected eye');
    assert.strictEqual(c.eye.scale.x, 3, 'Opt-out retains theme eye size');
    assert.strictEqual(c.background._defaultTexture.name, 'stockBackground');
    assert.strictEqual(c.background._beamSolid, null, 'Opt-out removes theme background color');
    assert.strictEqual(c.background.sprite.visible, true);
    assert.strictEqual(nativeMenu._list.elementDimensions.height, 300);
    assert(nativeMenu._buttonLabels.every(label => label.display.visible));
    assert.strictEqual(nativeMenu._list.componentList[0]._beamThemeDisplay, null, 'Existing stock button art is restored');
    assert.strictEqual(sound.play().buffer.name, 'stock', 'Opt-out disables themed animation sounds');
    assert.strictEqual(loadedSrc('/animations/blackeye_blur1.png'), '/animations/blackeye_blur1.png', 'Animation artwork overrides are disabled');
    const gameButton = new Button(); gameButton.assignConfig({ id: 'game-answer', iconSrc: 'icon' }); gameButton.setupDisplay(assets);
    assert(!gameButton._beamThemeDisplay, 'Buttons created during gameplay remain stock');
    const gameView = { componentList: [gameButton], pausedParent: nativeMenu };
    jibo.face.views.currentView = gameView;
    await runtime.apply(await runtime.prepare(Object.assign({}, theme, { face: Object.assign({}, theme.face, { eyeSize: 300 }) }), '/tmp/theme'));
    assert(!gameButton._beamThemeDisplay, 'Applying a new theme during an opted-out game preserves stock controls');
    assert.strictEqual(c.background._beamSolid, null);
    recover(); c._currentDofValues = dofs(); c.eye.display(1, dofs());
    assert.strictEqual(c.eye.scale.x, 3, 'Recovery preserves the themed eye during opt-out');
    assert.strictEqual(c.background._defaultTexture.name, 'stockBackground', 'Recovery preserves stock backgrounds');
    const newerScope = runtime.enterSkill({ assetPack: '@be/another-game' }, false);
    runtime.leaveSkill(scope); assert(!gameButton._beamThemeDisplay, 'A stale scope cannot restore themes over a newer game');
    runtime.leaveSkill(newerScope);
    assert(gameButton._beamThemeDisplay, 'Leaving restores controls in custom views without a MenuView list');
    assert(nativeMenu._list.componentList[0]._beamThemeDisplay, 'Leaving restores paused menu controls');
    assert(c.background._beamSolid);
    jibo.face.views.currentView = nativeMenu;
    const allowedScope = runtime.enterSkill({ assetPack: '@be/ordinary' }, true);
    assert(nativeMenu._list.componentList[0]._beamThemeDisplay, 'Explicit true preserves the normal theme');
    runtime.leaveSkill(allowedScope);
    await runtime.apply(await runtime.prepare(theme, '/tmp/theme'));
    const previewTheme = Object.assign({}, theme, { images: Object.assign({}, theme.images, { 'banner.png': { width: 640, height: 360 } }) });
    const previewPrepared = await runtime.prepare(previewTheme, '/tmp/theme');
    assert.strictEqual(previewPrepared.textures['banner.png'], undefined, 'Store banners do not occupy robot GPU textures');
    await runtime.apply(previewPrepared);
    assert.strictEqual(c.getTexture('White_Eye.png').name, 'face/eye.png');
    assert.strictEqual(c.eye.x, 660); assert.strictEqual(c.eye.rotation, -0.1);
    c.eye.display(1, Object.assign(dofs(0), { eyeTextureInfixBn_r: '/skill/special.png' }));
    assert.strictEqual(c.eye.eyeMesh.texture.name, 'special-animation'); assert.strictEqual(c.eye._beamClosedMesh.visible, false);
    for (const h of [720, 360, 0]) {
        c.eye.display(1, dofs(h)); c.eye.eyeMesh.updateTransform(); c.eye._beamClosedMesh.updateTransform();
        assert.strictEqual(c.eye._beamClosedMesh.alpha, 1 - h / 720);
        assert.strictEqual(c.eye.eyeMesh.alpha, h / 720);
        assert.deepStrictEqual(c.eye.eyeMesh.vertices, c.eye._beamClosedMesh.vertices);
    }
    c.eye.display(1, Object.assign(dofs(0), { eyeVisibilityBn_r: 0, eye_alphaChannelBn_r: 0.2 }));
    assert.strictEqual(c.eye.visible, false); assert.strictEqual(c.eye.alpha, 0.2);
    assert.strictEqual(nativeMenu._list.elementsPerPage, 1); assert.strictEqual(nativeMenu._list.elementDimensions.height, 684);
    assert(nativeMenu._buttonLabels.every(l => !l.display.visible)); assert(!nativeMenu._title.display.visible);
    const button = nativeMenu._list.componentList[0];
    assert.strictEqual(button.display.hitArea.height, 684); assert.strictEqual(button._content.children[2].y, 34.199999999999996);
    assert.strictEqual(button.action.destination, 'skill-0');
    assert.strictEqual(button.member.targetPosition.y, nativeMenu._list.listStartPosition.y);
    assert(!button._beamThemeButton.filters, 'Color shifting is opt-in');
    const colored = Object.assign({}, theme, { menu: Object.assign({}, theme.menu, { buttonColors: true }) });
    button.colors = ['0xff892f', '0xaf4123'];
    await runtime.apply(await runtime.prepare(colored, '/tmp/theme'));
    function shifted(pixel) {
        const m = button._beamThemeButton.filters[0].matrix;
        return [0, 5, 10, 15].map(i => pixel.reduce((v, channel, j) => v + m[i + j] * channel, m[i + 4]));
    }
    function close(actual, expected) { actual.forEach((n, i) => assert(Math.abs(n - expected[i]) < 0.000001)); }
    close(shifted([1, 1, 1, 1]), [1, 137 / 255, 47 / 255, 1]);
    close(shifted([0, 0, 0, 1]), [175 / 255, 65 / 255, 35 / 255, 1]);
    close(shifted([0.5, 0.5, 0.5, 0.4]), [215 / 255, 101 / 255, 41 / 255, 0.4]);
    assert(!button._content.children[1].filters && !button._content.children[2].filters, 'Icons and labels keep their own colors');
    button.colors = 'confirm';
    close(shifted([1, 1, 1, 1]), [163 / 255, 1, 74 / 255, 1]);
    assert.strictEqual(button._beamThemeStock.content.background.children[0].tint, 0xa3ff4a, 'Stock colors stay current while themed');
    const coloredNext = menu(); coloredNext.loaded();
    assert(coloredNext._list.componentList[0]._beamThemeButton.filters, 'New menus receive color shifting');
    button.colors = 'cancel';
    close(shifted([0, 0, 0, 1]), [153 / 255, 0, 36 / 255, 1]);
    await runtime.apply(await runtime.prepare(null));
    assert.strictEqual(button._beamThemeButton, null);
    assert.strictEqual(button._content.background.children[0].tint, 0xfd362f, 'None restores updated native colors');
    const noArt = Object.assign({}, colored, { images: Object.assign({}, colored.images) });
    delete noArt.images['menu/button.png'];
    await runtime.apply(await runtime.prepare(noArt, '/tmp/theme'));
    button.colors = ['0x3765ab', '0x1a2563'];
    assert.strictEqual(button._beamThemeButton, null, 'Missing artwork keeps native color support');
    assert.strictEqual(button._beamThemeStock.content.background.children[0].tint, '0x3765ab');
    await runtime.apply(await runtime.prepare(theme, '/tmp/theme'));
    assert(!button._beamThemeButton.filters, 'Switching to an uncolored theme clears the filter');
    const next = menu(); next.loaded(); assert.strictEqual(next._list.elementsPerPage, 1);
    assert(next._beamThemeBackground); assert(next._buttonLabels.every(l => !l.display.visible));
    const specialized = menu(); specialized._list.componentList.forEach(b => { b._type = 'ContactButton'; }); specialized.loaded();
    assert.strictEqual(specialized._list.elementsPerPage, 3); assert(!specialized._beamThemeBackground);
    assert(specialized._buttonLabels.every(l => l.display.visible), 'Specialized interfaces keep their labels');
    const dynamic = Object.assign({}, theme, { menu: Object.assign({}, theme.menu, { menuType: 'dynamic' }) });
    nativeMenu._listProgress = { display: new Container(), targetPosition: new Point(), getHeight() { return 20; }, updatePage() {} };
    await runtime.apply(await runtime.prepare(dynamic, '/tmp/theme'));
    assert(nativeMenu._list._beamThemeScroll, 'Dynamic mode updates an already-open menu');
    assert.strictEqual(nativeMenu._listProgress.display.visible, false, 'Hide paginated indicators in dynamic mode');
    assert.strictEqual(nativeMenu._list.elementSpacing, 714, 'Use a continuous row with fixed gaps');
    assert.strictEqual(nativeMenu._list.componentList[0].display.x, 30);
    assert(nativeMenu._list.componentList[1].display.x < 1280, 'The next button is partially visible');
    const dynamicNext = menu(); dynamicNext.loaded(); assert(dynamicNext._list._beamThemeScroll, 'Future menus use dynamic mode');
    await runtime.apply(await runtime.prepare(theme, '/tmp/theme'));
    assert(!nativeMenu._list._beamThemeScroll, 'Native mode removes dynamic gesture and frame overrides');
    assert.strictEqual(nativeMenu._listProgress.display.visible, true, 'Restore native pagination indicators');
    // Run the shipped Wi-Fi initialization and periodic updates. They access
    // both _content color layers and the original timeline's icon container.
    const WiFi = native(6, { jibo, '@jibo/jibo-server-client': {}, 'pixi-animate': {},
        './utils/TouchyTimeout': { default: class {} } },
        fs.readFileSync(path.join(__dirname, '../@be/be/skills/settings/index.js'), 'utf8'));
    for (const appearance of [theme, noArt, dynamic, iconTheme]) {
        await runtime.apply(await runtime.prepare(appearance, '/tmp/theme'));
        const wifiMenu = menu();
        wifiMenu._list.componentList.forEach(b => b.applyButtonType('ActionBigButton'));
        assets.bigActionButton = assets.skillButton;
        wifiMenu.loaded();
        const networkButton = wifiMenu._list.componentList[0];
        const originalIcon = networkButton.display.children[0].content.icon;
        const originalParent = networkButton._beamThemeStock && networkButton._beamThemeStock.icon ? networkButton._beamThemeStock.icon.parent : originalIcon.parent;
        wifiMenu._list.getComponentById = () => networkButton;
        wifiMenu.getComponentById = () => ({ text: '' });
        wifiMenu.addComponent = () => ({ createDisplay() {} });
        wifiMenu.on = () => {};
        jibo.face.views.creator = { createComponentFromConfig: () => ({}) };
        jibo.face.views.currentView = wifiMenu;
        const wifi = Object.create(WiFi.prototype);
        wifi.updateWiFiStatus = () => {};
        wifi.currentNetwork = { ssid: 'Test Wi-Fi', strength: 90 };
        wifi._initWiFiMenu(wifiMenu);
        assert.strictEqual(wifiMenu.iconContainer, originalIcon, 'Wi-Fi keeps its live native icon container');
        for (const strength of [0, 50, 75, 90]) {
            wifi.currentNetwork.strength = strength;
            wifi._updateWiFiMenu();
            wifiMenu.id = 'yournetworks';
            wifi._updateYourNetworks();
            const active = strength === 0 ? 'noSignal' : strength > 85 ? 'hiSignal' : strength > 65 ? 'mdSignal' : 'loSignal';
            assert(wifiMenu.iconContainer[active].visible, 'Wi-Fi updates the signal icon');
            assert.strictEqual(networkButton._content.background.children[0].tint, strength ? 0xa3ff4a : 0x58586d);
        }
        if (appearance.hasMenu) {
            assert.strictEqual(originalIcon.parent, networkButton._beamThemeDisplay, 'Signal changes appear in the themed button');
        }
        await runtime.apply(await runtime.prepare(theme, '/tmp/theme'));
        assert.strictEqual(wifiMenu.iconContainer, originalIcon, 'Theme switching retains Wi-Fi references');
        assert(!originalIcon.destroyed && !originalIcon.hiSignal.destroyed);
        await runtime.apply(await runtime.prepare(null));
        assert.strictEqual(originalIcon.parent, originalParent, 'None restores the live icon to its native timeline');
        assert(!originalIcon.hiSignal.destroyed, 'Restoring the theme preserves dynamically added icons');
        wifi._updateYourNetworks();
    }
    jibo.face.views.currentView = nativeMenu;
    const withBackground = Object.assign({}, theme, { face: Object.assign({}, theme.face, { backgroundColor: '#123456' }),
        images: Object.assign({}, theme.images, { 'face/background.png': { width: 640, height: 480 } }) });
    await runtime.apply(await runtime.prepare(withBackground, '/tmp/theme'));
    assert.strictEqual(c.background.sprite.width, 1280); assert.strictEqual(c.background.sprite.height, 720);
    assert.strictEqual(c.background._beamSolid.color, 0x123456); assert.strictEqual(c.background._beamSolid.visible, true);
    assert.strictEqual(c.background.sprite.texture.name, 'face/background.png');
    // A stock background load that finishes after display() must not swap the stock art back in.
    c.background._applyTexture(texture('animation-utilities/JiBO_BG_00.png', 1024, 576));
    assert.strictEqual(c.background.sprite.texture.name, 'face/background.png', 'Late stock loads keep the theme background');
    assert.strictEqual(c.background.sprite.width, 1280);
    recover();
    assert.strictEqual(c.eye.eyeMesh.texture.name, 'face/eye.png', 'Recovery never installs the stock eye');
    assert.strictEqual(c.background.sprite.texture.name, 'face/background.png');
    assert.strictEqual(c.background._beamSolid.color, 0x123456);
    c._currentDofValues = dofs(360); c.eye.display(1, c._currentDofValues); c.background.display(1, c._currentDofValues);
    assert.strictEqual(c.eye._beamClosedMesh.alpha, 0.5, 'Recovered eyes still blend during blinking');
    assert.strictEqual(c.background.sprite.width, 1280);
    // Two eyes: the native eye moves left, a copy sits right; same shape, texture and blink every frame.
    const pair = Object.assign({}, theme, { face: Object.assign({}, theme.face, { eyeSize: 50, eyes: [{ x: -300, y: 0 }, { x: 300, y: 20 }] }) });
    await runtime.apply(await runtime.prepare(pair, '/tmp/theme'));
    for (const h of [720, 360]) {
        c.eye.display(1, dofs(h));
        const copy = c.eye._beamExtraEyes[0];
        assert.strictEqual(c.eye.eyeMesh.position.x, -600, 'Positions are screen pixels, undone by the 50% eye scale');
        assert.strictEqual(copy.open.position.x, 600); assert.strictEqual(copy.open.position.y, 40);
        assert.strictEqual(copy.open.texture, c.eye.eyeMesh.texture); assert.strictEqual(copy.open.alpha, h / 720);
        assert.deepStrictEqual(copy.open.points.map(p => [p.x, p.y]), c.eye.eyeMesh.points.map(p => [p.x, p.y]));
        assert.strictEqual(copy.closed.alpha, 1 - h / 720, 'The copy blinks with the native eye');
        assert.strictEqual(c.eye.children.filter(m => m === copy.open).length, 1);
    }
    c.eye.display(1, dofs(360)); assert.strictEqual(c.eye._beamExtraEyes.length, 1, 'Copies are made once, not per frame');
    c.eye.display(1, Object.assign(dofs(0), { eyeTextureInfixBn_r: '/skill/special.png' }));
    assert.strictEqual(c.eye._beamExtraEyes[0].open.texture.name, 'special-animation', 'Animation eyes appear on every eye');
    assert.strictEqual(c.eye._beamExtraEyes[0].open.position.x, 300, 'Animation eyes keep stock size, so positions are unscaled');
    assert.strictEqual(c.eye._beamExtraEyes[0].closed.visible, false);
    await runtime.apply(await runtime.prepare(theme, '/tmp/theme')); c.eye.display(1, dofs());
    assert.strictEqual(c.eye._beamExtraEyes[0].open.visible, false, 'A one-eye theme hides the copies');
    assert.strictEqual(c.eye.eyeMesh.position.x, 0);
    for (const size of [50, 300]) {
        const scaled = Object.assign({}, theme, { face: Object.assign({}, theme.face, { eyeSize: size }) });
        await runtime.apply(await runtime.prepare(scaled, '/tmp/theme')); c.eye.display(1, dofs());
        assert.strictEqual(c.eye.scale.x, size / 100);
    }
    for (let i = 0; i < 2; i++) {
        recover(); c._currentDofValues = dofs(); c.eye.display(1, c._currentDofValues);
        assert.strictEqual(c.eye.scale.x, 3, 'Repeated recovery preserves eye size');
        assert.strictEqual(c.getTexture('White_Eye.png').name, 'face/eye.png');
        assert.strictEqual(button.display.hitArea.height, 684, 'Recovery keeps themed menus');
        c.eye.display(1, Object.assign(dofs(), { eyeTextureInfixBn_r: '/skill/special.png' }));
        assert.strictEqual(c.eye.eyeMesh.texture.name, 'special-animation');
        c.eye.display(1, c._currentDofValues);
    }
    loadError = true; await assert.rejects(runtime.prepare(theme, '/tmp/theme'), /GPU/); loadError = false;
    assert.strictEqual(c.eye.scale.x, 3, 'Failed preload preserves current appearance');
    const failedCommit = Object.assign({}, theme, { face: Object.assign({}, theme.face, { eyeSize: 50 }) });
    await assert.rejects(runtime.apply(await runtime.prepare(failedCommit, '/tmp/theme'), () => { throw new Error('State write failed'); }), /State write/);
    assert.strictEqual(c.eye.scale.x, 3, 'Failed persistence restores the prior live appearance');
    await runtime.apply(await runtime.prepare(dynamic, '/tmp/theme'));
    await runtime.apply(await runtime.prepare(null));
    assert(!nativeMenu._list._beamThemeScroll, 'None restores native menu behavior');
    c.eye.display(1, dofs()); assert.strictEqual(c.eye.scale.x, 1); assert.strictEqual(c.eye.eyeMesh.alpha, 1);
    assert.strictEqual(c.eye._beamClosedMesh.visible, false); assert.strictEqual(c.getTexture('White_Eye.png').name, 'stockEye');
    assert.strictEqual(c.background.sprite.visible, true); assert.strictEqual(nativeMenu._list.elementsPerPage, 3);
    assert.strictEqual(nativeMenu._list.elementDimensions.height, 300); assert(nativeMenu._buttonLabels.every(l => l.display.visible));
    assert(nativeMenu._title.display.visible); assert.strictEqual(button.display.hitArea.height, 300);
    assert.strictEqual(button._beamThemeDisplay, null); assert.strictEqual(button.action.destination, 'skill-0');
    assert.strictEqual(runtime.status().live, true);
    recover(); c.eye.display(1, dofs());
    assert.strictEqual(c.eye.eyeMesh.texture.name, 'stockEye', 'None remains stock after recovery');
    assert.strictEqual(c.eye.scale.x, 1);
    const blue = height => Object.assign(dofs(height), {
        eye_redChannelBn_r: 163 / 255, eye_greenChannelBn_r: 217 / 255, eye_blueChannelBn_r: 1 });
    const listeningTheme = await pkg.validate(Object.assign({}, fixture.astra(), { 'face/eyeListening.png': fixture.png() }));
    c._currentDofValues = dofs();
    await runtime.apply(await runtime.prepare(listeningTheme, '/tmp/theme'));
    const otherFilter = {}; c.eye.filters.push(otherFilter);
    const normalFilters = c.eye.filters;
    const listeningScope = runtime.enterSkill({ assetPack: '@be/listening-game' }, false);
    assert.strictEqual(c.background._beamSolid, null);
    for (const height of [720, 360, 0]) {
        c.eye.display(1, blue(height));
        assert.strictEqual(c.eye.eyeMesh.texture.name, 'face/eyeListening.png');
        assert.strictEqual(c.eye.eyeMesh.tint, 0xffffff, 'Listening artwork bypasses the blue tint');
        assert.strictEqual(c.eye._beamClosedMesh.tint, 0xffffff);
        assert.deepStrictEqual(c.eye.filters, [otherFilter], 'Bypass native lighting/glow while keeping other filters');
        assert.strictEqual(c.eye._beamClosedMesh.alpha, 1 - height / 720);
    }
    runtime.leaveSkill(listeningScope);
    c.eye.display(1, dofs());
    assert.strictEqual(c.eye.eyeMesh.texture.name, 'face/eye.png', 'Same texture path returns to normal after listening');
    assert.strictEqual(c.eye.filters, normalFilters);
    c.eye.display(1, blue());
    c.eye.display(1, Object.assign(blue(), { eyeTextureInfixBn_r: '/skill/special.png' }));
    assert.strictEqual(c.eye.eyeMesh.texture.name, 'special-animation');
    assert.strictEqual(c.eye.filters, normalFilters, 'Special animation eyes retain native effects');
    recover(); c._currentDofValues = blue(360); c.eye.display(1, c._currentDofValues);
    assert.strictEqual(c.eye.eyeMesh.texture.name, 'face/eyeListening.png', 'Listening survives renderer recovery');
    const recoveredFilters = c.eye._beamListeningFilters;
    await runtime.apply(await runtime.prepare(theme, '/tmp/theme'));
    assert.strictEqual(c.eye.eyeMesh.texture.name, 'face/eye.png', 'Missing listening artwork keeps the normal eye');
    assert.strictEqual(c.eye.eyeMesh.tint, 0xa3d9ff, 'Missing listening artwork retains native blue tint');
    assert.strictEqual(c.eye.filters, recoveredFilters);
    await runtime.apply(await runtime.prepare(listeningTheme, '/tmp/theme'));
    assert.strictEqual(c.eye.eyeMesh.texture.name, 'face/eyeListening.png', 'Applying while already listening selects listening artwork');
    await runtime.apply(await runtime.prepare(null));
    assert.strictEqual(c.eye.eyeMesh.texture.name, 'stockEye');
    assert.strictEqual(c.eye.filters, recoveredFilters, 'None restores native filters while listening');
    console.log('Native eye geometry/blending, scaling, shared menus, Wi-Fi submenu updates, live switching and stock restoration passed');
}
run().catch(e => { console.error(e); process.exitCode = 1; });
