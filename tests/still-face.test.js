'use strict';
// node tests/still-face.test.js  (Node 6)
// Jibo's face draws only when it changed. Redrawing the same still eye 60 times a second kept half a core busy.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

class Container {
    constructor() { Object.assign(this, { visible: true, renderable: true, worldAlpha: 1, children: [], x: 0, worldTransform: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } }); }
    updateTransform() { this.worldTransform.tx = this.x; this.children.forEach(c => c.updateTransform()); }
    renderWebGL() {}
    _renderWebGL() {}
}
class Image {}
const texture = source => ({ _updateID: 0, baseTexture: { hasLoaded: true, source: source || new Image() } });
class Sprite extends Container { constructor(t) { super(); this._texture = t || texture(); this.anchor = { x: 0, y: 0 }; this.tint = 1; } _renderWebGL() {} }
class Graphics extends Container { constructor() { super(); this.dirty = 0; } _renderWebGL() {} }
class Mesh extends Container { constructor() { super(); this.vertices = new Float32Array(18); this._texture = texture(); } _renderWebGL() {} }
const PIXI = { Container, Sprite, Graphics, mesh: { Mesh }, WebGLRenderer: class {} };
const source = fs.readFileSync(path.join(__dirname, '../@be/be/node_modules/jibo/lib/jibo.js'), 'utf8');
const marker = '}],99:[function(require,module,exports){';
const start = source.indexOf(marker) + marker.length;
const module99 = { exports: {} };
const log = { createChild() { return this; }, debug() {}, warn(text, e) { throw e; } };
new Function('require', 'module', 'exports', 'PIXI', 'HTMLImageElement', source.slice(start, source.indexOf('\n},{', start)))(() => ({ default: Object.assign(log, { update() {} }) }), module99, module99.exports, PIXI, Image);

const face = Object.create(module99.exports.default.prototype);
let drawn = 0, counted = 0;
const eye = new Mesh(), box = new Graphics(), stage = new Container();
stage.children = [box, eye];
Object.assign(face, { stage, _paused: false, _tempDisplayObjectParent: {}, _views: { update() {}, currentView: { type: 'EyeView' } }, textureGC: { update() { counted++; } }, render() { drawn++; } });
const light = { enabled: true, amount: 0.5, lightPosition: { x: 1, y: 1 }, distanceMagnification: { x: 1, y: 1 } }, glow = { enabled: false };
eye._filters = [light, glow];
const frames = n => { const before = drawn; for (let i = 0; i < n; i++) { face.update(16); } return drawn - before; };

assert.strictEqual(frames(20), 1, 'a still eye is drawn once');
assert.strictEqual(counted, 19, 'textures still age on the frames it skips');
assert.strictEqual(frames(300), 10, 'and again twice a second, just in case');
const changes = {
    'moves': () => { eye.x++; }, 'blinks': () => { eye.vertices[3]++; }, 'fades': () => { eye.worldAlpha = 0.5; }, 'changes colour': () => { eye.tint = 5; },
    'gets a new picture': () => { eye._texture = texture(); }, 'finishes loading': () => { eye._texture.baseTexture.hasLoaded = false; }, 'draws a shape': () => { box.dirty++; },
    'is lit differently': () => { light.lightPosition.x++; }, 'loses its light': () => { light.enabled = false; },
    'hides': () => { box.visible = false; }, 'adds something': () => { stage.children.push(new Sprite()); }, 'a capture asks': () => { face._lastFrame = null; }
};
Object.keys(changes).forEach(name => { frames(2); face._stillFrames = 0; changes[name](); assert.strictEqual(frames(5), 1, 'drawn right away when it ' + name); });
const always = (why, undo) => { assert.strictEqual(frames(10), 10, 'every frame: ' + why); undo(); frames(1); face._stillFrames = 0; assert.strictEqual(frames(5), 0); };
const canvas = new Sprite(texture({})); stage.children.push(canvas); always('text, canvas or video on screen', () => { stage.children.pop(); });
glow.enabled = true; always('a glowing eye', () => { glow.enabled = false; });
eye.renderWebGL = () => {}; always('something that draws itself', () => { delete eye.renderWebGL; });
face._views.currentView = { type: 'MenuView' }; always('menus and skills', () => { face._views.currentView = { type: 'EyeView' }; });
console.log('still face ok');
