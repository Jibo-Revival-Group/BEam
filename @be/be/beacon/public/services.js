// Jibo Services console: lists the robot's services (from /api/services) and shows each one's own web page.
(function () {
    'use strict';
    var $ = function (id) { return document.getElementById(id); };
    var services = [], current = null, frames = {}, recordings = null, pausedAt = 0;
    function label(s) { return s.title || s.name.replace(/-/g, ' ').replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }); }
    function pageUrl(s) { return location.protocol + '//' + location.hostname + ':' + s.port + '/index.html?' + Date.now(); }   // new each time: these pages don't tell the browser when they changed
    function show(s) {
        current = s.name;
        Array.prototype.forEach.call($('list').children, function (b) { b.setAttribute('aria-current', String(b.dataset.name === s.name)); });
        $('title').textContent = label(s);
        $('meta').textContent = s.name + ' · port ' + s.port + (s.up ? '' : ' · not answering');
        $('open').hidden = !s.page; $('empty').hidden = s.page;
        // One frame per opened page, kept loaded so it keeps recording its last minute.
        if (s.page && !frames[s.port]) { var f = document.createElement('iframe'); f.title = label(s); f.src = pageUrl(s); $('frames').appendChild(f); frames[s.port] = f; opened[s.port] = Date.now(); }
        Object.keys(frames).forEach(function (port) { frames[port].classList.toggle('behind', Number(port) !== s.port || !!recordings); });
        if (s.page) { $('open').href = pageUrl(s); }
        else { $('empty').textContent = s.up ? 'This service runs, but it has no web page you can open.' : 'This service is registered but did not answer.'; }
        if (recordings) { fence(); timeLabel(); loadReplay(); }
        history.replaceState(null, '', '#' + s.name);
    }
    function render() {
        var list = $('list'); list.textContent = '';
        services.forEach(function (s) {
            var b = document.createElement('button');
            b.type = 'button'; b.dataset.name = s.name;
            b.className = (s.up ? '' : 'down ') + (s.page ? '' : 'nopage');
            b.title = s.page ? 'Show its page' : 'No web page';
            [['dot', ''], ['name', label(s)], ['port', String(s.port)]].forEach(function (p) {
                var span = document.createElement('span'); span.className = p[0]; span.textContent = p[1]; b.appendChild(span);
            });
            b.onclick = function () { show(s); };
            list.appendChild(b);
        });
        var up = services.filter(function (s) { return s.up; }).length;
        $('summary').textContent = services.length + ' services · ' + up + ' answering · checked ' + new Date().toLocaleTimeString();
        var wanted = services.filter(function (s) { return s.name === (current || decodeURIComponent(location.hash.slice(1))); })[0];
        if (wanted) { show(wanted); }
    }
    function load() {
        $('summary').textContent = 'Checking…';
        return fetch('/api/services').then(function (r) {
            return r.json().then(function (data) { if (!r.ok) { throw new Error(data.error || 'Request failed'); } return data; });
        }).then(function (data) { services = data.services; render(); }, function (err) {
            $('summary').textContent = 'Could not read the service list: ' + err.message;
        });
    }
    // Pause: every opened page hands over what it received in the last minute, and a replay copy of the real page
    // runs on that recording at the slider's moment (nothing it sends reaches Jibo). Like a cassette: drag to rewind,
    // Resume plays forward and pauses at the end, Cancel throws the recording away and goes live.
    var opened = {}, playing = null, seekTimer = null, replayAt = 0;
    var origin = function (port) { return location.protocol + '//' + location.hostname + ':' + port; };
    function selected() { return services.filter(function (s) { return s.name === current; })[0]; }
    function sliderTime() { return pausedAt - (60 - Number($('scrub').value)) * 1000; }
    function timeLabel() {
        var s = selected(), t = sliderTime(), ago = Math.round((pausedAt - t) / 1000);
        $('when').textContent = (ago ? '−' + ago + ' s' : 'when paused') + ' · ' + new Date(t).toLocaleTimeString();
    }
    function loadReplay() {   // a fresh copy of the page, so it rebuilds its state from the recording up to that moment
        var s = selected(), rec = s && recordings[s.port];
        $('still').hidden = !rec;
        if (s && s.page && !rec) { $('empty').hidden = false; $('empty').textContent = frames[s.port] ? 'Getting the recording…' : 'No recording for this page: open a page before pausing and it records its last minute.'; return; }
        if (!rec) { return; }
        $('empty').hidden = true; replayAt = sliderTime();
        $('still').src = pageUrl(s) + '&beaconReplay=' + Date.now();
    }
    function control(play) {
        var s = selected();
        if (s && recordings[s.port] && $('still').contentWindow) { $('still').contentWindow.postMessage({ type: 'beacon-replay', at: sliderTime(), play: play }, origin(s.port)); }
    }
    function earliest() {   // slider value where this page's recording starts
        var s = selected();
        return s && opened[s.port] ? Math.min(60, Math.max(0, 60 - (pausedAt - opened[s.port]) / 1000)) : 0;
    }
    function fence() {
        var min = earliest(), band = $('unrecorded');
        band.hidden = min <= 0; band.style.width = (min / 60 * 100) + '%';
        band.querySelector('span').hidden = band.offsetWidth < 150;   // too narrow for the words
        if (Number($('scrub').value) < min) { $('scrub').value = min; }
    }
    function scrub() { fence(); timeLabel(); clearTimeout(seekTimer); seekTimer = setTimeout(loadReplay, 200); }
    window.addEventListener('message', function (event) {
        var m = event.data, s = selected();
        if (!recordings || !m || event.origin !== origin(m.port)) { return; }
        if (m.type === 'beacon-recording' && frames[m.port]) { recordings[m.port] = m.recording; if (s && s.port === Number(m.port)) { loadReplay(); } }
        if (m.type === 'beacon-replay-ready' && event.source === $('still').contentWindow && recordings[m.port]) {
            event.source.postMessage({ type: 'beacon-replay', recording: recordings[m.port], at: replayAt, play: !!playing }, origin(m.port));
        }
    });
    // The live Skills Manager asks here before it stops Be (service-pages.js), since its own page can't show a BEacon popup.
    window.addEventListener('message', function (event) {
        var m = event.data, d = $('stop-be');
        if (!m || m.type !== 'beacon-stop-be' || !frames[m.port] || event.source !== frames[m.port].contentWindow || event.origin !== origin(m.port) || d.open) { return; }
        $('stop-be-text').textContent = m.what + ' shuts down BEacon, including this page. Jibo\'s face, voice and skills stop too, and this console stops answering until Be is started again (or Jibo restarts).';
        function answer(stop) { d.close(); event.source.postMessage({ type: 'beacon-stop-be', stop: stop }, event.origin); }
        d.querySelector('[value="keep"]').onclick = function () { answer(false); };
        d.querySelector('[value="stop"]').onclick = function () { answer(true); };
        d.oncancel = function (event) { event.preventDefault(); answer(false); };   // Escape keeps Be running
        d.showModal(); d.querySelector('[value="keep"]').focus();
    });
    function stopPlaying() { clearInterval(playing); playing = null; }
    function goLive(clear) {
        stopPlaying(); recordings = null; clearTimeout(seekTimer);
        $('timeline').hidden = true; $('still').hidden = true; $('still').src = 'about:blank';
        $('pause').textContent = 'Pause'; $('cancel').hidden = true;
        if (clear) { Object.keys(frames).forEach(function (port) { frames[port].contentWindow.postMessage({ type: 'beacon-recording-clear' }, origin(port)); opened[port] = Date.now(); }); }
        var s = selected(); if (s) { show(s); }
    }
    function pause() {
        var wasPlaying = !!playing;
        stopPlaying(); $('state').textContent = 'PAUSED'; $('pause').textContent = 'Resume';
        if (recordings) { if (wasPlaying) { control(false); } return; }
        recordings = {}; pausedAt = Date.now(); $('scrub').value = 60;
        $('timeline').hidden = false; $('cancel').hidden = false;
        Object.keys(frames).forEach(function (port) {
            frames[port].classList.add('behind');
            frames[port].contentWindow.postMessage({ type: 'beacon-recording' }, origin(port));
        });
        fence(); timeLabel(); loadReplay();
    }
    function resume() {
        $('state').textContent = 'PLAYING'; $('pause').textContent = 'Pause';
        control(true);
        var last = Date.now();
        playing = setInterval(function () {
            var now = Date.now(), at = Number($('scrub').value) + (now - last) / 1000; last = now;
            if (at >= 60) { $('scrub').value = 60; timeLabel(); pause(); return; }   // end of the recording: stop there, paused
            $('scrub').value = at; timeLabel();
        }, 100);
    }
    $('pause').onclick = function () { if (!recordings || playing) { pause(); } else { resume(); } };
    $('cancel').onclick = function () { goLive(true); };
    $('scrub').addEventListener('pointerdown', function () { if (playing) { pause(); } });
    $('scrub').oninput = scrub;
    // Two warnings in a row before anything loads; Back to BEacon (or Escape) leaves.
    function warn(id) {
        return new Promise(function (resolve) {
            var d = $(id);
            d.querySelector('button').onclick = function () { d.close(); resolve(); };
            d.oncancel = function (event) { event.preventDefault(); location.href = '/#etc'; };
            d.showModal();
        });
    }
    $('refresh').onclick = load;
    warn('warn-1').then(function () { return warn('warn-2'); }).then(load);
}());
