'use strict';
// What .NET supplies to BEefy's code, for the generated engine.js: $B.Type_Member(instance, arguments...), as far as the
// engine uses it. A char is a one-letter string, a Task is its value, a TimeSpan is milliseconds, a tuple is an array, a List
// is an array; enums are numbers. Texts come from the recognizer or index.js as [a-z0-9' ], so \w and \d need no Unicode.
const $B = module.exports = {};

// ---- errors ----
function $error(type, message) { return Object.assign(new Error(message || type), { type: type, Message: message || type }); }
function $raise(error) { throw error; }
function $throw(type, message) { throw $error(type, message); }
const PARENTS = { JsonReaderException: 'JsonException' };
function $isError(e, type) { return !!e && (e.type === type || PARENTS[e.type] === type); }

// ---- values ----
function $ref(get, set) { return new Ref(get, set); }
class Ref { constructor(get, set) { this.get = get; this.put = set; } get v() { return this.get(); } set v(x) { this.put(x); } }
function $or(value, other) { return value != null ? value : other; }
function $array(length, fill) { const a = new Array(length); for (let i = 0; i < length; i++) { a[i] = fill; } return a; }
function $last(list, back) { return list[list.length - back]; }
function $slice(list, start, end, startBack, endBack) {
    const n = list.length;
    return list.slice(startBack ? n + start : start || 0, end == null ? n : endBack ? n + end : end);
}
function $compare(a, sign, b) { return a != null && b != null && (sign === '<' ? a < b : sign === '<=' ? a <= b : sign === '>' ? a > b : a >= b); }
function $lift(a, b, run) { return a == null || b == null ? null : run(a, b); }
function $copy(record) { return Object.assign(Object.create(Object.getPrototypeOf(record)), record); }
function $eq(a, b) {
    if (a === b || a == null && b == null) { return true; }
    if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') { return false; }
    if (a instanceof DateTimeOffset || a instanceof DateOnly || a instanceof DateTime) { return a.constructor === b.constructor && +a === +b; }
    if (Array.isArray(a)) { return Array.isArray(b) && a.length === b.length && a.every((x, i) => $eq(x, b[i])); }
    return !!a.$record && Object.getPrototypeOf(a) === Object.getPrototypeOf(b) && Object.keys(a).every(k => $eq(a[k], b[k]));
}
function $add(list, item) { if (list instanceof HashSet) { return list.add(item); } if (Array.isArray(list)) { list.push(item); return null; } return list.Add(item); }
function $it(items) {
    if (Array.isArray(items)) { return items; }
    if (typeof items === 'string') { return items.split(''); }
    if (items instanceof Dictionary) { return items.entries(); }
    if (items instanceof HashSet) { return items.values(); }
    if (items == null) { throw $error('ArgumentNullException', 'items'); }
    return Array.from(items);
}
// Static fields are made when first asked for: 1,000 patterns and tables don't hold up the start.
function $lazy(owner, name, make) {
    const put = value => Object.defineProperty(owner, name, { value: value, writable: true, configurable: true, enumerable: true });
    Object.defineProperty(owner, name, { configurable: true, get() { const value = make(); put(value); return value; }, set: put });
}
function $once(make) { let value; return () => value || (value = make()); }
function $s(x) { return x == null ? '' : typeof x === 'string' ? x : typeof x === 'number' ? $d(x) : x === true ? 'True' : x === false ? 'False' : x.toString(); }
function $d(x) {   // double.ToString(): exponents from 1E+15 and below 0.0001
    if (x == null) { return ''; }
    if (!isFinite(x)) { return isNaN(x) ? 'NaN' : x > 0 ? '\u221e' : '-\u221e'; }
    const size = Math.abs(x);
    if (size === 0 || size >= 1e-4 && size < 1e15) { return Object.is(x, -0) ? '-0' : String(x); }
    const e = /^(-?[\d.]+)e([+-])(\d+)$/.exec(x.toExponential());
    return Number.isInteger(x) && size < 9007199254740992 ? String(x) : e[1] + 'E' + e[2] + (e[3].length < 2 ? '0' : '') + e[3];
}
const $enums = {};
$B.kit = { $error, $raise, $throw, $isError, $ref, $or, $array, $last, $slice, $compare, $lift, $copy, $eq, $add, $it, $lazy, $once, $s, $d, $enums };

// ---- Dictionary, HashSet ----
const same = x => x, lower = x => typeof x === 'string' ? x.toLowerCase() : x;
function keyOf(x) { return Array.isArray(x) ? JSON.stringify(x) : x; }
class Dictionary {
    constructor(ignoreCase) { this.ignoreCase = !!ignoreCase; this.norm = ignoreCase ? lower : keyOf; this.map = new Map(); }
    find(key) { const e = this.map.get(this.norm(key)); return e === undefined ? undefined : e.Value; }
    has(key) { return this.map.has(this.norm(key)); }
    item(key) { const v = this.find(key); if (v === undefined && !this.has(key)) { throw $error('KeyNotFoundException', String(key)); } return v; }
    set(key, value) {
        const k = this.norm(key), e = this.map.get(k);
        if (e) { e.Value = value; } else { this.map.set(k, { Key: key, Value: value }); }
        return value;
    }
    remove(key) { return this.map.delete(this.norm(key)); }
    entries() { const all = []; this.map.forEach(e => { all.push(e); }); return all; }   // Array.from is slow on Node 6
    keys() { return this.entries().map(e => e.Key); }
    values() { return this.entries().map(e => e.Value); }
    get size() { return this.map.size; }
    toJSON() { const o = {}; this.map.forEach(e => { o[e.Key] = e.Value; }); return o; }
}
class HashSet {
    constructor(ignoreCase) { this.norm = ignoreCase ? lower : keyOf; this.map = new Map(); }
    has(x) { return this.map.has(this.norm(x)); }
    add(x) { const k = this.norm(x); if (this.map.has(k)) { return false; } this.map.set(k, x); return true; }
    remove(x) { return this.map.delete(this.norm(x)); }
    values() { const all = []; this.map.forEach(x => { all.push(x); }); return all; }
    get size() { return this.map.size; }
    toJSON() { return this.values(); }
}
$B.Dictionary = Dictionary; $B.HashSet = HashSet;
const comparer = args => args.filter(a => a && a.comparer)[0] || { ignoreCase: false };
$B.StringComparer_Ordinal = { comparer: true, ignoreCase: false }; $B.StringComparer_OrdinalIgnoreCase = { comparer: true, ignoreCase: true };
function make(Type, args) {
    const made = new Type(comparer(args).ignoreCase), from = args[0];
    if (from && typeof from === 'object' && !from.comparer) { $it(from).forEach(x => Type === HashSet ? made.add(x) : made.set(x.Key, x.Value)); }
    return made;
}
$B.Dictionary_new = $B.ConcurrentDictionary_new = $B.ReadOnlyDictionary_new = function () { return make(Dictionary, Array.from(arguments)); };
$B.HashSet_new = function () { return make(HashSet, Array.from(arguments)); };
const count = x => Array.isArray(x) || typeof x === 'string' ? x.length : x.size;
$B.Dictionary_Count = $B.ICollection_Count = $B.IReadOnlyCollection_Count = $B.HashSet_Count = count;
$B.Dictionary_TryGetValue = $B.IDictionary_TryGetValue = $B.IReadOnlyDictionary_TryGetValue = $B.ConcurrentDictionary_TryGetValue = (d, k) => d.find(k);
$B.ConcurrentDictionary_TryRemove = (d, k) => { const v = d.find(k); d.remove(k); return v; };
$B.Dictionary_ContainsKey = $B.IDictionary_ContainsKey = $B.IReadOnlyDictionary_ContainsKey = (d, k) => d.has(k);
$B.Dictionary_Keys = $B.IReadOnlyDictionary_Keys = d => d.keys();
$B.Dictionary_Values = $B.IReadOnlyDictionary_Values = $B.ConcurrentDictionary_Values = d => d.values();
$B.Dictionary_Remove = $B.IDictionary_Remove = (d, k) => d.remove(k);
$B.Dictionary_Add = (d, k, v) => { d.set(k, v); };
$B.Dictionary_TryAdd = (d, k, v) => !d.has(k) && (d.set(k, v), true);
$B.CollectionExtensions_GetValueOrDefault = (d, k, other) => { const v = d.find(k); return v === undefined ? other === undefined ? null : other : v; };
$B.HashSet_TryGetValue = (s, x) => s.map.get(s.norm(x));
$B.HashSet_Contains = $B.IReadOnlySet_Contains = (s, x) => s.has(x);
$B.HashSet_Add = (s, x) => s.add(x);
$B.HashSet_Remove = (s, x) => s.remove(x);
$B.KeyValuePair_new = (k, v) => ({ Key: k, Value: v }); $B.KeyValuePair_default = { Key: null, Value: null };
$B.Lazy_new = run => ({ get: $once(run) }); $B.Lazy_Value = lazy => lazy.get();

// ---- lists ----
$B.List_new = from => from && typeof from === 'object' ? $it(from).slice() : [];
$B.List_Add = $B.ICollection_Add = $add;
$B.List_AddRange = (l, items) => { $it(items).slice().forEach(x => l.push(x)); };
$B.List_Clear = l => { l.length = 0; };
$B.List_RemoveAt = (l, i) => { l.splice(i, 1); };
$B.List_ToArray = $B.Span_ToArray = l => l.slice();
$B.List_Sort = (l, by) => { stable(l, by).forEach((x, i) => { l[i] = x; }); };
$B.Array_Empty = () => [];

// ---- LINQ (eager) ----
function stable(list, by) { return list.map((x, i) => [x, i]).sort((a, b) => by(a[0], b[0]) || a[1] - b[1]).map(p => p[0]); }   // Node 6's sort isn't
const order = (a, b) => typeof a === 'string' && typeof b === 'string' ? $B.compareText(a, b) : a == null || b == null ? (a != null) - (b != null) : a < b ? -1 : a > b ? 1 : 0;
$B.compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function sorted(items, by) { const out = stable(items, by); out.$by = by; out.$from = items; return out; }
const E = name => 'Enumerable_' + name;
const byKey = (f, sign, c) => (a, b) => { const l = f(a), r = f(b); return sign * (c && c.ignoreCase ? order(lower(l), lower(r)) : order(l, r)); };
const sameAs = c => c && c.ignoreCase ? (a, b) => lower(a) === lower(b) : (a, b) => a === b || typeof a === 'object' && $eq(a, b);
Object.assign($B, {
    [E('All')]: (s, f) => $it(s).every(x => f(x)), [E('Any')]: (s, f) => f ? $it(s).some(x => f(x)) : count($it(s)) > 0,
    [E('Append')]: (s, x) => $it(s).concat([x]), [E('Concat')]: (a, b) => $it(a).concat($it(b)),
    [E('Contains')]: (s, x, c) => { if (s instanceof HashSet) { return s.has(x); } const eq = sameAs(c); return $it(s).some(y => eq(x, y)); },
    [E('Count')]: (s, f) => f ? $it(s).filter(x => f(x)).length : count($it(s)),
    [E('Distinct')]: (s, c) => { const seen = new HashSet(c && c.ignoreCase); return $it(s).filter(x => seen.add(x)); },
    [E('DistinctBy')]: (s, f, c) => { const seen = new HashSet(c && c.ignoreCase); return $it(s).filter(x => seen.add(f(x))); },
    [E('Except')]: (a, b) => { const out = new HashSet(); $it(b).forEach(x => out.add(x)); return $it(a).filter(x => out.add(x)); },
    [E('First')]: (s, f) => { const l = f ? $it(s).filter(x => f(x)) : $it(s); if (!l.length) { throw $error('InvalidOperationException', 'empty'); } return l[0]; },
    [E('FirstOrDefault')]: (s, f, other) => {
        const l = $it(s);
        for (let i = 0; i < l.length; i++) { if (!f || f(l[i])) { return l[i]; } }
        return other === undefined ? null : other;
    },
    [E('LastOrDefault')]: (s, f, other) => { const l = f ? $it(s).filter(x => f(x)) : $it(s); return l.length ? l[l.length - 1] : other === undefined ? null : other; },
    [E('GroupBy')]: (s, f) => { const groups = new Map(); $it(s).forEach(x => { const k = f(x); let g = groups.get(k); if (!g) { groups.set(k, g = Object.assign([], { Key: k })); } g.push(x); }); return Array.from(groups.values()); },
    [E('Max')]: (s, f) => $it(s).map(x => f(x)).reduce((a, b) => b > a ? b : a), [E('Min')]: (s, f) => $it(s).map(x => f(x)).reduce((a, b) => b < a ? b : a),
    [E('Sum')]: (s, f) => $it(s).reduce((n, x) => n + f(x), 0),
    [E('OrderBy')]: (s, f, c) => sorted($it(s), byKey(f, 1, c)), [E('OrderByDescending')]: (s, f, c) => sorted($it(s), byKey(f, -1, c)),
    [E('ThenBy')]: (s, f, c) => { const by = byKey(f, 1, c); return sorted(s.$from, (a, b) => s.$by(a, b) || by(a, b)); },
    [E('ThenByDescending')]: (s, f, c) => { const by = byKey(f, -1, c); return sorted(s.$from, (a, b) => s.$by(a, b) || by(a, b)); },
    [E('Range')]: (from, n) => Array.from({ length: n }, (x, i) => from + i), [E('Reverse')]: s => $it(s).slice().reverse(),
    [E('Select')]: (s, f) => $it(s).map(x => f(x)), [E('SelectIndex')]: (s, f) => $it(s).map((x, i) => f(x, i)), [E('WhereIndex')]: (s, f) => $it(s).filter((x, i) => f(x, i)),
    [E('SelectMany')]: (s, f) => { const out = []; $it(s).forEach(x => { $it(f(x)).forEach(y => { out.push(y); }); }); return out; },
    [E('SequenceEqual')]: (a, b, c) => { const l = $it(a), r = $it(b), eq = sameAs(c); return l.length === r.length && l.every((x, i) => eq(x, r[i])); },
    [E('Skip')]: (s, n) => $it(s).slice(Math.max(0, n)), [E('SkipLast')]: (s, n) => $it(s).slice(0, Math.max(0, $it(s).length - n)),
    [E('SkipWhile')]: (s, f) => { const l = $it(s); let i = 0; while (i < l.length && f(l[i])) { i++; } return l.slice(i); },
    [E('Take')]: (s, n) => $it(s).slice(0, Math.max(0, n)), [E('TakeLast')]: (s, n) => $it(s).slice(Math.max(0, $it(s).length - n)),
    [E('ToArray')]: s => $it(s).slice(), [E('ToList')]: s => $it(s).slice(), [E('Where')]: (s, f) => $it(s).filter(x => f(x)),
    [E('ToHashSet')]: (s, c) => { const set = new HashSet(c && c.ignoreCase); $it(s).forEach(x => set.add(x)); return set; },
    [E('ToDictionary')]: function (s, key, value, c) {
        const d = new Dictionary(comparer(Array.from(arguments).slice(2)).ignoreCase);
        $it(s).forEach(x => {
            const k = key(x);
            if (d.has(k)) { throw $error('ArgumentException', 'duplicate key ' + k); }
            d.set(k, typeof value === 'function' ? value(x) : x);
        });
        return d;
    }
});

// ---- text ---- (StringComparison: odd numbers ignore case; no text here has cultures to tell apart)
const loose = c => c % 2 === 1;
const WHITE = /^[\s\u0085]+|[\s\u0085]+$/g;
function trim(s, chars, start, end) {
    if (chars == null || chars.length === 0) { return start && end ? s.replace(WHITE, '') : start ? s.replace(/^[\s\u0085]+/, '') : s.replace(/[\s\u0085]+$/, ''); }
    let i = 0, j = s.length;
    while (start && i < j && chars.indexOf(s[i]) >= 0) { i++; }
    while (end && j > i && chars.indexOf(s[j - 1]) >= 0) { j--; }
    return s.slice(i, j);
}
function replaceAll(s, from, to) { return s.split(from).join(to == null ? '' : to); }
Object.assign($B, {
    String_Empty: '', String_IsNullOrEmpty: s => s == null || s === '', String_IsNullOrWhiteSpace: s => s == null || !/[^\s\u0085]/.test(s),
    String_Equals: (a, b, c) => a == null || b == null ? a == null && b == null : a === b || !!c && loose(c) && a.length === b.length && a.toLowerCase() === b.toLowerCase(),
    Object_Equals: (a, b) => a === b || $s(a) === $s(b) && typeof a === typeof b && typeof a !== 'object' || $eq(a, b), Object_ReferenceEquals: (a, b) => a === b,
    MemoryExtensions_Equals: (a, b, c) => $B.String_Equals(a, b, c), MemoryExtensions_AsSpan: (s, i, n) => s.slice(i || 0, n == null ? s.length : i + n),
    MemoryExtensions_SequenceEqual: (a, b) => $B.Enumerable_SequenceEqual(a, b), MemoryExtensions_Contains: (s, x, c) => $B.Enumerable_Contains(s, x, c),
    String_Contains: (s, x, c) => loose(c) ? s.toLowerCase().indexOf(x.toLowerCase()) >= 0 : s.indexOf(x) >= 0,
    String_StartsWith: (s, x, c) => loose(c) ? s.slice(0, x.length).toLowerCase() === x.toLowerCase() : s.startsWith(x),
    String_EndsWith: (s, x, c) => loose(c) ? s.length >= x.length && s.slice(s.length - x.length).toLowerCase() === x.toLowerCase() : s.endsWith(x),
    String_IndexOf: (s, x, start, c) => loose(c) ? s.toLowerCase().indexOf(x.toLowerCase(), start) : s.indexOf(x, start),
    String_LastIndexOf: (s, x, start, c) => loose(c) ? s.toLowerCase().lastIndexOf(x.toLowerCase()) : s.lastIndexOf(x),
    String_IndexOfAny: (s, chars) => { for (let i = 0; i < s.length; i++) { if (chars.indexOf(s[i]) >= 0) { return i; } } return -1; },
    String_Join: (by, items, at, count) => $it(items).slice(at || 0, count === undefined ? undefined : at + count).map($s).join(by), String_Concat: function () { return Array.from(arguments).map(a => Array.isArray(a) ? a.map($s).join('') : $s(a)).join(''); },
    String_new: (from, n) => Array.isArray(from) ? from.join('') : from.repeat(n), String_ToCharArray: s => s.split(''),
    String_PadLeft: (s, n, c) => (c || ' ').repeat(Math.max(0, n - s.length)) + s, String_PadRight: (s, n, c) => s + (c || ' ').repeat(Math.max(0, n - s.length)),
    String_Replace: (s, from, to, c) => loose(c) ? s.replace(new RegExp($B.Regex_Escape(from), 'gi'), () => to == null ? '' : to) : replaceAll(s, from, to),
    String_Split: (s, by, options, max) => {
        const seps = by == null || by.length === 0 ? null : Array.isArray(by) ? by : [by];
        let parts;
        if (max) {   // with one separator only
            parts = s.split(seps[0]);
            if (parts.length > max) { parts = parts.slice(0, max - 1).concat(parts.slice(max - 1).join(seps[0])); }
        } else { parts = !seps ? s.split(/\s/) : seps.length === 1 ? s.split(seps[0]) : s.split(new RegExp(seps.map(x => $B.Regex_Escape(x)).join('|'))); }
        if (options & 2) { parts = parts.map(p => trim(p, null, true, true)); }
        return options & 1 ? parts.filter(p => p !== '') : parts;
    },
    String_ToLowerInvariant: s => s.toLowerCase(), String_ToUpperInvariant: s => s.toUpperCase(),
    String_Trim: (s, c) => trim(s, c, true, true), String_TrimStart: (s, c) => trim(s, c, true, false), String_TrimEnd: (s, c) => trim(s, c, false, true),
    String_GetHashCode: s => { let h = 0; for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; } return h; },
    Char_IsAsciiLetterLower: c => c >= 'a' && c <= 'z', Char_IsDigit: c => c >= '0' && c <= '9', Char_IsWhiteSpace: c => /[\s\u0085]/.test(c),
    Char_IsLetter: c => c.toLowerCase() !== c.toUpperCase(), Char_IsLetterOrDigit: c => c >= '0' && c <= '9' || c.toLowerCase() !== c.toUpperCase(),
    Char_ToLowerInvariant: c => c.toLowerCase(), Char_ToUpperInvariant: c => c.toUpperCase(),
    CultureInfo_InvariantCulture: null, CultureInfo_TextInfo: () => null, CultureInfo_DateTimeFormat: () => null,
    TextInfo_ToTitleCase: (t, s) => s.replace(/[^\s\-.,;:!?()"/]+/g, w => w.length > 1 && w === w.toUpperCase() ? w : w[0].toUpperCase() + w.slice(1).toLowerCase()),
    StringBuilder_new: s => ({ text: typeof s === 'string' ? s : '', toString() { return this.text; } }),
    StringBuilder_Append: (b, x) => { b.text += $s(x); return b; }, StringBuilder_Clear: b => { b.text = ''; return b; }, StringBuilder_Length: b => b.text.length,
    Encoding_UTF8: null, Encoding_GetByteCount: (e, s) => Buffer.byteLength(s), Encoding_GetBytes: (e, s) => Buffer.from(s),
    SHA256_HashData: bytes => require('crypto').createHash('sha256').update(bytes).digest(), Convert_ToHexString: bytes => bytes.toString('hex').toUpperCase(),
    WebUtility_HtmlDecode: s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(/x/i.test(e[1]) ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
        : { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: '\u00a0' }[e] || m),
    Path_GetFileNameWithoutExtension: p => p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]*$/, ''),
    Guid_NewGuid: () => require('crypto').randomBytes(16).toString('hex')
});

// ---- numbers ----
const INTEGER = /^\s*[+-]?\d+\s*$/, FLOAT = /^\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*$/i, NUMBER = /^\s*[+-]?(\d[\d,]*\.?\d*|\.\d+)\s*$/;
const parse = (s, form) => s != null && form.test(s) ? Number(s.replace(/,/g, '')) : undefined;
const int = max => s => { const n = parse(s, INTEGER); return n !== undefined && Math.abs(n) <= max ? n : undefined; };
const must = f => s => { const n = f(s); if (n === undefined) { throw $error('FormatException', s); } return n; };
const roundEven = x => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r; };
Object.assign($B, {
    Int32_TryParse: int(2147483647), Int64_TryParse: int(9007199254740991), Double_TryParse: (s, style) => parse(s, style === undefined || style & 64 ? /,/.test(s || '') ? NUMBER : FLOAT : FLOAT), Decimal_TryParse: s => parse(s, NUMBER),
    Boolean_TryParse: s => s == null ? undefined : { true: true, false: false }[s.trim().toLowerCase()], Int32_CompareTo: (a, b) => a - b,
    Double_IsFinite: x => isFinite(x), Double_IsInfinity: x => Math.abs(x) === Infinity, Double_IsNaN: x => isNaN(x), Decimal_Truncate: Math.trunc, Decimal_ToInt32: Math.trunc,
    Math_Abs: Math.abs, Math_Ceiling: Math.ceil, Math_Floor: Math.floor, Math_Log10: Math.log10, Math_Max: Math.max, Math_Min: Math.min, Math_Pow: Math.pow, Math_Sqrt: Math.sqrt,
    Math_Clamp: (x, a, b) => Math.min(Math.max(x, a), b),
    Math_Round: (x, digits) => { if (!digits) { return roundEven(x); } const p = Math.pow(10, digits); return roundEven(x * p) / p; },
    Math_RoundMode: (x, mode) => mode === 1 ? Math.sign(x) * Math.floor(Math.abs(x) + 0.5) : roundEven(x)
});
$B.Int32_Parse = must($B.Int32_TryParse); $B.Double_Parse = must($B.Double_TryParse); $B.Decimal_Parse = must($B.Decimal_TryParse);

// ---- dates ---- (t: the clock on the wall as if it were UTC, in ms)
const DAY = 86400000, MONTHS = 'January February March April May June July August September October November December'.split(' ');
const DAYS = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
class DateTime { constructor(t) { this.t = t; } valueOf() { return this.t; } }
class DateOnly { constructor(t) { this.t = Math.floor(t / DAY) * DAY; } valueOf() { return this.t; } }
class DateTimeOffset { constructor(t, offset) { this.t = t; this.offset = offset; } valueOf() { return this.t - this.offset; } }
Object.assign($B, { DateTime: DateTime, DateOnly: DateOnly, DateTimeOffset: DateTimeOffset, DateOnly_default: new DateOnly(0), DateTime_default: new DateTime(0), DateTimeOffset_default: new DateTimeOffset(0, 0) });
$B.now = () => new Date();
function local() { const d = $B.now(), offset = -d.getTimezoneOffset() * 60000; return new DateTimeOffset(d.getTime() + offset, offset); }
const part = f => d => f(new Date(d.t));
['DateOnly', 'DateTime', 'DateTimeOffset'].forEach(type => {
    const keep = (d, t) => type === 'DateTimeOffset' ? new DateTimeOffset(t, d.offset) : new $B[type](t);
    const change = f => (d, n) => { const x = new Date(d.t); const day = x.getUTCDate(); f(x, n); if (x.getUTCDate() !== day) { x.setUTCDate(0); } return keep(d, x.getTime()); };
    Object.assign($B, {
        [type + '_Year']: part(d => d.getUTCFullYear()), [type + '_Month']: part(d => d.getUTCMonth() + 1), [type + '_Day']: part(d => d.getUTCDate()),
        [type + '_Hour']: part(d => d.getUTCHours()), [type + '_Minute']: part(d => d.getUTCMinutes()), [type + '_DayOfWeek']: part(d => d.getUTCDay()),
        [type + '_DayOfYear']: part(d => Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY) + 1),
        [type + '_AddDays']: (d, n) => keep(d, d.t + n * DAY), [type + '_AddHours']: (d, n) => keep(d, d.t + n * 3600000), [type + '_AddMinutes']: (d, n) => keep(d, d.t + n * 60000), [type + '_Add']: (d, ms) => keep(d, d.t + ms),
        [type + '_AddYears']: change((x, n) => x.setUTCFullYear(x.getUTCFullYear() + n)), [type + '_AddMonths']: change((x, n) => x.setUTCMonth(x.getUTCMonth() + n)),
        [type + '_op_Subtraction']: (a, b) => typeof b === 'number' ? keep(a, a.t - b) : a - b, [type + '_op_Addition']: (a, ms) => keep(a, a.t + ms),
        [type + '_new']: function (y, mo, d, h, mi, s, offset) {
            if (y && typeof y === 'object') { return y instanceof DateOnly ? new DateTimeOffset(y.t + mo, d) : new DateTimeOffset(y.t, mo || 0); }
            const t = Date.UTC(y, mo - 1, d, h || 0, mi || 0, s || 0), x = new Date(t);
            if (mo < 1 || mo > 12 || x.getUTCMonth() !== mo - 1) { throw $error('ArgumentOutOfRangeException', 'date'); }
            return type === 'DateTimeOffset' ? new DateTimeOffset(t, offset || 0) : new $B[type](t);
        }
    });
});
const ISO = /^\s*(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d+))?)?)?\s*(Z|[+-]\d\d:?\d\d)?\s*$/i;
function parseDate(s) {   // what a robot sends: ISO, anything else is "no"
    const m = ISO.exec(s || '');
    if (!m || m[2] < 1 || m[2] > 12 || m[3] < 1 || m[3] > new Date(Date.UTC(m[1], m[2], 0)).getUTCDate()) { return undefined; }
    const z = m[8] && /([+-])(\d\d):?(\d\d)/.exec(m[8]);
    const offset = z ? (z[1] === '-' ? -1 : 1) * (z[2] * 60 + Number(z[3])) * 60000 : m[8] ? 0 : local().offset;
    return new DateTimeOffset(Date.UTC(m[1], m[2] - 1, m[3], m[4] || 0, m[5] || 0, m[6] || 0) + Math.floor(Number('0.' + (m[7] || 0)) * 1000), offset);
}
Object.assign($B, {
    DateOnly_DayNumber: d => d.t / DAY, DateOnly_FromDateTime: d => new DateOnly(d.t), DateOnly_ToDateTime: (d, time) => new DateTime(d.t + time), TimeOnly_MinValue: 0,
    DateOnly_TryParse: s => { const d = parseDate(s); return d && new DateOnly(d.t); }, DateTimeOffset_TryParse: parseDate,
    DateTimeOffset_Date: d => new DateTime(Math.floor(d.t / DAY) * DAY), DateTime_Date: d => new DateTime(Math.floor(d.t / DAY) * DAY), DateTimeOffset_DateTime: d => new DateTime(d.t),
    DateTimeOffset_UtcDateTime: d => new DateTime(+d), DateTimeOffset_LocalDateTime: d => new DateTime(+d + local().offset), DateTimeOffset_Offset: d => d.offset,
    DateTimeOffset_from: d => new DateTimeOffset(d.t, 0), DateTimeOffset_FromUnixTimeMilliseconds: ms => new DateTimeOffset(ms, 0), DateTimeOffset_ToUnixTimeMilliseconds: d => +d,
    DateTime_SpecifyKind: d => d, DateTime_DaysInMonth: (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(), DateTimeFormatInfo_GetMonthName: (f, m) => MONTHS[m - 1],
    TimeSpan_Zero: 0, TimeSpan_Days: x => Math.trunc(x / DAY), TimeSpan_FromDays: n => n * DAY, TimeSpan_FromHours: n => n * 3600000, TimeSpan_FromMinutes: n => n * 60000, TimeSpan_FromSeconds: n => n * 1000,
    TimeSpan_FromMilliseconds: n => n, TimeSpan_TotalMilliseconds: x => x, TimeSpan_TotalSeconds: x => x / 1000, TimeSpan_TotalMinutes: x => x / 60000, TimeSpan_TotalHours: x => x / 3600000, TimeSpan_TotalDays: x => x / DAY,
    TimeProvider_System: null, TimeProvider_GetUtcNow: () => $B.DateTimeOffset_UtcNow
});
Object.defineProperties($B, { DateTimeOffset_UtcNow: { get: () => new DateTimeOffset(+$B.now(), 0) }, DateTime_UtcNow: { get: () => new DateTime(+$B.now()) }, DateTimeOffset_Now: { get: local } });
$B.DateTimeOffset_UnixEpoch = new DateTimeOffset(0, 0);
$B.format = (x, form) => {
    if (x == null) { return ''; }
    if (typeof x === 'string' || form == null) { return $s(x); }
    if (typeof x === 'number') {
        const m = /^0*(?:\.(0*)(#*))?$/.exec(form), whole = /^0*/.exec(form)[0].length;
        if (!m) { throw $error('FormatException', form); }
        const digits = (m[1] || '').length, text = $B.Math_Round(Math.abs(x), digits + (m[2] || '').length).toFixed(digits + (m[2] || '').length);
        const cut = m[2] ? text.replace(new RegExp('0{0,' + m[2].length + '}$'), '').replace(/\.$/, '') : text, short = whole - cut.split('.')[0].length;
        return (x < 0 && Number(cut) !== 0 ? '-' : '') + '0'.repeat(Math.max(0, short)) + cut;
    }
    const d = new Date(x.t), two = n => (n < 10 ? '0' : '') + n, h = d.getUTCHours();
    if (/^[oO]$/.test(form)) { return d.toISOString().replace('Z', '0000') + (x.offset === undefined ? 'Z' : (x.offset < 0 ? '-' : '+') + two(Math.floor(Math.abs(x.offset) / 3600000)) + ':' + two(Math.abs(x.offset) / 60000 % 60)); }
    return form.replace(/yyyy|MMMM|MMM|MM|M|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|tt|'([^']*)'/g, (t, quoted) => {
        switch (t) {
        case 'yyyy': return String(d.getUTCFullYear()); case 'MMMM': return MONTHS[d.getUTCMonth()]; case 'MMM': return MONTHS[d.getUTCMonth()].slice(0, 3);
        case 'MM': return two(d.getUTCMonth() + 1); case 'M': return d.getUTCMonth() + 1; case 'dddd': return DAYS[d.getUTCDay()]; case 'ddd': return DAYS[d.getUTCDay()].slice(0, 3);
        case 'dd': return two(d.getUTCDate()); case 'd': return d.getUTCDate(); case 'HH': return two(h); case 'H': return h; case 'hh': return two(h % 12 || 12); case 'h': return h % 12 || 12;
        case 'mm': return two(d.getUTCMinutes()); case 'm': return d.getUTCMinutes(); case 'ss': return two(d.getUTCSeconds()); case 's': return d.getUTCSeconds(); case 'tt': return h < 12 ? 'AM' : 'PM';
        default: return quoted;
        }
    });
};
DateTime.prototype.toString = DateTimeOffset.prototype.toString = DateOnly.prototype.toString = function () { return $B.format(this, 'yyyy-MM-dd'); };

// ---- JSON ---- (JsonValueKind: Undefined, Object, Array, String, Number, True, False, Null)
class JsonElement {
    constructor(v) { this.v = v; }
    get kind() { const v = this.v; return v === undefined ? 0 : v === null ? 7 : v === true ? 5 : v === false ? 6 : typeof v === 'string' ? 3 : typeof v === 'number' ? 4 : Array.isArray(v) ? 2 : 1; }
    item(i) { return new JsonElement(this.v[i]); }
    toString() { return this.v == null ? '' : typeof this.v === 'object' ? JSON.stringify(this.v) : $s(this.v); }
    toJSON() { return this.v; }
}
function member(e, name) {
    if (e.kind !== 1) { throw $error('InvalidOperationException', 'not an object'); }
    return Object.prototype.hasOwnProperty.call(e.v, name) ? new JsonElement(e.v[name]) : undefined;
}
const numeric = (e, fits) => { if (e.kind !== 4) { throw $error('InvalidOperationException', 'not a number'); } return fits(e.v) ? e.v : undefined; };
Object.assign($B, {
    JsonElement: JsonElement, JsonElement_default: new JsonElement(undefined), JsonDocument_RootElement: d => d,
    JsonDocument_Parse: text => { try { return new JsonElement(JSON.parse(text)); } catch (e) { throw $error('JsonException', e.message); } },
    JsonElement_ValueKind: e => e.kind, JsonElement_Clone: e => e, JsonElement_GetRawText: e => JSON.stringify(e.v), JsonElement_GetArrayLength: e => e.v.length,
    JsonElement_EnumerateArray: e => { if (e.kind !== 2) { throw $error('InvalidOperationException', 'not an array'); } return e.v.map(x => new JsonElement(x)); },
    JsonElement_EnumerateObject: e => Object.keys(e.v).map(k => ({ Name: k, Value: new JsonElement(e.v[k]) })), JsonProperty_Name: p => p.Name, JsonProperty_Value: p => p.Value,
    JsonElement_TryGetProperty: member, JsonElement_GetProperty: (e, name) => { const m = member(e, name); if (!m) { throw $error('KeyNotFoundException', name); } return m; },
    JsonElement_GetString: e => { if (e.kind !== 3 && e.kind !== 7) { throw $error('InvalidOperationException', 'not a string'); } return e.v; },
    JsonElement_GetBoolean: e => e.v, JsonElement_GetDouble: e => e.v, JsonElement_TryGetDouble: e => numeric(e, () => true),
    JsonElement_TryGetInt32: e => numeric(e, v => Number.isInteger(v) && Math.abs(v) < 2147483648), JsonElement_TryGetInt64: e => numeric(e, Number.isInteger),
    JsonSerializer_Serialize: x => JSON.stringify(x), JsonSerializer_Deserialize: text => JSON.parse(text, (k, v) => k === 'Dates' && v ? make(Dictionary, [Object.keys(v).map(y => ({ Key: y, Value: v[y] }))]) : v), JsonSerializerOptions_new: () => ({ set() { /* one way only */ } })
});

// ---- regular expressions ---- (RegexOptions: IgnoreCase 1, Multiline 2, Singleline 16)
// .NET's syntax in JavaScript's: named groups become numbered (after the unnamed ones), and what Node 6 has no word for is spelled out.
const LETTER = 'A-Za-z\\u00aa\\u00b5\\u00ba\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u02c1\\u0370-\\u03ff\\u0400-\\u052f\\u1e00-\\u1fff', DIGIT = '0-9';
function translate(pattern, options) {
    let out = '', inClass = false;
    const names = [];   // per JavaScript group: its name or null; false for the look-behind's prefix
    let flags = 'g' + (options & 1 ? 'i' : '') + (options & 2 ? 'm' : '');
    for (let i = 0; i < pattern.length; i++) {
        const c = pattern[i], rest = pattern.slice(i);
        let m;
        if (c === '\\') {
            if ((m = /^\\p\{(L|N|Lu|P)\}/.exec(rest))) { out += (inClass ? '' : '[') + { L: LETTER, N: DIGIT, Lu: 'A-Z', P: '!-/:-@\\[-`{-~' }[m[1]] + (inClass ? '' : ']'); i += m[0].length - 1; continue; }
            if ((m = /^\\k<(\w+)>/.exec(rest))) { out += '\\' + (names.indexOf(m[1]) + 1); i += m[0].length - 1; continue; }
            if (/^\\[AzZG]/.test(rest)) { out += rest[1] === 'A' ? '^' : rest[1] === 'z' ? '(?![\\s\\S])' : '(?=\\n?(?![\\s\\S]))'; i++; continue; }
            out += c + pattern[++i]; continue;
        }
        if (inClass) { if (c === ']') { inClass = false; } out += c; continue; }
        if (c === '[') { inClass = true; out += c; if (pattern[i + 1] === '^') { out += '^'; i++; } if (pattern[i + 1] === ']') { out += '\\]'; i++; } continue; }
        if (c === '.' && options & 16) { out += '[\\s\\S]'; continue; }
        if (c === '$' && !(options & 2)) { out += '(?=\\n?(?![\\s\\S]))'; continue; }
        if (c === '(') {
            if ((m = /^\(\?(?:<([A-Za-z_]\w*)>|'(\w+)'|P<(\w+)>)/.exec(rest))) { names.push(m[1] || m[2] || m[3]); out += '('; i += m[0].length - 1; continue; }
            if (rest.startsWith('(?<=') && names.length === 0 && !/[^(]/.test(out)) { names.push(false); out += '('; i += 3; continue; }   // re-added by Match and Replace
            if (rest.startsWith('(?<')) { throw new Error('look-behind: ' + pattern); }
            if (rest.startsWith('(?i)')) { if (flags.indexOf('i') < 0) { flags += 'i'; } i += 3; continue; }
            if (rest.startsWith('(?>')) { out += '(?:'; i += 2; continue; }
            if (rest[1] !== '?') { names.push(null); }
        }
        out += c;
    }
    return { regex: new RegExp(out, flags), names: names };
}
const HAND = { '(?<!\\d)\\.|\\.(?!\\d)': /\.(?!\d)|\.(?=\d)/ };   // needs a look-behind that isn't at the start: see Regex_Replace
class Regex {
    constructor(pattern, options) { this.pattern = pattern; this.options = options || 0; this.made = null; }
    get js() {
        if (!this.made) {
            const t = translate(this.pattern, this.options);
            this.behind = t.names[0] === false;
            // .NET numbers the unnamed groups first.
            const unnamed = [], named = [], index = {};
            t.names.forEach((n, i) => { if (n === null) { unnamed.push([i + 1]); } else if (n) { if (index[n]) { index[n].push(i + 1); } else { named.push(index[n] = [i + 1]); } } });
            this.groups = [[0]].concat(unnamed, named); this.index = index; this.made = t.regex;
        }
        return this.made;
    }
    exec(text, from) { const js = this.js; js.lastIndex = from || 0; const m = js.exec(text); return m && new Match(this, m, text); }
    all(text) {
        const out = [];
        let m, at = 0;
        while (at <= text.length && (m = this.exec(text, at))) { out.push(m); at = m.end + (m.end === m.start ? 1 : 0); }
        return out;
    }
}
const NONE = { Success: false, Value: '', Index: 0, Length: 0, Captures: [] };
class Match {
    constructor(regex, m, text) {
        const behind = regex.behind ? m[1].length : 0;
        this.regex = regex; this.m = m; this.Success = true; this.start = m.index; this.Index = m.index + behind; this.Value = m[0].slice(behind); this.Length = this.Value.length;
        this.end = m.index + m[0].length; this.text = text;
    }
    get Groups() { return this; }
    group(places) {
        const found = places ? places.filter(i => this.m[i] !== undefined) : [];
        if (!found.length) { return NONE; }
        const value = found[0] === 0 ? this.Value : this.m[found[found.length - 1]];
        // Index is only asked of groups whose text occurs once in the match, or of the whole match.
        return { Success: true, Value: value, Length: value.length, Index: found[0] === 0 ? this.Index : this.start + this.m[0].indexOf(value), Captures: found.map(i => ({ Value: this.m[i] })) };
    }
    item(key) { return this.group(typeof key === 'number' ? this.regex.groups[key] : this.regex.index[key]); }
    result(template) {
        return template.replace(/\$(?:\{(\w+)\}|(\d+)|\$)/g, (all, name, number) => name !== undefined ? (/^\d+$/.test(name) ? this.item(Number(name)) : this.item(name)).Value : number !== undefined ? this.item(Number(number)).Value : '$');
    }
}
const FAIL = { Success: false, Value: '', Index: 0, Length: 0, item: () => NONE };
FAIL.Groups = FAIL;
const cache = new Map();
function regex(pattern, options) {
    const key = (options || 0) + pattern;
    let r = cache.get(key);
    if (!r) { cache.set(key, r = new Regex(pattern, options)); }
    return r;
}
const either = run => (a, b, c, d) => a instanceof Regex ? run(a, b, c, d) : run(regex(b, typeof c === 'number' ? c : d), a, c, d);
$B.Regex = Regex;
$B.Regex_IsMatch = either((r, text) => { const js = r.js; js.lastIndex = 0; return js.test(text); });
$B.Regex_Match = either((r, text) => r.exec(text) || FAIL);
$B.Regex_Matches = either((r, text) => r.all(text));
$B.Regex_Replace = (a, b, c, d) => {
    const r = a instanceof Regex ? a : regex(b, d), text = a instanceof Regex ? b : a, to = c;
    if (HAND[r.pattern]) { return text.replace(/\./g, (m, i) => /\d/.test(text[i - 1] || '') && /\d/.test(text[i + 1] || '') ? m : to); }
    let out = '', at = 0;
    r.all(text).forEach(m => { out += text.slice(at, m.Index) + (typeof to === 'function' ? to(m) : to.indexOf('$') < 0 ? to : m.result(to)); at = m.end; });
    return out + text.slice(at);
};
$B.Match_Result = (m, template) => m.result(template);
$B.Regex_Escape = s => s.replace(/[\\*+?|{[()^$.# ]/g, '\\$&').replace(/\t/g, '\\t').replace(/\n/g, '\\n');
$B.Regex_Unescape = s => s.replace(/\\(u[0-9a-f]{4}|x[0-9a-f]{2}|.)/gi, (m, c) => c.length > 1 ? String.fromCharCode(parseInt(c.slice(1), 16)) : { n: '\n', t: '\t', r: '\r' }[c] || c);

// ---- what has no meaning in one thread ----
Object.assign($B, {
    CancellationToken_default: null, CancellationToken_IsCancellationRequested: () => false, CancellationToken_ThrowIfCancellationRequested: () => null,
    CancellationTokenSource_CreateLinkedTokenSource: () => null, CancellationTokenSource_CancelAfter: () => null, CancellationTokenSource_Token: () => null, CancellationTokenSource_IsCancellationRequested: () => false,
    SemaphoreSlim_new: () => null, SemaphoreSlim_WaitAsync: () => null, SemaphoreSlim_Release: () => null,
    Interlocked_CompareExchange: (place, value, expected) => { const old = place.v; if (old === expected) { place.v = value; } return old; }, Volatile_Write: (place, value) => { place.v = value; }
});

// ---- XML ---- (songs: only the nodes of one <speak>, written out again the way .NET does)
class XElement { constructor(name, xml) { this.name = name; this.xml = xml; } toString() { return this.xml; } }
$B.XElement = XElement; $B.XElement_Name = e => e.name; $B.XName_LocalName = name => name;
$B.XElement_Parse = xml => {
    const nodes = [], open = [];
    let start = '', name = null;
    xml.replace(/^<speak>|<\/speak>$/g, '').replace(/<(\/?)([\w:-]+)((?:\s+[\w:-]+\s*=\s*(?:'[^']*'|"[^"]*"))*)\s*(\/?)>|[^<]+|</g, (all, close, tag, attributes, empty) => {
        const text = !tag ? all.replace(/&apos;/g, '\'').replace(/&quot;/g, '"').replace(/>/g, '&gt;')
            : close ? '</' + tag + '>' : '<' + tag + attributes.replace(/\s+([\w:-]+)\s*=\s*(?:'([^']*)'|"([^"]*)")/g, (m, k, a, b) => ' ' + k + '="' + (a === undefined ? b : a.replace(/"/g, '&quot;')) + '"') + (empty ? ' />' : '>');
        if (all === '<' || close && open.pop() !== tag) { throw $error('XmlException', xml); }
        if (tag && !close && !open.length) { name = tag; }
        start += text;
        if (tag && !close && !empty) { open.push(tag); }
        if (!open.length) { nodes.push(tag ? new XElement(name, start) : { toString: () => text }); start = ''; }
    });
    if (open.length) { throw $error('XmlException', xml); }
    return nodes;
};
$B.XContainer_Nodes = nodes => nodes;
const version = s => { const m = /^\s*(\d+)\.(\d+)(?:\.(\d+))?(?:\.(\d+))?\s*$/.exec(s || ''); return m ? (m[1] * 1e4 + +m[2]) * 1e8 + (m[3] || 0) * 1e4 + +(m[4] || 0) : undefined; };
$B.Version_TryParse = version; $B.Version_Parse = version;
/** SemiSpecificCategories.Find: the first entry (longest first) whose words are somewhere in the sentence -> [category, value] or null. */
let byWord = null;
$B.findNames = (entries, words, category) => {
    if (!byWord) {
        byWord = new Map();
        entries.forEach((e, i) => { const w = e.Words[0].toLowerCase(), list = byWord.get(w); if (list) { list.push(i); } else { byWord.set(w, [i]); } });
    }
    const said = words.map(w => w.toLowerCase());
    let best = entries.length;
    said.forEach((w, at) => (byWord.get(w) || []).forEach(i => {
        const e = entries[i];
        if (i < best && (category == null || e.Category === category) && e.Words.every((x, j) => x.toLowerCase() === said[at + j])) { best = i; }
    }));
    return best < entries.length ? [entries[best].Category, entries[best].Value] : null;
};
