'use strict';
// Offline mode: turns what the on-robot recognizer heard into one of the fixed command sentences (commands.json),
// or null. Vosk's grammar is a bigram model, not a sentence graph, so it can output word salad that is not a
// command; this nearest-sentence check is what rejects it (0 false accepts on the benchmark's off-list speech).
const SAME = { for: 'four', to: 'two', too: 'two' };   // sound the same, so compare them as one word on both sides
const MIN_SCORE = 0.75, STRIPPED_SCORE = 0.8;

// Plain loops: this runs for every one of ~100k sentences when offline mode starts, on Jibo's Node 6.
function words(text) {
    const parts = String(text || '').toLowerCase().split(' '), out = [];
    for (let i = 0; i < parts.length; i++) {
        const w = parts[i].trim();
        if (w) { out.push(SAME[w] || w); }
    }
    return out;
}

// Word edit distance.
function distance(a, b) {
    const d = [];
    for (let j = 0; j <= b.length; j++) { d[j] = j; }
    for (let i = 1; i <= a.length; i++) {
        let prev = d[0];
        d[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const keep = d[j];
            d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
            prev = keep;
        }
    }
    return d[b.length];
}

// "hey jibo can you please set a timer for five minutes thanks" -> "set a timer for five minutes" (strip: commands.json).
function stripper(strip) {
    const lists = ['prefixes', 'suffixes'].map(k => ((strip && strip[k]) || []).map(words));
    return w => {
        let changed = true;
        while (changed && w.length) {
            changed = false;
            for (const p of lists[0]) {
                if (p.length < w.length && p.every((x, i) => w[i] === x)) { w = w.slice(p.length); changed = true; break; }
            }
            for (const s of lists[1]) {
                if (s.length < w.length && s.every((x, i) => w[w.length - s.length + i] === x)) { w = w.slice(0, w.length - s.length); changed = true; break; }
            }
        }
        return w;
    };
}

// What a row does: rows with the same outcome never make a match ambiguous.
function outcome(row) { return row[4] >= 0 ? 'r' + row[4] : row[2] + ':' + row[1]; }

/** rows: [[sentence, command, tag, slot, meaning]], strip: {prefixes, suffixes} -> matcher with .match(text) -> { row, score } or null. */
function create(rows, strip) {
    const bySentence = new Map(), postings = Object.create(null), rowWords = new Array(rows.length);
    let built = 0;
    // ~100k sentences take seconds to index on Jibo: warm() spreads that over the recognizer's own start-up instead of
    // blocking the renderer; a match before then finishes the index first.
    function index(count) {
        const end = Math.min(rows.length, built + count);
        for (; built < end; built++) {
            const id = built, w = rowWords[id] = words(rows[id][0]), key = w.join(' ');
            if (bySentence.has(key)) { throw new Error('two command sentences sound the same: ' + rows[id][0]); }
            bySentence.set(key, rows[id]);
            for (let i = 0; i < w.length; i++) {
                if (w.indexOf(w[i]) < i) { continue; }   // once per row
                const list = postings[w[i]];
                if (list) { list.push(id); } else { postings[w[i]] = [id]; }
            }
        }
        return built >= rows.length;
    }
    function warm(then) { if (!index(3000)) { setTimeout(warm, 0, then); } else if (then) { then(); } }
    const shared = new Uint8Array(rows.length);
    const stripped = stripper(strip);

    function nearest(heard) {
        const exact = bySentence.get(heard.join(' '));
        if (exact) { return { row: exact, score: 1 }; }
        // "a" and "the" sound nearly alike here: "tell me the joke" is "tell me a joke", not a tie between near misses.
        for (let i = 0; i < heard.length; i++) {
            const other = heard[i] === 'the' ? 'a' : heard[i] === 'a' ? 'the' : null;
            const row = other && bySentence.get(heard.slice(0, i).concat(other, heard.slice(i + 1)).join(' '));
            if (row) { return { row: row, score: 0.99 }; }
        }
        // score = 1 - edits / longer length >= 0.75 needs at most (|heard| + 3) / 4 edits, so at least this many shared words.
        // (Each heard word counts once per row that has it, so a repeated word can only overcount: the filter stays safe.)
        const need = heard.length - Math.floor((heard.length + 3) / 4), touched = [];
        heard.forEach(x => {
            (postings[x] || []).forEach(id => { if (shared[id]++ === 0) { touched.push(id); } });
        });
        let best = null, bestScore = 0, tie = false;
        touched.forEach(id => {
            const n = rowWords[id].length;
            if (shared[id] >= need && Math.abs(n - heard.length) <= 3) {
                const score = 1 - distance(heard, rowWords[id]) / Math.max(heard.length, n);
                if (score > bestScore) { best = rows[id]; bestScore = score; tie = false; }
                else if (best && score === bestScore && outcome(rows[id]) !== outcome(best)) { tie = true; }
            }
            shared[id] = 0;
        });
        // Nearest sentences of different commands: too unsure to act on.
        return best && !tie && bestScore >= MIN_SCORE ? { row: best, score: bestScore } : null;
    }
    function match(text) {
        index(Infinity);
        const heard = words(text);
        // Vosk writes [unk] for anything outside the grammar's words: never act on that.
        if (!heard.length || heard.indexOf('[unk]') >= 0) { return null; }
        const full = nearest(heard);
        if (full && full.score === 1) { return full; }
        // Polite / addressed forms the sentence list doesn't spell out for this exact command. Without its padding the
        // rest must match closely: "go to your room (right now)" is one word from "go to your settings".
        const short = stripped(heard);
        const bare = short.length && short.length < heard.length ? nearest(short) : null;
        return bare && bare.score >= STRIPPED_SCORE && (!full || bare.score > full.score) ? bare : full;
    }
    return { match: match, warm: warm };
}

module.exports = { create: create, words: words, distance: distance, MIN_SCORE: MIN_SCORE };
