'use strict';
// QR codes for BEacon's pages, made on Jibo because the address is his own.
// shortcut: byte mode, error correction L, versions 1-5 (106 characters); longer text needs interleaved blocks.
const VERSIONS = [null, [19, 7], [34, 10], [55, 15], [80, 20], [108, 26]]; // data and error correction codewords
const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) { x ^= 0x11d; } }
const mul = (a, b) => a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0;

function correction(data, count) {
    let gen = [1];
    for (let i = 0; i < count; i++) { const next = gen.concat(0); gen.forEach((g, k) => { next[k + 1] ^= mul(g, EXP[i]); }); gen = next; }
    const rest = data.concat(gen.slice(1).map(() => 0));
    data.forEach((_, i) => { const lead = rest[i]; gen.forEach((g, k) => { rest[i + k] ^= mul(g, lead); }); });
    return rest.slice(data.length);
}

/** Rows of true (dark) and false for text, without the quiet border. */
function matrix(text) {
    const bytes = Array.from(Buffer.from(String(text), 'utf8')), version = VERSIONS.findIndex(v => v && v[0] >= bytes.length + 2);
    if (version < 0) { throw new Error('Too long for a QR code'); }
    const size = 17 + version * 4, spec = VERSIONS[version], bits = [];
    const push = (value, n) => { for (let i = n - 1; i >= 0; i--) { bits.push(value >> i & 1); } };
    push(4, 4); push(bytes.length, 8); bytes.forEach(b => push(b, 8)); push(0, Math.min(4, spec[0] * 8 - bits.length));
    while (bits.length % 8) { bits.push(0); }
    const data = []; for (let i = 0; i < bits.length; i += 8) { data.push(parseInt(bits.slice(i, i + 8).join(''), 2)); }
    for (let pad = 0xec; data.length < spec[0]; pad ^= 0xec ^ 0x11) { data.push(pad); }
    const stream = []; data.concat(correction(data, spec[1])).forEach(b => { for (let i = 7; i >= 0; i--) { stream.push(b >> i & 1); } });

    const grid = []; for (let y = 0; y < size; y++) { grid.push(new Array(size).fill(null)); }
    const put = (x, y, dark) => { if (x >= 0 && y >= 0 && x < size && y < size) { grid[y][x] = !!dark; } };
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(c => {
        for (let dy = -4; dy <= 4; dy++) { for (let dx = -4; dx <= 4; dx++) { const r = Math.max(Math.abs(dx), Math.abs(dy)); put(c[0] + dx, c[1] + dy, r !== 2 && r !== 4); } }
    });
    if (version > 1) { for (let dy = -2; dy <= 2; dy++) { for (let dx = -2; dx <= 2; dx++) { put(size - 7 + dx, size - 7 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); } } }
    for (let i = 8; i < size - 8; i++) { put(i, 6, i % 2 === 0); put(6, i, i % 2 === 0); }
    // Format: level L (01), mask 0, with its BCH code; the dark module sits above the lower copy.
    let format = 1 << 3, rem = format; for (let i = 0; i < 10; i++) { rem = rem << 1 ^ (rem >> 9) * 0x537; } format = (format << 10 | rem) ^ 0x5412;
    const bit = i => format >> i & 1;
    for (let i = 0; i < 6; i++) { put(8, i, bit(i)); put(5 - i, 8, bit(i + 9)); }
    put(8, 7, bit(6)); put(8, 8, bit(7)); put(7, 8, bit(8));
    for (let i = 0; i < 8; i++) { put(size - 1 - i, 8, bit(i)); }
    for (let i = 8; i < 15; i++) { put(8, size - 15 + i, bit(i)); }
    put(8, size - 8, 1);
    let n = 0;
    for (let right = size - 1; right > 0; right -= 2) {
        if (right === 6) { right = 5; }
        for (let k = 0; k < size; k++) {
            const y = (right + 1 & 2) === 0 ? size - 1 - k : k;
            [right, right - 1].forEach(x => { if (grid[y][x] === null) { grid[y][x] = !!((stream[n++] || 0) ^ (x + y) % 2 === 0); } });
        }
    }
    return grid;
}
module.exports = { matrix: matrix };
