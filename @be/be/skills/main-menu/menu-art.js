'use strict';
// Drawing for the menu's own screens (tips, About, edit mode). Shapes and text are painted on a 2D canvas and shown as
// sprites, like PIXI.Text does: PIXI's own rounded shapes are unreliable on Jibo, and a sprite also shows in BEacon's Screen tab.
const jibo = require('jibo');

const COLOR = { cyan: '#00D4F0', red: '#FD5148', line: '#3E3D50', grey: '#58586D', track: '#21202b' };
const SOFT = '"Proxima Nova Soft"', LIGHT = '"Proxima Nova Light"', BOLD = 'bold ';

function sprite(w, h, paint) {
    const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.ceil(w)); canvas.height = Math.max(1, Math.ceil(h));
    const ctx = canvas.getContext('2d'); ctx.lineCap = ctx.lineJoin = 'round';
    paint(ctx);
    const s = new PIXI.Sprite(PIXI.Texture.fromCanvas(canvas));
    s.repaint = again => { ctx.clearRect(0, 0, canvas.width, canvas.height); again(ctx); s.texture.update(); s.texture.baseTexture.update(); };
    return s;
}
// Destroys a container and the canvas textures inside it (shared images keep theirs).
function dispose(display) {
    if (!display || !display.transform) { return; }
    const textures = [];
    (function walk(d) { if (d.repaint) { textures.push(d.texture); } (d.children || []).forEach(walk); })(display);
    display.destroy({ children: true }); textures.forEach(t => t.destroy(true));
}
let ruler = null;
function measure(text, font) { ruler = ruler || document.createElement('canvas').getContext('2d'); ruler.font = font; return ruler.measureText(text).width; }
// The largest size up to `size` at which text fits width.
function fit(text, style, family, size, width) { const w = measure(text, style + size + 'px ' + family); return w > width ? Math.floor(size * width / w) : size; }
function label(text, style, family, size, width, color) {
    const px = fit(text, style, family, size, width), font = style + px + 'px ' + family, w = measure(text, font) + 8;
    const s = sprite(w, size * 1.3, ctx => { ctx.font = font; ctx.fillStyle = color || '#FFFFFF'; ctx.textBaseline = 'middle'; ctx.fillText(text, 4, size * 0.65); });
    s.anchor.set(0.5, 0.5); return s;
}
function rounded(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
// Line icons in a 60 px box.
const ICONS = {
    about(ctx) { ctx.beginPath(); ctx.arc(30, 30, 24, 0, 7); ctx.moveTo(30, 28); ctx.lineTo(30, 42); ctx.stroke(); ctx.beginPath(); ctx.arc(30, 18, 3.4, 0, 7); ctx.fill(); },
    edit(ctx) {
        ctx.beginPath(); ctx.moveTo(9, 51); ctx.lineTo(12.5, 38); ctx.lineTo(39.5, 11); ctx.quadraticCurveTo(43, 7.5, 46.5, 11); ctx.lineTo(49, 13.5);
        ctx.quadraticCurveTo(52.5, 17, 49, 20.5); ctx.lineTo(22, 47.5); ctx.closePath(); ctx.moveTo(34, 16.5); ctx.lineTo(43.5, 26); ctx.stroke();
    },
    remove(ctx) { ctx.beginPath(); ctx.moveTo(14, 14); ctx.lineTo(46, 46); ctx.moveTo(46, 14); ctx.lineTo(14, 46); ctx.stroke(); }
};
function icon(ctx, name, x, y, size, color) {
    ctx.save(); ctx.translate(x, y); ctx.scale(size / 60, size / 60); ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = 5; ICONS[name](ctx); ctx.restore();
}
// A real menu button (stock art, and the theme's when one is on), added to parent centred on (0, 0) of the returned container.
function button(view, parent, config, width) {
    const holder = new PIXI.Container(), b = jibo.face.views.creator.createComponentFromConfig({ type: config.type || 'SkillButton', colors: config.colors, iconSrc: config.iconSrc });
    parent.addChild(holder);
    view.addAssets(b.assetDescriptors, err => {
        if (err || !holder.transform || view.state === 'destroyed') { return; }
        b.createDisplay(holder, view.assets); b.display.interactive = false;
        b.display.x = -b.dimensions.width / 2; b.display.y = -b.dimensions.height / 2;
        holder.scale.set(width / b.dimensions.width); // a theme's buttons can be any size
    });
    return holder;
}
// Folders made on Jibo: up to four of their skills, small, where the icon would be.
function minis(view) {
    if (!view._list || view._beamMinis) { return; }
    view._beamMinis = true;
    view._list.componentList.forEach((b, i) => {
        const inside = (view._viewConfig.list[i] || {}).minis; if (!inside || !b.display) { return; }
        const box = new PIXI.Container(), w = b.dimensions.width, h = b.dimensions.height, few = inside.length < 3;
        inside.forEach((config, k) => {
            const tile = button(view, box, config, few ? 119 : 89);
            tile.x = inside.length === 1 ? 165 : k % 2 ? few ? 231 : 215 : few ? 99 : 115; tile.y = few ? 150 : k < 2 ? 103 : 196;
        });
        box.scale.set(Math.min(w / 330, h / 300)); box.x = (w - 330 * box.scale.x) / 2; box.y = (h - 300 * box.scale.y) / 2;
        b.display.addChild(box);
    });
}
function sound(id) { try { if (jibo.sound.exists(id)) { jibo.sound.play(id); } } catch (err) { /* silent */ } }

module.exports = { COLOR: COLOR, SOFT: SOFT, LIGHT: LIGHT, BOLD: BOLD, sprite: sprite, dispose: dispose, measure: measure, label: label, rounded: rounded, icon: icon, button: button, minis: minis, sound: sound };
