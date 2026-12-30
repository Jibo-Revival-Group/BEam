/* BEacon UI — vanilla ES5-ish so it also runs in older robot-adjacent browsers. */
(function () {
    'use strict';

    var PEOPLE_PHOTO_SIZE = 384;
    var SCREEN_W = 1280;
    var SCREEN_H = 720;
    var SCREEN_MOVE_MS = 16;
    var SCREEN_FLICK_DIST = 120;
    var SCREEN_FLICK_MS = 900;
    var IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;

    var state = {
        panel: 'status',
        photos: null,
        units: {
            temperature: 'fahrenheit'
        },
        audio: null,
        playing: null,
        screen: {
            live: false,
            pulling: false,
            timer: null,
            objectUrl: null,
            pointer: null,
            pointerStart: null,
            lastMove: 0,
            queue: [],
            flushTimer: null
        }
    };

    /* ------------------------------------------------------------ helpers */

    function $ (selector, scope) {
        return (scope || document).querySelector(selector);
    }

    function el (tag, className, text) {
        var node = document.createElement(tag);
        if (className) { node.className = className; }
        if (text !== undefined && text !== null) { node.textContent = String(text); }
        return node;
    }

    function bytes (value) {
        if (!value) { return '0 B'; }
        var units = ['B', 'KB', 'MB', 'GB'];
        var i = 0;
        var n = value;
        while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
        return (n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)) + ' ' + units[i];
    }

    function duration (seconds) {
        if (!seconds && seconds !== 0) { return '—'; }
        var d = Math.floor(seconds / 86400);
        var h = Math.floor((seconds % 86400) / 3600);
        var m = Math.floor((seconds % 3600) / 60);
        if (d) { return d + 'd ' + h + 'h'; }
        if (h) { return h + 'h ' + m + 'm'; }
        return m + 'm ' + (seconds % 60) + 's';
    }

    function toast (message, kind) {
        var node = el('div', 'toast' + (kind ? ' is-' + kind : ''), message);
        $('#toasts').appendChild(node);
        setTimeout(function () {
            node.style.opacity = '0';
            node.style.transition = 'opacity 0.25s';
            setTimeout(function () {
                if (node.parentNode) { node.parentNode.removeChild(node); }
            }, 260);
        }, kind === 'error' ? 7000 : 3800);
    }

    function api (method, path, body, requestOptions) {
        var options = { method: method, headers: {} };
        if (requestOptions && requestOptions.signal) { options.signal = requestOptions.signal; }
        if (body !== undefined) {
            options.headers['Content-Type'] = 'application/json';
            options.body = JSON.stringify(body);
        }
        return fetch(path, options).then(function (res) {
            return res.text().then(function (text) {
                var data = null;
                try { data = text ? JSON.parse(text) : null; } catch (err) { data = { error: text }; }
                // Session expired or the password changed: the page reload shows the login form.
                if (res.status === 401 && path !== '/api/login') { location.reload(); }
                if (!res.ok) {
                    var message = (data && data.error) || ('Request failed (' + res.status + ')');
                    var error = new Error(message);
                    error.detail = data && data.detail;
                    error.status = res.status;
                    throw error;
                }
                return data;
            });
        });
    }

    function reportError (err) {
        toast(err.detail ? err.message + ' — ' + err.detail : err.message, 'error');
    }

    function setLive (up) {
        $('#live-dot').classList.toggle('is-down', !up);
    }

    function openAdvanced () { return actions['open-advanced-now'](); }

    /** BEacon's own popup in place of the browser's confirm; resolves null when dismissed. */
    function ask (options) {
        return window.BEaconDialog.ask(options);
    }

    /* ------------------------------------------------------------- status */

    function stat (label, value, isNode) {
        var card = el('div', 'stat');
        card.appendChild(el('div', 'label', label));
        var box = el('div', 'value');
        if (isNode) { box.appendChild(value); } else { box.textContent = value; }
        card.appendChild(box);
        return card;
    }

    // Jibo's birthday (read only): the day his own member joined the loop, the same date he says when asked.
    function robotBirthday (people) {
        var robot = ((people && people.members) || []).filter(function (m) { return m.isJibo && m.created; })[0];
        if (!robot) { return null; }
        var date = new Date(robot.created);
        return isNaN(date) ? null : date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
    }

    function loadStatus () {
        return api('GET', '/api/status').then(function (data) {
            setLive(true);
            var versionEl = $('#brand-version');
            if (versionEl) { versionEl.textContent = 'BEam ' + (data.host.version || '?'); }

            var cards = $('#status-cards');
            cards.innerHTML = '';
            cards.appendChild(stat('Version', 'BEam ' + (data.host.version || '?')));
            cards.appendChild(stat('This Jibo', data.robot ? data.hostname : 'Development (' + data.hostname + ')'));
            var birthday = cards.appendChild(stat('Birthday', '…'));
            api('GET', '/api/people').then(function (people) {
                birthday.querySelector('.value').textContent = robotBirthday(people) || 'Not known yet';
            }, function () { birthday.querySelector('.value').textContent = 'Not known yet'; });
            cards.appendChild(stat('Running skill', data.skill || 'Unknown')).id = 'status-skill';
            cards.appendChild(stat('Uptime', duration(data.uptimeSeconds)));
            cards.appendChild(stat('Theme', data.theme ? data.theme.name : 'None'));

            var links = el('div');
            (data.addresses || []).forEach(function (addr) {
                var a = el('a', null, addr.address + ':' + location.port);
                a.href = location.protocol + '//' + addr.address + ':' + location.port + '/';
                links.appendChild(a);
                links.appendChild(document.createElement('br'));
            });
            if (!links.childNodes.length) { links.textContent = 'No address found on this network'; }
            cards.appendChild(stat('Open BEacon at', links, true));

            return data;
        }).catch(function (err) {
            setLive(false);
            throw err;
        });
    }


    /* ---------------------------------------------------------------- photos */

    function photoUrl (id, download) {
        return '/api/photos/file?id=' + encodeURIComponent(id) +
            (download ? '&download=1' : '');
    }

    function photoDate (timestamp) {
        if (!timestamp) { return 'Date unavailable'; }
        var date = new Date(timestamp);
        return isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString();
    }

    function deletePhoto (photo) {
        ask({ title: 'Delete this photo?', cancel: 'Keep', ok: 'Delete', danger: true }).then(function (ok) {
            if (!ok) { return; }
            return api('DELETE', '/api/photos?id=' + encodeURIComponent(photo.id)).then(function () {
                toast('Photo deleted.', 'ok');
                return loadPhotos();
            });
        }).catch(reportError);
    }

    function photoCard (photo) {
        var card = el('article', 'photo-card' + (photo.available ? '' : ' is-unavailable'));
        var media = el('div', 'photo-media');

        if (photo.available) {
            var link = el('a', 'photo-link');
            link.href = photoUrl(photo.id, false);
            link.target = '_blank';
            link.rel = 'noopener';
            var img = el('img', 'photo-image');
            img.src = photoUrl(photo.id, false) + '&t=' + Date.now();
            img.alt = 'Photo taken ' + photoDate(photo.created);
            link.appendChild(img);
            media.appendChild(link);
        } else {
            media.appendChild(el('div', 'photo-missing', 'This photo is not available'));
        }
        card.appendChild(media);

        var details = el('div', 'photo-details');
        details.appendChild(el('div', 'photo-date', photoDate(photo.created)));
        details.appendChild(el('div', 'photo-meta', photo.available ? bytes(photo.size) : 'Unavailable'));
        card.appendChild(details);

        var actions = el('div', 'photo-actions');
        if (photo.available) {
            var download = el('a', 'btn btn-icon', 'Download');
            download.href = photoUrl(photo.id, true);
            download.setAttribute('download', photo.file);
            actions.appendChild(download);
        }
        var remove = el('button', 'btn btn-icon btn-danger', 'Delete');
        remove.onclick = function () { deletePhoto(photo); };
        actions.appendChild(remove);
        card.appendChild(actions);
        return card;
    }

    function renderPhotos () {
        var data = state.photos;
        if (!data) { return; }

        var summary = $('#photos-summary');
        if (!data.available) {
            summary.textContent = data.error || 'Photos are unavailable right now';
        } else {
            summary.textContent = data.count + ' photo' + (data.count === 1 ? '' : 's');
        }

        var grid = $('#photos-grid');
        grid.innerHTML = '';
        if (!data.available) {
            grid.appendChild(el('div', 'empty', data.error || 'Photos are unavailable right now'));
        } else if (!data.photos.length) {
            grid.appendChild(el('div', 'empty',
                'No saved photos yet. Ask Jibo to take a picture and save it.'));
        } else {
            data.photos.forEach(function (photo) { grid.appendChild(photoCard(photo)); });
        }
    }

    function loadPhotos () {
        return api('GET', '/api/photos').then(function (data) {
            state.photos = data;
            renderPhotos();
            return data;
        });
    }

    var themeUI = window.BEaconThemes.create({ api: api, toast: toast, reportError: reportError });

    /* --------------------------------------------------------------- units */

    window.BEaconAppearance.bind($('#appearance-choices'));
    var unitsSwitch = window.BEaconAppearance.createSwitch($('#units-choices'));

    function renderUnits () {
        var value = state.units.temperature === 'celsius' ? 'celsius' : 'fahrenheit';
        unitsSwitch.set(value);
    }

    function selectedTemperatureUnit () {
        return unitsSwitch.get() || 'fahrenheit';
    }

    function loadUnits () {
        return api('GET', '/api/units').then(function (data) {
            state.units.temperature = data.temperature === 'celsius' ? 'celsius' : 'fahrenheit';
            renderUnits();
            return data;
        });
    }

    function saveUnits () {
        var temperature = selectedTemperatureUnit();
        var button = $('[data-action="save-units"]');
        if (button) { button.disabled = true; }
        return api('POST', '/api/units', { temperature: temperature })
            .then(function (data) {
                state.units.temperature = data.temperature === 'celsius' ? 'celsius' : 'fahrenheit';
                renderUnits();
                toast('Weather units saved.', 'ok');
                return data;
            }).catch(function (err) {
                renderUnits();
                reportError(err);
            }).then(function (data) {
                if (button) { button.disabled = false; }
                return data;
            });
    }

    function loadEtc () {
        return Promise.all([loadMode(), loadCameraStreamSetting(), loadAutoUpdate(), loadBetaUpdates(), loadJiboSync(), loadLanguage(), loadWakeTime(), loadFavorite(), loadCaptions(), loadSkillOffers(), loadAdvancedSecurity(), loadTailscale(), loadBeaconPassword(), loadBluetoothChime(), loadPlex(), window.BEaconAgent ? window.BEaconAgent.load() : Promise.resolve()]);
    }

    // Jibo's speech language: saved as soon as it is chosen; on failure the switch goes back.
    var languageSaved = 'en';
    var languageSwitch = window.BEaconAppearance.createSwitch($('#language-choices'), function (value) {
        api('POST', '/api/language', { language: value }).then(function (data) {
            languageSaved = data.language; toast('Jibo’s language saved.', 'ok');
        }).catch(function (err) { languageSwitch.set(languageSaved); reportError(err); });
    });
    function loadLanguage () {
        return api('GET', '/api/language').then(function (data) { languageSaved = data.language; languageSwitch.set(languageSaved); });
    }

    // Favorite skill (its own button in Jibo's pull-down shortcuts): saved as soon as it is chosen.
    function renderFavorite (data) {
        var select = $('#menu-favorite'); select.textContent = '';
        [{ id: '', label: 'None' }].concat(data.skills.slice().sort(function (a, b) { return a.label.localeCompare(b.label); })).forEach(function (s) {
            var option = el('option', null, s.label); option.value = s.id; select.appendChild(option);
        });
        select.value = data.favorite || '';
    }
    function loadFavorite () { return api('GET', '/api/menu').then(renderFavorite); }
    $('#menu-favorite').onchange = function () {
        api('POST', '/api/menu/favorite', { id: this.value || null }).then(function (data) {
            renderFavorite(data); toast(data.favorite ? 'Favorite saved.' : 'Favorite cleared.', 'ok');
        }).catch(function (err) { reportError(err); loadFavorite().catch(reportError); });
    };

    // Captions: saved as soon as it is chosen.
    // What understands Jibo: the 5x1 servers, or Jibo himself. Going to Local asks first.
    var modeSaved = '5x1';
    function renderMode (data) {
        modeSaved = data.mode; modeSwitch.set(modeSaved);
        $('#mode-status').textContent = !data.installed ? 'Local isn’t available because its files aren’t installed on this Jibo.' :
            data.mode === 'local' ? (data.running ? '' : 'Jibo is getting ready. This can take a minute.') :
            data.outage ? (data.outage === 'internet' ? 'Jibo isn’t connected to the internet' : 'Jibo can’t reach 5x1') + ', so he’s using Local for now. He goes back to 5x1 by himself.' : '';
    }
    var modeSwitch = window.BEaconAppearance.createSwitch($('#mode-choices'), function (value) {
        if (value === modeSaved) { return; }
        (value === '5x1' ? Promise.resolve(true) : window.BEaconDialog.ask({ title: 'Switch to Local?', text: 'Local can do much less than 5x1 and is less accurate. Bug fixes also arrive a lot later than on 5x1.', ok: 'Use Local', cancel: 'Stay on 5x1' })).then(function (yes) {
            if (!yes) { modeSwitch.set(modeSaved); return; }
            return api('POST', '/api/mode', { mode: value }).then(function (data) { renderMode(data); toast('Jibo is using ' + (value === 'local' ? 'Local.' : '5x1.'), 'ok'); });
        }).catch(function (err) { modeSwitch.set(modeSaved); reportError(err); });
    });
    function loadMode () { return api('GET', '/api/mode').then(renderMode); }
    var captionsSwitch = window.BEaconAppearance.createSwitch($('#captions-choices'), function (value) {
        api('POST', '/api/captions', { enabled: value === 'on' }).then(function (data) { captionsSwitch.set(data.enabled ? 'on' : 'off'); toast('Captions ' + (data.enabled ? 'on.' : 'off.'), 'ok'); })
            .catch(function (err) { loadCaptions(); reportError(err); });
    });
    function loadCaptions () { return api('GET', '/api/captions').then(function (data) { captionsSwitch.set(data.enabled ? 'on' : 'off'); }); }
    // Skill suggestions (custom skills' proactive offers): saved as soon as it is chosen.
    var offersSwitch = window.BEaconAppearance.createSwitch($('#skill-offers-choices'), function (value) {
        api('POST', '/api/skill-offers', { enabled: value === 'on' }).then(function (data) { offersSwitch.set(data.enabled ? 'on' : 'off'); toast('Skill suggestions saved.', 'ok'); })
            .catch(function (err) { loadSkillOffers(); reportError(err); });
    });
    function loadSkillOffers () { return api('GET', '/api/skill-offers').then(function (data) { offersSwitch.set(data.enabled ? 'on' : 'off'); }); }
    // Bluetooth connect sound: saved as soon as it is chosen; Custom needs an uploaded sound first.
    var chimeSaved = 'jibo';
    function renderChime (data) {
        chimeSaved = data.sound; chimeSwitch.set(chimeSaved);
        $('#bluetooth-chime-status').textContent = data.hasCustom ? 'A custom sound is uploaded.' : 'No custom sound uploaded yet.';
    }
    var chimeSwitch = window.BEaconAppearance.createSwitch($('#bluetooth-chime-choices'), function (value) {
        if (value === 'custom' && /No custom/.test($('#bluetooth-chime-status').textContent)) { chimeSwitch.set(chimeSaved); $('#bluetooth-chime-file').click(); return; }
        api('POST', '/api/bluetooth/chime', { sound: value }).then(function (data) { renderChime(data); toast('Bluetooth sound saved.', 'ok'); })
            .catch(function (err) { chimeSwitch.set(chimeSaved); reportError(err); });
    });
    function loadBluetoothChime () { return api('GET', '/api/bluetooth/chime').then(renderChime); }
    // Jibo's aplay plays only PCM WAV: decode whatever was picked here and send 16-bit 48 kHz stereo, at most 20 s.
    function toWav (audio) {
        var frames = Math.min(audio.length, 20 * 48000), view = new DataView(new ArrayBuffer(44 + frames * 4));
        function text (at, s) { for (var i = 0; i < s.length; i++) { view.setUint8(at + i, s.charCodeAt(i)); } }
        text(0, 'RIFF'); view.setUint32(4, 36 + frames * 4, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true);
        view.setUint16(20, 1, true); view.setUint16(22, 2, true); view.setUint32(24, 48000, true); view.setUint32(28, 192000, true);
        view.setUint16(32, 4, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, frames * 4, true);
        var left = audio.getChannelData(0), right = audio.getChannelData(audio.numberOfChannels > 1 ? 1 : 0);
        for (var i = 0; i < frames; i++) {
            view.setInt16(44 + i * 4, Math.max(-1, Math.min(1, left[i])) * 32767, true);
            view.setInt16(46 + i * 4, Math.max(-1, Math.min(1, right[i])) * 32767, true);
        }
        return new Blob([view], { type: 'audio/wav' });
    }
    $('#bluetooth-chime-file').addEventListener('change', function () {
        var input = this, picked = input.files[0];
        if (!picked) { return; }
        var Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        picked.arrayBuffer().then(function (buf) {
            return new Promise(function (resolve, reject) { new Ctx(2, 48000, 48000).decodeAudioData(buf, resolve, reject); });
        }).then(function (audio) {
            // decodeAudioData resamples to the context's 48 kHz
            return fetch('/api/bluetooth/chime', { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: toWav(audio) });
        }, function () { throw new Error('That file isn’t a sound this browser can play.'); }).then(function (res) {
            return res.json().then(function (data) { if (!res.ok) { throw new Error(data.error || 'Upload failed'); } return data; });
        }).then(function (data) { renderChime(data); toast('Custom Bluetooth sound saved.', 'ok'); }).catch(reportError)
            .then(function () { input.value = ''; });
    });

    function loadWakeTime () {
        return api('GET', '/api/wake-time').then(function (data) { $('#wake-time').value = data.time; });
    }
    function saveWakeTime () {
        return api('POST', '/api/wake-time', { time: $('#wake-time').value }).then(function (data) {
            $('#wake-time').value = data.time; toast('Wake-up time saved.', 'ok');
        }).catch(reportError);
    }

    var jiboSyncTimer = null, jiboSyncShown = '', jiboSyncBusy = false;

    // What /api/jibosync/status means in words. Pure: tests/jibosync-ui.test.js runs it without a page.
    function jiboSyncView (data) {
        var last = data.last, found = (last && last.robots) || [], errors = (last && last.errors) || [], mine = data.versions || {};
        var update = 'On his screen, open Settings, then Updates.';
        function name (id) { return String(id || 'Jibo').replace(/-+/g, ' ').trim(); }
        function numbers (version) { return (String(version || '').match(/\d+(\.\d+)*/) || [''])[0].split('.').map(Number); }
        // Who has the older 5x1: 'him', 'this' Jibo, or 'both' when it can't be told.
        function older (theirs) {
            var him = false, me = false;
            ['os', 'services', 'beam'].forEach(function (part) {
                if (!theirs || !theirs[part] || !mine[part]) { return; }
                var a = numbers(theirs[part]), b = numbers(mine[part]), i = 0;
                while (i < Math.max(a.length, b.length) && (a[i] || 0) === (b[i] || 0)) { i++; }
                if ((a[i] || 0) < (b[i] || 0)) { him = true; } else if ((a[i] || 0) > (b[i] || 0)) { me = true; }
            });
            return him === me ? 'both' : him ? 'him' : 'this';
        }
        function versions (v) { return 'system ' + (v.os || 'unknown') + ', services ' + (v.services || 'unknown') + ', BEam ' + (v.beam || 'unknown'); }

        var self = { id: data.robotId, name: name(data.robotId), self: true }, group = [], nearby = [], facts = [];
        var synced = 0, away = 0, behind = 0, unsure = false;
        found.forEach(function (robot) {
            var row = { id: robot.robotId, name: name(robot.robotId) };
            facts.push(row.name + ': ' + robot.address + (robot.versions ? ', ' + versions(robot.versions) : '') + (robot.status === 'unreachable' && robot.detail ? ', ' + robot.detail : ''));
            // After Leave the last look still lists the old group, so only this Jibo's own state decides.
            if (!data.inCluster || robot.status === 'not in cluster') { nearby.push(row); return; }
            group.push(row);
            if (robot.status === 'synced') { synced++; row.pill = errors.length ? 'Connected' : 'Up to date'; row.tone = 'ok'; return; }
            row.tone = 'warn';
            if (robot.status !== 'different version') { away++; row.pill = 'Can’t be reached'; row.tip = 'Check that he’s on and on the same Wi-Fi.'; return; }
            var who = older(robot.versions);
            if (who === 'him') { behind++; row.pill = 'Needs an update'; row.tip = 'His 5x1 version is older, so he can’t share yet. ' + update; }
            else if (who === 'this') { self.behind = true; row.pill = 'Newer version'; row.tip = 'He can share again once this Jibo is updated.'; }
            else { unsure = true; row.pill = 'Different version'; row.tip = 'He and this Jibo need the same 5x1 version. Update both: on each screen, open Settings, then Updates.'; }
        });
        if (self.behind) { self.pill = 'Needs an update'; self.tone = 'warn'; self.tip = 'His 5x1 version is older than another Jibo’s. ' + update; }
        else if (synced && !errors.length) { self.pill = 'Up to date'; self.tone = 'ok'; }

        var view = { tone: 'idle', title: '', text: '', group: data.inCluster ? [self].concat(group) : [], nearby: nearby, facts: facts };
        function say (tone, title, text) { view.tone = tone; view.title = title; view.text = text || ''; }
        var updates = behind + (self.behind ? 1 : 0), again = ' If it keeps happening, open Details to see what went wrong.';
        if (data.syncing) { if (data.inCluster) { say('idle', 'Syncing…', 'You can close this page.'); } else { say('idle', 'Looking for Jibos…', 'This takes a few seconds.'); } }
        else if (!data.inCluster) {
            if (!last) { say('idle', 'Not in a group', 'Look for your other Jibos to start one.'); }
            else if (nearby.length) { say('idle', nearby.length === 1 ? 'Found 1 Jibo' : 'Found ' + nearby.length + ' Jibos', 'Press Add to start a group.'); }
            else if (errors.length) { say('warn', 'Couldn’t look for Jibos', 'Press Find Jibos to try again.' + again); }
            else { say('idle', 'No other Jibos found', 'Check that your other Jibo is on, on the same Wi-Fi and running 5x1. Then press Find Jibos.'); }
        }
        else if (!last) { say('idle', 'Ready to sync', 'Press Sync now to share for the first time.'); }
        else if (errors.length) { say('warn', found.length ? 'Some things weren’t shared' : 'The last sync didn’t finish', 'Press Sync now to try again.' + again); }
        else if (updates || unsure || away) {
            say('warn', unsure || (updates && away) ? 'Your group needs attention' : updates ? (updates > 1 ? updates + ' Jibos need an update' : self.behind ? 'This Jibo needs an update' : 'One Jibo needs an update')
                : away > 1 ? away + ' Jibos can’t be reached' : 'One Jibo can’t be reached', 'See what to do below, then press Sync now.');
        }
        else if (!group.length) { say('idle', 'No other Jibo answered', 'Check that your other Jibos are on and on the same Wi-Fi, then press Sync now.' + (nearby.length ? ' Or add one below.' : '')); }
        else { say('ok', 'All up to date'); }

        if (last) {
            facts.unshift('This Jibo: ' + versions(mine));
            var changes = [[last.imported, 'updated'], [last.removed, 'removed']].filter(function (c) { return c[0]; }).map(function (c) { return c[0] + (c[0] === 1 ? ' person ' : ' people ') + c[1]; });
            if (last.settings) { changes.push(last.settings + (last.settings === 1 ? ' report setting updated' : ' report settings updated')); }
            if (changes.length) { facts.push('Last sync: ' + changes.join(', ')); }
            errors.forEach(function (error) { facts.push('Problem: ' + error); });
        }
        return view;
    }
    function jiboSyncAgo (then, now) {
        var minutes = Math.floor((now - then) / 60000), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
        function count (n, unit) { return n + ' ' + unit + (n === 1 ? '' : 's') + ' ago'; }
        return minutes < 1 ? 'just now' : hours < 1 ? count(minutes, 'minute') : days < 1 ? count(hours, 'hour') : count(days, 'day');
    }

    function jiboSyncRow (robot, action) {
        var row = el('li'), main = el('div', 'jibosync-main'), icon = el('img');
        icon.src = 'jibo-app-icon.png'; icon.alt = '';
        main.appendChild(el('strong', null, robot.name));
        if (robot.self) { main.appendChild(el('span', 'jibosync-self', 'This Jibo')); }
        if (robot.pill) { main.appendChild(el('span', 'jibosync-pill is-' + robot.tone, robot.pill)); }
        row.appendChild(icon); row.appendChild(main);
        if (action) {
            var button = el('button', 'btn', action);
            button.type = 'button'; button.setAttribute('aria-label', action + ' ' + robot.name);
            button.addEventListener('click', function () { if (!jiboSyncBusy) { (action === 'Add' ? jiboSyncAdd : jiboSyncRemove)(robot); } });
            row.appendChild(button);
        }
        if (robot.tip) { row.appendChild(el('p', 'jibosync-tip', robot.tip)); }
        return row;
    }
    function jiboSyncAdd (robot) { jiboSyncAction('add', robot, 'Couldn’t add '); }
    function jiboSyncRemove (robot) {
        ask({ title: 'Remove ' + robot.name + '?', text: 'He keeps the people he knows but stops sharing with this group.', cancel: 'Keep', ok: 'Remove', danger: true }).then(function (ok) {
            if (ok) { jiboSyncAction('remove', robot, 'Couldn’t remove '); }
        });
    }
    // Greyed out with aria-disabled, not disabled: a disabled button loses the keyboard focus.
    function setJiboSyncBusy (busy) {
        jiboSyncBusy = busy;
        Array.prototype.forEach.call(document.querySelectorAll('#jibosync .btn'), function (button) { button.setAttribute('aria-disabled', String(busy)); });
    }
    function jiboSyncAction (path, robot, failed) {
        clearTimeout(jiboSyncTimer);
        setJiboSyncBusy(true);
        return api('POST', '/api/jibosync/' + path, robot ? { robotId: robot.id } : {}).then(renderJiboSync).catch(function (error) {
            setJiboSyncBusy(false);
            jiboSyncTimer = setTimeout(pollJiboSync, 5000);
            if (!robot) { return reportError(error); }
            toast(failed + robot.name + '. Check that he’s on and on the same Wi-Fi, then try again.', 'error');
            $('#jibosync-details').hidden = false;
            $('#jibosync-facts').appendChild(el('li', null, 'Problem: ' + error.message));
        });
    }
    function renderJiboSync (data) {
        var view = jiboSyncView(data), last = data.last, shown = JSON.stringify(view);
        // Checked every 2 seconds while syncing: touch only what changed, so focus stays and screen readers aren't repeated to.
        if (shown !== jiboSyncShown) {
            jiboSyncShown = shown;
            var focused = document.activeElement, label = focused && focused.getAttribute('aria-label'), inList = $('#jibosync').contains(focused) && focused.parentNode.tagName === 'LI';
            $('#jibosync-state').className = 'jibosync-state is-' + view.tone;
            $('#jibosync-icon').className = 'icon icon-sm icon-' + (view.tone === 'ok' ? 'check' : view.tone === 'warn' ? 'about' : 'people');
            [['title', view.title], ['text', view.text]].forEach(function (part) { var node = $('#jibosync-' + part[0]); if (node.textContent !== part[1]) { node.textContent = part[1]; } });
            [['#jibosync-robots', view.group, 'Remove'], ['#jibosync-found', view.nearby, 'Add']].forEach(function (part) {
                var list = $(part[0]);
                list.innerHTML = '';
                part[1].forEach(function (robot) { list.appendChild(jiboSyncRow(robot, robot.self ? null : part[2])); });
                list.parentNode.hidden = !part[1].length;
            });
            $('#jibosync-facts').innerHTML = '';
            view.facts.forEach(function (fact) { $('#jibosync-facts').appendChild(el('li', null, fact)); });
            $('#jibosync-details').hidden = !view.facts.length;
            if (inList) {
                (Array.prototype.filter.call(document.querySelectorAll('.jibosync-robots .btn'), function (button) { return button.getAttribute('aria-label') === label; })[0] || $('#jibosync-now')).focus();
            }
        }
        $('#jibosync-when').textContent = last && !data.syncing ? (data.inCluster ? 'Last sync ' : 'Last looked ') + jiboSyncAgo(last.finished || last.at, Date.now()) : '';
        $('#jibosync-now').textContent = data.inCluster ? 'Sync now' : 'Find Jibos';
        $('#jibosync-leave').hidden = !data.inCluster;
        setJiboSyncBusy(!!data.syncing);
        clearTimeout(jiboSyncTimer);
        // Every 30 seconds otherwise, so "2 minutes ago" stays true.
        jiboSyncTimer = setTimeout(pollJiboSync, data.syncing ? 2000 : 30000);
    }
    function pollJiboSync () {
        if (state.panel !== 'etc') { return; }   // opening More loads it again
        loadJiboSync().catch(function () { jiboSyncTimer = setTimeout(pollJiboSync, 5000); });
    }
    function loadJiboSync () {
        return api('GET', '/api/jibosync/status').then(renderJiboSync);
    }
    $('#jibosync-now').addEventListener('click', function () { if (!jiboSyncBusy) { jiboSyncAction('sync'); } });
    $('#jibosync-leave').addEventListener('click', function () {
        if (jiboSyncBusy) { return; }
        ask({ title: 'Leave this group?', text: 'This Jibo keeps the people he knows but stops sharing them.', cancel: 'Stay', ok: 'Leave', danger: true }).then(function (ok) {
            if (ok) { jiboSyncAction('leave').then(function () { $('#jibosync-now').focus(); }); }
        });
    });

    function loadAutoUpdate () {
        return api('GET', '/api/auto-update').then(function (data) {
            var input = $('#auto-update-enabled');
            input.checked = data.enabled === true;
            input.disabled = false;
        });
    }

    $('#auto-update-enabled').addEventListener('change', function () {
        var input = this;
        var previous = !input.checked;
        input.disabled = true;
        api('POST', '/api/auto-update', { enabled: input.checked }).then(function (data) {
            input.checked = data.enabled === true;
            $('#auto-update-status').textContent = 'Saved.';
        }).catch(function (error) {
            input.checked = previous;
            $('#auto-update-status').textContent = error.message;
            reportError(error);
        }).then(function () { input.disabled = false; });
    });

    function showBetaUpdates (data) {
        var input = $('#beta-updates-enabled'), version = data.version || 'an unknown version';
        $('#beta-updates').hidden = !data.available;
        input.checked = data.enabled === true;
        input.disabled = false;
        $('#beta-updates-status').textContent = data.beta
            ? (data.enabled ? 'Jibo is on beta ' + version + '.' : 'Jibo is still on beta ' + version + '. He keeps it until a newer normal update comes out.')
            : 'Jibo is on ' + version + ', a normal version.' + (data.enabled ? ' If he’s on the tester list, he installs the next beta like any other update.' : '');
    }
    function loadBetaUpdates () { return api('GET', '/api/beta-updates').then(showBetaUpdates); }

    $('#beta-updates-enabled').addEventListener('change', function () {
        var input = this, enabled = input.checked;
        input.checked = !enabled;   // until it is saved
        (enabled ? ask({ title: 'Turn on beta updates?', cancel: 'Not now', ok: 'Turn on',
            text: 'Jibo gets new features before everyone else. They aren’t finished, so some things may not work. Make a backup with BEep on a computer first. ' +
                'You can turn this off at any time, but he can’t go straight back: he keeps the beta until the next normal update comes out.' }) : Promise.resolve(true)).then(function (yes) {
            if (!yes) { return; }
            input.disabled = true;
            return api('POST', '/api/beta-updates', { enabled: enabled }).then(showBetaUpdates).catch(function (error) {
                input.disabled = false;
                reportError(error);
            });
        });
    });

    function showBeaconPassword (enabled) {
        $('#beacon-password-state').textContent = enabled ? 'On. BEacon asks for the password.' : 'Off. Anyone on your Wi-Fi can open BEacon.';
        $('#beacon-password-save').textContent = enabled ? 'Change password' : 'Set password';
        $('#beacon-password-off').hidden = !enabled;
        $('#beacon-sign-out').hidden = !enabled;
    }
    function loadBeaconPassword () {
        return api('GET', '/api/password').then(function (data) { showBeaconPassword(data.enabled === true); });
    }
    $('#beacon-password-save').addEventListener('click', function () {
        var input = $('#beacon-password'), button = this;
        if (input.value.length < 4) { $('#beacon-password-status').textContent = 'Use at least 4 characters.'; return; }
        button.disabled = true;
        api('POST', '/api/password', { password: input.value }).then(function (data) {
            input.value = '';
            showBeaconPassword(data.enabled === true);
            $('#beacon-password-status').textContent = 'Saved. Other devices need the new password.';
        }).catch(reportError).then(function () { button.disabled = false; });
    });
    $('#beacon-sign-out').addEventListener('click', function () {
        api('POST', '/api/logout').then(function () { location.reload(); }).catch(reportError);
    });
    $('#beacon-password-off').addEventListener('click', function () {
        var button = this;
        button.disabled = true;
        api('POST', '/api/password', { password: null }).then(function (data) {
            showBeaconPassword(data.enabled === true);
            $('#beacon-password-status').textContent = 'Password turned off.';
        }).catch(reportError).then(function () { button.disabled = false; });
    });

    function loadAdvancedSecurity () {
        return api('GET', '/api/advanced-security').then(function (data) {
            var input = $('#advanced-security-enabled');
            input.checked = data.enabled === true;
            input.disabled = false;
        });
    }
    $('#advanced-security-enabled').addEventListener('change', function () {
        var input = this, previous = !input.checked;
        input.disabled = true;
        api('POST', '/api/advanced-security', { enabled: input.checked }).then(function (data) {
            input.checked = data.enabled === true;
            $('#advanced-security-status').textContent = data.enabled ? 'On. Takes effect within 15 seconds.' : 'Off. Takes effect within 15 seconds.';
        }).catch(function (error) {
            input.checked = previous;
            reportError(error);
        }).then(function () { input.disabled = false; });
    });

    // More is grouped (Jibo, Music, Chat, Connections, Privacy & security, BEacon); the pills at the top jump to each group.
    (function () {
        var jump = $('#settings-jump');
        Array.prototype.forEach.call(document.querySelectorAll('#panel-etc .settings-group'), function (heading) {
            var pill = el('button', 'settings-jump-pill', heading.textContent);
            pill.type = 'button';
            pill.addEventListener('click', function () { heading.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
            jump.appendChild(pill);
        });
    })();

    // Music › Plex: link with a code at plex.tv/link, then pick the music library Jibo plays from.
    var plexTimer = null;
    function showPlex (data) {
        var line = $('#plex-state'), code = $('#plex-code');
        code.hidden = !data.code;
        if (data.code) {
            line.innerHTML = '';
            line.appendChild(document.createTextNode('On your phone or computer, go to '));
            var link = el('a', null, 'plex.tv/link'); link.href = 'https://plex.tv/link'; link.target = '_blank'; link.rel = 'noopener';
            line.appendChild(link);
            line.appendChild(document.createTextNode(', sign in, and enter this code:'));
            code.textContent = data.code;
        } else {
            line.textContent = data.expired ? 'The code ran out. Connect again for a new one.' :
                data.library ? 'Playing from “' + data.library.title + '” on ' + data.library.server + '.' :
                data.linked || data.server ? 'Connected to Plex. Pick the music library Jibo should use.' : 'Not connected.';
        }
        $('#plex-link').hidden = !!data.code || !!data.linked;
        $('#plex-disconnect').hidden = !data.linked && !data.server;
        $('#plex-change').hidden = !data.library;
        var picker = $('#plex-picker'), choose = !data.library && !!(data.linked || data.server);
        if (choose && picker.hidden) { loadPlexLibraries(); }
        picker.hidden = !choose;
        clearTimeout(plexTimer);
        if (data.code && state.panel === 'etc') { plexTimer = setTimeout(function () { loadPlex().catch(reportError); }, 3000); }
    }
    function loadPlex () { return api('GET', '/api/plex').then(showPlex); }
    // Only music libraries are listed (servers without one aren't offered); picking one is what Jibo plays from.
    function loadPlexLibraries () {
        var list = $('#plex-libraries'), status = $('#plex-libraries-status');
        list.innerHTML = ''; status.textContent = 'Looking for your music libraries…';
        return api('GET', '/api/plex/libraries').then(function (data) {
            data.items.forEach(function (item) {
                var li = el('li');
                li.appendChild(el('span', null, item.title + ' — ' + item.serverName));
                var use = el('button', 'btn btn-primary', 'Use'); use.type = 'button';
                use.setAttribute('aria-label', 'Use ' + item.title + ' on ' + item.serverName);
                use.addEventListener('click', function () {
                    use.disabled = true;
                    api('POST', '/api/plex/library', { server: item.server, key: item.key }).then(showPlex).catch(reportError).then(function () { use.disabled = false; });
                });
                li.appendChild(use);
                list.appendChild(li);
            });
            status.textContent = data.items.length ? '' : 'Jibo couldn’t find a music library on your Plex servers. Check that your server is on, or enter its address below.';
        }).catch(function (error) { status.textContent = error.message; });
    }
    $('#plex-link').addEventListener('click', function () {
        var button = this; button.disabled = true;
        api('POST', '/api/plex/link').then(showPlex).catch(reportError).then(function () { button.disabled = false; });
    });
    $('#plex-change').addEventListener('click', function () {
        $('#plex-picker').hidden = false; loadPlexLibraries();
    });
    $('#plex-disconnect').addEventListener('click', function () {
        ask({ title: 'Disconnect Plex?', text: 'Jibo forgets your Plex sign-in and server.', cancel: 'Keep', ok: 'Disconnect', danger: true }).then(function (ok) {
            if (ok) { return api('DELETE', '/api/plex').then(showPlex); }
        }).catch(reportError);
    });
    $('#plex-server-save').addEventListener('click', function () {
        var button = this; button.disabled = true;
        api('POST', '/api/plex/server', { address: $('#plex-server').value }).then(function (data) {
            $('#plex-server').value = ''; showPlex(data);
        }).catch(reportError).then(function () { button.disabled = false; });
    });

    var tailscaleTimer = null;
    function showTailscale (data) {
        var input = $('#tailscale-enabled'), signIn = $('#tailscale-sign-in');
        input.checked = data.enabled === true;
        input.disabled = data.downloading === true;
        var text = !data.enabled ? '' : data.error ? data.error : data.downloading ? 'Getting Tailscale ready…' :
            data.authUrl ? 'Sign in to finish. Jibo joins the account you sign in with.' :
            data.ip ? 'On. Jibo’s Tailscale address is ' + data.ip + (data.dnsName ? ' (' + data.dnsName + ')' : '') + '. BEep picks it up by itself.' : 'Starting…';
        $('#tailscale-status').textContent = text;
        signIn.hidden = !data.authUrl;
        if (data.authUrl) { signIn.href = data.authUrl; }
        $('#tailscale-sign-out').hidden = !(data.enabled && data.ip);
        // Keep checking while it's on its way: downloading, starting, or waiting for the sign-in.
        clearTimeout(tailscaleTimer);
        if (data.enabled && !data.ip && !data.error && state.panel === 'etc') { tailscaleTimer = setTimeout(loadTailscale, 3000); }
    }
    function loadTailscale () { return api('GET', '/api/tailscale').then(showTailscale); }
    $('#tailscale-enabled').addEventListener('change', function () {
        var input = this, previous = !input.checked;
        input.disabled = true;
        if (input.checked) { $('#tailscale-status').textContent = 'Getting Tailscale ready…'; }
        api('POST', '/api/tailscale', { enabled: input.checked }).then(showTailscale).catch(function (error) {
            input.checked = previous; input.disabled = false;
            reportError(error);
        });
    });
    $('#tailscale-sign-out').addEventListener('click', function () {
        var button = this;
        button.disabled = true;
        api('POST', '/api/tailscale/sign-out').then(showTailscale).catch(reportError).then(function () { button.disabled = false; });
    });

    function loadCameraStreamSetting () {
        return api('GET', '/api/camera-stream/settings').then(function (data) {
            var input = $('#camera-stream-enabled');
            input.checked = data.enabled === true;
            input.disabled = false;
            $('#camera-stream-setting-status').textContent = '';
        });
    }

    $('#camera-stream-enabled').addEventListener('change', function () {
        var input = this;
        var previous = !input.checked;
        input.disabled = true;
        api('POST', '/api/camera-stream/settings', { enabled: input.checked }).then(function (data) {
            input.checked = data.enabled === true;
            $('#camera-stream-setting-status').textContent = 'Saved.';
        }).catch(function (error) {
            input.checked = previous;
            $('#camera-stream-setting-status').textContent = error.message;
            // A cleanup failure can leave the preference saved as disabled.
            loadCameraStreamSetting().catch(function () {});
            reportError(error);
        }).then(function () { input.disabled = false; });
    });

    function renderPeople (data) {
        renderReports(data);
        var sync = $('#people-sync');
        var list = $('#people-list');
        if (!data) {
            sync.textContent = 'Loop roster unavailable.';
            list.innerHTML = '';
            return;
        }
        // Only worth a line when something's wrong: owners don't need sync timestamps or loop IDs.
        sync.textContent = data.lastSyncErrorMessage ? 'Couldn’t sync people: ' + data.lastSyncErrorMessage : '';
        sync.hidden = !data.lastSyncErrorMessage;
        if (data.lastSyncErrorMessage) {
            sync.classList.add('error');
        } else {
            sync.classList.remove('error');
        }

        var members = (data.members || []).filter(function (member) {
            return !member.isJibo;
        });
        list.innerHTML = '';
        if (!members.length) {
            var hint = data.lastSyncErrorMessage
                ? ('No people yet. Sync error: ' + data.lastSyncErrorMessage)
                : 'No people yet. Add someone above, then enroll face and voice from Introductions on Jibo.';
            list.appendChild(el('p', 'hint', hint));
            return;
        }

        members.forEach(function (member) {
            var card = el('div', 'card people-card');
            card.setAttribute('data-member-id', member.id);

            var header = el('div', 'people-card-header');
            if (member.photoUrl) {
                var img = el('img', 'people-avatar');
                img.src = member.photoUrl + '&t=' + Date.now();
                img.alt = member.writtenName || '';
                header.appendChild(img);
            } else {
                var initials = el('div', 'people-avatar people-avatar-fallback');
                initials.textContent = (member.writtenName || '?').charAt(0).toUpperCase();
                header.appendChild(initials);
            }
            var meta = el('div', 'people-meta');
            meta.appendChild(el('p', 'setting-title', member.writtenName || member.id));
            meta.appendChild(el('p', 'hint', member.type === 'owner' ? 'Owner' : 'Family member'));
            header.appendChild(meta);
            card.appendChild(header);

            var badges = el('div', 'people-badges');
            badges.appendChild(el('span', 'badge ' + (member.enrolled && member.enrolled.face ? 'success' : ''),
                member.enrolled && member.enrolled.face ? 'Knows their face' : 'Doesn’t know their face yet'));
            badges.appendChild(el('span', 'badge ' + (member.enrolled && member.enrolled.voice ? 'success' : ''),
                member.enrolled && member.enrolled.voice ? 'Knows their voice' : 'Doesn’t know their voice yet'));
            card.appendChild(badges);

            if (member.canEdit) {
                var nameRow = el('div', 'setting-row people-edit-row');
                var first = document.createElement('input');
                first.type = 'text';
                first.className = 'people-first';
                first.placeholder = 'First name';
                first.value = member.firstName || '';
                first.setAttribute('data-member-id', member.id);
                var last = document.createElement('input');
                last.type = 'text';
                last.className = 'people-last';
                last.placeholder = 'Last name';
                last.value = member.lastName || '';
                last.setAttribute('data-member-id', member.id);
                var gender = document.createElement('select');
                gender.className = 'people-gender';
                gender.setAttribute('data-member-id', member.id);
                [['unknown', 'Unspecified'], ['male', 'Male'], ['female', 'Female'], ['other', 'Other']].forEach(function (opt) {
                    var option = document.createElement('option');
                    option.value = opt[0];
                    option.textContent = opt[1];
                    if ((member.gender || 'unknown') === opt[0]) { option.selected = true; }
                    gender.appendChild(option);
                });
                nameRow.appendChild(first);
                nameRow.appendChild(last);
                nameRow.appendChild(gender);
                card.appendChild(nameRow);

                var birthdayRow = el('label', 'setting-row people-birthday-row', 'Birthday');
                var birthday = document.createElement('input');
                birthday.type = 'date';
                birthday.className = 'people-birthday';
                birthday.value = member.birthday || '';
                birthday.max = new Date().toISOString().slice(0, 10);
                birthday.setAttribute('data-member-id', member.id);
                birthdayRow.appendChild(birthday);
                card.appendChild(birthdayRow);

                var actionsRow = el('div', 'setting-row people-actions-row');
                var save = el('button', 'btn btn-primary', 'Save');
                save.setAttribute('data-action', 'save-person');
                save.setAttribute('data-member-id', member.id);
                actionsRow.appendChild(save);

                var photoBtn = el('button', 'btn', 'Photo');
                photoBtn.setAttribute('data-action', 'pick-person-photo');
                photoBtn.setAttribute('data-member-id', member.id);
                actionsRow.appendChild(photoBtn);

                if (member.hasPhoto) {
                    var clearPhoto = el('button', 'btn', 'Clear photo');
                    clearPhoto.setAttribute('data-action', 'clear-person-photo');
                    clearPhoto.setAttribute('data-member-id', member.id);
                    actionsRow.appendChild(clearPhoto);
                }

                if (member.canSetOwner) {
                    var makeOwner = el('button', 'btn', 'Make owner');
                    makeOwner.setAttribute('data-action', 'make-owner');
                    makeOwner.setAttribute('data-member-id', member.id);
                    actionsRow.appendChild(makeOwner);
                }

                if (member.canRemove) {
                    var remove = el('button', 'btn btn-danger', 'Remove');
                    remove.setAttribute('data-action', 'remove-person');
                    remove.setAttribute('data-member-id', member.id);
                    actionsRow.appendChild(remove);
                }
                card.appendChild(actionsRow);
            }

            list.appendChild(card);
        });
    }

    function calendarStatusText (member, data) {
        var calendar = member.calendar || {};
        if (!data || data.calendarAvailable !== true) {
            return 'Calendar connection unavailable. You can enter a feed URL, but saving or testing requires cloud access.';
        }
        if (!calendar.configured) { return 'No personal calendar yet.'; }
        var parts = [];
        parts.push(calendar.host ? ('Saved at ' + calendar.host) : 'Calendar saved');
        parts.push(calendar.isEnabled === false ? 'Disabled' : 'Enabled');
        if (calendar.lastError) { parts.push(calendar.lastError); }
        return parts.join(' · ');
    }

    function renderPersonCalendar (member, data) {
        var block = el('div', 'people-calendar');
        block.appendChild(el('p', 'setting-title', 'Calendar link'));
        block.appendChild(el('p', 'hint',
            'Paste this person’s private calendar link, so their events are in their personal report. In Google Calendar it’s “Secret address in iCal format” under the calendar’s settings. For privacy, the link isn’t shown again after saving.'));
        block.appendChild(el('p', 'hint people-calendar-status', calendarStatusText(member, data)));

        var urlRow = el('div', 'setting-row');
        var url = document.createElement('input');
        url.type = 'url';
        url.className = 'people-calendar-url';
        url.placeholder = 'https://calendar.example/private/basic.ics';
        url.setAttribute('data-member-id', member.id);
        url.setAttribute('autocomplete', 'off');
        url.setAttribute('spellcheck', 'false');
        urlRow.appendChild(url);
        block.appendChild(urlRow);

        var toggle = el('label', 'people-calendar-toggle');
        var enabled = document.createElement('input');
        enabled.type = 'checkbox';
        enabled.className = 'people-calendar-enabled';
        enabled.setAttribute('data-member-id', member.id);
        var calendar = member.calendar || {};
        enabled.checked = !calendar.configured || calendar.isEnabled !== false;
        toggle.appendChild(enabled);
        toggle.appendChild(document.createTextNode(' Use this calendar in personal report'));
        block.appendChild(toggle);

        var actions = el('div', 'setting-row people-actions-row');
        var save = el('button', 'btn btn-primary', 'Save calendar');
        save.setAttribute('data-action', 'save-calendar');
        save.setAttribute('data-member-id', member.id);
        actions.appendChild(save);
        var test = el('button', 'btn', 'Test');
        test.setAttribute('data-action', 'test-calendar');
        test.setAttribute('data-member-id', member.id);
        actions.appendChild(test);
        if (calendar.configured) {
            var clear = el('button', 'btn', 'Clear');
            clear.setAttribute('data-action', 'clear-calendar');
            clear.setAttribute('data-member-id', member.id);
            actions.appendChild(clear);
        }
        block.appendChild(actions);
        return block;
    }

    function renderPersonWork (member, data) {
        var block = el('div', 'people-calendar');
        block.appendChild(el('p', 'setting-title', 'Work or school address'));
        block.appendChild(el('p', 'hint', data && data.commuteAvailable
            ? 'Where this person works or goes to school, for live commute times in their personal report.'
            : 'Commute times aren\'t available right now.'));
        var row = el('div', 'setting-row');
        var input = document.createElement('input');
        input.type = 'text';
        input.className = 'people-calendar-url people-work-address';
        input.placeholder = 'Street, town (e.g. 1 Main St, Boston)';
        input.value = member.workAddress || '';
        input.setAttribute('data-member-id', member.id);
        input.setAttribute('autocomplete', 'off');
        row.appendChild(input);
        block.appendChild(row);
        var modeRow = el('div', 'setting-row');
        var modeLabel = el('label', '', 'Gets there by ');
        var mode = document.createElement('select');
        mode.className = 'people-commute-mode';
        mode.setAttribute('data-member-id', member.id);
        [['driving', 'Car'], ['bicycling', 'Bike'], ['walking', 'Walk']].forEach(function (pair) {
            var option = el('option', '', pair[1]);
            option.value = pair[0];
            mode.appendChild(option);
        });
        mode.value = member.commuteMode || 'driving';
        modeLabel.appendChild(mode);
        modeRow.appendChild(modeLabel);
        block.appendChild(modeRow);
        var actions = el('div', 'setting-row people-actions-row');
        var save = el('button', 'btn btn-primary', 'Save address');
        save.setAttribute('data-action', 'save-work');
        save.setAttribute('data-member-id', member.id);
        actions.appendChild(save);
        if (member.workAddress) {
            var clear = el('button', 'btn', 'Clear');
            clear.setAttribute('data-action', 'clear-work');
            clear.setAttribute('data-member-id', member.id);
            actions.appendChild(clear);
        }
        block.appendChild(actions);
        return block;
    }

    function renderPersonHome (member, data) {
        var block = el('div', 'people-calendar');
        block.appendChild(el('p', 'setting-title', 'Home address'));
        block.appendChild(el('p', 'hint', data && data.commuteAvailable
            ? 'Where this person lives; their commute starts here. The owner\'s home also sets Jibo\'s town and weather.'
            : 'Commute times aren\'t available right now.'));
        var row = el('div', 'setting-row');
        var input = document.createElement('input');
        input.type = 'text';
        input.className = 'people-calendar-url people-home-address';
        input.placeholder = 'Street, town (e.g. 1 Main St, Boston)';
        input.value = member.homeAddress || '';
        input.setAttribute('data-member-id', member.id);
        input.setAttribute('autocomplete', 'street-address');
        row.appendChild(input);
        block.appendChild(row);
        var actions = el('div', 'setting-row people-actions-row');
        var save = el('button', 'btn btn-primary', 'Save address');
        save.setAttribute('data-action', 'save-home');
        save.setAttribute('data-member-id', member.id);
        actions.appendChild(save);
        if (member.homeAddress) {
            var clear = el('button', 'btn', 'Clear');
            clear.setAttribute('data-action', 'clear-home');
            clear.setAttribute('data-member-id', member.id);
            actions.appendChild(clear);
        }
        block.appendChild(actions);
        return block;
    }

    var NEWS_TOPIC_NAMES = {
        general: 'Top Stories', world: 'World', nation: 'U.S.', business: 'Business', technology: 'Technology',
        entertainment: 'Entertainment', science: 'Science', sports: 'Sports', health: 'Health'
    };

    function renderPersonNews (member, data) {
        var block = el('div', 'people-calendar');
        block.appendChild(el('p', 'setting-title', 'Topics'));
        if (!data || !data.newsTopics) {
            block.appendChild(el('p', 'hint', 'News topics aren\'t available right now.'));
            return block;
        }
        block.appendChild(el('p', 'hint',
            'Topics Jibo reads when this person asks for the news. With more than five on, he picks five each time.'));
        var list = el('div', 'news-topics');
        data.newsTopics.forEach(function (topic) {
            var label = el('label', 'unit-choice');
            var box = document.createElement('input');
            box.type = 'checkbox';
            box.className = 'news-topic';
            box.value = topic;
            box.checked = (member.disabledNewsTopics || []).indexOf(topic) === -1;
            box.setAttribute('data-member-id', member.id);
            label.appendChild(box);
            label.appendChild(document.createTextNode(NEWS_TOPIC_NAMES[topic] || topic));
            list.appendChild(label);
        });
        block.appendChild(list);
        var actions = el('div', 'setting-row people-actions-row');
        var save = el('button', 'btn btn-primary', 'Save topics');
        save.setAttribute('data-action', 'save-news');
        save.setAttribute('data-member-id', member.id);
        actions.appendChild(save);
        block.appendChild(actions);
        return block;
    }

    // Personal Reports tab: one person at a time, chosen at the top (the owner first).
    var reportsPersonId = null, reportsData = null;
    function renderReports (data) {
        var select = $('#reports-person');
        var box = $('#reports-person-settings');
        if (!select || !box) { return; }
        reportsData = data;
        var members = ((data && data.members) || []).filter(function (member) { return !member.isJibo; });
        if (!members.some(function (member) { return member.id === reportsPersonId; })) {
            var owner = members.filter(function (member) { return member.type === 'owner'; })[0];
            reportsPersonId = (owner || members[0] || {}).id || null;
        }
        select.innerHTML = '';
        members.forEach(function (member) {
            var option = document.createElement('option');
            option.value = member.id;
            option.textContent = member.writtenName || member.firstName || member.id;
            option.selected = member.id === reportsPersonId;
            select.appendChild(option);
        });
        box.innerHTML = '';
        var person = members.filter(function (member) { return member.id === reportsPersonId; })[0];
        if (!person) {
            box.appendChild(el('p', 'hint', data ? 'Add someone in the People tab first.' : 'Loop roster unavailable.'));
            return;
        }
        [['Calendar', [renderPersonCalendar]], ['Commute', [renderPersonHome, renderPersonWork]], ['News', [renderPersonNews]]].forEach(function (section) {
            box.appendChild(el('p', 'section-header', section[0]));
            var card = el('div', 'card people-card');
            section[1].forEach(function (render) { card.appendChild(render(person, data)); });
            box.appendChild(card);
        });
    }

    function loadPeople () {
        return api('GET', '/api/people').then(function (data) {
            renderPeople(data);
            return data;
        }).catch(function (err) {
            renderPeople(null);
            throw err;
        });
    }

    function toPeopleJpeg (file) {
        return new Promise(function (resolve, reject) {
            var url = URL.createObjectURL(file);
            var image = new Image();
            image.onload = function () {
                URL.revokeObjectURL(url);
                var side = Math.min(image.width, image.height);
                var canvas = document.createElement('canvas');
                canvas.width = PEOPLE_PHOTO_SIZE;
                canvas.height = PEOPLE_PHOTO_SIZE;
                var ctx = canvas.getContext('2d');
                ctx.drawImage(
                    image,
                    (image.width - side) / 2, (image.height - side) / 2, side, side,
                    0, 0, PEOPLE_PHOTO_SIZE, PEOPLE_PHOTO_SIZE
                );
                canvas.toBlob(function (blob) {
                    if (blob) { resolve(blob); } else { reject(new Error('Could not convert that image')); }
                }, 'image/jpeg', 0.9);
            };
            image.onerror = function () {
                URL.revokeObjectURL(url);
                reject(new Error('That file could not be read as an image'));
            };
            image.src = url;
        });
    }

    function uploadPersonPhoto (memberId, file) {
        if (!IMAGE_RE.test(file.name) && file.type.indexOf('image/') !== 0) {
            toast('Pick a picture file', 'error');
            return;
        }
        toast('Preparing picture…');
        toPeopleJpeg(file).then(function (blob) {
            return fetch('/api/people/photo?id=' + encodeURIComponent(memberId), {
                method: 'PUT',
                headers: { 'Content-Type': 'image/jpeg' },
                body: blob
            }).then(function (res) {
                return res.json().then(function (data) {
                    if (!res.ok) { throw new Error(data.error || 'Upload failed'); }
                    return data;
                });
            });
        }).then(function (data) {
            toast('Profile photo updated.', 'ok');
            renderPeople(data);
        }).catch(reportError);
    }

    /* -------------------------------------------------------------- screen */

    function setScreenMessage (text, isError) {
        var placeholder = $('#screen-placeholder');
        var hint = $('#screen-hint');
        if (placeholder) { placeholder.textContent = text; }
        if (hint) {
            hint.textContent = isError
                ? text
                : 'Watch Jibo\u2019s face here. Tap, drag or swipe the picture to use his screen.';
        }
        $('#screen-stage').classList.toggle('is-down', !!isError);
    }

    function stopScreen () {
        state.screen.live = false;
        state.screen.pulling = false;
        state.screen.pointer = null;
        state.screen.pointerStart = null;
        state.screen.queue = [];
        if (state.screen.flushTimer) {
            clearTimeout(state.screen.flushTimer);
            state.screen.flushTimer = null;
        }
        if (state.screen.timer) {
            clearTimeout(state.screen.timer);
            state.screen.timer = null;
        }
        var img = $('#screen-view');
        if (img) {
            img.onload = null;
            img.onerror = null;
            img.removeAttribute('src');  // closes the live stream, so Jibo stops encoding frames
        }
        if (state.screen.objectUrl) {
            URL.revokeObjectURL(state.screen.objectUrl);
            state.screen.objectUrl = null;
        }
        $('#screen-hit').hidden = true;
        $('#screen-stage').classList.remove('is-live');
    }

    function scheduleScreen (delay) {
        if (!state.screen.live || state.panel !== 'screen') { return; }
        if (state.screen.timer) { clearTimeout(state.screen.timer); }
        state.screen.timer = setTimeout(pullScreen, delay || 0);
    }

    function pullScreen () {
        if (!state.screen.live || state.panel !== 'screen' || state.screen.pulling) { return; }
        state.screen.pulling = true;
        var img = $('#screen-view');
        if (!state.screen.polling) {
            // one continuous MJPEG response; a request per frame capped the frame rate
            img.onload = function () {
                if (!state.screen.live || state.panel !== 'screen') { return; }
                $('#screen-stage').classList.add('is-live');
                $('#screen-hit').hidden = false;
                setScreenMessage('Live');
            };
            img.onerror = function () {
                state.screen.pulling = false;
                state.screen.polling = true;  // fall back to one JPEG per request
                scheduleScreen(0);
            };
            img.src = '/api/screen/stream?t=' + Date.now();
            return;
        }
        img.onload = function () {
            state.screen.pulling = false;
            if (!state.screen.live || state.panel !== 'screen') { return; }
            $('#screen-stage').classList.add('is-live');
            $('#screen-hit').hidden = false;
            setScreenMessage('Live');
            scheduleScreen(0);
        };
        img.onerror = function () {
            state.screen.pulling = false;
            if (!state.screen.live || state.panel !== 'screen') { return; }
            if (!$('#screen-stage').classList.contains('is-live')) {
                $('#screen-hit').hidden = true;
                setScreenMessage('Could not read Jibo\u2019s screen.', true);
            }
            scheduleScreen(400);
        };
        img.src = '/api/screen.jpg?t=' + Date.now();
    }

    function loadScreen () {
        state.screen.live = true;
        setScreenMessage('Connecting to Jibo\u2019s screen\u2026');
        return api('GET', '/api/screen').then(function (data) {
            if (!data.available) {
                stopScreen();
                setScreenMessage('Open this page against a running Jibo. Screen view only works while Be is up.', true);
                return data;
            }
            pullScreen();
            return data;
        }).catch(function (err) {
            stopScreen();
            setScreenMessage(err.message || 'Could not reach Jibo\u2019s screen.', true);
            throw err;
        });
    }

    function screenPoint (event) {
        var stage = $('#screen-stage');
        var rect = stage.getBoundingClientRect();
        var src = event.changedTouches && event.changedTouches[0]
            ? event.changedTouches[0]
            : (event.touches && event.touches[0] ? event.touches[0] : event);
        var x = ((src.clientX - rect.left) / rect.width) * SCREEN_W;
        var y = ((src.clientY - rect.top) / rect.height) * SCREEN_H;
        if (x < 0) { x = 0; }
        if (y < 0) { y = 0; }
        if (x > SCREEN_W - 1) { x = SCREEN_W - 1; }
        if (y > SCREEN_H - 1) { y = SCREEN_H - 1; }
        return { x: Math.round(x), y: Math.round(y) };
    }

    function sendScreenInput (body) {
        // One request at a time: parallel fetches can reach Jibo out of order (an "up" before its "down").
        var send = (state.screen.chain || Promise.resolve()).catch(function () {}).then(function () { return postScreenInput(body); });
        state.screen.chain = send;
        return send;
    }

    function postScreenInput (body) {
        return fetch('/api/screen/input', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        }).then(function (res) {
            if (!res.ok) {
                return res.text().then(function (text) {
                    var message = 'Touch failed';
                    try {
                        var data = JSON.parse(text);
                        if (data && data.error) { message = data.error; }
                    } catch (err) { /* default */ }
                    throw new Error(message);
                });
            }
            return res.json();
        });
    }

    function flushScreenQueue () {
        if (state.screen.flushTimer) {
            clearTimeout(state.screen.flushTimer);
            state.screen.flushTimer = null;
        }
        if (!state.screen.queue.length) { return; }
        var events = state.screen.queue;
        state.screen.queue = [];
        sendScreenInput({ type: 'batch', events: events }).catch(function (err) {
            if (events[0] && events[0].phase === 'down') { reportError(err); }
        });
    }

    function queueScreenPointer (phase, x, y) {
        state.screen.queue.push({ phase: phase, x: x, y: y });
        if (state.screen.queue.length > 32) {
            state.screen.queue = state.screen.queue.slice(-24);
        }
        if (phase === 'down' || phase === 'up') {
            flushScreenQueue();
            return;
        }
        if (!state.screen.flushTimer) {
            state.screen.flushTimer = setTimeout(flushScreenQueue, SCREEN_MOVE_MS);
        }
    }

    function flickDirection (start, end) {
        if (!start || !end) { return null; }
        var dx = end.x - start.x;
        var dy = end.y - start.y;
        var adx = Math.abs(dx);
        var ady = Math.abs(dy);
        var dt = Date.now() - (start.at || 0);
        if (dt > SCREEN_FLICK_MS || (adx < SCREEN_FLICK_DIST && ady < SCREEN_FLICK_DIST)) {
            return null;
        }
        if (ady > adx) { return dy > 0 ? 'down' : 'up'; }
        return dx > 0 ? 'right' : 'left';
    }

    function onScreenPointerDown (event) {
        event.preventDefault();
        var point = screenPoint(event);
        state.screen.pointer = point;
        state.screen.pointerStart = { x: point.x, y: point.y, at: Date.now() };
        state.screen.lastMove = Date.now();
        queueScreenPointer('down', point.x, point.y);
    }

    function onScreenPointerMove (event) {
        if (!state.screen.pointer) { return; }
        event.preventDefault();
        var now = Date.now();
        if (now - state.screen.lastMove < SCREEN_MOVE_MS) { return; }
        state.screen.lastMove = now;
        var point = screenPoint(event);
        state.screen.pointer = point;
        queueScreenPointer('move', point.x, point.y);
    }

    function onScreenPointerUp (event) {
        if (!state.screen.pointer) { return; }
        event.preventDefault();
        var point = screenPoint(event);
        var start = state.screen.pointerStart;
        state.screen.pointer = null;
        state.screen.pointerStart = null;
        queueScreenPointer('up', point.x, point.y);
        var dir = flickDirection(start, point);
        if (dir) {
            sendScreenInput({ type: 'swipe', direction: dir, drag: false }).catch(function () {});  // the drag itself was already sent
        }
    }

    function bindScreenInput () {
        var hit = $('#screen-hit');
        document.addEventListener('fullscreenchange', function () {
            if (!document.fullscreenElement) { $('#screen-frame').classList.remove('is-full'); }
        });
        hit.addEventListener('mousedown', onScreenPointerDown);
        hit.addEventListener('mousemove', onScreenPointerMove);
        hit.addEventListener('mouseup', onScreenPointerUp);
        hit.addEventListener('mouseleave', onScreenPointerUp);
        hit.addEventListener('touchstart', onScreenPointerDown, { passive: false });
        hit.addEventListener('touchmove', onScreenPointerMove, { passive: false });
        hit.addEventListener('touchend', onScreenPointerUp);
        hit.addEventListener('touchcancel', onScreenPointerUp);
        hit.addEventListener('contextmenu', function (event) { event.preventDefault(); });
    }

    /* --------------------------------------------------------------- wire */

    function loadServer () {
        return Promise.all([
            api('GET', '/api/server'),
            api('GET', '/api/credentials')
        ]).then(function (pair) {
            var hub = pair[0] || {};
            var creds = pair[1] || {};
            var note = $('#server-hub-note');
            var current = $('#server-hub-current');
            var endpoint = $('#server-endpoint');
            var endpointCurrent = $('#server-endpoint-current');
            var host = $('#server-host');
            var port = $('#server-port');
            if (note) { note.textContent = hub.note || ''; }
            if (hub.current && host && !host.value) { host.value = hub.current.hostname || 'api.5x1.com'; }
            if (hub.current && port && !port.value) { port.value = hub.current.port || '443'; }
            if (!hub.current && host && !host.value) { host.value = 'api.5x1.com'; }
            if (!hub.current && port && !port.value) { port.value = '443'; }
            if (current) {
                current.textContent = hub.current
                    ? ('Current hub ' + hub.current.hostname + ':' + hub.current.port)
                    : (hub.error || '');
            }
            if (endpoint && !endpoint.value) {
                endpoint.value = creds.endpoint || 'http://joap.5x1.com:80';
            }
            if (endpointCurrent) {
                endpointCurrent.textContent = creds.endpoint
                    ? ('Current endpoint ' + creds.endpoint)
                    : (creds.error || '');
            }
        });
    }

    function saveHub () {
        return ask({ title: 'Change the 5x1 Hub?', danger: true, cancel: 'Keep it', ok: 'Change it',
            text: 'If this address is wrong, Jibo is cut off from 5x1 until it’s put back. 5x1 can’t help fix anything that breaks because of a change made here.' })
            .then(function (answer) { if (answer) { return saveHubNow(); } });
    }
    function saveHubNow () {
        var host = $('#server-host');
        var port = $('#server-port');
        return api('POST', '/api/server', {
            hostname: (host && host.value.trim()) || 'api.5x1.com',
            port: (port && Number(port.value)) || 443
        }).then(function () {
            toast('Hub saved. Reboot the robot to apply it.', 'ok');
            return loadServer();
        });
    }

    function saveEndpoint () {
        return ask({ title: 'Change the update server?', danger: true, cancel: 'Keep it', ok: 'Change it',
            text: 'If this address is wrong, Jibo is cut off from 5x1 until it’s put back. 5x1 can’t help fix anything that breaks because of a change made here.' })
            .then(function (answer) { if (answer) { return saveEndpointNow(); } });
    }
    function saveEndpointNow () {
        var input = $('#server-endpoint');
        return api('POST', '/api/credentials', {
            endpoint: input ? input.value.trim() : 'http://joap.5x1.com:80'
        }).then(function (data) {
            toast('Endpoint saved.', 'ok');
            var current = $('#server-endpoint-current');
            if (current && data && data.endpoint) {
                current.textContent = 'Current endpoint ' + data.endpoint;
            }
        });
    }

    var panelMeta = {
        status: {
            title: 'Status',
            actions: [{ action: 'refresh-status', label: 'Refresh' }]
        },
        screen: {
            title: 'Screen',
            actions: [{ action: 'screen-refresh', label: 'Refresh' }]
        },
        photos: {
            title: 'Photos',
            actions: [{ action: 'refresh-photos', label: 'Refresh' }]
        },
        people: {
            title: 'People',
            actions: [{ action: 'refresh-people', label: 'Refresh' }]
        },
        reports: {
            title: 'Personal Reports',
            actions: [{ action: 'refresh-reports', label: 'Refresh' }]
        },
        store: { title: 'Store', actions: [{ action: 'refresh-store', label: 'Refresh' }] },
        etc: {
            title: 'More',
            actions: [{ action: 'refresh-etc', label: 'Refresh' }]
        },
    };

    var loaders = {
        status: loadStatus,
        screen: loadScreen,
        photos: loadPhotos,
        people: loadPeople,
        reports: function () { return Promise.all([loadPeople(), loadUnits()]); },
        store: themeUI.loadStore,
        etc: loadEtc
    };

    function renderToolbar (name) {
        var meta = panelMeta[name] || panelMeta.status;
        $('#toolbar-title').textContent = meta.title;
        var actions = $('#toolbar-actions');
        actions.innerHTML = '';
        (meta.actions || []).forEach(function (item) {
            var button = el('button', 'toolbar-action', item.label);
            button.setAttribute('data-action', item.action);
            actions.appendChild(button);
        });
    }

    function refreshPanel (name) {
        var loader = loaders[name];
        if (!loader) { return; }
        loader().catch(reportError);
    }

    // The dock's selection is one pill that slides from the old tab to the new one.
    function placeGlider () {
        var nav = $('#tabs'), glider = $('#tab-glider'), tab = nav.querySelector('.tab.is-active');
        if (!tab || !tab.offsetWidth) { nav.classList.remove('has-glider'); return; }
        var from = parseFloat(glider.getAttribute('data-x')), distance = tab.offsetLeft - from;
        // Springy: the CSS curve overshoots by a share of the distance; landing on an end tab stretches the dock's box with it.
        var visible = Array.prototype.filter.call(nav.querySelectorAll('.tab'), function (t) { return t.offsetWidth; });
        var toEdge = (distance > 0 && tab === visible[visible.length - 1]) || (distance < 0 && tab === visible[0]);
        if (nav.classList.contains('has-glider') && toEdge && window.requestAnimationFrame) {
            // The box's edge follows the selector frame by frame: it stretches only as far as the selector overshoots its spot.
            var back = $('#dock-back'), right = distance > 0, end = performance.now() + 800, run = back.run = {};
            back.style.transformOrigin = right ? 'left center' : 'right center';
            var follow = function () {
                var g = glider.getBoundingClientRect(), n = nav.getBoundingClientRect();
                var spot = n.left + nav.clientLeft + tab.offsetLeft, past = right ? g.left - spot : spot - g.left;
                if (back.run !== run) { return; } // a newer switch took over
                back.style.transform = past > 0 ? 'scaleX(' + (1 + past / back.offsetWidth) + ')' : '';
                if (performance.now() < end) { requestAnimationFrame(follow); } else { back.style.transform = ''; }
            };
            requestAnimationFrame(follow);
        }
        glider.setAttribute('data-x', tab.offsetLeft);
        glider.style.width = tab.offsetWidth + 'px';
        glider.style.transform = 'translateX(' + tab.offsetLeft + 'px)';
        if (!nav.classList.contains('has-glider')) { void glider.offsetWidth; nav.classList.add('has-glider'); } // first placement doesn't slide in from the left
    }
    window.addEventListener('resize', placeGlider);

    function showPanel (name) {
        if (name === 'themes' || name === 'skills') { name = 'store'; }
        if (!loaders[name]) { name = 'status'; }
        if (name !== 'screen') { stopScreen(); }
        state.panel = name;
        document.querySelector('main').classList.toggle('is-store', name === 'store');
        renderToolbar(name);
        var tabs = document.querySelectorAll('.tab');
        for (var i = 0; i < tabs.length; i++) {
            tabs[i].classList.toggle('is-active', tabs[i].getAttribute('data-panel') === name);
        }
        var panels = document.querySelectorAll('.panel');
        for (var p = 0; p < panels.length; p++) {
            panels[p].classList.toggle('is-active', panels[p].id === 'panel-' + name);
        }
        placeGlider();
        if (location.hash.slice(1) !== name) { location.hash = name; }
        refreshPanel(name);
    }

    var actions = {
        'refresh-status': loadStatus,
        'screen-refresh': loadScreen,
        'screen-fullscreen': function () {
            var frame = $('#screen-frame');
            var on = !frame.classList.contains('is-full');
            frame.classList.toggle('is-full', on);
            // Phones without the Fullscreen API (iPhone) still get the page-filling layout from the class.
            if (on && frame.requestFullscreen) { frame.requestFullscreen().catch(function () {}); }
            if (!on && document.fullscreenElement) { document.exitFullscreen().catch(function () {}); }
        },
        'refresh-photos': loadPhotos,
        'refresh-people': loadPeople,
        'refresh-store': function () { return themeUI.refreshStore(); },
        'refresh-reports': function () { return loaders.reports(); },
        'refresh-etc': loadEtc,
        'open-advanced': function () {
            // Deliberately discouraging: these settings can cut Jibo off from 5x1 or stop him moving.
            return ask({ title: 'These settings are for developers', danger: true, cancel: 'Take me back', ok: 'Open Advanced',
                text: 'Most people never need anything here. Changing these can stop Jibo from understanding you, updating or moving. 5x1 can’t help fix anything that breaks because of a change made here.',
                input: { label: 'Passcode', placeholder: '4-digit passcode' } }).then(function (answer) {
                if (!answer) { return; }
                // Keeps people from wandering in; anyone can read it in this file, so it isn't security.
                if (answer.value !== '1343') { toast('That passcode isn’t right.', 'error'); return; }
                return openAdvanced();
            });
        },
        'open-advanced-now': function () {
            $('#advanced').hidden = false;
            return Promise.all([
                loadServer(),
                api('GET', '/api/people').then(function (people) {
                    var robot = (people.members || []).filter(function (m) { return m.isJibo && m.created; })[0];
                    $('#robot-birthday').value = robot ? new Date(robot.created).toISOString().slice(0, 10) : '';
                })
            ]);
        },
        'close-advanced': function () { $('#advanced').hidden = true; },
        'save-robot-birthday': function () {
            return api('POST', '/api/people/robot-birthday', { birthday: $('#robot-birthday').value }).then(function () {
                toast('Birthday saved.', 'ok');
            });
        },
        'bbfw-update': function () {
            return ask({ title: 'Update Jibo’s body firmware now?', text: 'He stops moving for a few minutes and then restarts. Keep him plugged in.', cancel: 'Not now', ok: 'Update', danger: true }).then(function (ok) {
                if (!ok) { return; }
                return api('POST', '/api/body-firmware').then(function () {
                    $('#advanced').hidden = true;
                    toast('Updating body firmware. Jibo restarts when it’s done.', 'ok');
                });
            });
        },
        'save-hub': saveHub,
        'save-endpoint': saveEndpoint,
        'save-units': saveUnits,
        'save-wake-time': saveWakeTime,
        'add-person': function () {
            var first = $('#people-new-first');
            var last = $('#people-new-last');
            var gender = $('#people-new-gender');
            var firstName = first ? first.value.trim() : '';
            if (!firstName) {
                toast('First name is required.', 'error');
                return;
            }
            return api('POST', '/api/people', {
                firstName: firstName,
                lastName: last ? last.value.trim() : '',
                gender: gender ? gender.value : 'unknown'
            }).then(function (data) {
                if (first) { first.value = ''; }
                if (last) { last.value = ''; }
                if (gender) { gender.value = 'unknown'; }
                toast('Person added.', 'ok');
                renderPeople(data);
            });
        },
        'save-person': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            if (!memberId) { return; }
            var first = document.querySelector('.people-first[data-member-id="' + memberId + '"]');
            var last = document.querySelector('.people-last[data-member-id="' + memberId + '"]');
            var gender = document.querySelector('.people-gender[data-member-id="' + memberId + '"]');
            var birthday = document.querySelector('.people-birthday[data-member-id="' + memberId + '"]');
            var firstName = first ? first.value.trim() : '';
            if (!firstName) {
                toast('First name is required.', 'error');
                return;
            }
            return api('PUT', '/api/people', {
                id: memberId,
                firstName: firstName,
                lastName: last ? last.value.trim() : '',
                gender: gender ? gender.value : 'unknown',
                birthday: birthday ? birthday.value : ''
            }).then(function (data) {
                toast('Person updated.', 'ok');
                renderPeople(data);
            });
        },
        'make-owner': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            if (!memberId) { return; }
            return ask({ title: 'Make this person the Loop owner?', text: 'The previous owner becomes a regular member.', ok: 'Make owner' }).then(function (ok) {
                if (!ok) { return; }
                return api('POST', '/api/people/owner', { id: memberId }).then(function (data) {
                    toast('Owner updated. Restart Be if Who-am-I still names the old owner.', 'ok');
                    renderPeople(data);
                });
            });
        },
        'remove-person': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            if (!memberId) { return; }
            return ask({ title: 'Remove this person from the Loop?', cancel: 'Keep', ok: 'Remove', danger: true }).then(function (ok) {
                if (!ok) { return; }
                return api('DELETE', '/api/people?id=' + encodeURIComponent(memberId)).then(function (data) {
                    toast('Person removed.', 'ok');
                    renderPeople(data);
                });
            });
        },
        'pick-person-photo': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            if (!memberId) { return; }
            var input = $('#people-photo-file');
            input.setAttribute('data-member-id', memberId);
            input.click();
        },
        'save-calendar': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            if (!memberId) { return; }
            var url = document.querySelector('.people-calendar-url[data-member-id="' + memberId + '"]');
            var enabled = document.querySelector('.people-calendar-enabled[data-member-id="' + memberId + '"]');
            var icalUrl = url ? url.value.trim() : '';
            var body = { id: memberId, isEnabled: !enabled || enabled.checked };
            if (icalUrl) { body.icalUrl = icalUrl; }
            return api('PUT', '/api/people/calendar', body).then(function (data) {
                toast('Calendar saved.', 'ok');
                renderPeople(data);
            });
        },
        'test-calendar': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            if (!memberId) { return; }
            var url = document.querySelector('.people-calendar-url[data-member-id="' + memberId + '"]');
            var icalUrl = url ? url.value.trim() : '';
            var body = { id: memberId };
            if (icalUrl) { body.icalUrl = icalUrl; }
            return api('POST', '/api/people/calendar/test', body).then(function (data) {
                var probe = data.calendarTest || {};
                if (probe.ok) {
                    var count = typeof probe.todayEventCount === 'number' ? probe.todayEventCount : 0;
                    toast('Calendar looks good. ' + count + ' event' + (count === 1 ? '' : 's') + ' today.', 'ok');
                } else {
                    toast(probe.error || 'Calendar test failed.', 'error');
                }
                renderPeople(data);
            });
        },
        'save-work': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            var input = document.querySelector('.people-work-address[data-member-id="' + memberId + '"]');
            var address = input ? input.value.trim() : '';
            var mode = document.querySelector('.people-commute-mode[data-member-id="' + memberId + '"]');
            if (!memberId || !address) { toast('Enter a work address.', 'error'); return; }
            toast('Looking up the address…');
            return api('PUT', '/api/people/work', { id: memberId, address: address, mode: mode ? mode.value : undefined }).then(function (data) {
                toast('Work address saved.', 'ok');
                renderPeople(data);
            });
        },
        'clear-work': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            if (!memberId) { return; }
            return ask({ title: 'Remove this work address?', cancel: 'Keep', ok: 'Remove', danger: true }).then(function (ok) {
                if (!ok) { return; }
                return api('DELETE', '/api/people/work?id=' + encodeURIComponent(memberId)).then(function (data) {
                    toast('Work address removed.', 'ok');
                    renderPeople(data);
                });
            });
        },
        'save-home': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            var input = document.querySelector('.people-home-address[data-member-id="' + memberId + '"]');
            var address = input ? input.value.trim() : '';
            if (!memberId || !address) { toast('Enter a home address.', 'error'); return; }
            toast('Looking up the address…');
            return api('PUT', '/api/people/home', { id: memberId, address: address }).then(function (data) {
                toast('Home address saved.', 'ok');
                renderPeople(data);
            });
        },
        'clear-home': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            if (!memberId) { return; }
            return ask({ title: 'Remove this home address?', cancel: 'Keep', ok: 'Remove', danger: true }).then(function (ok) {
                if (!ok) { return; }
                return api('DELETE', '/api/people/home?id=' + encodeURIComponent(memberId)).then(function (data) {
                    toast('Home address removed.', 'ok');
                    renderPeople(data);
                });
            });
        },
        'save-news': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            if (!memberId) { return; }
            var boxes = document.querySelectorAll('.news-topic[data-member-id="' + memberId + '"]');
            var disabled = [];
            for (var i = 0; i < boxes.length; i++) {
                if (!boxes[i].checked) { disabled.push(boxes[i].value); }
            }
            if (boxes.length && disabled.length === boxes.length) { toast('Leave at least one topic on.', 'error'); return; }
            return api('PUT', '/api/people/news', { id: memberId, disabledTopics: disabled }).then(function (data) {
                toast('News topics saved.', 'ok');
                renderPeople(data);
            });
        },
        'clear-calendar': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            if (!memberId) { return; }
            return ask({ title: 'Remove this personal calendar?', cancel: 'Keep', ok: 'Remove', danger: true }).then(function (ok) {
                if (!ok) { return; }
                return api('DELETE', '/api/people/calendar?id=' + encodeURIComponent(memberId)).then(function (data) {
                    toast('Calendar removed.', 'ok');
                    renderPeople(data);
                });
            });
        },
        'clear-person-photo': function (button) {
            var memberId = button && button.getAttribute('data-member-id');
            if (!memberId) { return; }
            return api('DELETE', '/api/people/photo?id=' + encodeURIComponent(memberId))
                .then(function (data) {
                    toast('Profile photo cleared.', 'ok');
                    renderPeople(data);
                });
        },
        'add-store': themeUI.addSource,
        'close-theme-details': themeUI.closeDetails

    };

    document.addEventListener('change', function (event) {
        if (event.target && event.target.name === 'temperature-unit') {
            // Update highlight only — do not reset radios from saved state.
            var inputs = document.querySelectorAll('input[name="temperature-unit"]');
            for (var i = 0; i < inputs.length; i++) {
                var label = inputs[i].parentNode;
                if (label && label.classList) {
                    label.classList.toggle('is-selected', inputs[i].checked);
                }
            }
        }
    });

    document.addEventListener('click', function (event) {
        var target = event.target.closest ? event.target.closest('[data-action]') : null;
        if (!target) { return; }
        var action = actions[target.getAttribute('data-action')];
        if (!action) { return; }
        var result = action(target);
        if (result && result.catch) { result.catch(reportError); }
    });

    $('#tabs').addEventListener('click', function (event) {
        var tab = event.target.closest('.tab');
        if (tab) { showPanel(tab.getAttribute('data-panel')); }
    });

    $('#theme-file').addEventListener('change', function (event) {
        if (event.target.files.length) { themeUI.upload(event.target.files[0]); }
        event.target.value = '';
    });

    $('#people-photo-file').addEventListener('change', function (event) {
        var memberId = event.target.getAttribute('data-member-id');
        if (memberId && event.target.files.length) {
            uploadPersonPhoto(memberId, event.target.files[0]);
        }
        event.target.value = '';
        event.target.removeAttribute('data-member-id');
    });

    // Dropping a file anywhere else should not navigate away from the page.
    window.addEventListener('dragover', function (event) { event.preventDefault(); });
    window.addEventListener('drop', function (event) { event.preventDefault(); });

    // The QR codes on Jibo's screen link straight to a page, a section of More (#group-chat) or a person's reports (#reports/<id>).
    function openLink (name) {
        if (name.indexOf('reports/') === 0) { reportsPersonId = decodeURIComponent(name.slice(8)); name = 'reports'; }
        var section = /^group-[a-z]+$/.test(name) && document.getElementById(name);
        if (section) { name = 'etc'; }
        showPanel(name);
        if (section) { loaders.etc().catch(function () {}).then(function () { section.scrollIntoView({ block: 'start' }); }); }
    }
    window.addEventListener('hashchange', function () {
        var name = location.hash.slice(1);
        if (/^(reports\/|group-)/.test(name) || (loaders[name] || name === 'themes' || name === 'skills') && name !== state.panel) { openLink(name); }
    });

    setInterval(function () {
        api('GET', '/api/status').then(function (data) {
            setLive(true);
            var skill = $('#status-skill .value'); if (skill) { skill.textContent = data.skill || 'Unknown'; }   // keep the running skill current
        }).catch(function () { setLive(false); });
        if (state.panel === 'etc') { loadMode().catch(function () {}); }   // an outage can start or end
    }, 15000);

    bindScreenInput();

    $('#reports-person').addEventListener('change', function (event) {
        reportsPersonId = event.target.value;
        renderReports(reportsData);
    });

    document.addEventListener('visibilitychange', function () {
        if (state.panel !== 'screen') { return; }
        if (document.hidden) {
            stopScreen();
        } else {
            loadScreen().catch(reportError);
        }
    });

    openLink(location.hash.slice(1) || 'status');
}());
