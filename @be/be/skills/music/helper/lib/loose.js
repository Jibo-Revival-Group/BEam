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
function fit (spoken, actual, sounds) {
    const a = squash(spoken), b = squash(actual);
    if (!a || !b) return 0;
    if (String(spoken).trim().toLowerCase() === String(actual).trim().toLowerCase()) return 1;
    if (a === b) return 0.9;
    if (Math.min(a.length, b.length) < 4) return 0; // short names must match exactly
    const near = 1 - distance(a, b) / Math.max(a.length, b.length);
    if (near >= 0.8) return 0.5 + near / 4;
    const sa = sound(a);
    return sounds && sa.length >= 5 && sa === sound(b) ? 0.6 : 0;
}
module.exports = { fit: fit, squash: squash, sound: sound };
