'use strict';
// BEacon › More › Advanced sets Jibo's birthday: his own loop member's created time, which jibo.context
// sends as jibo.birthdate (what he says for "when is your birthday").
const assert = require('assert');
const Module = require('module');

const robot = { id: 'jibo', created: 1, data: { firstName: 'Jibo', type: 'robot' }, saved: 0, save(cb) { this.saved++; cb(null); } };
const zane = { id: 'zane', created: 2, data: { firstName: 'Zane', type: 'member' }, save(cb) { cb(null); } };
const fakeJibo = { kb: { onInit: () => Promise.resolve(), loop: {
    loadRoot: cb => cb(null, { data: { id: 'loop' } }),
    loadLoop: cb => cb(null, [zane, robot])
} } };
const load = Module._load;
Module._load = function (request) { return request === 'jibo' ? fakeJibo : load.apply(this, arguments); };
const people = require('../@be/be/beacon/lib/people');

people.setRobotBirthday('2017-11-07').then((snapshot) => {
    assert.strictEqual(robot.created, Date.UTC(2017, 10, 7, 12));
    assert.strictEqual(robot.saved, 1);
    assert.strictEqual(zane.created, 2, 'only Jibo changes');
    assert.strictEqual(snapshot.members.filter(m => m.isJibo)[0].created, Date.UTC(2017, 10, 7, 12));
    return Promise.all(['', '2017-02-30', '2999-01-01'].map(bad => people.setRobotBirthday(bad).then(
        () => assert.fail(bad + ' was saved'), (err) => assert.strictEqual(err.status, 400))));
}).then(() => {
    assert.strictEqual(robot.created, Date.UTC(2017, 10, 7, 12), 'bad dates leave it alone');
    console.log('PASS Advanced sets Jibo’s birthday and rejects empty, impossible and future dates');
}).catch((err) => { console.error(err); process.exit(1); });
