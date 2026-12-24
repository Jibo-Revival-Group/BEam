'use strict';
// Draws BEacon's big-card screens on Jibo and owns their touches. A screen is a list of nodes: boxes that paint themselves on
// a 2D canvas (shown as sprites, see main-menu/menu-art) and may be tapped or dragged. Nodes marked `strip` scroll together.
// Only BEacon looks like this; Jibo's other screens keep their original design.
const jibo = require('jibo');
const art = require('../../main-menu/menu-art');
const touch = require('../../main-menu/menu-touch');
const ICONS = require('./icons.json'); // Material Symbols (Apache 2.0), 24 px paths

const W = 1280, H = 720, SLOP = touch.SLOP, IDLE = 3 * 60000;
const FONT = '"Proxima Nova"', PLAIN = '"BEacon Regular", ' + FONT; // Jibo only has the bold; the regular is the web page's
// Resolves either way: without the font, plain text is bold.
const fonts = () => { const f = new window.FontFace('BEacon Regular', 'url("file://' + encodeURI(require('path').join(__dirname, '../../../beacon/public/fonts/ProximaNova-Regular.ttf')) + '")'); return f.load().then(() => { document.fonts.add(f); }).catch(() => {}); };

function mix(a, b, k) { // k of a, the rest of b
    const at = (c, i) => parseInt(c.slice(i, i + 2), 16);
    return '#' + [1, 3, 5].map(i => ('0' + Math.round(at(a, i) * k + at(b, i) * (1 - k)).toString(16)).slice(-2)).join('');
}
function fill(ctx, w, h, r, a, b) {
    const g = ctx.createLinearGradient(0, 0, w * 0.35, h); g.addColorStop(0, a); g.addColorStop(1, b || a);
    ctx.fillStyle = g; if (r) { art.rounded(ctx, 0, 0, w, h, r); ctx.fill(); } else { ctx.fillRect(0, 0, w, h); }
}
function icon(ctx, name, x, y, size, color) {
    if (name === 'jibo') {
        const c = x + size / 2, d = y + size / 2; ctx.fillStyle = color; ctx.beginPath(); ctx.arc(c, d, size * 0.38, 0, Math.PI * 2); ctx.moveTo(c + size * 0.15, d); ctx.arc(c, d, size * 0.15, 0, Math.PI * 2); ctx.fill('evenodd'); return;
    }
    ctx.save(); ctx.translate(x, y); ctx.scale(size / 24, size / 24); ctx.fillStyle = color; ctx.fill(new window.Path2D(ICONS[name])); ctx.restore();
}
function wrap(value, font, width) {
    const lines = []; let line = '';
    String(value).split(/\s+/).forEach(word => {
        const next = line ? line + ' ' + word : word;
        if (line && art.measure(next, font) > width) { lines.push(line); line = word; } else { line = next; }
    });
    return line ? lines.concat(line) : lines;
}
// Text from its top left (or centred on x), wrapped to o.lines lines, then shrunk to fit; the last resort is an ellipsis. Returns its height.
function text(ctx, value, x, y, o) {
    const max = o.lines || 1, face = size => o.bold === false ? size + 'px ' + PLAIN : 'bold ' + size + 'px ' + FONT;
    let size = o.size, lines = wrap(value, face(size), o.width);
    const wide = () => lines.length > max || lines.some(l => art.measure(l, face(size)) > o.width);
    while (wide() && size > o.size * 0.62) { size -= 2; lines = wrap(value, face(size), o.width); }
    if (wide()) {
        lines = lines.slice(0, max).map((l, i, all) => {
            if (i === all.length - 1 && l) { l += '\u2026'; }
            while (l.length > 2 && art.measure(l, face(size)) > o.width) { l = l.slice(0, -2).replace(/\s$/, '') + '\u2026'; }
            return l;
        });
    }
    const step = Math.round(size * (o.leading || 1.12)), top = o.bottom ? y - step * lines.length : y;
    ctx.font = face(size); ctx.fillStyle = o.color || '#FFFFFF'; ctx.textBaseline = 'middle'; ctx.textAlign = o.center ? 'center' : 'left';
    lines.forEach((l, i) => ctx.fillText(l, x, top + step * (i + 0.5)));
    return step * lines.length;
}
// An image covering (or, with contain, inside) a rounded box.
function picture(ctx, image, x, y, w, h, r, contain) {
    if (!image) { return; }
    const k = (contain ? Math.min : Math.max)(w / image.width, h / image.height), iw = image.width * k, ih = image.height * k;
    ctx.save(); art.rounded(ctx, x, y, w, h, r || 0.1); ctx.clip(); ctx.drawImage(image, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih); ctx.restore();
}

class UI {
    // images: path -> Promise of an Image. leave(): BEacon is done (swipe down on the first screen, or nobody touched it).
    constructor(view, images, leave) {
        this.view = view; this.images = images; this.leave = leave; this.last = this.then = Date.now(); this.old = [];
        const on = name => (x, y) => { this.last = Date.now(); if (this.screen && !this.held && jibo.face.views.currentView === this.view) { this[name](x, y); } };
        this.unlisten = touch.listen(on('down'), on('move'), on('up'));
        this.tick = () => {
            const now = Date.now(), dt = Math.min(100, now - this.then); this.then = now;
            if (now - this.last > IDLE) { this.last = now; leave(); return; }
            if (!this.closed && !this.held && this.view.stage) { this.update(dt); }
        };
        PIXI.ticker.shared.add(this.tick);
    }
    close() { this.closed = true; this.unlisten(); PIXI.ticker.shared.remove(this.tick); clearTimeout(this.toastTimer); if (this.held && this.screen) { art.dispose(this.screen.root); } }

    // how: 'in' slides from the right, 'back' from the left, anything else replaces it in place (keeping the scroll).
    show(screen, how) {
        if (this.closed || !this.view.stage) { return; }
        const before = this.screen, root = new PIXI.Container(), back = art.sprite(8, 8, ctx => { ctx.fillStyle = screen.color; ctx.fillRect(0, 0, 8, 8); });
        back.width = W; back.height = H; root.addChild(back);
        screen.root = root; screen.strip = new PIXI.Container();
        screen.nodes.forEach(n => { if (!n.strip) { this.draw(screen, n); } });
        root.addChild(screen.strip);
        screen.nodes.forEach(n => { if (n.strip) { if (n.front) { this.draw(screen, n); } } else if (n.front) { root.addChild(n.sprite); } });
        const max = screen.scroll ? Math.max(0, screen.scroll.size - screen.scroll.room) : 0;
        screen.max = max; screen.at = screen.to = Math.max(0, Math.min(max, how ? screen.start || 0 : before ? before.at : 0)); screen.speed = 0;
        this.press = null; this.screen = screen; this.view.stage.addChild(root); if (this.toastSprite) { this.view.stage.addChild(this.toastSprite); }
        if (before) { before.gone = true; }
        if (how && before) { screen.shift = how === 'back' ? -160 : 160; root.alpha = 0; this.old.push(before.root); } else if (before) { art.dispose(before.root); }
        this.scrolled(screen);
    }
    // Jibo closes a view when another one (the keyboard) covers it and makes a new one afterwards: the drawing is lifted off
    // in between, so it isn't destroyed with the old one.
    hold() { this.toast(); this.held = true; this.press = null; const root = this.screen.root; if (root.parent) { root.parent.removeChild(root); } }
    resume(view) { this.held = false; this.last = Date.now(); this.view = view; view.stage.addChild(this.screen.root); }

    draw(screen, n) {
        const loaded = {}, paint = ctx => { ctx.lineCap = ctx.lineJoin = 'round'; if (n.dim) { ctx.globalAlpha = 0.45; } n.paint(ctx, n.w, n.h, loaded); ctx.globalAlpha = 1; };
        const s = n.sprite = art.sprite(n.w, n.h, paint); s.pivot.set(n.w / 2, n.h / 2); s.x = n.x + n.w / 2; s.y = n.y + n.h / 2;
        (n.strip ? screen.strip : screen.root).addChild(s);
        n.repaint = () => { if (n.sprite && n.sprite.transform && !screen.gone) { n.sprite.repaint(paint); } };
        (n.images || []).filter(p => p).forEach(path => this.images(path).then(image => { loaded[path] = image; n.repaint(); }, () => {}));
    }
    scrolled(screen) {
        const s = screen.scroll; if (!s) { return; }
        const vertical = s.axis === 'y'; screen.strip[s.axis] = -screen.at;
        // Only what is on screen or next to it is kept drawn.
        screen.nodes.forEach(n => {
            if (!n.strip) { return; }
            const from = (vertical ? n.y : n.x) - screen.at, size = vertical ? n.h : n.w, near = from < (vertical ? H : W) + 400 && from + size > -400;
            if (near && !(n.sprite && n.sprite.transform)) { this.draw(screen, n); } else if (!near && n.sprite && n.sprite.transform) { art.dispose(n.sprite); n.sprite = null; }
        });
    }
    hit(x, y) {
        const s = this.screen, dx = s.scroll && s.scroll.axis === 'x' ? s.at : 0, dy = s.scroll && s.scroll.axis === 'y' ? s.at : 0;
        return s.nodes.filter(n => (n.tap || n.drag) && x >= n.x - (n.strip ? dx : 0) && x < n.x - (n.strip ? dx : 0) + n.w && y >= n.y - (n.strip ? dy : 0) && y < n.y - (n.strip ? dy : 0) + n.h).pop();
    }
    down(x, y) {
        const node = this.hit(x, y), s = this.screen; s.speed = 0; s.to = s.at;
        this.press = { x: x, y: y, lastX: x, lastY: y, time: Date.now(), at: s.at, node: node, shrink: node && node.tap };
    }
    move(x, y) {
        const p = this.press, s = this.screen; if (!p) { return; }
        const now = Date.now(), dx = x - p.x, dy = y - p.y;
        if (p.node && p.node.drag) { p.node.drag(x - p.lastX, y - p.lastY); p.moved = p.moved || Math.max(Math.abs(dx), Math.abs(dy)) > SLOP; p.lastX = x; p.lastY = y; return; }
        if (!p.moved && Math.max(Math.abs(dx), Math.abs(dy)) > SLOP) { p.moved = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'; p.shrink = null; }
        if (p.moved && s.scroll && p.moved === s.scroll.axis) {
            const d = p.moved === 'x' ? p.lastX - x : p.lastY - y, before = s.at;
            s.at = Math.max(-80, Math.min(s.max + 80, s.at + d)); s.to = s.at; s.speed = s.speed * 0.4 + 0.6 * (s.at - before) / Math.max(1, now - p.time); this.scrolled(s);
        }
        p.lastX = x; p.lastY = y; p.time = now;
    }
    up(x, y) {
        const p = this.press, s = this.screen; this.press = null; if (!p) { return; }
        if (p.node && p.node.drop && p.moved) { p.node.drop(); return; }
        const dy = y - p.y;
        if (p.moved === 'y' && Math.abs(dy) > 100) {
            if (dy < 0 && s.swipeUp) { s.swipeUp(); return; }
            if (dy > 0 && !(s.scroll && s.scroll.axis === 'y' && p.at > 0)) { s.back(); return; }
        }
        if (p.moved && s.scroll && p.moved === s.scroll.axis) {
            if (Date.now() - p.time > 90) { s.speed = 0; }
            const free = s.at + s.speed * 260, step = s.scroll.step; // where a flick would coast to
            s.to = Math.max(0, Math.min(s.max, step ? Math.round(free / step) * step : free)); s.speed = 0; return;
        }
        if (!p.moved && p.node && p.node.tap) { art.sound('skill_button'); p.node.tap(x - p.node.x + (p.node.strip && s.scroll.axis === 'x' ? s.at : 0), y - p.node.y); }
    }
    update(dt) {
        const s = this.screen; if (!s || !s.root.transform) { return; }
        const ease = 1 - Math.exp(-dt / 70);
        if (s.shift) { s.shift = Math.abs(s.shift) < 1 ? 0 : s.shift * (1 - ease); s.root.x = s.shift; s.root.alpha = 1 - Math.abs(s.shift) / 160; }
        if (!s.shift && this.old.length) { this.old.splice(0).forEach(art.dispose); }
        if (!(this.press && this.press.moved) && Math.abs(s.to - s.at) > 0.5) { s.at += (s.to - s.at) * ease; this.scrolled(s); }
        const shrink = this.press && this.press.shrink ? this.press.node : null;
        s.nodes.forEach(n => {
            if (!n.tap || !n.sprite || !n.sprite.transform) { return; }
            const want = n === shrink ? 0.95 : 1, is = n.sprite.scale.x; if (is !== want) { n.sprite.scale.set(Math.abs(want - is) < 0.002 ? want : is + (want - is) * Math.min(1, ease * 1.6)); }
        });
        if (s.tick) { s.tick(dt); }
    }
    // A short message near the bottom: errors in plain words, or "One moment" while something slow loads.
    toast(message, ms) {
        clearTimeout(this.toastTimer); if (this.toastSprite) { art.dispose(this.toastSprite); this.toastSprite = null; }
        if (!message || this.closed || !this.view.stage) { return; }
        const font = 'bold 42px ' + FONT, lines = wrap(message, font, 980).slice(0, 3), w = Math.max.apply(null, lines.map(l => art.measure(l, font))) + 100, h = lines.length * 50 + 44;
        const s = this.toastSprite = art.sprite(w, h, ctx => { fill(ctx, w, h, 44, '#FFFFFF'); ctx.font = font; ctx.fillStyle = '#17161F'; ctx.textBaseline = 'middle'; lines.forEach((l, i) => ctx.fillText(l, 50, 47 + i * 50)); });
        s.x = (W - w) / 2; s.y = H - h - 26; this.view.stage.addChild(s);
        this.toastTimer = setTimeout(() => this.toast(), ms || 1800 + message.length * 55);
    }
}
module.exports = { UI: UI, W: W, H: H, mix: mix, fill: fill, icon: icon, text: text, wrap: wrap, picture: picture, FONT: FONT, PLAIN: PLAIN, fonts: fonts };
