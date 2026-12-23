'use strict';

// Captions (BEacon More › Jibo): what Jibo says, written at the bottom of his screen as he says it. Off unless turned on.
// Everything he says goes through jibo.tts.speak, so wrapping it covers every skill. The words are switched by the speech
// engine's own word times; sentences and pauses start a new caption, so a joke's ending never shows before he gets there.
const fs = require('fs');
const path = require('path');
const paths = require('./paths');

const W = 1280, H = 720, WIDTH = 1100, SIZE = 50, STEP = 60, LINGER = 900, PAUSE = 0.35;
const FONT = 'bold ' + SIZE + 'px "Proxima Nova Soft"';

function file () { return path.join(paths.dataDir(), 'captions.json'); }
let current; // read once; BEacon is the only writer
function get () {
    if (current === undefined) { try { current = JSON.parse(fs.readFileSync(file(), 'utf8')).enabled === true; } catch (err) { current = false; } }
    return current;
}
function set (enabled) {
    if (typeof enabled !== 'boolean') { const err = new Error('Captions must be true or false'); err.status = 400; throw err; }
    paths.ensureDir(paths.dataDir());
    fs.writeFileSync(file() + '.tmp', JSON.stringify({ enabled: enabled }) + '\n'); fs.renameSync(file() + '.tmp', file());
    current = enabled; return enabled;
}

// ---- words ----
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', '#39': '\'' };
function plain (text) { return String(text).replace(/<[^>]*>/g, ' ').replace(/&(amp|lt|gt|quot|apos|#39);/g, (m, name) => ENTITIES[name]).replace(/\s+/g, ' ').trim(); }
// Only letters and digits: the same for what a skill wrote ("It's 3.5") and what the engine was given ("it's 3 . 5").
function letters (text) { return text.toLowerCase().replace(/[\s!-\/:-@\[-`{-~\u2010-\u2027\u00a0]/g, ''); }
// The engine's text made readable, for speech whose original wasn't seen.
function tidy (text) {
    return plain(text).replace(/ ([.,!?;:])/g, '$1').replace(/(\d)\. (\d)/g, '$1.$2').replace(/(\d) (st|nd|rd|th)\b/g, '$1$2').replace(/(^|[.!?] )([a-z])/g, (m, before, c) => before + c.toUpperCase());
}
const SHORT = /^(mr|mrs|ms|dr|st|jr|sr|vs|etc|no|[a-z])\.$/i;
/**
 * Splits text into captions: [{ text, at }], at being how many letters come before it.
 * pauses: letter counts where he stops for a moment. fits(text): it fits on two lines.
 */
function split (text, pauses, fits) {
    const groups = []; let group = [], at = 0;
    text.split(' ').forEach((word, i, all) => {
        if (group.length && pauses.indexOf(at) >= 0) { groups.push(group); group = []; }
        group.push({ text: word, at: at }); at += letters(word).length;
        if (/[.!?\u2026]["'\u201d\u2019)]*$/.test(word) && !SHORT.test(word) && i < all.length - 1) { groups.push(group); group = []; }
    });
    if (group.length) { groups.push(group); }
    const line = g => g.map(w => w.text).join(' '), out = [];
    // A long sentence is cut into parts of about the same length, after a comma when one is near.
    const cut = g => {
        if (g.length < 2 || fits(line(g))) { out.push({ text: line(g), at: g[0].at }); return; }
        const total = line(g).length; let best = 1, score = Infinity, so = 0;
        g.slice(0, -1).forEach((w, i) => { so += w.text.length + 1; const far = Math.abs(so - total / 2) - (/[,;:]$/.test(w.text) ? total / 5 : 0); if (far < score) { score = far; best = i + 1; } });
        cut(g.slice(0, best)); cut(g.slice(best));
    };
    groups.filter(g => letters(line(g))).forEach(cut); return out;
}
// From the engine's word times: when each letter is said (at: seconds) and where the pauses are.
function schedule (timing) {
    const times = [], pauses = []; let at = 0;
    ((timing && timing.tokentimes && timing.tokentimes.tokens) || []).forEach(t => {
        if (/^(<|\[|\/pau)/.test(t.name)) { if (at && t.end - t.start >= PAUSE) { pauses.push(at); } return; }
        const n = letters(t.name).length; if (n) { times.push({ at: at, start: t.start }); at += n; }
    });
    return { times: times, pauses: pauses, letters: at };
}
function timeOf (plan, at) { let start = 0; plan.times.forEach(t => { if (t.at <= at) { start = t.start; } }); return start; }

// ---- on screen ----
function lines (text, measure) {
    if (measure(text) <= WIDTH) { return [text]; }
    const words = text.split(' '); let best = null, score = Infinity;
    for (let i = 1; i < words.length; i++) { const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')], wide = Math.max(measure(pair[0]), measure(pair[1])); if (wide < score) { score = wide; best = pair; } }
    return best || [text];
}
// Draws above every view and animation, and never takes a touch.
function painter () {
    const jibo = require('jibo'), art = require('../../skills/main-menu/menu-art'), measure = t => art.measure(t, FONT); let sprite = null;
    const clear = () => { if (sprite) { art.dispose(sprite); sprite = null; } };
    return {
        fits: text => lines(text, measure).every(l => measure(l) <= WIDTH), clear: clear,
        show: text => {
            clear(); const rows = lines(text, measure), w = Math.min(W - 20, Math.max.apply(null, rows.map(measure)) + 80), h = rows.length * STEP + 32;
            sprite = art.sprite(w, h, ctx => {
                ctx.fillStyle = 'rgba(0,0,0,0.8)'; art.rounded(ctx, 0, 0, w, h, 34); ctx.fill();
                ctx.font = FONT; ctx.fillStyle = '#FFFFFF'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; rows.forEach((r, i) => ctx.fillText(r, w / 2, 16 + STEP * (i + 0.5), w - 40)); // one endless word is squeezed
            });
            sprite.x = (W - w) / 2; sprite.y = H - h - 18; jibo.face.stage.addChild(sprite);
        }
    };
}

/** speech: jibo.embodied.speech, which still has the text as it was written. draw: a painter, for tests. */
function install (tts, speech, draw) {
    if (!tts || tts.__captionsHook) { return; } tts.__captionsHook = true;
    const speak = tts.speak, getWordTimings = tts.getWordTimings; let said = [], timed = null, now = null;
    const screen = () => draw || (draw = painter());
    const safely = work => { try { return work(); } catch (err) { console.warn('[captions]', err && err.message); return undefined; } }; // speech goes on without them
    const stop = () => { if (now) { now.timers.forEach(clearTimeout); now = null; screen().clear(); } };
    if (speech && speech.speak) { const written = speech.speak; speech.speak = function (text) { if (get() && typeof text === 'string') { said = said.concat(plain(text)).slice(-6); } return written.apply(this, arguments); }; }

    tts.getWordTimings = function (text) {
        const result = getWordTimings.apply(this, arguments);
        if (get() && result && result.then) { result.then(timing => { timed = { text: text, plan: safely(() => schedule(timing)) }; }, () => {}); }
        return result;
    };
    function begin (text) {
        stop(); if (!get() || typeof text !== 'string') { return; }
        const spoken = plain(text), key = letters(spoken); if (!key) { return; }
        const plan = timed && timed.text === text && timed.plan && timed.plan.letters === key.length ? timed.plan : null;
        const written = said.filter(t => letters(t) === key).pop() || tidy(text);
        now = { list: split(written, plan ? plan.pauses : [], screen().fits), plan: plan, timers: [], shown: -1, heard: 0, playing: false };
        now.timers.push(setTimeout(stop, 120000)); // in case the engine never says it stopped
    }
    function show (i) { if (now && i > now.shown && now.list[i]) { now.shown = i; screen().show(now.list[i].text); } }
    if (tts.word && tts.word.on) {
        tts.word.on(event => safely(() => {
            if (!now || !event) { return; } const mine = now;
            if (event.status === 'PLAYING') {
                clearTimeout(mine.ending); if (mine.playing) { return; } mine.playing = true;
                // Without word times, about 14 letters a second; word events then correct it.
                mine.list.forEach((c, i) => { mine.timers.push(setTimeout(() => safely(() => { if (now === mine) { show(i); } }), 1000 * (mine.plan ? timeOf(mine.plan, c.at) : c.at / 14))); });
            } else if (event.status === 'PLAY' && !mine.plan) {
                if (!mine.words) { mine.words = true; mine.timers.forEach(clearTimeout); mine.timers = [setTimeout(stop, 120000)]; }
                let i = 0; mine.list.forEach((c, k) => { if (c.at <= mine.heard) { i = k; } }); show(i); mine.heard += letters(String(event.token)).length;
            } else if (event.status === 'STOP' && mine.playing) { mine.ending = setTimeout(() => { if (now === mine) { stop(); } }, LINGER); mine.timers.push(mine.ending); }
        }));
    }
    tts.speak = function (text) { safely(() => begin(text)); return speak.apply(this, arguments); };
}

module.exports = { get: get, set: set, install: install, plain: plain, tidy: tidy, split: split, schedule: schedule, _reset: () => { current = undefined; } };
