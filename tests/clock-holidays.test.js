'use strict';

// The stock clock skill only knew holidays for 2016-2019, so "when is Saint Patrick's Day" said
// "I don't know when it is" (it needs this year's and next year's dates).
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '../@be/be/skills/clock');
const json = fs.readFileSync(path.join(dir, 'resources/holidays/holidays.json'), 'utf8');
const holidays = JSON.parse(json);
const keys = Object.keys(holidays['2016']);
for (let year = 2016; year <= 2045; year++) {
    assert.deepStrictEqual(Object.keys(holidays[year]), keys, `${year} lists every holiday`);
    for (const key of keys) {
        const { month, day } = holidays[year][key];
        const date = new Date(Date.UTC(year, month - 1, day));
        assert.strictEqual(date.getUTCDate(), day, `${year} ${key} is a real date`);
    }
}
assert.deepStrictEqual(holidays[2027].saintPatricks, { name: 'Saint Patricks Day', month: 3, day: 17 });
assert.deepStrictEqual([holidays[2027].easter.month, holidays[2027].easter.day], [3, 28]);
assert.deepStrictEqual([holidays[2026].thanksgiving.month, holidays[2026].thanksgiving.day], [11, 26]);
// The skill reads the copy browserify inlined into index.js, not the resources file.
assert.ok(fs.readFileSync(path.join(dir, 'index.js'), 'utf8').includes('module.exports=' + json.trimEnd() + '\n'),
    'index.js carries the same holiday table');
console.log('clock holidays ok');
