'use strict';
// A skill's README as plain blocks for the About page: headings, paragraphs, list items and packaged images.
// Links become their text; code, HTML, badges and emoji (Jibo's font has none) are left out.

function clean(text) {
    return text.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
        .replace(/`+([^`]*)`+/g, '$1')
        .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'').replace(/&amp;/g, '&').replace(/\u22ef/g, '...')
        .replace(/[\ud800-\udfff\ufe0f\u200d\u2600-\u27bf]/g, '').replace(/\s+/g, ' ').trim();
}
// "Tap **Start** now" -> [{ text: 'Tap ' }, { text: 'Start', bold: true }, { text: ' now' }]
function runs(text) {
    return clean(text).split(/(\*\*[^*]+\*\*|__[^_]+__)/).filter(t => t).map(t => {
        const bold = /^(\*\*|__)/.test(t), plain = (bold ? t.slice(2, -2) : t).replace(/\\([\\`*_{}\[\]()#+\-.!|>~])/g, '$1').replace(/(^|[\s(])[*_]([^*_\s][^*_]*)[*_](?=$|[\s).,:;!?])/g, '$1$2');
        return bold ? { text: plain, bold: true } : { text: plain };
    });
}
// name: a first heading that only repeats the page's title is dropped.
function parse(readme, name) {
    const blocks = []; let para = null, fence = null;
    const add = (type, text, extra) => { const r = runs(text); if (r.length) { blocks.push(Object.assign({ type: type, runs: r }, extra)); } };
    const flush = () => { if (para) { const p = para; para = null; add(p.type, p.text, p.extra); } };
    String(readme || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|pre|details|table)\b[\s\S]*?<\/\1>/gi, '').split(/\r?\n/).forEach(line => {
        const mark = line.match(/^\s*(```+|~~~+)/);
        if (fence) { if (mark && mark[1][0] === fence) { fence = null; } return; }
        if (mark) { flush(); fence = mark[1][0]; return; }
        const image = /!\[[^\]]*\]\(\s*<?([^)\s>]+)[^)]*\)/g; let m;
        while ((m = image.exec(line))) {
            const src = m[1].replace(/^(\.\/)+/, '');
            if (!/^([a-z]+:|\/)|%2e/i.test(src) && src.split('/').indexOf('..') < 0 && /\.(png|jpe?g|gif)$/i.test(src)) { flush(); blocks.push({ type: 'image', src: src }); }
        }
        const heading = line.match(/^\s*(#{1,6})\s+(.*?)\s*#*\s*$/), item = line.match(/^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/);
        if (heading) { flush(); add('heading', heading[2], { level: heading[1].length }); }
        else if (/^\s*([-*_=]\s*){3,}$/.test(line) || /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) || /^\s*\[[^\]]+\]:\s/.test(line) || !line.trim()) { flush(); }
        else if (/^\s*\|.*\|\s*$/.test(line)) { flush(); add('paragraph', line.trim().slice(1, -1).split('|').map(c => c.trim()).filter(c => c).join(' \u2022 ')); }
        else if (item) { flush(); para = { type: 'item', text: item[3], extra: { mark: item[2] ? item[2] + '.' : '\u2022', depth: Math.min(2, Math.floor(item[1].length / 2)) } }; }
        else if (para) { para.text += ' ' + line.trim().replace(/^>\s?/, ''); }
        else { para = { type: 'paragraph', text: line.trim().replace(/^>\s?/, '') }; }
    });
    flush();
    const first = blocks[0], same = t => t.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (first && first.type === 'heading' && first.level === 1 && same(first.runs.map(r => r.text).join('')).indexOf(same(name || '')) === 0) { blocks.shift(); }
    return blocks;
}
// Breaks one block's runs into lines of [{ text, bold, x }]; measure(text, bold) is the drawn width.
function wrap(textRuns, width, measure) {
    const lines = []; let line = [], x = 0;
    textRuns.forEach(run => run.text.split(/(\s+)/).filter(w => w).forEach(word => {
        const space = /^\s/.test(word), w = measure(word, run.bold);
        if (!space && x + w > width && line.length) { lines.push(line); line = []; x = 0; }
        if (space && !line.length) { return; }
        const last = line[line.length - 1];
        if (last && !!last.bold === !!run.bold) { last.text += word; } else { line.push({ text: word, bold: !!run.bold, x: x }); }
        x += w;
    }));
    if (line.length) { lines.push(line); }
    return lines;
}
module.exports = { parse: parse, wrap: wrap };
