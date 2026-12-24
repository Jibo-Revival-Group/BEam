'use strict';
// Seasonal idle animations: the right ones on the right days of any year, and every query finds an animation.
const assert = require('assert'), path = require('path');
const be = path.join(__dirname, '../@be/be');
const seasonal = require(be + '/skills/idle/seasonal');
const db = require(be + '/node_modules/jibo-anim-db-animations/animdb.json');
const TAG = { BIG: 'ib-idle-short-time', SMALL: 'ib-idle-long-time' };   // CircadianExpression.playMusing adds it
const found = (type, q) => Object.keys(db).filter(name => {
    const has = term => db[name].metaTerms.indexOf(term) !== -1;
    return db[name].categories.indexOf(q.category) !== -1 && has(TAG[type]) && q.includeSomeMeta.some(has) && !q.excludeMeta.some(has);
});
const terms = (type, y, m, d, holidays, todays) =>
    seasonal(type, new Date(y, m - 1, d), new Set(holidays || []), todays || []).map(x => x.query.includeSomeMeta.join());

const all = ['Christmas', "New Year's Eve", "Valentine's Day", "Mother's Day", "Father's Day", 'Memorial Day', 'Easter', 'Passover', 'Ramadan'];
['BIG', 'SMALL'].forEach(type => {
    for (let day = new Date(2028, 0, 1); day.getFullYear() === 2028; day.setDate(day.getDate() + 1)) {
        seasonal(type, day, new Set(all), all).forEach(x => assert(found(type, x.query).length, type + ' ' + JSON.stringify(x.query)));
    }
});
assert.deepStrictEqual(terms('BIG', 2027, 10, 31), ['jack-o-lantern', 'pumpkin-carving,jack-o-lantern', 'ghost-flying', 'moon-bat', 'halloween-day']);
assert(terms('BIG', 2027, 1, 5).indexOf('snowglobe') !== -1, 'winter runs over New Year');
assert.strictEqual(terms('BIG', 2027, 3, 1).indexOf('snowglobe'), -1);
assert.strictEqual(terms('BIG', 2026, 12, 25).indexOf('jingle-bells'), -1, 'only for people who celebrate it');
assert(terms('BIG', 2026, 12, 25, ['Christmas']).indexOf('jingle-bells') !== -1);
assert.deepStrictEqual(terms('BIG', 2027, 5, 9, ["Mother's Day"], ["Mother's Day"]), ['flower', 'stork', 'sunflower', 'flower-bouquet']);
assert.strictEqual(terms('BIG', 2027, 5, 10, ["Mother's Day"]).indexOf('stork'), -1);
// The caller appends the musing tag to includeMeta, so each call hands out fresh arrays.
seasonal('BIG', new Date(2027, 9, 31), new Set(), [])[0].query.includeMeta.push('x');
assert.deepStrictEqual(seasonal('BIG', new Date(2027, 9, 31), new Set(), [])[0].query.includeMeta, []);
console.log('idle seasonal ok');
