'use strict';
// Words for the on-screen keyboard (keyboard.js): finishing a word, guessing the next one, and reading a swipe across the keys.
// All on Jibo, from keyboard-words.txt: a word a line, most used first, then up to three words that often follow it. What
// people type is never kept. The list is built from FrequencyWords by Hermit Dave (CC BY-SA 4.0) and Peter Norvig's word
// counts (MIT); the following words from Tatoeba's sentences (CC BY 2.0). The list itself is CC BY-SA 4.0.
const POINTS = 32;
let words = null, follow = null, byEnds = null;

const letters = word => word.replace(/'/g, '');
function load() {
    if (words) return;
    follow = Object.create(null); byEnds = Object.create(null);
    words = require('fs').readFileSync(require('path').join(__dirname, 'keyboard-words.txt'), 'utf8').trim().split('\n').map((line, rank) => {
        const all = line.split(' '), word = all[0], l = letters(word), ends = l[0] + l[l.length - 1];
        follow[word] = all.slice(1); (byEnds[ends] = byEnds[ends] || []).push({ word: word, rank: rank }); return word;
    });
}
const own = word => /^i('|$)/.test(word) ? 'I' + word.slice(1) : word === 'jibo' ? 'Jibo' : word;
// Up to three words for the bar above the keys: endings of the word being typed, or, after a finished word, what may come next.
function suggest(text, finished) {
    load();
    const typed = finished ? '' : /[a-z']*$/i.exec(text)[0], low = typed.toLowerCase();
    if (!typed) { const last = /([a-z']+) *$/i.exec(text); return last ? (follow[last[1].toLowerCase()] || []).map(own) : []; }
    const found = [];
    for (let i = 0; i < words.length && found.length < 3; i++) if (words[i] !== low && (words[i].indexOf(low) === 0 || letters(words[i]).indexOf(low) === 0)) found.push(words[i]);
    return found.map(w => typed[0] !== low[0] ? w[0].toUpperCase() + w.slice(1) : own(w));
}

function length(path) { let d = 0; for (let i = 1; i < path.length; i++) d += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y); return d; }
// The same path as POINTS points, evenly spaced along it.
function even(path) {
    const step = length(path) / (POINTS - 1), out = [path[0]]; let gone = 0;
    for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i], d = Math.hypot(b.x - a.x, b.y - a.y);
        while (d && out.length < POINTS && gone + d >= step * out.length) { const k = (step * out.length - gone) / d; out.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }); }
        gone += d;
    }
    while (out.length < POINTS) out.push(path[path.length - 1]);
    return out;
}
/**
 * Words a swipe may mean, best first (up to 4). path: [{x, y}]; keys: { q: {x, y}, ... } key centres; size: from one key to the next.
 * Each word that starts and ends near where the finger did is drawn as a path through its keys, and the closest shapes win;
 * how common a word is settles near ties ("or" and "our").
 */
function swipe(path, keys, size) {
    load();
    const near = p => Object.keys(keys).filter(k => Math.hypot(keys[k].x - p.x, keys[k].y - p.y) < size * 1.1);
    const drawn = even(path), long = length(path), found = [];
    near(path[0]).forEach(a => near(path[path.length - 1]).forEach(b => (byEnds[a + b] || []).forEach(w => {
        const route = letters(w.word).split('').map(c => keys[c]), l = length(route);
        if (route.length < 2 || Math.abs(l - long) > size * 1.5 + long * 0.35) return;
        const shape = even(route); let far = 0;
        shape.forEach((p, i) => { far += Math.hypot(p.x - drawn[i].x, p.y - drawn[i].y) * (i === 0 || i === POINTS - 1 ? 3 : 1); });
        found.push({ word: w.word, score: far / (POINTS + 4) / size + 0.045 * Math.log(w.rank + 5) });
    })));
    return found.sort((a, b) => a.score - b.score).slice(0, 4).map(f => own(f.word));
}
module.exports = { suggest: suggest, swipe: swipe };
