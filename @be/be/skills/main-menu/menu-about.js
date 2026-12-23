'use strict';
// About a skill: its icon, name, author and version. When its README came with it, a swipe up (the blue arrow) shows that
// below, a swipe down at the top goes back up. Reuses the menu's stage, so the menu is still there underneath.
const art = require('./menu-art');
const readme = require('./menu-readme');

const W = 1280, H = 720, TOP = 200, TEXT = { x: 110, w: 1040 }, CHUNK = 600;
const FONT = { body: '46px ' + art.LIGHT, bold: 'bold 46px "Proxima Nova"', heading: 'bold 56px "Proxima Nova"' };

class About {
    // config: the menu button's (icon, colours); info: menu-layout's about(); arrow: the back arrow's image.
    constructor(view, config, info, arrow) {
        this.scroll = 0; this.page = 0; this.y = 0; this.speed = 0; this.chunks = {}; this.height = 0;
        const root = this.root = new PIXI.Container(), pages = this.pages = new PIXI.Container();
        const black = new PIXI.Graphics(); black.beginFill(0).drawRect(0, 0, W, H).endFill();
        root.addChild(black, pages);
        const tile = art.button(view, pages, config, 330); tile.x = W / 2; tile.y = 220;
        const put = (s, y) => { s.x = W / 2; s.y = y; pages.addChild(s); return s; };
        put(art.label(info.name, art.BOLD, art.SOFT, 100, 1000), 468);
        const line = [info.author, info.version].filter(t => t).join('  \u2022  ');
        if (line) { put(art.label(line, '', art.LIGHT, 50, 1100), 579); }
        this.lines = this.arrange(readme.parse(info.readme, info.name), info.dir);
        if (this.lines.length) {
            put(art.sprite(80, 44, ctx => { ctx.strokeStyle = art.COLOR.cyan; ctx.lineWidth = 8; ctx.moveTo(12, 32); ctx.lineTo(40, 12); ctx.lineTo(68, 32); ctx.stroke(); }), 632).anchor.set(0.5, 0);
            this.text = new PIXI.Container(); pages.addChild(this.text);
            const head = new PIXI.Graphics(); head.beginFill(0).drawRect(0, H, W, TOP - 10).endFill(); pages.addChild(head); // text scrolls away under the title
            put(art.label(info.name, art.BOLD, art.SOFT, 100, 900), H + 117);
            const fade = art.sprite(8, 130, ctx => { const g = ctx.createLinearGradient(0, 0, 0, 130); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, '#000'); ctx.fillStyle = g; ctx.fillRect(0, 0, 8, 130); });
            fade.width = W; fade.y = H + H - 130; pages.addChild(fade);
            const bar = (h, color) => art.sprite(10, h, ctx => { ctx.fillStyle = color; art.rounded(ctx, 0, 0, 10, h, 5); ctx.fill(); });
            this.track = bar(450, art.COLOR.track); this.track.x = 1236; this.track.y = H + 215;
            this.thumb = bar(100, art.COLOR.grey); this.thumb.x = 1236;
            pages.addChild(this.track, this.thumb);
        }
        const back = PIXI.Sprite.fromImage(arrow); back.scale.set(0.45); back.x = 24; back.y = 50; root.addChild(back);
        this.place(); view.stage.addChild(root); // last: a failure above leaves the menu as it was
    }
    // README blocks as positioned pieces of text and pictures; pictures take their room once loaded.
    arrange(blocks, dir) {
        const pieces = []; let y = 0;
        blocks.forEach((b, i) => {
            if (b.type === 'image') {
                const piece = { image: new window.Image(), y: y, h: 0 }; pieces.push(piece);
                piece.image.onload = () => {
                    if (!this.root) { return; }
                    const k = Math.min(1, TEXT.w / piece.image.width, 480 / piece.image.height), h = piece.image.height * k;
                    piece.w = piece.image.width * k; piece.h = h;
                    pieces.slice(pieces.indexOf(piece) + 1).forEach(p => { p.y += h + 26; }); this.height += h + 26;
                    Object.keys(this.chunks).forEach(n => this.drop(n)); this.place();
                };
                piece.image.src = 'file://' + encodeURI(dir) + '/' + b.src; return; // links in a README are already encoded
            }
            const head = b.type === 'heading', indent = b.type === 'item' ? 62 + b.depth * 40 : 0, step = head ? 70 : 59;
            const font = bold => head ? FONT.heading : bold ? FONT.bold : FONT.body;
            if (head && i) { y += 14; }
            readme.wrap(b.runs, TEXT.w - indent, (t, bold) => art.measure(t, font(bold))).forEach((line, n) => {
                pieces.push({ y: y, h: step, x: indent, mark: n ? '' : b.mark || '', markX: indent - 62, parts: line.map(p => ({ text: p.text, x: p.x, font: font(p.bold) })) }); y += step;
            });
            y += head ? 10 : b.type === 'item' && blocks[i + 1] && blocks[i + 1].type === 'item' ? 12 : 26;
        });
        this.height = y; return pieces;
    }
    max() { return Math.max(0, this.height + 60 - (H - TOP)); }
    // Long READMEs are drawn in slices, and only the ones near the screen are kept.
    drop(n) { art.dispose(this.chunks[n]); delete this.chunks[n]; }
    slices() {
        const first = Math.floor(this.scroll / CHUNK), wanted = [first, first + 1];
        Object.keys(this.chunks).forEach(n => { if (wanted.indexOf(+n) < 0) { this.drop(n); } });
        wanted.forEach(n => {
            if (this.chunks[n] || n * CHUNK > this.height) { return; }
            const s = this.chunks[n] = art.sprite(TEXT.w + 20, CHUNK, ctx => {
                ctx.fillStyle = '#FFFFFF'; ctx.textBaseline = 'middle'; ctx.translate(0, -n * CHUNK);
                this.lines.forEach(p => {
                    if (p.y + p.h < n * CHUNK || p.y > (n + 1) * CHUNK) { return; }
                    if (p.image) { if (p.h) { ctx.drawImage(p.image, (TEXT.w - p.w) / 2, p.y, p.w, p.h); } return; }
                    if (p.mark) { ctx.font = FONT.body; ctx.fillText(p.mark, p.markX, p.y + p.h / 2); }
                    p.parts.forEach(t => { ctx.font = t.font; ctx.fillText(t.text, p.x + t.x, p.y + p.h / 2); });
                });
            });
            s.x = TEXT.x; s.y = n * CHUNK; this.text.addChild(s);
        });
    }
    place() {
        this.pages.y = this.y;
        if (!this.lines.length) { return; }
        this.slices(); this.text.y = H + TOP - this.scroll;
        const max = this.max(), room = 450 - 100;
        this.track.visible = this.thumb.visible = max > 0; this.thumb.y = H + 215 + (max ? this.scroll / max * room : 0);
    }
    down() { this.speed = 0; this.held = true; this.dragged = this.y; }
    // dy: finger movement since the last call. At the top of the text, or on the icon page, the page itself moves.
    drag(dy, dt) {
        if (!this.lines.length) { return; }
        if (this.page === 1 && this.y <= -H && (dy < 0 || this.scroll > 0)) {
            const to = Math.max(0, Math.min(this.max(), this.scroll - dy)); this.speed = (to - this.scroll) / Math.max(1, dt); this.scroll = to;
        } else { this.y = Math.max(-H, Math.min(0, this.y + dy)); }
        this.place();
    }
    // Returns 'leave' for a swipe down on the icon page.
    up(total) {
        this.held = false; const moved = this.y - this.dragged;
        if (this.page === 0 && total > 100) { return 'leave'; }
        if (Math.abs(moved) > 90) { this.page = moved < 0 ? 1 : 0; this.speed = 0; }
        return null;
    }
    update(dt) {
        if (this.held) { return; }
        const target = -H * this.page;
        if (this.y !== target) { this.y += (target - this.y) * (1 - Math.exp(-dt / 80)); if (Math.abs(target - this.y) < 1) { this.y = target; } this.place(); }
        else if (Math.abs(this.speed) > 0.02) {
            this.scroll = Math.max(0, Math.min(this.max(), this.scroll + this.speed * dt)); this.speed *= Math.exp(-dt / 250);
            if (!this.page) { this.speed = 0; } this.place();
        }
    }
    close() { const root = this.root; this.root = null; this.lines.forEach(p => { if (p.image) { p.image.onload = null; } }); art.dispose(root); }
}
module.exports = About;
