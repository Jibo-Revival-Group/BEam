#!/usr/bin/env node
'use strict';
// label.js <jobs.json> <labels.json>: what BEefy's language engine (@be/be/offline-mode/nlu) makes of each sentence, for
// build-commands.py: { sentence: { listen, action, wanted, choices } }. wanted: the lookup it asked for first; choices: the sizes
// of the lists it picked a line from.
const fs = require('fs'), nlu = require('../../@be/be/offline-mode/nlu');
let choices = [];
nlu.choose = items => { choices.push(items.length); return items[0]; };
const labels = {};
JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).forEach(job => {
    choices = [];
    const r = nlu.answer(job[1], { runtime: { location: { iso: job[2] } } });
    labels[job[0]] = { listen: r.listen, action: r.action, wanted: r.wanted, choices: choices };
});
fs.writeFileSync(process.argv[3], JSON.stringify(labels));
