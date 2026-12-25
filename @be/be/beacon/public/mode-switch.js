/* The 5x1 / Local switch at the top of More. Springs move the thumb and the scene behind it; only transforms and opacity change. */
(function () {
    'use strict';
    var NAMES = { '5x1': '5x1', local: 'Local' };
    var OUTAGE = {
        internet: 'Jibo isn’t connected to the internet, so he’s using local mode for now. He goes back to 5x1 by himself.',
        servers: 'Jibo can’t reach 5x1, so he’s using local mode for now. He goes back to 5x1 by himself.'
    };
    function clamp (v, a, b) { return Math.max(a, Math.min(b, v)); }
    function smooth (a, b, v) { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); }

    function create (api) {
        var card = document.getElementById('mode-card'), root = document.getElementById('mode-switch'), note = document.getElementById('mode-note');
        var buttons = root.querySelectorAll('button'), burst = root.querySelector('.mode-burst'), layers = {};
        Array.prototype.forEach.call(card.querySelectorAll('[data-layer]'), function (n) { layers[n.getAttribute('data-layer')] = n.style; });
        for (var i = 0; i < 12; i++) { burst.appendChild(document.createElement('i')).style.setProperty('--turn', i * 30 + 'deg'); }
        var still = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
        // Positions run from 0 (5x1) to 1 (Local). The scene follows the thumb on a softer spring of its own.
        var data = null, shown = null, saving = false, drag = null, dragged = false, to = 0, frame = 0, then = 0;
        var thumb = { x: 0, v: 0 }, scene = { x: 0, v: 0 }, landed = true;

        function draw () {
            var at = clamp(thumb.x, 0, 1), past = Math.abs(thumb.x - at), speed = Math.min(1, Math.abs(thumb.v) / 6), p = clamp(scene.x, 0, 1), up = Math.sin(Math.PI * p);
            // Fast is long and thin; against an end it squashes into the wall.
            var wide = 1 + 0.16 * speed - Math.min(0.2, past * 1.6), tall = 1 - 0.12 * speed + Math.min(0.08, past * 0.7), room = root.clientWidth / 2 - 8;
            layers.thumb.transform = 'translateX(' + (at * (root.clientWidth / 2) + (past ? (thumb.x > 1 ? 1 : -1) * room * (1 - wide) / 2 : 0)) + 'px) scale(' + wide + ',' + tall + ')';
            layers.warm.transform = 'translateX(' + (at - 1) * 100 + '%)'; // its edge stays under the thumb
            root.setAttribute('data-under', at > 0.5 ? 'local' : '5x1');
            layers.far.transform = 'translateY(' + -p * 70 + '%)';
            layers.near.transform = 'translateY(' + -p * 135 + '%)';
            layers.home.opacity = smooth(0.34, 0.6, p);
            layers.home.transform = 'translateY(' + (1 - p) * 110 + 'px)';
            layers.table.transform = 'translateY(' + (1 - smooth(0.35, 1, p)) * 130 + '%)';
            layers.perch.transform = 'translate(-50%,' + -p * 260 + '%)'; layers.perch.opacity = 1 - smooth(0.12, 0.4, p);
            layers.halo.opacity = smooth(0.62, 1, p); layers.halo.transform = 'translate(-50%,-50%) scale(' + (0.5 + 0.5 * smooth(0.5, 1, p)) + ')';
            layers.signal.opacity = 1 - smooth(0, 0.2, p);
            layers.dive.transform = 'translateY(' + (130 - p * 270) + '%)';
            layers.jibo.transform = 'translate(-50%,' + -up * 9 + '%) rotate(' + clamp(scene.v * 5, -11, 11) + 'deg)';
            layers.head.transform = 'rotate(' + clamp((thumb.x - scene.x) * 16, -12, 12) + 'deg)';
            layers.eye.transform = 'translate(' + clamp((thumb.x - scene.x) * 40 + (p - 0.5) * 14, -20, 20) + 'px,' + (up * 9 - 2) + 'px)';
        }
        function land () {
            landed = true;
            if (still.matches) { return; }
            card.classList.remove('is-landing'); void card.offsetWidth; card.classList.add('is-landing');
            burst.style.left = 25 + 50 * to + '%';
        }
        function spring (s, goal, stiff, damp, dt) { s.v += ((goal - s.x) * stiff - s.v * damp) * dt; s.x += s.v * dt; }
        function tick (now) {
            var left = Math.min(0.05, (now - then) / 1000); then = now;
            for (; left > 0; left -= 0.008) { // small steps keep the springs steady on slow frames
                var dt = Math.min(0.008, left);
                if (!drag || !drag.on) { spring(thumb, to, 210, 17, dt); } else { thumb.v *= 0.96; }
                spring(scene, drag && drag.on ? clamp(thumb.x, 0, 1) : to, 34, 11.2, dt);
            }
            if (!landed && !drag && Math.abs(scene.x - to) < 0.05) { land(); }
            if (!drag && Math.abs(thumb.x - to) + Math.abs(scene.x - to) < 0.002 && Math.abs(thumb.v) + Math.abs(scene.v) < 0.01) { thumb.x = scene.x = to; thumb.v = scene.v = 0; frame = 0; } else { frame = requestAnimationFrame(tick); }
            draw();
        }
        function move () {
            if (still.matches) { thumb.x = scene.x = to; thumb.v = scene.v = 0; draw(); return; }
            if (!frame) { then = performance.now(); frame = requestAnimationFrame(tick); }
        }
        // Slides to a side. The first time, it is simply there.
        function show (mode) {
            var first = shown === null;
            to = mode === 'local' ? 1 : 0;
            if (mode !== shown) { landed = first; }
            shown = mode; card.setAttribute('data-mode', mode);
            Array.prototype.forEach.call(buttons, function (b) { var on = b.getAttribute('data-value') === mode; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
            if (first) { thumb.x = scene.x = to; draw(); } else { move(); }
        }
        function say (text, kind) { if (note.textContent !== text) { note.textContent = text; } note.setAttribute('data-kind', kind || ''); }
        function render (next, message) {
            data = next; card.setAttribute('aria-busy', 'false'); card.classList.toggle('is-outage', data.mode === '5x1' && !!data.outage);
            Array.prototype.forEach.call(buttons, function (b) { b.disabled = false; });
            buttons[1].setAttribute('aria-disabled', String(!data.installed));
            show(data.mode);
            if (message) { say(message, 'error'); }
            else if (!data.installed) { say('Local isn’t available because its files aren’t installed on this Jibo.'); }
            else if (data.mode === '5x1' && data.outage) { say(OUTAGE[data.outage] || OUTAGE.servers, 'outage'); }
            else if (data.mode === 'local' && !data.running) { say('Jibo is getting ready. This can take a minute.'); }
            else { say(''); }
        }
        function choose (mode, sure) {
            if (saving || !data) { return; }
            if (mode === data.mode || (mode === 'local' && !data.installed)) { thumb.v += to ? -2.2 : 2.2; show(data.mode); return; } // a nudge: nothing to change
            if (mode === 'local' && !sure) {
                show(data.mode);
                window.BEaconDialog.ask({ title: 'Switch to Local?', text: 'Local can do much less than 5x1 and is less accurate. Bug fixes also arrive a lot later than on 5x1.', ok: 'Use Local', cancel: 'Stay on 5x1' })
                    .then(function (yes) { if (yes) { choose('local', true); buttons[to].focus(); } });
                return;
            }
            var was = data;
            saving = true; card.classList.add('is-saving'); card.classList.remove('is-outage'); say(''); show(mode);
            api('POST', '/api/mode', { mode: mode }).then(function (next) { render(next); }, function (err) {
                render(err.status === 409 ? Object.assign({}, was, { installed: false }) : was,
                    err.status === 409 ? '' : 'That didn’t save, so Jibo is still using ' + NAMES[was.mode] + '. Try again in a moment.');
            }).then(function () { saving = false; card.classList.remove('is-saving'); });
        }

        root.addEventListener('click', function (event) {
            var button = event.target.closest('button');
            if (dragged) { dragged = false; return; }
            if (button) { choose(button.getAttribute('data-value')); }
        });
        root.addEventListener('keydown', function (event) {
            var next = { ArrowLeft: 0, ArrowUp: 0, Home: 0, ArrowRight: 1, ArrowDown: 1, End: 1 }[event.key];
            if (next === undefined) { return; }
            event.preventDefault(); choose(buttons[next].getAttribute('data-value')); if (saving) { buttons[to].focus(); } // else the warning has the focus
        });
        root.addEventListener('pointerdown', function (event) {
            dragged = false;
            if (saving || !data || event.button) { return; }
            drag = { id: event.pointerId, from: event.clientX, start: thumb.x, on: false, x: event.clientX, time: event.timeStamp };
        });
        root.addEventListener('pointermove', function (event) {
            if (!drag || event.pointerId !== drag.id) { return; }
            var moved = event.clientX - drag.from;
            if (!drag.on) {
                if (Math.abs(moved) < 6) { return; }
                drag.on = true; root.setPointerCapture(drag.id); card.classList.add('is-dragging');
            }
            var x = drag.start + moved / (root.clientWidth / 2), most = data.installed || data.mode === 'local' ? 1 : 0.16;
            // Past an end it gives a little, like rubber.
            thumb.x = x < 0 ? x * 0.12 : x > most ? most + (x - most) * 0.12 : x;
            thumb.v = thumb.v * 0.5 + 0.5 * (event.clientX - drag.x) / (root.clientWidth / 2) / Math.max(0.004, (event.timeStamp - drag.time) / 1000);
            drag.x = event.clientX; drag.time = event.timeStamp;
            if (still.matches) { scene.x = clamp(thumb.x, 0, 1); draw(); } else { move(); }
        });
        function release (event) {
            if (!drag || event.pointerId !== drag.id) { return; }
            var was = drag; drag = null; card.classList.remove('is-dragging');
            if (!was.on) { return; }
            dragged = true; setTimeout(function () { dragged = false; }, 0); // the click that follows a drag isn't a tap
            if (event.timeStamp - was.time > 90) { thumb.v = 0; }
            var side = event.type === 'pointercancel' ? data.mode : thumb.x + thumb.v * 0.12 > 0.5 ? 'local' : '5x1';
            landed = Math.abs(scene.x - (side === 'local' ? 1 : 0)) < 0.05 && side === data.mode;
            if (side === data.mode || (side === 'local' && !data.installed)) { show(data.mode); } else { choose(side); }
        }
        root.addEventListener('pointerup', release); root.addEventListener('pointercancel', release);
        window.addEventListener('resize', draw);

        return { load: function () {
            return api('GET', '/api/mode').then(function (next) { if (!saving && !drag) { render(next, note.getAttribute('data-kind') === 'error' && next.mode === shown ? note.textContent : ''); } return next; });
        } };
    }
    window.BEaconMode = { create: create };
}());
