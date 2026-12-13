'use strict';
// Leaving Recipe (Hey Jibo, a menu launch) must remove its views before close() calls back: Be then
// deletes Recipe's asset cache, and a still-shown menu rendered destroyed textures, so the face reset
// with "FaceRenderer Error while rendering ... Cannot read property 'width' of null".
const assert = require('assert');
const Module = require('module');
const path = require('path');

function stub(base) {
    return new Proxy(base || function () { }, {
        get: (target, key) => key in target ? target[key] : (target[key] = stub()),
        apply: () => stub(),
        construct: () => stub()
    });
}
const calls = [];
const jibo = stub({ face: stub({ views: stub({ changeView(opts, done) { calls.push(opts); setImmediate(done); } }) }) });
global.jibo = jibo;
const load = Module._load;
Module._load = function (request) {
    if (request === 'jibo') { return jibo; }
    if (request === '@be/be-framework') { return stub({ BeSkill: class { } }); }
    return load.apply(this, arguments);
};
const exported = require(path.join(__dirname, '../@be/be/skills/recipe/index.js'));
Module._load = load;
const Recipe = exported.default || exported;

let destroyed = 0;
const skill = { flow: { destroy() { destroyed++; } }, blackboard: {}, unsubscribeSwipeDown() { } };
let closed = false;
Recipe.prototype.close.call(skill, () => { closed = true; });
assert.strictEqual(closed, false, 'close waits for the views to go');
assert.strictEqual(destroyed, 1);
assert.deepStrictEqual(calls, [{ removeAll: true, leaveEmpty: true }]);
setImmediate(() => {
    assert.strictEqual(closed, true, 'close calls back once the views are removed');
    console.log('PASS recipe removes its views before closing');
});
