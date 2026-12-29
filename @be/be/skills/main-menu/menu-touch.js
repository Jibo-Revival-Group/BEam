'use strict';
// Touch on the main menu beyond a tap: holding a tile opens its tips bubble (About, Edit Menu, Remove). While any of that is
// up, main-menu's flow sits in its own step, so the menu's 8 s timeout and its listening are off; this file owns the touches.
const jibo = require('jibo');
const art = require('./menu-art');

const layout = () => require('../../beacon/lib/menu-layout');
const HOLD = 500, SLOP = 25, ROLL = 45, IDLE = 60000, DIM = 0.18;
const PHANTOM = 358; // some panels press this row by themselves; Jibo's TouchManager ignores taps there too
const BUBBLE = { w: 392, row: 104, pad: 12, r: 48, tail: 24 };

// Jibo's panel feeds two X pointer drivers: one puts the pointer under the finger, the other (a touchpad driver, turned a
// quarter) then nudges it sideways. A nudge moves one axis only, so a point like that waits for the next one: a real
// move is caught up by it, a nudge is dropped.
function steady() {
    let shown = null, last = null, waiting = false;
    return (x, y, sure) => {
        const p = { x: x, y: y }, dx = last ? Math.abs(x - last.x) : 0, dy = last ? Math.abs(y - last.y) : 0;
        const nudge = !sure && !!last && (dx <= 2 && dy > 12 || dy <= 2 && dx > 12);
        if (!nudge) { shown = p; } else if (waiting) { shown = last; }
        waiting = nudge; last = p; return shown;
    };
}
function listen(down, move, up) {
    const settle = steady();
    const on = (name, f, sure) => { const h = e => { if (name === 'mousedown' && e.clientY === PHANTOM) { return; } const p = settle(e.clientX, e.clientY, sure); f(p.x, p.y); }; window.addEventListener(name, h, true); return () => window.removeEventListener(name, h, true); };
    const off = [on('mousedown', down, true), on('mousemove', move), on('mouseup', up, true)];
    return () => off.forEach(f => f());
}
// Calls back with the menu once it is open (its list is on the stage only then), or never.
function whenOpen(viewId, callback) {
    const events = jibo.face.views.events.view;
    const stop = () => { clearTimeout(timer); events.removeListener(check); };
    const check = () => {
        const view = jibo.face.views.currentView;
        if (!view || view.id !== viewId || !view.stage) { return; }
        if (view.state === 'loaded' || view.state === 'opened') { art.minis(view); }
        if (view.state === 'opened') { stop(); callback(view); }
    };
    const timer = setTimeout(stop, 10000); // menu never showed: don't leave the listener behind
    events.on(check); check();
}
// Folder back: a small arrow at the top left, drawn on the menu's stage after the list so
// custom skill icons never cover it. A tap sends the loadMenu '__back' a menu button would.
function send(view, destination) { view.actionHandler({ type: 'utterance', data: { utterance: { intent: 'loadMenu', entities: { destination: destination } } } }); }
function addBackIcon(view, src) {
    if (view._beamBack) { return; }
    // back.png is 300 px with padding; at 0.45 the arrow matches the title's letters (centred on y 117)
    const icon = view._beamBack = PIXI.Sprite.fromImage(src);
    icon.scale.set(0.45); icon.x = 24; icon.y = 50;
    icon.interactive = true; icon.hitArea = new PIXI.Rectangle(-50, -50, 400, 400);
    const press = () => send(view, '__back');
    icon.on('click', press); icon.on('tap', press);
    view.stage.addChild(icon);
}
// Which tile is under the finger: index in the list, or -1.
function tileAt(view, x, y) {
    const size = view._list.elementDimensions;
    return view._list.componentList.findIndex(b => x >= b.display.x && x < b.display.x + size.width && y >= b.display.y && y < b.display.y + size.height);
}
// Every menu the flow shows: folder arrow, miniature folders, and hold for tips.
function show(viewId, backSrc) {
    jibo.face.views.disableMovement = true; // before the menu opens, however it was opened, so he never follows people under a finger
    whenOpen(viewId, view => {
    if (backSrc) { addBackIcon(view, backSrc); }
    if (view._beamHold) { return; }
    let timer = null, start = null;
    const cancel = () => { clearTimeout(timer); timer = null; };
    const off = view._beamHold = listen((x, y) => {
        cancel();
        if (jibo.face.views.currentView !== view) { return; }
        const i = tileAt(view, x, y), tile = view._list.componentList[i]; start = { x: x, y: y };
        if (!tile) { return; }
        timer = setTimeout(function held() {
            if (jibo.face.views.currentView !== view) { return; }
            if (view.inputLocked) { timer = setTimeout(held, 50); return; } // the menu is still settling
            send(view, '__tips:' + tile.id);
            view.lockInput(true); // letting go must not open the skill
            view._beamDropped = setTimeout(() => { if (view.state === 'opened') { view.lockInput(false); } }, 2000); // the menu was busy and dropped it
        }, HOLD);
    }, (x, y) => { if (timer && (Math.abs(x - start.x) > ROLL || Math.abs(y - start.y) > ROLL)) { cancel(); } }, cancel);
    const gone = () => { cancel(); off(); };
    view.once('closed', gone); view.once('destroyed', gone);
    });
}

function tail(ctx, x, y, dir) { ctx.beginPath(); ctx.moveTo(x, y - BUBBLE.tail); ctx.lineTo(x - dir * BUBBLE.tail, y); ctx.lineTo(x, y + BUBBLE.tail); ctx.closePath(); ctx.fill(); }

class Tips {
    constructor(session, view, index) {
        this.session = session; this.view = view; this.age = 0;
        const tile = this.tile = view._list.componentList[index], size = view._list.elementDimensions, d = tile.display;
        const id = tile.id, folder = id.indexOf('__folder:') === 0, info = folder ? null : layout().about(id);
        this.rows = [info && { icon: 'about', text: 'About', go: () => session.about(view._viewConfig.list[index], info) },
            { icon: 'edit', text: 'Edit Menu', go: () => session.edit() },
            info && info.customId && { icon: 'remove', text: 'Remove', color: art.COLOR.red, go: () => session.remove(info) }].filter(r => r);
        // Everything but the held tile and its caption dims.
        const slot = index - view._list.getStartIndexByPage(view._list.pageIndex), label = (view._buttonLabels || [])[slot];
        this.dimmed = view.stage.children.filter(c => c !== d && !(label && c === label.display)).map(c => ({ c: c, alpha: c.alpha }));
        this.w = size.width; this.h = size.height; this.x = d.x; this.y = d.y;
        d.pivot.set(this.w / 2, this.h / 2); d.position.set(this.x + this.w / 2, this.y + this.h / 2); view.stage.addChild(d);
        const h = this.height = BUBBLE.row * this.rows.length + BUBBLE.pad * 2, right = this.x + this.w + 43 + BUBBLE.w < 1270;
        this.left = Math.max(20, right ? this.x + this.w + 43 : this.x - 43 - BUBBLE.w); this.top = Math.max(16, Math.min(704 - h, this.y + this.h / 2 - h / 2));
        const point = this.y + this.h / 2 - this.top;
        this.paint = pressed => ctx => {
            const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#2A2938'); g.addColorStop(1, '#17161F');
            ctx.fillStyle = g; art.rounded(ctx, BUBBLE.tail, 0, BUBBLE.w, h, BUBBLE.r); ctx.fill(); tail(ctx, right ? BUBBLE.tail : BUBBLE.tail + BUBBLE.w, point, right ? 1 : -1);
            this.rows.forEach((r, i) => {
                const y = BUBBLE.pad + i * BUBBLE.row, x = BUBBLE.tail + 38;
                if (i === pressed) { ctx.save(); art.rounded(ctx, BUBBLE.tail, 0, BUBBLE.w, h, BUBBLE.r); ctx.clip(); ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fillRect(0, i ? y : 0, 500, BUBBLE.row + BUBBLE.pad); ctx.restore(); }
                if (i) { ctx.fillStyle = art.COLOR.line; ctx.fillRect(x, y - 1, BUBBLE.w - 76, 2); }
                art.icon(ctx, r.icon, x, y + 25, 54, r.color || art.COLOR.cyan);
                ctx.fillStyle = r.color || '#FFFFFF'; ctx.font = 'bold 52px ' + art.SOFT; ctx.textBaseline = 'middle'; ctx.fillText(r.text, x + 78, y + 54);
            });
        };
        const b = this.bubble = art.sprite(BUBBLE.w + BUBBLE.tail * 2, h, this.paint(-1));
        b.pivot.set(right ? 0 : BUBBLE.w + BUBBLE.tail * 2, point); b.position.set(right ? this.left - BUBBLE.tail : this.left + BUBBLE.w + BUBBLE.tail, this.top + point);
        view.stage.addChild(b); this.update(0); art.sound('skill_button');
    }
    row(x, y) { const i = Math.floor((y - this.top - BUBBLE.pad) / BUBBLE.row); return x >= this.left && x <= this.left + BUBBLE.w && y >= this.top && y <= this.top + this.height ? Math.max(0, Math.min(this.rows.length - 1, i)) : -1; }
    down(x, y) { this.pressed = this.row(x, y); if (this.pressed >= 0) { this.bubble.repaint(this.paint(this.pressed)); } }
    move() {}
    up(x, y) {
        const pressed = this.pressed; this.pressed = undefined;
        if (pressed === undefined) { return; } // the finger that held the tile lets go
        if (pressed >= 0) { this.bubble.repaint(this.paint(-1)); if (this.row(x, y) !== pressed) { return; } art.sound('skill_button'); this.rows[pressed].go(); return; }
        this.session.finish('__menu');
    }
    update(dt) {
        if (this.age >= 220) { return; }
        this.age += dt; const t = Math.min(1, this.age / 220), u = t - 1, k = 1 + u * u * (2.7 * u + 1.7); // backOut
        this.dimmed.forEach(o => { o.c.alpha = o.alpha * (1 - (1 - DIM) * t); });
        this.tile.display.scale.set(1 + 0.05 * k); this.bubble.scale.set(0.4 + 0.6 * k); this.bubble.alpha = Math.min(1, t * 2);
    }
    close() {
        art.dispose(this.bubble); const d = this.tile.display;
        this.dimmed.forEach(o => { if (o.c.transform) { o.c.alpha = o.alpha; } });
        if (d && d.transform) { d.scale.set(1); d.pivot.set(0, 0); d.position.set(this.x, this.y); }
    }
}

class Session {
    constructor(skill, tileId, done) {
        this.skill = skill; this.done = done; this.last = Date.now(); this.then = this.last; this.mode = null;
        const view = this.view = jibo.face.views.currentView, index = view && view._list ? view._list.componentList.findIndex(b => b.id === tileId) : -1;
        if (index < 0) { done('__menu'); return; }
        clearTimeout(view._beamDropped); view.lockInput(true);
        const safely = work => { try { work(); } catch (err) { skill.log.error('menu touch', err); this.finish('__menu'); } };
        const touch = name => (x, y) => { this.last = Date.now(); if (this.mode) { safely(() => this.mode[name](x, y)); } };
        this.unlisten = listen(touch('down'), touch('move'), touch('up'));
        this.tick = () => {
            const now = Date.now(), dt = Math.min(100, now - this.then); this.then = now;
            if (now - this.last > IDLE) { this.finish(''); return; } // everything is saved as it happens, so leaving is safe
            if (this.mode) { safely(() => this.mode.update(dt)); }
        };
        PIXI.ticker.shared.add(this.tick);
        this.mode = new Tips(this, view, index);
    }
    swap(mode) { const old = this.mode; this.mode = null; if (old) { old.close(); } if (mode) { this.mode = mode(); } }
    edit() { this.swap(() => new (require('./menu-edit'))(this)); }
    about(config, info) { this.swap(() => {
        const About = require('./menu-about'), page = new About(this.view, config, info, layout().icon('resources/icons/back.png')); let from = null, at = 0;
        return { down: (x, y) => { from = { x: x, y: y, lastY: y }; at = Date.now(); page.down(); },
            move: (x, y) => { if (from) { const now = Date.now(); page.drag(y - from.lastY, now - at); from.lastY = y; at = now; } },
            up: (x, y) => {
                if (!from) { return; } const f = from; from = null;
                const tap = Math.abs(x - f.x) < SLOP && Math.abs(y - f.y) < SLOP;
                if (page.up(y - f.y) === 'leave' || tap && x < 210 && y < 215) { this.finish('__menu'); }
            },
            update: dt => page.update(dt), close: () => page.close() };
    }); }
    // Jibo's own Yes/No screen with our words. No, or a swipe down, goes back to the menu.
    remove(info) { this.swap(null);
        const views = jibo.face.views, config = JSON.parse(JSON.stringify(require('../settings/assets/privacy/privacyOnConfirm.json')));
        config.viewConfig.id = 'menuRemove'; config.componentConfigs[0].text = 'Remove ' + info.name + '?'; config.componentConfigs[0].bounds = { width: 1200, height: 110 };
        config.componentConfigs[1].text = 'Are you sure you want to\nremove this skill?';
        config.componentConfigs[2].componentConfigs[1].action = { type: 'event', data: { event: 'no' } };
        const view = views.createView('View', config, false); let answered = false;
        const answer = f => () => { if (!answered && !this.over) { answered = true; f(); } }, back = () => this.finish('__menu');
        const no = answer(() => views.changeView({ remove: true }, back, back));
        view.once('no', no);
        view.once('pressed', answer(() => require('../../beacon/lib/custom-skills').remove(info.customId).catch(err => { this.skill.log.error('menu remove', err); }).then(back)));
        views.changeView({ addView: view }, () => { view.addAction(views.ActionData.CALLBACK, { callback: no }, true, false, views.GESTURE.SWIPE_DOWN); }, answer(back));
    }
    // Leaves this step of the flow: '__menu' shows the menu again, '' closes it.
    finish(transition) {
        if (this.over) { return; } const view = this.stop();
        setTimeout(() => { if (view && view.state === 'opened') { view.lockInput(false); } }, 50); // not before this touch is over, or it presses the tile under it
        this.done(transition);
    }
    // Also called when the skill closes under it ("Hey Jibo", another skill). Returns the menu on screen.
    stop() {
        if (this.over) { return null; } this.over = true;
        if (this.unlisten) { this.unlisten(); }
        if (this.tick) { PIXI.ticker.shared.remove(this.tick); }
        try { this.swap(null); } catch (err) { this.skill.log.error('menu touch close', err); }
        const view = jibo.face.views.currentView;
        return view;
    }
}
module.exports = { show: show, addBackIcon: addBackIcon, whenOpen: whenOpen, steady: steady, listen: listen, Session: Session, SLOP: SLOP };
