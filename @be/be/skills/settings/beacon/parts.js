'use strict';
// The pieces BEacon's screens on Jibo are made of: cards, split screens, buttons, the number pad and the spinning wheels.
const ui = require('./ui');
const art = require('../../main-menu/menu-art');
const readme = require('../../main-menu/menu-readme');
const qr = require('./qr');

const DARK = 'rgba(0,0,0,0.3)', INK = '#17161F';
// Each section's colour: the card, and the darker page behind it.
const COLORS = {
    store: ['#0E97B2', '#07515F'], people: ['#C47A0E', '#5E3704'], reports: ['#46912A', '#1F4A10'], jibo: ['#C93A3A', '#5C1414'],
    music: ['#7A4BD0', '#36197A'], chat: ['#C9427F', '#5E1537'], connect: ['#2F6FC4', '#123463'], privacy: ['#5B5B72', '#26252F'],
    cloud: ['#1193D2', '#07517C'], local: ['#D9713C', '#7A3034']
};
const shade = c => ui.mix(c[0], c[1], 0.66);
const BACK = '/api/menu/icon?name=' + encodeURIComponent('resources/icons/back.png');

function back(go) { return { x: 0, y: 0, w: 170, h: 150, front: true, images: [BACK], tap: go, paint: (ctx, w, h, im) => { if (im[BACK]) { ctx.drawImage(im[BACK], 20, 14, 126, 126); } } }; }
function title(value, x, width) { return { x: x, y: 30, w: width, h: 100, paint: ctx => ui.text(ctx, value, 0, 8, { size: 72, width: width - 4 }) }; }
// o: { x, y, w, h, look: 'dark' or nothing for white, size, icon, tap, dim }
function button(label, o) {
    return { x: o.x, y: o.y, w: o.w, h: o.h || 122, tap: o.dim ? null : o.tap, dim: o.dim, paint: (ctx, w, h) => {
        ctx.fillStyle = o.look === 'dark' ? DARK : '#FFFFFF'; art.rounded(ctx, 0, 0, w, h, 40); ctx.fill();
        ui.text(ctx, label, w / 2, h / 2 - (o.size || 48) * 0.6, { size: o.size || 48, width: w - 40, center: true, color: o.look === 'dark' ? '#FFFFFF' : INK });
    } };
}
function buttons(list, x, y, room) {
    let at = x; const widths = list.map(b => Math.max(170, art.measure(b.label, 'bold 48px ' + ui.FONT) + 80)), total = widths.reduce((a, b) => a + b, 0) + 20 * (list.length - 1);
    const k = Math.min(1, room / total);
    return list.map((b, i) => { const n = button(b.label, { x: at, y: y, w: Math.floor(widths[i] * k), tap: b.tap, look: b.dark ? 'dark' : null, dim: b.dim }); at += n.w + 20 * k; return n; });
}
const initial = name => (String(name || '?').trim().charAt(0) || '?').toUpperCase();
const FACES = [['#4BA3F5', '#1E4FA8'], ['#FFB93B', '#B06A12'], ['#A97BFF', '#4E2A9C'], ['#7FD93A', '#2A7922'], ['#FF6FA8', '#B0306A']];
// A person: their photo, or their first letter on a colour of their own.
function face(ctx, person, x, y, size, images) {
    ctx.save(); ctx.translate(x, y);
    if (person.photoUrl && images[person.photoUrl]) { ui.picture(ctx, images[person.photoUrl], 0, 0, size, size, size / 2); } else {
        const c = FACES[String(person.id).split('').reduce((a, l) => a + l.charCodeAt(0), 0) % FACES.length];
        ui.fill(ctx, size, size, size / 2, c[0], c[1]); ui.text(ctx, initial(person.firstName || person.writtenName), size / 2, size * 0.2, { size: size * 0.52, width: size, center: true });
    }
    ctx.restore();
}
function head(name, go, width) { return [back(go), title(name, 160, width || 1060)]; }

// A row of big cards. card: { icon, label, value, on (lit when true), person, big (large text as the art), w, tap, dim, warn, bin }
function cards(section, name, go, list, o) {
    o = o || {}; const c = o.colors || COLORS[section], nodes = head(name, go, o.right ? 820 : 1060); let x = 52;
    list.filter(k => k).forEach(card => {
        const w = card.w || 370, h = o.height || 500, lit = card.on === true, ink = card.warn ? '#8F1717' : lit ? c[1] : '#FFFFFF';
        nodes.push({ strip: true, x: x, y: 160, w: w, h: h, tap: card.tap, dim: card.dim, images: [card.person && card.person.photoUrl, card.image], paint: (ctx, cw, ch, im) => {
            if (card.warn || lit) { ui.fill(ctx, cw, ch, 48, card.warn ? '#FFD9D6' : '#FFFFFF'); } else { ui.fill(ctx, cw, ch, 48, c[0], shade(c)); }
            let used = 0;
            if (card.value !== undefined && card.value !== '') { ctx.globalAlpha *= 0.92; used = ui.text(ctx, card.value, 36, ch - 36, { size: 44, width: cw - 66, bold: false, color: ink, lines: 2, bottom: true }) + 8; ctx.globalAlpha = card.dim ? 0.45 : 1; }
            if (card.text) { ui.text(ctx, card.text, 36, 42, { size: 56, width: cw - 66, lines: 6, color: ink }); } else { ui.text(ctx, card.label, 36, ch - 36 - used, { size: 50, width: cw - 66, lines: 2, color: ink, bottom: true }); }
            if (card.person) { face(ctx, card.person, 38, 42, 200, im); } else if (card.image) { ui.picture(ctx, im[card.image], 38, 42, 200, 200, 40, true); }
            else if (card.big) { ui.text(ctx, card.big, 36, 34, { size: 160, width: cw - 66, color: ink }); } else if (card.icon) { ui.icon(ctx, card.icon, 32, 38, 128, ink); }
            if (card.bin) { ui.icon(ctx, 'delete', cw - 112, ch - 112, 80, '#FFFFFF'); }
        } });
        x += w + 28;
    });
    if (o.right) { nodes.push(Object.assign({ x: 1000, y: 0, w: 280, h: 150 }, o.right)); }
    return { color: c[1], nodes: nodes.concat(o.nodes || []), back: go, scroll: { axis: 'x', size: x - 28 + 52, room: ui.W, step: 398 } };
}
// Coloured side with one picture; the other side says it. side: { icon, image, label, sub, dots, qr, person, contain }
function split(section, side, go, nodes, o) {
    const c = (o && o.colors) || COLORS[section], matrix = side.qr ? qr.matrix(side.qr) : null;
    const left = { x: 0, y: 0, w: 540, h: 720, images: [side.image, side.person && side.person.photoUrl], paint: (ctx, w, h, im) => {
        ui.fill(ctx, w, h, 0, c[0]);
        if (matrix) {
            ctx.fillStyle = '#FFFFFF'; art.rounded(ctx, 50, 150, 440, 440, 34); ctx.fill(); ctx.fillStyle = '#000000';
            const cell = Math.floor(384 / matrix.length), at = (440 - cell * matrix.length) / 2; // whole pixels, so phones read it easily
            matrix.forEach((row, y) => row.forEach((dark, x) => { if (dark) { ctx.fillRect(50 + at + x * cell, 150 + at + y * cell, cell, cell); } })); return;
        }
        if (side.image) { ui.picture(ctx, im[side.image], 40, 190, 460, 340, 40, side.contain); return; }
        const words = side.label ? 1 : 0, size = words ? 170 : 300, top = words ? 170 : 210;
        if (side.person) { face(ctx, side.person, (w - size) / 2, top, size, im); } else { ui.icon(ctx, side.icon, (w - size) / 2, top, size, '#FFFFFF'); }
        if (words) { const y = top + size + 20, used = ui.text(ctx, side.label, w / 2, y, { size: 66, width: 480, center: true, lines: 2 }); if (side.sub) { ui.text(ctx, side.sub, w / 2, y + used + 14, { size: 46, width: 480, center: true, bold: false, lines: 2 }); } }
    } };
    const all = [left]; let dots = null;
    if (side.dots) { dots = { x: 60, y: 520, w: 420, h: 70, paint: ctx => { for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.arc(40 + i * 68, 35, 20, 0, 7); ctx.lineWidth = 5; ctx.strokeStyle = ctx.fillStyle = '#FFFFFF'; if (i < side.dots()) { ctx.fill(); } ctx.stroke(); } } }; all.push(dots); }
    return { color: c[1], nodes: all.concat(back(go), nodes), back: go, dots: dots };
}
// A question or an explanation beside its picture, with buttons under it.
function ask(section, side, go, heading, detail, list, o) {
    const width = 640, size = 64, lines = Math.min(3, ui.wrap(heading, 'bold ' + size + 'px ' + ui.FONT, width).length), body = detail ? Math.min(6, ui.wrap(detail, '44px ' + ui.PLAIN, width).length) : 0;
    const tall = lines * 72 + (body ? 22 + body * 52 : 0), high = tall + (list.length ? 40 + 122 : 0), y = Math.max(40, (720 - high) / 2);
    return split(section, side, go, [{ x: 584, y: y, w: width + 10, h: tall + 10, paint: ctx => {
        const used = ui.text(ctx, heading, 0, 0, { size: size, width: width, lines: 3 }); if (detail) { ui.text(ctx, detail, 0, used + 22, { size: 44, width: width, bold: false, lines: 6, leading: 1.18 }); }
    } }].concat(buttons(list, 584, y + tall + 40, 650)), o);
}
const link = (section, url, go, heading, detail, list) => ask(section, { qr: url }, go, heading, detail, list || []);
// The number pad fills the right side. press('0'..'9' or 'back').
function pad(press, dim) {
    return ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back'].map((k, i) => k && {
        x: 582 + i % 3 * 218, y: 26 + Math.floor(i / 3) * 170, w: 204, h: 156, dim: dim, tap: dim ? null : () => press(k),
        paint: (ctx, w, h) => { ctx.fillStyle = 'rgba(255,255,255,0.13)'; art.rounded(ctx, 0, 0, w, h, 30); ctx.fill(); if (k === 'back') { ui.icon(ctx, 'backspace', w / 2 - 36, h / 2 - 36, 72, '#FFFFFF'); } else { ui.text(ctx, k, w / 2, h / 2 - 46, { size: 78, width: w, center: true }); } }
    }).filter(k => k);
}
// Spinning wheels. columns: [{ values, at, w }]; `at` changes as they turn, changed() runs when one settles.
function wheels(columns, x, y, color, changed) {
    return columns.map(col => {
        let off = 0; const n = { x: x, y: y, w: col.w, h: 330, paint: (ctx, w, h) => {
            ctx.fillStyle = color; art.rounded(ctx, 0, h / 2 - 58, w, 116, 36); ctx.fill();
            for (let d = -2; d <= 2; d++) { const v = col.values[col.at + d], y0 = h / 2 + d * 104 + off, far = Math.min(1, Math.abs(y0 - h / 2) / 104); if (v !== undefined) { ctx.globalAlpha = 1 - 0.6 * far; ui.text(ctx, v, w / 2, y0 - 42, { size: 74, width: w - 30, center: true }); } } ctx.globalAlpha = 1;
        }, drag: (dx, dy) => {
            off += dy; while (off > 52 && col.at > 0) { off -= 104; col.at--; } while (off < -52 && col.at < col.values.length - 1) { off += 104; col.at++; }
            off = Math.max(-60, Math.min(60, off)); n.repaint();
        }, drop: () => { off = 0; n.repaint(); if (changed) { changed(); } } };
        n.set = i => { col.at = i; n.repaint(); };
        // A tap above or below moves it by one.
        n.tap = (tx, ty) => { const to = col.at + (ty < 110 ? -1 : ty > 220 ? 1 : 0); if (to !== col.at && col.values[to] !== undefined) { n.set(to); if (changed) { changed(); } } };
        x += col.w + 24; return n;
    });
}
// A README on the skill's own colour: scrolls up and down under its title.
function page(colors, name, source, go) {
    const face2 = bold => bold ? 'bold 48px ' + ui.FONT : '48px ' + ui.PLAIN, nodes = []; let y = 170;
    readme.parse(source, name).filter(b => b.runs).forEach(b => {
        const heading = b.type === 'heading', indent = b.type === 'item' ? 56 : 0, lines = readme.wrap(b.runs, 1120 - indent, (t, bold) => art.measure(t, face2(bold || heading)));
        // Long paragraphs are cut into pieces, so only the lines near the screen are drawn.
        for (let i = 0; i < lines.length; i += 8) {
            const part = lines.slice(i, i + 8), first = !i; nodes.push({ strip: true, x: 70, y: y, w: 1150, h: part.length * 60, paint: ctx => {
                ctx.fillStyle = '#FFFFFF'; ctx.textBaseline = 'middle';
                if (first && b.mark) { ctx.font = face2(); ctx.fillText(b.mark, 4, 30); }
                part.forEach((line, k) => line.forEach(p => { ctx.font = face2(p.bold || heading); ctx.fillText(p.text, indent + p.x, 30 + k * 60); }));
            } }); y += part.length * 60;
        }
        y += heading ? 8 : 24;
    });
    const cover = { x: 0, y: 0, w: 1280, h: 150, front: true, paint: (ctx, w, h) => { ctx.fillStyle = colors[1]; ctx.fillRect(0, 0, w, h); } };
    return { color: colors[1], nodes: nodes.concat(cover, head(name, go).map(n => Object.assign(n, { front: true }))), back: go, scroll: { axis: 'y', size: y + 40, room: ui.H } };
}
module.exports = { BACK: BACK, COLORS: COLORS, shade: shade, back: back, title: title, button: button, buttons: buttons, face: face, head: head, cards: cards, split: split, ask: ask, link: link, pad: pad, wheels: wheels, page: page };
