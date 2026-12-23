'use strict';
// Edit mode: tiles jiggle and can be dragged into a new order, onto each other for folders, and out of a folder onto the
// back arrow. Every change is saved as it happens (menu-layout checks it, including the Fun stuff lock).
const jibo = require('jibo');
const art = require('./menu-art');
const touch = require('./menu-touch');
const menu = require('../../beacon/lib/menu-layout');

const LIFT = 180, FOLDER_HOLD = 3000, EDGE = 90, EDGE_FIRST = 700, EDGE_NEXT = 1100, SECOND = 200;
const RING = 208, NAME = { x: 640, y: 119, h: 138, max: 700 };
const node = id => id.replace('__folder:', '');
const isFolder = tile => tile.id.indexOf('__folder:') === 0;

class Edit {
    constructor(session) { this.session = session; this.skill = session.skill; this.adopt(jibo.face.views.currentView); }
    get folder() { const stack = this.skill._beamMenuStack || []; return stack[stack.length - 1] || null; }

    // Takes over an open menu: its own tiles are moved directly, so stock and themed menus both work.
    adopt(view) {
        const list = view._list, size = list.elementDimensions, theme = list._beamThemeScroll;
        view.lockInput(true); list._currentMovement = 0; if (theme) { theme.velocity = 0; theme.target = null; theme.dragging = false; }
        this.view = this.session.view = view;
        this.locked = this.folder === menu.FUN; this.held = this.press = this.ring = null;
        this.w = size.width; this.h = size.height; this.start = list.listStartPosition.x; this.y = list.listStartPosition.y; this.gap = list.elementSpacing; this.per = list.elementsPerPage;
        const themed = !!view._beamThemeLayout, first = list.componentList[0].display.x;
        this.max = theme ? theme.max : Math.max(0, (list.componentList.length - this.per) * this.gap);
        this.scroll = this.to = Math.max(0, Math.min(this.max, this.start - first));
        this.tiles = list.componentList.map((button, i) => {
            const d = button.display, tile = { button: button, d: d, id: button.id, config: view._viewConfig.list[i], slot: i, scale: 1, x: d.x, y: this.y, phase: i * 2.4 };
            d.pivot.set(this.w / 2, this.h / 2);
            if (!themed) { tile.label = art.label(button.label, '', art.LIGHT, 50, this.gap - 16); tile.label.x = this.w / 2; tile.label.y = this.h + 60; d.addChild(tile.label); }
            return tile;
        });
        this.hidden = (view._buttonLabels || []).map(l => l.display); if (this.folder && !this.locked && view._title) { this.hidden.push(view._title.display); }
        this.hidden = this.hidden.filter(d => d && d.visible); this.hidden.forEach(d => { d.visible = false; });
        this.chrome = new PIXI.Container(); view.stage.addChild(this.chrome);
        const tick = art.button(view, this.chrome, { type: 'ActionButton', colors: 'confirm', iconSrc: 'core://resources/actionIcons/ok.png' }, 112); tick.x = 1196; tick.y = 80;
        if (this.folder && !this.locked) { this.drawName(view._viewConfig.title); }
        this.time = 0; this.update(0);
    }
    drawName(name) {
        const text = art.label(name, art.BOLD, art.SOFT, 100, NAME.max), half = this.nameHalf = Math.max(120, text.width / 2 + 44);
        const box = art.sprite(half * 2, NAME.h, ctx => { ctx.strokeStyle = art.COLOR.grey; ctx.lineWidth = 6; art.rounded(ctx, 3, 3, half * 2 - 6, NAME.h - 6, 40); ctx.stroke(); });
        box.x = NAME.x - half; box.y = NAME.y - NAME.h / 2; text.x = NAME.x; text.y = NAME.y; this.chrome.addChild(box, text);
        const pencil = art.button(this.view, this.chrome, { type: 'ActionButton', colors: [0x58586D, 0x282735], iconSrc: 'core://resources/actionIcons/edit.png' }, 84); pencil.x = NAME.x + half; pencil.y = box.y + 8;
    }
    // Gives the menu back in its own resting state, in the new order.
    close() {
        const view = this.view, list = view._list; this.dropRing(); art.dispose(this.chrome);
        if (!list || view.state !== 'opened' || !this.tiles.length) { return; }
        this.tiles.forEach(t => {
            if (t.label) { art.dispose(t.label); }
            t.d.pivot.set(0, 0); t.d.rotation = 0; t.d.scale.set(1); t.d.visible = true;
        });
        this.hidden.forEach(d => { d.visible = true; });
        list.componentList = this.tiles.map(t => t.button); view._viewConfig.list = this.tiles.map(t => t.config);
        const page = Math.min(list.getPagesCount() - 1, Math.ceil(this.to / this.gap / this.per - 0.01));
        if (list._beamThemeScroll) { list._beamThemeScroll.offset = this.to; list.setTargetsByPage(); }
        else {
            list.setActivePage(page); const first = list.getStartIndexByPage(page);
            list.componentList.forEach((b, i) => { b.setTargetPosition(this.start + (i - first) * this.gap, this.y, true); b.getSubcomponent('ListMember').targetPosition.x = b.display.x; });
        }
        view.updateButtonLabels(false, false);
        this.skill._beamMenuPage = page;
        // Same tiles as the saved menu: take its ID, so the menu step keeps this view instead of loading it again.
        const config = menu.view(this.folder).viewConfig;
        if (config.list.map(b => b.id).join() === list.componentList.map(b => b.id).join()) { view.id = config.id; }
    }
    // Shows another menu (a folder, the main menu, or this one after its tiles changed), still in edit mode.
    open(nodeId) {
        const config = menu.view(this.folder), views = jibo.face.views, i = Math.max(0, config.viewConfig.list.findIndex(b => node(b.id) === nodeId));
        this.busy = true; this.dropRing(); this.press = null;
        const view = views.createView('MenuView', config, false), over = () => this.session.over;
        touch.whenOpen(config.viewConfig.id, opened => {
            if (over()) { return; }
            if (this.folder) { touch.addBackIcon(opened, menu.icon('resources/icons/back.png')); }
            this.busy = false; this.adopt(opened);
            this.scroll = this.to = Math.min(this.max, Math.floor(i / this.per) * this.per * this.gap); this.update(0);
        });
        views.changeView({ remove: true, addView: view, transitionOpen: views.TRANSITION.NONE, transitionClose: views.TRANSITION.NONE }, () => {}, () => { if (!over()) { this.session.finish('__menu'); } });
    }
    save(work, then) {
        try { work(); } catch (err) { this.skill.log.error('menu edit', err); this.open(); return; }
        if (then) { then(); }
    }

    down(x, y) {
        if (this.busy) { return; }
        const i = this.tiles.findIndex(t => Math.abs(x - t.x - this.w / 2) < this.w / 2 && Math.abs(y - t.y - this.h / 2) < this.h / 2);
        this.press = { x: x, y: y, at: Date.now(), tile: this.tiles[i], scroll: this.to };
    }
    move(x, y) {
        const p = this.press; if (!p || this.busy) { return; }
        if (this.held) { this.dragTo(x, y); return; }
        const dx = Math.abs(x - p.x), dy = Math.abs(y - p.y);
        if (Math.max(dx, dy) > touch.SLOP) { p.moved = true; if (dx > dy) { p.pan = true; this.slide(p.scroll - x + p.x); } }
    }
    up(x, y) {
        const p = this.press; this.press = null; if (!p || this.busy) { return; }
        if (this.held) { this.drop(); return; }
        if (y - p.y > 100 && y - p.y > Math.abs(x - p.x)) { this.finish(); return; } // swipe down
        if (p.moved) { this.snap(p.scroll, x - p.x); return; }
        if (x > 1110 && y < 170) { art.sound('skill_button'); this.finish(); return; }
        if (this.folder && x < 210 && y < 215) { const from = this.skill._beamMenuStack.pop(); this.open(from); return; }
        if (this.nameHalf && this.folder && !this.locked && Math.abs(x - NAME.x) < this.nameHalf + 50 && y < 200) { this.rename(); return; }
        if (p.tile && isFolder(p.tile)) { art.sound('skill_button'); this.skill._beamMenuStack.push(node(p.tile.id)); this.open(); }
    }
    finish() { this.session.finish('__menu'); }
    rename() {
        const session = this.session, name = this.view._viewConfig.title, folder = this.folder;
        this.busy = true; this.close(); this.tiles = [];
        global.be.keyboard.open({ prompt: 'Folder name', text: name, min: 1, max: 80 }).then(text => {
            if (session.over) { return; }
            const next = (text || '').trim();
            if (next && next !== name) { try { menu.rename(folder, next); } catch (err) { this.skill.log.error('menu rename', err); } }
            const view = jibo.face.views.currentView, title = menu.view(folder).viewConfig.title;
            touch.whenOpen(view.id, opened => {
                if (session.over) { return; }
                touch.addBackIcon(opened, menu.icon('resources/icons/back.png'));
                opened._viewConfig.title = title; if (opened._title) { opened._title.text = title; }
                this.busy = false; this.adopt(opened);
            });
        });
    }

    // Pages
    slide(to) { this.scroll = this.to = Math.max(-60, Math.min(this.max + 60, to)); }
    snap(from, dx) { this.to = Math.max(0, Math.min(this.max, from + (dx < -100 ? 1 : dx > 100 ? -1 : 0) * this.per * this.gap)); if (this.to !== from) { art.sound('swipeLR'); } }
    turn(dir) { const to = Math.max(0, Math.min(this.max, this.to + dir * this.per * this.gap)), moved = to !== this.to; if (moved) { this.to = to; art.sound('swipeLR'); } return moved; }

    // Dragging
    lift(tile, x, y) {
        this.held = { tile: tile, x: x, y: y, gx: x - tile.x, gy: y - tile.y, order: this.tiles.map(t => t.id).join(), still: Date.now(), edgeAt: 0 };
        if (tile.label) { tile.label.visible = false; } this.view.stage.addChild(tile.d); art.sound('skill_button');
    }
    // Jibo reports one pointer for the whole panel: a second finger shows as the pointer leaping away from a finger that was
    // resting, and back. While it is away from the held tile, it swipes the pages.
    dragTo(x, y) {
        const h = this.held, now = Date.now(), s = h.second;
        if (s) {
            if (Math.abs(x - s.x) + Math.abs(y - s.y) <= Math.abs(x - h.x) + Math.abs(y - h.y)) { this.slide(this.scroll - x + s.x); s.x = x; s.y = y; s.at = now; } else { h.x = x; h.y = y; }
            return;
        }
        if (Math.abs(x - h.x) > SECOND && now - h.still > 150) { h.second = { x: x, y: y, from: x, scroll: this.to, at: now }; return; }
        if (Math.abs(x - h.x) + Math.abs(y - h.y) > 6) { h.still = now; }
        h.x = x; h.y = y;
    }
    endSecond() { const s = this.held.second; this.held.second = null; this.held.still = Date.now(); this.snap(s.scroll, s.x - s.from); }
    drop() {
        const h = this.held; if (h.second) { this.endSecond(); }
        this.drag(0); // the finger may have moved since the last frame
        if (!h.arrow) { this.place(h.tile, this.ring && this.ring.target); } // let go over a tile before the ring fills: takes its place
        const order = this.tiles.map(t => t.id); this.held = null; this.dropRing(); if (h.tile.label) { h.tile.label.visible = true; } this.view.stage.addChild(this.chrome);
        const folder = this.folder;
        if (h.arrow) { this.save(() => menu.takeOut(node(h.tile.id), folder), () => { this.skill._beamMenuStack.pop(); this.open(node(h.tile.id)); }); }
        else if (order.join() !== h.order) { this.save(() => menu.order(folder, order.map(node))); }
    }
    dropRing() { if (this.ring) { art.dispose(this.ring.sprite); this.ring = null; } }
    // Held mostly over another tile: the ring fills for 3 seconds, then they become a folder (or the skill joins one).
    overTile(target, dt) {
        if (!this.ring || this.ring.target !== target) { this.dropRing(); this.ring = { target: target, time: 0, painted: 0 }; }
        const r = this.ring; r.time += dt;
        if (r.time < 250) { return; }
        const paint = ctx => {
            ctx.lineWidth = 14; ctx.strokeStyle = '#37364a'; ctx.beginPath(); ctx.arc(224, 224, RING, 0, 7); ctx.stroke();
            ctx.strokeStyle = '#25F2FB'; ctx.beginPath(); ctx.arc(224, 224, RING, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, r.time / FOLDER_HOLD)); ctx.stroke();
        };
        if (!r.sprite) { r.sprite = art.sprite(448, 448, paint); r.sprite.anchor.set(0.5, 0.5); this.view.stage.addChild(r.sprite); } else if (r.time - r.painted > 60) { r.painted = r.time; r.sprite.repaint(paint); }
        r.sprite.x = target.x + this.w / 2; r.sprite.y = target.y + this.h / 2;
        if (r.time >= FOLDER_HOLD) {
            const held = this.held.tile; this.held = null; this.press = null; this.dropRing(); held.into = target;
            this.save(() => menu.group(node(held.id), node(target.id)), () => {
                const inside = isFolder(target) ? node(target.id) : null, list = menu.view(this.folder).viewConfig.list;
                this.open(inside || node((list.filter(b => !this.tiles.some(t => t.id === b.id))[0] || list[0]).id));
            });
        }
    }
    drag(dt) {
        const h = this.held, tile = h.tile, now = Date.now();
        if (h.second && now - h.second.at > 400) { this.endSecond(); }
        h.arrow = !!this.folder && h.x < 210 && h.y < 215;
        tile.x = h.x - (h.arrow ? this.w / 2 : h.gx); tile.y = h.y - (h.arrow ? this.h / 2 : h.gy);
        // At a side edge: turn the page after a moment, and again while held there.
        const dir = h.arrow || h.second ? 0 : h.x > 1280 - EDGE ? 1 : h.x < EDGE ? -1 : 0, more = dir > 0 ? this.to < this.max : dir < 0 && this.to > 0;
        if (!more) { h.edgeAt = 0; } else if (!h.edgeAt) { h.edgeAt = now + EDGE_FIRST; } else if (now > h.edgeAt) { this.turn(dir); h.edgeAt = now + EDGE_NEXT; }
        if (h.arrow || h.second || Math.abs(this.to - this.scroll) > 40) { this.dropRing(); return; }
        const over = !more && !isFolder(tile) && this.tiles.filter(t => t !== tile && node(t.id) !== menu.FUN && Math.abs(t.x - tile.x) < this.w * 0.35 && Math.abs(t.y - tile.y) < this.h * 0.45)[0];
        // Folders can't be made inside a folder: that would nest them.
        if (over && (!this.folder || isFolder(over))) { this.overTile(over, dt); return; }
        this.dropRing(); this.place(tile, null);
    }
    // Moves the held tile to where it is on the page (or to target's place); the others slide to make room.
    place(tile, target) {
        const at = this.tiles.indexOf(tile), others = this.tiles.filter(t => t !== tile); let to = this.tiles.indexOf(target);
        if (!target) { to = 0; this.tiles.forEach((t, i) => { if (t !== tile && this.start + i * this.gap - this.to < tile.x) { to++; } }); }
        if (to !== at) { others.splice(to, 0, tile); this.tiles = others; tile.slot = to; }
    }

    update(dt) {
        if (this.busy && !(this.tiles.length && this.tiles[0].d.transform) || !this.view.stage) { return; }
        if (!this.view.inputLocked) { this.view.lockInput(true); } // every view change ends by unlocking it
        this.time += dt; const p = this.press;
        if (p && p.tile && !this.held && !p.moved && !this.locked && Date.now() - p.at > LIFT) { this.lift(p.tile, p.x, p.y); }
        if (this.held) { this.drag(dt); }
        const ease = 1 - Math.exp(-dt / 90), held = this.held && this.held.tile;
        if (!(p && p.pan) && !(this.held && this.held.second)) { this.scroll += (this.to - this.scroll) * ease; }
        this.tiles.forEach((t, i) => {
            const into = t.into, scale = into ? 0.3 : t !== held ? 1 : this.held.arrow ? 0.5 : this.ring && this.ring.sprite ? 0.95 : 1.1;
            t.slot += (i - t.slot) * ease; t.scale += (scale - t.scale) * ease * 1.3;
            if (into) { t.x += (into.x - t.x) * ease; t.y += (into.y - t.y) * ease; }
            else if (t !== held) {
                const x = this.start + t.slot * this.gap - this.scroll;
                if (t.settling) { t.x += (x - t.x) * ease; t.y += (this.y - t.y) * ease; if (Math.abs(x - t.x) + Math.abs(this.y - t.y) < 2) { t.settling = false; } } else { t.x = x; t.y = this.y; }
            } else { t.settling = true; }
            t.d.visible = t.x > -this.w - 40 && t.x < 1320;
            if (!t.d.visible) { return; }
            t.d.position.set(t.x + this.w / 2, t.y + this.h / 2); t.d.scale.set(t.scale);
            t.d.rotation = t === held || into || this.locked ? 0 : 0.035 * Math.sin(this.time / 43 + t.phase);
        });
    }
}
module.exports = Edit;
