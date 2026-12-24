'use strict';
// The thinking eye can still be loading when the answer is there. Stopping it then must not hang Nimbus: the anim-db
// play promise never settles once the load is dropped, and Nimbus would stay silent until Be restarts.
const assert = require('assert'), fs = require('fs'), path = require('path');
const source = fs.readFileSync(path.join(__dirname, '../@be/be/skills/nimbus/index.js'), 'utf8');
const start = source.indexOf('    stopThinkingAnim() {'), end = source.indexOf('\n}\nProcessCloudState.isSlim', start);
assert(start > 0 && end > start);
const awaiter = /var __awaiter = [\s\S]*?\n};/.exec(source)[0];
const PromiseUtils = { promisify: f => new Promise(resolve => f(() => resolve())) };
const State = new Function('PromiseUtils', 'timeout', 'ATTENTION_TIMEOUT', awaiter + '\nreturn class {\n' + source.slice(start, end) + '\n};')(PromiseUtils, p => p, 2000);
function run(instance, playing) {
    const s = new State();
    let stopped = 0, released = 0;
    s.nimbus = { log: { warn() {}, info() {} }, jibo: { expression: { dofs: {}, centerRobot: () => Promise.resolve() } } };
    s.attnModeHandle = { release() { released++; return Promise.resolve(); } };
    s._thinkingPlaybackInstance = { instance: instance, stop() { stopped++; return Promise.resolve(); } };
    s._thinkingAnimPr = playing;
    return Promise.race([s.stopThinkingAnim().then(() => 'done'), new Promise(r => setTimeout(() => r('hung'), 1500))])
        .then(end => assert.deepStrictEqual([end, stopped, released], ['done', 1, 1]));
}
run(null, new Promise(() => {})).then(() => run({}, Promise.resolve())).then(() => console.log('nimbus-thinking-eye: ok'))
    .catch(err => { console.error(err); process.exit(1); });
