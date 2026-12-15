'use strict';
// Loose name matching for spoken music requests, shared by Plex and the online search: "reflections" finds
// "r e f l e c t i o n s", "beyonce" finds "Beyoncé", "and" = "&", "five" = "5", and for artists a misheard
// "alyssa" or "a liza" finds "alyzea". BEefy's MusicBrainz pick (MusicBrainzFactProvider.Fit) uses the same rules.
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = ',,twenty,thirty,forty,fifty,sixty,seventy,eighty,ninety'.split(',');
// shortcut: only 0-99 become words ("1999" stays digits); add more if spoken years show up in requests.
const words = n => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ONES[n % 10] : '');

// The robot's Node 6 has no Unicode decomposition ("é".normalize('NFD') stays "é"), so the common accents by hand.
const ACCENTS = { a: 'àáâãäåāă', c: 'çćč', e: 'èéêëēėęě', i: 'ìíîïī', n: 'ñń', o: 'òóôõöøō', u: 'ùúûüūů', y: 'ýÿ', s: 'śšş', z: 'źżž', r: 'ř', l: 'ł', d: 'ď', t: 'ť' };
const PLAIN = {};
Object.keys(ACCENTS).forEach(letter => ACCENTS[letter].split('').forEach(accented => { PLAIN[accented] = letter; }));
// Lowercase, no accents, no featured artists, no leading "the", no spaces or punctuation.
function squash (text) {
    let s = String(text || '').toLowerCase().replace(/[^\u0000-\u007f]/g, c => PLAIN[c] || c);
    if (s.normalize) s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return s.replace(/\s+[(\[]?(?:feat|ft|featuring)\b.*$/, '').replace(/&/g, ' and ').replace(/\b\d{1,2}\b/g, d => words(Number(d)))
        .replace(/^\s*the\s+/, '').replace(/[\s!-\/:-@\[-`{-~\u00a1-\u00bf\u2000-\u206f\u3000-\u303f]+/g, '');
}
// How a name sounds, roughly: sound-alike letters and every vowel run made the same ("alyssa", "aliza", "alyzea" -> "alasa").
function sound (s) {
    return s.replace(/ph/g, 'f').replace(/c(?=[eiy])/g, 's').replace(/[cq]/g, 'k').replace(/x/g, 'ks').replace(/z/g, 's')
        .replace(/[aeiouy]+/g, 'a').replace(/(.)\1+/g, '$1');
}
// Edits (insert, delete, change, swap two neighbours) between two strings.
function distance (a, b) {
    const d = [];
    for (let i = 0; i <= a.length; i++) {
        d[i] = [i];
        for (let j = 1; j <= b.length; j++) {
            d[i][j] = !i ? j : Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
                i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? d[i - 2][j - 2] + 1 : Infinity);
        }
    }
    return d[a.length][b.length];
}
// How well a spoken name fits a library name: 1 the same, 0.9 the same without spaces/punctuation/accents,
// 0.7-0.75 one slip in five letters, 0.6 (artists only, `sounds`) sounds the same; 0 is a different name.
function near (spoken, actual, sounds) {
    const a = squash(spoken), b = squash(actual);
    if (!a || !b) return 0;
    if (String(spoken).trim().toLowerCase() === String(actual).trim().toLowerCase()) return 1;
    if (a === b) return 0.9;
    if (Math.min(a.length, b.length) < 4) return 0; // short names must match exactly
    const close = 1 - distance(a, b) / Math.max(a.length, b.length);
    if (close >= 0.8) return 0.5 + close / 4;
    const sa = sound(a);
    return sounds && sa.length >= 5 && sa === sound(b) ? 0.6 : 0;
}
// Stylised spellings read as words: "PUSH UR T3MPRR" -> "push your tempr", "welcome 2 my page" -> "welcome to my page".
const LEET = { 3: 'e', 4: 'a', 1: 'i', 0: 'o', 5: 's', 7: 't', '@': 'a', $: 's' };
const SPEAK = { ur: 'your', u: 'you', r: 'are', 2: 'to', 4: 'for', b: 'be', n: 'and', luv: 'love', thru: 'through', tho: 'though', ya: 'you', da: 'the', cuz: 'because' };
function decode (text) {
    return String(text || '').toLowerCase().split(/\s+/).map(word => {
        if (/[a-z]/.test(word) && /[0-9@$]/.test(word)) word = word.replace(/[0-9@$]/g, c => LEET[c] || c);
        return SPEAK[word.replace(/[^a-z0-9]/g, '')] || word;
    }).join(' ').replace(/([a-z])\1+/g, '$1');
}
// The title without a track code in front ("A1 - ", "01 ", "1-03 ", "Side A: ") or a version after it ("(Live)",
// " - Remastered 2011", "[Radio Edit]", "(feat. X)").
const VERSION = /\b(?:remaster(?:ed)?|live|radio|edit|version|mono|stereo|feat|ft|featuring|demo|acoustic|extended|mix|remix|bonus|instrumental|deluxe|edition|explicit|clean|single|\d{4})\b/i;
const untrack = title => String(title || '').replace(/^\s*(?:(?:track|side)\s*[a-z0-9]{1,3}\s*[-.:)]\s*|[a-d]?\d{1,2}\s*[-.:)]\s+|\d{1,2}-\d{1,2}\s+|0\d\s+)/i, '');
function plain (title) {
    let s = untrack(title), before;
    do {
        before = s;
        s = s.replace(/\s*[(\[]([^()\[\]]*)[)\]]\s*$/, (all, inner) => VERSION.test(inner) ? '' : all)
            .replace(/\s+[-\u2013\u2014]\s+([^-\u2013\u2014]*)$/, (all, inner) => VERSION.test(inner) ? '' : all);
    } while (s !== before);
    return s.trim() || String(title || '');
}
// Every reading of a name (as written, without track code/version, stylised text decoded); a version only fits
// a hair less, so "Hello" beats "Hello (Live)" unless "hello live" was asked for.
function readings (actual) {
    const bare = plain(actual), list = [[actual, 1], [decode(actual), 1, true]];
    return bare === String(actual) ? list : list.concat([[bare, 0.98], [decode(bare), 0.98, true]]);
}
// Artists said word by word: most words exact, the rest sound alike ("flight of the conquerors" = Flight of the Conchords).
const looser = key => key.replace(/[bfv]/g, 'p').replace(/d/g, 't').replace(/g/g, 'k').replace(/m/g, 'n').replace(/([^aeiouy])h/g, '$1').replace(/(.)\1+/g, '$1');
const wordsOf = text => String(text || '').toLowerCase().replace(/^\s*the\s+/, '').split(/\s+/).map(squash).filter(Boolean);
function byWord (spoken, actual) {
    const a = wordsOf(spoken), b = wordsOf(actual);
    if (a.length !== b.length || a.length < 3) return 0;
    const odd = a.map((w, i) => [w, b[i]]).filter(pair => pair[0] !== pair[1]);
    return odd.length && odd.length <= Math.floor(a.length / 3) && odd.every(pair => {
        const x = looser(sound(pair[0])), y = looser(sound(pair[1]));
        return x[0] === y[0] && 1 - distance(x, y) / Math.max(x.length, y.length) >= 0.6;
    }) ? 0.6 : 0;
}
function fit (spoken, actual, sounds) {
    if (!squash(spoken) || !squash(actual)) return 0;
    const best = Math.max.apply(null, readings(actual).map(r => near(r[2] ? decode(spoken) : spoken, r[0], sounds) * r[1]));
    return best || (sounds ? byWord(spoken, actual) : 0);
}
// How a title sounds with spaces gone and a French silent final x/s/t dropped ("foux du fafa" -> "fadafafa").
const heardKey = text => sound(squash(String(text || '').toLowerCase().replace(/([aeiou])[xst]\b/g, '$1')));
function heard (spoken, actual) {
    const a = heardKey(spoken), b = heardKey(actual);
    if (a.length < 5 || b.length < 5) return 0;
    if (a === b) return 0.55;
    const x = looser(a), y = looser(b), close = 1 - distance(x, y) / Math.max(x.length, y.length);
    return x === y ? 0.5 : close >= 0.8 ? 0.3 + close / 5 : 0;
}
// Part of a title: every spoken word (or its sound) in order, covering at least half of it ("burning memory").
function within (spoken, actual) {
    const a = wordsOf(spoken), b = wordsOf(actual), same = (x, y) => x === y || (x.length >= 3 && looser(sound(x)) === looser(sound(y)));
    let at = 0, covered = 0;
    b.forEach(word => { if (at < a.length && same(a[at], word)) { at++; covered += word.length; } });
    const cover = covered / b.join('').length;
    return a.length >= 2 && at === a.length && cover >= 0.5 ? 0.3 + cover / 7 : 0;
}
// A title's fit. `anchored` (the spoken artist already fits) also allows titles that only sound alike (0.46-0.55,
// "poodoo papa" = "Foux du Fafa") or are part of the real one (0.37-0.44), both below any whole-title fit.
function title (spoken, actual, anchored) {
    const whole = fit(spoken, actual);
    if (whole || !anchored) return whole;
    return Math.max.apply(null, readings(actual).map(r => Math.max(heard(spoken, r[0]), within(spoken, r[0])) * r[1]));
}
module.exports = { fit: fit, title: title, plain: plain, untrack: untrack, decode: decode, squash: squash, sound: sound };
