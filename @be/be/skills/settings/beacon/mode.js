'use strict';
// 5x1 or Local on Jibo's screen: the web page's switch (beacon/public/mode-switch.js), drawn lighter. Every picture is painted
// once; after that only its place, size and opacity change, and nothing at all once it has settled.
const ui = require('./ui');
const p = require('./parts');
const art = require('../../main-menu/menu-art');

const TRACK = { x: 240, y: 356, w: 800, h: 164 }, HALF = TRACK.w / 2, MIDDLE = TRACK.y + TRACK.h / 2, BLUE = '#0070A8', RUST = '#B2470F';
const WORDS = {
    '5x1': 'Jibo uses the 5x1 servers to understand you.',
    local: 'Jibo understands a set of commands and questions on his own. Nothing you say goes to 5x1. He looks up things like weather and news straight from the web.',
    missing: 'Local isn\u2019t available because its files aren\u2019t installed.',
    internet: 'Jibo isn\u2019t connected to the internet, so he\u2019s using local mode for now. He goes back to 5x1 by himself.',
    servers: 'Jibo can\u2019t reach 5x1, so he\u2019s using local mode for now. He goes back to 5x1 by himself.',
    starting: 'Jibo is getting ready. This can take a minute.'
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

function glow(ctx, x, y, r, color, strength) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(' + color + ',' + strength + ')'); g.addColorStop(1, 'rgba(' + color + ',0)');
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
}
function puff(ctx, w, color) { // a cloud, w wide and half as high
    const k = w / 200; ctx.fillStyle = color; ctx.beginPath();
    [[42, 62, 32], [84, 46, 42], [130, 54, 34], [162, 68, 26]].forEach(c => { ctx.moveTo(c[0] * k, c[1] * k); ctx.arc(c[0] * k, c[1] * k, c[2] * k, 0, 7); }); ctx.fill();
    art.rounded(ctx, 10 * k, 54 * k, 178 * k, 40 * k, 20 * k); ctx.fill();
}
function wall(ctx, w, h, stops) { const g = ctx.createLinearGradient(0, 0, 0, h); stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c)); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); }
function room(ctx, w, h) { // painted at half size
    wall(ctx, w, h, ['#7A3034', '#A04A32', '#5A2622']); glow(ctx, 320, 118, 230, '255,176,92', 0.75);
    ctx.fillStyle = '#FBE3C0'; art.rounded(ctx, 104, 74, 88, 92, 12); ctx.fill(); ctx.fillStyle = '#1D3A66'; art.rounded(ctx, 111, 81, 74, 78, 7); ctx.fill();
    ctx.fillStyle = '#FFF3CF'; ctx.beginPath(); ctx.arc(166, 101, 10, 0, 7); ctx.fill(); [[124, 98], [134, 134], [168, 136], [127, 146]].forEach(s => ctx.fillRect(s[0], s[1], 2, 2));
    ctx.fillStyle = '#1D3A66'; ctx.beginPath(); ctx.arc(161, 98, 9, 0, 7); ctx.fill(); ctx.fillStyle = '#FBE3C0'; ctx.fillRect(146, 78, 4, 84); ctx.fillRect(108, 118, 80, 4);
    const cone = ctx.createLinearGradient(0, 80, 0, 300); cone.addColorStop(0, 'rgba(255,226,150,0.5)'); cone.addColorStop(1, 'rgba(255,226,150,0)');
    ctx.fillStyle = cone; ctx.beginPath(); ctx.moveTo(478, 78); ctx.lineTo(506, 78); ctx.lineTo(590, 300); ctx.lineTo(394, 300); ctx.fill();
    ctx.fillStyle = '#4A2029'; ctx.fillRect(490, 0, 4, 44); ctx.fillStyle = '#F0843F'; ctx.beginPath(); ctx.arc(492, 76, 34, Math.PI, 0); ctx.fill(); ctx.fillStyle = '#FFF0B8'; art.rounded(ctx, 476, 73, 32, 9, 4); ctx.fill();
}

let agreed = false; // said yes to the warning: the switch slides over once its screen is back

// data: what GET /api/mode said.
module.exports = (app, data, back) => {
    const node = (x, y, w, h, paint) => ({ x: x, y: y, w: w, h: h, paint: paint });
    const big = (k, paint) => node(640 - 640 / k, 360 - 360 / k, 1280 / k, 720 / k, paint); // fills the screen once drawn k times larger
    const sky = big(4, (ctx, w, h) => { wall(ctx, w, h, ['#0B86C2', '#12A0DC', '#0A5F92', '#07466E']); glow(ctx, 160, 58, 110, '255,255,255', 0.6); }), home = big(2, room);
    const clouds = [[40, 190, 260, 0.9], [980, 150, 280, 0.95], [880, 40, 170, 0.6]].map(c => Object.assign(node(c[0], c[1], c[2], c[2] / 2, (ctx, w) => puff(ctx, w, '#FFFFFF')), { light: c[3] }));
    const dive = node(320, 200, 640, 320, (ctx, w) => puff(ctx, w, '#EAF8FE'));
    const eye = node(552, 146, 176, 176, (ctx, w) => { glow(ctx, w / 2, w / 2, w / 2, '255,255,255', 0.55); ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(w / 2, w / 2, w * 0.4, 0, 7); ctx.fill(); });
    const track = node(TRACK.x, TRACK.y, TRACK.w, TRACK.h, (ctx, w, h) => { ctx.fillStyle = 'rgba(10,14,30,0.5)'; art.rounded(ctx, 0, 0, w, h, h / 2); ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; art.rounded(ctx, 3, 3, w - 6, h - 6, h / 2 - 3); ctx.stroke(); });
    const thumb = node(TRACK.x + 16, TRACK.y + 16, HALF - 32, TRACK.h - 32, (ctx, w, h) => { ctx.fillStyle = '#C9DDE8'; art.rounded(ctx, 0, 0, w, h, h / 2); ctx.fill(); ctx.fillStyle = '#FFFFFF'; art.rounded(ctx, 0, 0, w, h - 8, h / 2 - 4); ctx.fill(); });
    const label = (side, color) => node(TRACK.x + side * HALF + 30, TRACK.y + 32, HALF - 60, 100, (ctx, w) => {
        const name = side ? 'Local' : '5x1', wide = 76 + art.measure(name, 'bold 62px ' + ui.FONT), x = (w - wide) / 2;
        if (side && !data.installed) { ctx.globalAlpha = 0.45; } ui.icon(ctx, side ? 'home' : 'cloud', x, 16, 60, color); ui.text(ctx, name, x + 76, 12, { size: 62, width: 260, color: color }); ctx.globalAlpha = 1;
    });
    const plain = [label(0, '#FFFFFF'), label(1, '#FFFFFF')], inked = [label(0, BLUE), label(1, RUST)];
    const words = [0, 1].map(side => node(60, 544, 1160, 166, (ctx, w) => ui.text(ctx, side ? WORDS[data.mode === 'local' && !data.running ? 'starting' : 'local'] : WORDS[!data.installed ? 'missing' : data.mode === '5x1' && data.outage || '5x1'] || WORDS.servers, w / 2, 0, { size: 44, width: w - 10, center: true, bold: false, lines: 3, leading: 1.18 })));
    const ring = node(540, MIDDLE - 100, 200, 200, (ctx, w) => { ctx.lineWidth = 12; ctx.strokeStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(w / 2, w / 2, w / 2 - 8, 0, 7); ctx.stroke(); });
    const sparks = [0, 1, 2, 3, 4, 5, 6, 7].map(i => node(630, MIDDLE - 10, i % 2 ? 26 : 18, i % 2 ? 26 : 18, (ctx, w) => { ctx.fillStyle = i % 2 ? '#FFFFFF' : '#FFD58A'; ctx.beginPath(); ctx.arc(w / 2, w / 2, w / 2, 0, 7); ctx.fill(); }));

    // 0 is 5x1 and 1 is Local; the scene follows the thumb on a softer spring.
    let to = data.mode === 'local' ? 1 : 0, held = false, saving = false, flick = 0, blink = 1, burst = 1, landed = true, moving = true, next = Date.now() + 10000;
    const slide = { x: to, v: 0 }, scene = { x: to, v: 0 };
    const put = (n, x, y, alpha, wide, tall) => { const s = n.sprite; if (!s || !s.transform) { return; } s.x = x; s.y = y; s.alpha = alpha; s.visible = alpha > 0.01; s.scale.set(wide === undefined ? 1 : wide, tall === undefined ? wide === undefined ? 1 : wide : tall); };
    function draw() {
        const at = clamp(slide.x, 0, 1), past = Math.abs(slide.x - at), speed = Math.min(1, Math.abs(slide.v) / 6), s = clamp(scene.x, 0, 1), up = Math.sin(Math.PI * s), x = TRACK.x + HALF / 2 + at * HALF;
        put(sky, 640, 360, s > 0.6 ? 0 : 1, 4); put(home, 640, 360, smooth(0.32, 0.6, s), 2);
        clouds.forEach((c, i) => put(c, c.x + c.w / 2, c.y + c.h / 2 - s * (520 + 160 * i), s > 0.6 ? 0 : c.light));
        put(dive, 640, 1000 - s * 1500, s > 0.02 && s < 0.98 ? 1 : 0, 2.6);
        put(eye, 640 + clamp((slide.x - scene.x) * 130, -70, 70), 234 - up * 22, 1, 1, 1 - 0.9 * Math.sin(Math.PI * blink));
        const wide = 1 + 0.14 * speed - Math.min(0.18, past * 1.5); put(thumb, x + (past ? (slide.x > 1 ? 1 : -1) * (HALF - 32) * (1 - wide) / 2 : 0), MIDDLE, 1, wide, 1 - 0.1 * speed + Math.min(0.06, past * 0.6));
        [0, 1].forEach(i => { const on = smooth(0.35, 0.65, i ? at : 1 - at), cx = TRACK.x + HALF / 2 + i * HALF; put(plain[i], cx, MIDDLE, 1 - on); put(inked[i], cx, MIDDLE, on); put(words[i], 640, 627, smooth(0.55, 0.95, i ? s : 1 - s)); });
        put(touch, 640, MIDDLE, 0); // only for the finger
        const out = 1 - (1 - burst) * (1 - burst), bx = TRACK.x + HALF / 2 + to * HALF; put(ring, bx, MIDDLE, burst < 1 ? 1 - burst : 0, 0.7 + out * 1.5);
        sparks.forEach((n, i) => put(n, bx + Math.cos(i * 0.785) * (120 + out * 170), MIDDLE + Math.sin(i * 0.785) * (50 + out * 130), burst < 1 ? 1 - burst : 0, 1.2 - out * 0.8));
    }
    function use(d) { const was = JSON.stringify(data); Object.assign(data, d); to = data.mode === 'local' ? 1 : 0; moving = true; if (was !== JSON.stringify(data)) { words.concat(plain, inked).forEach(n => n.repaint()); } }
    function choose(side, sure) {
        const mode = side ? 'local' : '5x1'; moving = true;
        if (saving) { return; }
        if (mode === data.mode) { slide.v += side ? -2.2 : 2.2; return; } // a nudge: nothing to change
        if (side && !data.installed) { slide.v += 2.2; app.ui.toast(WORDS.missing); return; }
        if (side && !sure) {
            app.go('confirm', { section: 'jibo', side: { icon: 'home' }, title: 'Switch to Local?', text: 'Local can do much less than 5x1 and is less accurate. Bug fixes also arrive a lot later than on 5x1.', yes: 'Use Local', no: 'Stay on 5x1', run: () => { agreed = true; } });
            return;
        }
        saving = true; to = side; landed = false; blink = 0;
        app.api('POST', 'mode', { mode: mode }).then(d => { saving = false; use(d); }, err => { saving = false; landed = true; blink = 0; use(err.status === 409 ? { installed: false } : {}); if (!app.closed) { app.ui.toast(err.status === 409 ? WORDS.missing : 'That didn\u2019t save, so Jibo is still using ' + (data.mode === 'local' ? 'Local' : '5x1') + '.'); } });
    }
    const touch = Object.assign(node(TRACK.x, TRACK.y, TRACK.w, TRACK.h, () => {}), {
        tap: x => { held = false; choose(x > HALF ? 1 : 0); },
        drag: dx => { if (saving) { return; } held = moving = true; landed = false; flick = flick * 0.5 + dx / HALF * 0.5; slide.v = 0; slide.x = clamp(slide.x + dx / HALF, -0.04, data.installed || to ? 1.04 : 0.16); },
        drop: () => { held = false; if (saving) { return; } const side = slide.x + flick * 3 > 0.5 ? 1 : 0; if ((side ? 'local' : '5x1') === data.mode) { landed = true; moving = true; } else { art.sound('skill_button'); choose(side); } }
    });
    const spring = (s, goal, stiff, damp, dt) => { s.v += ((goal - s.x) * stiff - s.v * damp) * dt; s.x += s.v * dt; };
    const screen = { color: '#07466E', back: back, nodes: [sky].concat(clouds, home, dive, eye, p.title('5x1 or Local', 160, 700), track, ring, sparks, thumb, plain, inked, words, touch, p.back(back)) };
    screen.tick = ms => {
        if (agreed) { agreed = false; choose(1, true); }
        if (Date.now() > next && !saving && !held) { next = Date.now() + 10000; app.get('mode').then(d => { if (!saving && !held && app.ui.screen === screen) { use(d); } }, () => {}); } // an outage can start or end
        if (!moving && !held) { return; }
        for (let left = ms / 1000; left > 0; left -= 0.01) { const dt = Math.min(0.01, left); if (!held) { spring(slide, to, 210, 17, dt); } spring(scene, held ? clamp(slide.x, 0, 1) : to, 34, 11.2, dt); }
        blink = Math.min(1, blink + ms / 260); burst = Math.min(1, burst + ms / 650);
        if (!landed && !held && Math.abs(scene.x - to) < 0.05) { landed = true; burst = 0; }
        if (!held && burst === 1 && blink === 1 && landed && Math.abs(slide.x - to) + Math.abs(scene.x - to) < 0.002 && Math.abs(slide.v) < 0.02) { slide.x = scene.x = to; slide.v = scene.v = 0; moving = false; }
        draw();
    };
    return screen;
};
