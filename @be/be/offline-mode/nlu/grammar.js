'use strict';
// Jibo's original launch grammars against a sentence: what BEefy's NativeGrammar.Match finds, fast enough for the robot.
// BEefy tries every reading of every rule and keeps those that reach the end of the sentence. Here a first pass over bare
// positions finds which rules can reach it from where, and only those readings are then built, in BEefy's order.
// Left out: BEefy gives up on a grammar after 250,000 steps, so on a long rambling sentence it may miss a reading found here.
const fs = require('fs'), path = require('path'), $B = require('./runtime');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
// Kinds, as numbered by tools/offline-mode/port-nlu/Data.cs. A node is [kind, payload, tags, cost].
const LIT = 0, LIKE = 1, CLASS = 2, HEURISTIC = 3, STAR = 4, SEQ = 5, ALT = 6, OPT = 7, PLUS = 8, KLEENE = 9, REF = 10, W = 11, NAME = 12, LIST = 13, NEVER = 14;
let rules, vocabulary, groups, classes, classBits, lists, alike, known, launch;

function load() {
    const g = JSON.parse(read('grammar.json'));
    rules = g.rules; launch = g.launch; lists = g.lists; vocabulary = g.words.split(' '); groups = g.groups.split(' ');
    classes = new Map(); classBits = new Int32Array(g.classes.length);
    g.classes.forEach((words, id) => { if (words) { words.split(' ').forEach(w => { classBits[id] |= bit(w); const l = classes.get(w); if (l) { l.push(id); } else { classes.set(w, [id]); } }); } });
    alike = '\n' + read('eq_words.txt'); known = new Map();
    alike.split('\n').forEach(line => { const words = line.split(' '); if (words.length > 1) { words.forEach(w => { known.set(w, words[0]); }); } });
}
/** The first word of the last line of sound-alikes that has this word; '-' for none. */
function group(word) { return known.get(word) || '-'; }
function bit(word) { let h = 7; for (let i = 0; i < word.length; i++) { h = (h * 31 + word.charCodeAt(i)) | 0; } return 1 << (((h ^ h >>> 15) >>> 0) % 30); }
/**
 * A node with what it asks of a sentence, to rule it out early. Words share the 30 bits of a mask (a small integer on Jibo's
 * 32-bit CPU), so a mask never proves a match: what the node can start with, and what it can't do without.
 */
class Node {
    constructor(raw) {
        const x = raw[1], kind = this.kind = raw[0];
        this.x = kind >= SEQ && kind <= KLEENE ? x.map(c => new Node(c)) : x;
        this.tags = raw[2] || null; this.cost = raw[3] || 0;
        this.starts = -1; this.empty = false; this.need = 0; this.least = 1;   // empty: can take no word at all; least: its fewest words
        switch (kind) {
        case LIT: case LIKE: {
            const one = id => bit(kind === LIT || groups[id] === '-' ? vocabulary[id] : '#' + groups[id]);
            this.starts = one(x[0]); this.need = x.reduce((all, id) => all | one(id), 0); this.least = x.length; break;
        }
        case CLASS: this.starts = classBits[x]; break;
        case HEURISTIC: this.starts = 0; this.empty = true; this.least = 0; break;
        case STAR: this.empty = true; this.least = 0; break;
        case ALT: this.starts = 0; this.need = -1; this.least = 1000; this.x.forEach(c => { this.starts |= c.starts; this.empty = this.empty || c.empty; this.need &= c.need; this.least = Math.min(this.least, c.least); }); break;
        case OPT: case KLEENE: this.starts = this.x[0].starts; this.empty = true; this.least = 0; break;
        case PLUS: this.same(this.x[0]); break;
        case SEQ: this.starts = 0; this.empty = true; this.least = 0; this.x.forEach(c => { if (this.empty) { this.starts |= c.starts; this.empty = c.empty; } this.need |= c.need; this.least += c.least; }); break;
        case REF: this.same(ruleAt(x[0])); break;
        default: break;
        }
    }
    same(c) { this.starts = c.starts; this.empty = c.empty; this.need = c.need; this.least = c.least; }
}
const ANYTHING = { starts: -1, empty: true, need: 0, least: 0 };   // a rule that leads back to itself
/** A rule by its number, made on first use. */
function ruleAt(i) {
    if (Array.isArray(rules[i])) { const raw = rules[i]; rules[i] = ANYTHING; rules[i] = new Node(raw); }
    return rules[i];
}

/** One sentence: the words, and the two passes over them. */
class Sentence {
    constructor(words, names) {
        this.words = words; this.called = names; this.names = names.map(n => n.toLowerCase().match(/[a-z\u00c0-\u024f\d_]+(?:[':.&/-][a-z\u00c0-\u024f\d_]+)*/g) || []);
        this.n = words.length; this.group = words.map(group); this.bits = words.map((w, i) => bit(w) | (this.group[i] === '-' ? 0 : bit('#' + this.group[i])));
        this.rest = this.bits.slice(); this.rest.push(0); for (let i = this.n - 1; i >= 0; i--) { this.rest[i] |= this.rest[i + 1]; }   // everything from here on
        this.bytes = words.map(w => Buffer.byteLength(w));
        this.classes = words.map(w => { const set = new Uint8Array(4096); (classes.get(w) || []).forEach(id => { set[id] = 1; }); return set; });
        this.size = (this.n >> 5) + 1;   // a set of positions is this many 32-bit numbers in `sets`
        this.sets = new Int32Array(1 << 16); this.top = 0;
        this.reach = new Map(); this.open = new Set(); this.found = new Map(); this.busy = new Set(); this.dead = new Set();
    }
    // ---- sets of positions ----
    set() { const at = this.top; this.top += this.size; if (this.top > this.sets.length) { const more = new Int32Array(this.sets.length * 2); more.set(this.sets); this.sets = more; } for (let i = 0; i < this.size; i++) { this.sets[at + i] = 0; } return at; }
    has(set, p) { return (this.sets[set + (p >> 5)] >>> (p & 31) & 1) === 1; }
    put(set, p) { this.sets[set + (p >> 5)] |= 1 << (p & 31); }
    empty(set) { for (let i = 0; i < this.size; i++) { if (this.sets[set + i]) { return false; } } return true; }
    meets(a, b) { for (let i = 0; i < this.size; i++) { if (this.sets[a + i] & this.sets[b + i]) { return true; } } return false; }

    same(ids, start, like) {
        if (start + ids.length > this.n) { return false; }
        for (let i = 0; i < ids.length; i++) {
            if (vocabulary[ids[i]] !== this.words[start + i] && !(like && groups[ids[i]] !== '-' && groups[ids[i]] === this.group[start + i])) { return false; }
        }
        return true;
    }
    sameWords(words, start, like) {
        return start + words.length <= this.n && words.every((w, i) => w === this.words[start + i] || like && group(w) !== '-' && group(w) === this.group[start + i]);
    }
    /** The entries of a word list that could start here, in the list's order. */
    entries(list, start) {
        const text = lists[list], out = [];
        if (start >= this.n) { return out; }
        const from = '\n' + this.words[start];
        for (let at = text.indexOf(from); at >= 0; at = text.indexOf(from, at + 1)) {
            const next = text[at + from.length];
            if (next === ' ' || next === '\n') { out.push(text.slice(at + 1, text.indexOf('\n', at + 1)).split(' ')); }
        }
        return out;
    }
    namesAt(list, start) { return list === 'first_name' && this.names.some(n => n.length === 0 || this.sameWords(n, start)); }

    /** First pass: adds to `out` every position that `node` can end at from `start`. */
    ends(node, start, out) {
        if ((node.need & ~this.rest[start]) !== 0 || start + node.least > this.n || !node.empty && (node.starts & this.bits[start]) === 0) { return; }
        const x = node.x, mark = this.top;
        switch (node.kind) {
        case LIT: case LIKE: if (this.same(x, start, node.kind === LIKE)) { this.put(out, start + x.length); } return;
        case CLASS: if (start < this.n && this.classes[start][x]) { this.put(out, start + 1); } return;
        case HEURISTIC: this.put(out, start); return;
        case STAR: for (let e = start; e <= Math.min(this.n, start + x); e++) { this.put(out, e); } return;
        case W: if (start < this.n) { this.put(out, start + 1); } return;
        case ALT: {
            const all = this.rest[start], now = start < this.n ? this.bits[start] : 0, left = this.n - start;
            for (let i = 0; i < x.length; i++) { const c = x[i]; if ((c.need & ~all) === 0 && c.least <= left && (c.empty || (c.starts & now) !== 0)) { this.ends(c, start, out); } }
            return;
        }
        case OPT: this.put(out, start); this.ends(x[0], start, out); return;
        case SEQ: {
            let from = this.set(), to = this.set();
            this.put(from, start);
            for (let i = 0; i < x.length; i++) {
                for (let k = 0; k < this.size; k++) { this.sets[to + k] = 0; }
                for (let p = start; p <= this.n; p++) { if (this.has(from, p)) { this.ends(x[i], p, to); } }
                if (this.empty(to)) { this.top = mark; return; }
                const t = from; from = to; to = t;
            }
            for (let k = 0; k < this.size; k++) { this.sets[out + k] |= this.sets[from + k]; }
            this.top = mark; return;
        }
        case PLUS: case KLEENE: {
            const all = this.set();
            this.put(all, start);
            if (node.kind === KLEENE) { this.put(out, start); }
            for (let p = start; p <= this.n; p++) {
                if (this.has(all, p)) { const e = this.set(); this.ends(x[0], p, e); for (let q = p + 1; q <= this.n; q++) { if (this.has(e, q)) { this.put(all, q); this.put(out, q); } } }
            }
            this.top = mark; return;
        }
        case REF: {
            const key = x[0] * 128 + start;
            let known = this.reach.get(key);
            if (!known) {
                if (this.open.has(key)) { return; }
                this.open.add(key);
                const e = this.set();
                this.ends(ruleAt(x[0]), start, e);
                known = this.sets.slice(e, e + this.size);
                this.open.delete(key); this.reach.set(key, known); this.top = mark;
            }
            for (let k = 0; k < this.size; k++) { this.sets[out + k] |= known[k]; }
            return;
        }
        case NAME: this.names.forEach(n => { if (n.length && this.sameWords(n, start, x)) { this.put(out, start + n.length); } }); return;
        case LIST: (this.namesAt(x[0], start) ? this.names : this.entries(x[0], start)).forEach(w => { if (w.length && this.sameWords(w, start, x[1])) { this.put(out, start + w.length); } }); return;
        default: return;
        }
    }

    /** Second pass: BEefy's Match, only for readings that end in `goal` (a set of positions). */
    match(node, s, goal) {
        const start = s.Position, x = node.x, mark = this.top;
        const step = (position, words, cost, more) => {
            const t = copy(s);
            t.Position = position; t.Specificity += words; t.Cost += cost;
            return more ? Object.assign(t, more) : t;
        };
        let out = [];
        switch (node.kind) {
        case LIT: case LIKE:
            if (this.has(goal, start + x.length) && this.same(x, start, node.kind === LIKE)) { out.push(step(start + x.length, x.length, x.reduce((sum, id) => sum + Buffer.byteLength(vocabulary[id]) + 1, 0) * s.Heuristic)); }
            break;
        case CLASS: if (start < this.n && this.has(goal, start + 1) && this.classes[start][x]) { out.push(step(start + 1, 1, (this.bytes[start] + 1) * s.Heuristic)); } break;
        case HEURISTIC: if (this.has(goal, start)) { out.push(step(start, 0, 0, { Heuristic: x, ExplicitHeuristic: true })); } break;
        case STAR:
            for (let e = start, cost = 0; e <= Math.min(this.n, start + x); cost += this.bytes[e++]) { if (this.has(goal, e)) { out.push(step(e, 0, cost, { Heuristic: 0, ExplicitHeuristic: true })); } }
            break;
        case W: if (start < this.n && this.has(goal, start + 1)) { out.push(step(start + 1, 0, s.ExplicitHeuristic ? (this.bytes[start] + 1) * s.Heuristic : this.bytes[start])); } break;
        case ALT: x.forEach(child => { if (this.useful(child, start, goal)) { this.match(child, s, goal).forEach(t => out.push(t)); } }); out = prune(out); break;
        case OPT: if (this.has(goal, start)) { out.push(copy(s)); } if (this.useful(x[0], start, goal)) { this.match(x[0], s, goal).forEach(t => out.push(t)); } break;
        case SEQ: {
            // before[i]: where child i may start, so that the rest still ends in the goal.
            const before = [this.set()];
            this.put(before[0], start);
            for (let i = 0; i < x.length; i++) { before.push(this.set()); for (let p = start; p <= this.n; p++) { if (this.has(before[i], p)) { this.ends(x[i], p, before[i + 1]); } } }
            for (let k = 0; k < this.size; k++) { this.sets[before[x.length] + k] &= this.sets[goal + k]; }
            for (let i = x.length - 1; i > 0; i--) { for (let p = start; p <= this.n; p++) { if (this.has(before[i], p) && !this.useful(x[i], p, before[i + 1])) { this.sets[before[i] + (p >> 5)] &= ~(1 << (p & 31)); } } }
            out = [copy(s)];
            for (let i = 0; i < x.length && out.length; i++) {
                const next = [];
                out.forEach(t => { this.match(x[i], t, before[i + 1]).forEach(u => next.push(u)); });
                out = prune(next);
            }
            break;
        }
        case PLUS: case KLEENE: {
            const on = this.set();   // from here the goal can still be reached
            for (let k = 0; k < this.size; k++) { this.sets[on + k] = this.sets[goal + k]; }
            for (let p = this.n; p >= start; p--) { if (!this.has(on, p) && this.useful(x[0], p, on)) { this.put(on, p); } }
            let front = [copy(s)];
            if (node.kind === KLEENE && this.has(goal, start)) { out.push(copy(s)); }
            for (let count = 0; count < this.n && front.length; count++) {
                const next = [];
                front.forEach(t => { this.match(x[0], t, on).forEach(u => { if (u.Position > t.Position) { next.push(u); } }); });
                front = prune(next);
                front.forEach(t => { if (this.has(goal, t.Position)) { out.push(t); } });
                front = front.map(copy);
            }
            out = prune(out);
            break;
        }
        case REF: {
            const key = x[0] + ':' + start + ':' + s.Heuristic + ':' + s.ExplicitHeuristic + ':' + this.sets.subarray(goal, goal + this.size).join();
            let found = this.found.get(key);
            if (!found) {
                if (this.busy.has(key)) { break; }
                this.busy.add(key);
                found = this.match(ruleAt(x[0]), fresh(s), goal);
                this.busy.delete(key); this.found.set(key, found);
            }
            out = found.map(m => take(s, m, x[1]));
            break;
        }
        case NAME: out = this.words_(this.names, s, x, goal); break;
        case LIST: out = this.words_(this.namesAt(x[0], start) ? this.names : this.entries(x[0], start), fresh(s), x[1], goal).map(m => take(s, m, x[0])); break;
        default: break;
        }
        this.top = mark;
        const tags = node.tags, cost = node.cost;
        out.forEach(t => {
            t.Values.set('_parsed', this.words.slice(start, t.Position).join(' '));
            if (tags) { tags.forEach(tag => apply(tag, t)); }
            t.Cost += cost;
        });
        return out;
    }
    useful(node, start, goal) {
        const mark = this.top, e = this.set();
        this.ends(node, start, e);
        const yes = this.meets(e, goal);
        this.top = mark;
        return yes;
    }
    words_(phrases, s, like, goal) {
        const out = [];
        phrases.forEach(w => {
            if (!w.length || !this.has(goal, s.Position + w.length) || !this.sameWords(w, s.Position, like)) { return; }
            const t = copy(s);
            t.Position += w.length; t.Specificity += w.length; t.Cost += w.reduce((sum, y) => sum + Buffer.byteLength(y) + 1, 0) * s.Heuristic;
            t.Values.set('_parsed', w.length ? this.words.slice(s.Position, t.Position).join(' ') : '');
            out.push(t);
        });
        return out;
    }
}

// ---- readings ----
// Dictionaries inside a reading are shared between its copies; only an action writes into those, and gets its own (apply).
function values(from, deep) {
    const d = new $B.Dictionary();
    if (from) { from.map.forEach((e, k) => { d.map.set(k, { Key: e.Key, Value: deep && e.Value instanceof $B.Dictionary ? values(e.Value, true) : e.Value }); }); }
    return d;
}
function copy(s) { return { Position: s.Position, Values: values(s.Values), Subs: values(s.Subs), Cost: s.Cost, Specificity: s.Specificity, Heuristic: s.Heuristic, ExplicitHeuristic: s.ExplicitHeuristic }; }
function fresh(s) { return { Position: s.Position, Values: values(), Subs: new $B.Dictionary(), Cost: 0, Specificity: 0, Heuristic: s.Heuristic, ExplicitHeuristic: s.ExplicitHeuristic }; }
/** What a referenced rule found, put into the reading that referred to it. */
function take(s, m, name) {
    const t = copy(s), sub = new $B.Dictionary();
    t.Position = m.Position; t.Cost += m.Cost; t.Specificity += m.Specificity; t.Heuristic = m.Heuristic; t.ExplicitHeuristic = m.ExplicitHeuristic;
    m.Values.map.forEach(e => { sub.set(e.Key, e.Value); if (e.Key[0] !== '_') { t.Values.set(e.Key, e.Value); } });
    t.Subs.set(name, sub);
    return t;
}
const text = v => v instanceof $B.Dictionary ? '{}' : $B.kit.$s(v);
const signature = d => d.entries().filter(e => e.Key !== '_parsed').map(e => e.Key + '=' + text(e.Value)).sort().join('\u001f');
function prune(states) {
    if (states.length < 2) { return states; }
    const best = new Map();
    states.forEach(s => {
        const key = [s.Position, s.Heuristic, s.ExplicitHeuristic, signature(s.Values), s.Subs.entries().map(e => e.Key + signature(e.Value)).sort().join('\u001e')].join('\u001d');
        const other = best.get(key);
        if (!other || s.Cost - s.Specificity < other.Cost - other.Specificity) { best.set(key, s); }
    });
    const out = [];
    best.forEach(s => { if (out.length < 512) { out.push(s); } });
    return out;
}
function apply(tag, s) {
    const key = tag[0], from = tag[1], v = s.Values, get = (d, k) => { const x = d && d.find(k); return x === undefined ? null : x; };
    if (tag[3]) {
        const plain = /^\s*(\w+)\s*=\s*'([^']*)'\s*$/.exec(from);   // nearly all of them; the rest is a small language
        if (plain) { v.set(plain[1], plain[2]); return; }
        s.Values = values(v, true); s.Subs = values(s.Subs, true); module.exports.action(from, s.Values, s.Subs); return;
    }
    let value;
    if (from[0] === '\'') { value = from.slice(1); }
    else if (from === '_parsed' || from === 'this._parsed' || from === 'this.parsed') { value = get(v, '_parsed'); }
    else if (from.indexOf('.') >= 0) { const dot = from.indexOf('.'), owner = from.slice(0, dot), name = from.slice(dot + 1); value = owner === 'this' ? get(v, name) : get(get(s.Subs, owner), name); }
    else { value = get(v, from); if (value === null) { value = from; } }
    if (value !== null) { v.set(key, tag[2] ? text(get(v, key)) + text(value) : value); }
}

/** The grammars by name, each { Name, Nodes: { TopRule: its rule's number } }. */
function grammars() {
    if (!rules) { load(); }
    const all = new $B.Dictionary();
    Object.keys(launch).forEach(name => { const nodes = new $B.Dictionary(); nodes.set('TopRule', launch[name]); all.set(name, { Name: name, Nodes: nodes }); });
    return all;
}
let sentence = null;   // BEefy asks about the same one several times
/** The readings of the whole sentence under one rule. */
function match(rule, budget) {
    const same = (a, b) => a.length === b.length && a.every((w, i) => w === b[i]);
    if (!sentence || !same(sentence.words, budget.Words) || !same(sentence.called, budget.Names)) { sentence = new Sentence(budget.Words, budget.Names); }
    if (sentence.dead.has(rule)) { return []; }
    const goal = sentence.set(), start = { Position: 0, Heuristic: 0, ExplicitHeuristic: false };
    sentence.put(goal, sentence.n);
    const out = sentence.useful(ruleAt(rule), 0, goal) ? sentence.match(ruleAt(rule), fresh(start), goal) : [];
    sentence.top = 0;
    if (!out.length) { sentence.dead.add(rule); }
    return out;
}
module.exports = { grammars: grammars, warm: () => { rules.forEach((r, i) => ruleAt(i)); }, match: match, alike: () => { if (!rules) { load(); } return alike; }, action: null };
