'use strict';

/**
 * BEacon HTTP server: static UI out of public/ plus a small JSON API.
 *
 * Runnable on its own for development against a plain repo checkout:
 *
 *     node @be/be/beacon/server.js [port]
 */

const http = require('http');
const services = require('./lib/services');
const url = require('url');
const path = require('path');
const querystring = require('querystring');

const paths = require('./lib/paths');
const u = require('./lib/http-util');
const photos = require('./lib/photos');
const themes = require('./lib/themes');
const themePackage = require('./lib/theme-package');
const skills = require('./lib/skills');
const customSkills = require('./lib/custom-skills');
const voices = require('./lib/voices');
const menuLayout = require('./lib/menu-layout');
const system = require('./lib/system');
const ota = require('./lib/ota');
const location = require('./lib/location');
const units = require('./lib/units');
const speechLanguage = require('./lib/speech-language');
const wakeTime = require('./lib/wake-time');
const skillOffers = require('./lib/skill-offers');
const bluetoothChime = require('./lib/bluetooth-chime');
const captions = require('./lib/captions');
const people = require('./lib/people');
const calendars = require('./lib/calendars');
const commute = require('./lib/commute');
const newsTopics = require('./lib/news-topics');
const screen = require('./lib/screen');
const setup = require('./lib/setup');
const orchestra = require('./lib/orchestra');
const homeassistant = require('./lib/homeassistant');
const cameraStream = require('./lib/camera-stream-http');
const cameraController = require('./lib/camera-stream');
const battery = require('./lib/battery-http');
const phoneBattery = require('./lib/phone-battery');
const telemetry = require('./lib/telemetry-http');
const sleep = require('./lib/sleep-http');
const speaker = require('./lib/speaker-http');
const agentSettings = require('./lib/agent-settings');
const agentProvider = require('./lib/agent-provider');
const agentMemory = require('./lib/agent-memory');
const skillSettings = require('./lib/skill-settings');
const password = require('./lib/password');
const plex = require('./lib/plex');
// An installed custom skill that has settings, by package name.
function settingsSkill (id) {
    const item = customSkills.inventory().skills.filter(s => s.packageName === id)[0];
    if (!item || !item.manifest.settings) { throw fail('That skill has no settings.', 404); }
    return item;
}
const jibosync = require('./lib/jibosync');

const MAX_UPLOAD = 256 * 1024 * 1024;
const MAX_IMAGE = 16 * 1024 * 1024;

function handleError (res, err) {
    if (res.finished || (res.connection && res.connection.destroyed)) { return; }
    if (res.headersSent) { res.destroy(); return; }
    const status = (err && err.status) || 500;
    // Errors we raise deliberately carry a status; anything else is a bug.
    if (!err || !err.status) {
        console.error('[beacon] request failed:', err);
    }
    u.sendError(res, status, u.errorMessage(err), err && err.detail);
}

function fail (message, status) {
    const err = new Error(message);
    err.status = status || 400;
    return err;
}

/** Wrap a handler so thrown errors and rejected promises become JSON errors. */
function guard (fn) {
    return function (req, res, query) {
        try {
            const pathname = url.parse(req.url).pathname;
            if (!voices.ENABLED && /^\/api\/voices\//.test(pathname)) { req.resume(); throw fail('Custom voices are turned off.', 404); }
            const result = fn(req, res, query);
            if (result && typeof result.then === 'function') {
                result.catch((err) => handleError(res, err));
            }
        } catch (err) {
            handleError(res, err);
        }
    };
}

function sendPeople (res, snapshotPromise) {
    return Promise.resolve(snapshotPromise)
        .then((data) => calendars.attachStatus(data))
        // Both only add fields to the snapshot; side by side so a slow cloud costs one read timeout, not two.
        .then((data) => Promise.all([commute.attach(data), newsTopics.attach(data)]).then(() => data))
        .then((data) => u.sendJson(res, 200, data));
}

// JiboSync's robot-to-robot calls share household faces and voices: only answer this Wi-Fi
// (reads also need this robot's cluster id, checked in lib/jibosync.js).
function lanOnly (req) {
    if (!jibosync.isLanAddress(req.socket && req.socket.remoteAddress)) throw fail('JiboSync only answers robots on this Wi-Fi.', 403);
}

// Be's page starts both BEacon and offline-mode, so this is the running one.
function offlineMode () { return require('../offline-mode'); }
function modeFacts (s) { return { mode: s.mode, installed: s.installed, running: s.running, outage: s.outage }; }

const routes = {
    'GET /api/jibosync/info': guard((req, res) => { lanOnly(req); return jibosync.info(req.headers[jibosync.CLUSTER_HEADER]).then(data => u.sendJson(res, 200, data)); }),
    'GET /api/jibosync/person': guard((req, res, query) => { lanOnly(req); return jibosync.person(req.headers[jibosync.CLUSTER_HEADER], query.id).then(data => u.sendJson(res, 200, data)); }),
    'GET /api/jibosync/status': guard((req, res) => { u.sendJson(res, 200, jibosync.status()); }),
    'POST /api/jibosync/sync': guard((req, res) => { req.resume(); jibosync.sync('Sync now'); u.sendJson(res, 202, jibosync.status()); }),
    'POST /api/jibosync/add': guard((req, res) => u.readJson(req).then(body => jibosync.add(body && body.robotId)).then(data => u.sendJson(res, 200, data))),
    'POST /api/jibosync/remove': guard((req, res) => u.readJson(req).then(body => jibosync.removeRobot(body && body.robotId)).then(data => u.sendJson(res, 200, data))),
    'POST /api/jibosync/join': guard((req, res) => { lanOnly(req); return u.readJson(req).then(body => u.sendJson(res, 200, jibosync.join(body))); }),
    'POST /api/jibosync/leave': guard((req, res) => { lanOnly(req); req.resume(); u.sendJson(res, 200, jibosync.leave()); }),
    // Music › Plex: link with a plex.tv/link code (GET polls it), or type the server's address; browse and play.
    'GET /api/plex': guard((req, res) => plex.check().catch(error => { throw fail(plex.message(error), 502); }).then(data => u.sendJson(res, 200, data))),
    'POST /api/plex/link': guard((req, res) => { req.resume(); return plex.startLink().catch(error => { throw fail(plex.message(error), 502); }).then(data => u.sendJson(res, 200, data)); }),
    'POST /api/plex/server': guard((req, res) => u.readJson(req, 4096).then(body => plex.setServer(body && body.address)).then(data => u.sendJson(res, 200, data))),
    // The account's music libraries (server + library); the owner picks the one Jibo plays from.
    'GET /api/plex/libraries': guard((req, res) => plex.libraries().catch(error => { throw fail(plex.message(error), 502); }).then(items => u.sendJson(res, 200, { items: items }))),
    'POST /api/plex/library': guard((req, res) => u.readJson(req, 4096).then(body => plex.chooseLibrary(body)).then(data => u.sendJson(res, 200, data))),
    'DELETE /api/plex': guard((req, res) => { u.sendJson(res, 200, plex.disconnect()); }),
    'GET /api/agent/settings': guard((req, res) => { u.sendJson(res, 200, agentSettings.status()); }),
    'POST /api/agent/settings': guard((req, res) => {
        return u.readJson(req, 8192).then(body => u.sendJson(res, 200, agentSettings.save(body)));
    }),
    // Agent Mode's memory: read it, delete one note (?id=), or clear it all. Kept even while memory is turned off.
    'GET /api/agent/memory': guard((req, res) => { u.sendJson(res, 200, { entries: agentMemory.list() }); }),
    'DELETE /api/agent/memory': guard((req, res, query) => {
        if (!query.id) throw fail('Missing id.', 400);
        u.sendJson(res, 200, { entries: agentMemory.remove(String(query.id)) });
    }),
    'DELETE /api/agent/memory/all': guard((req, res) => { u.sendJson(res, 200, { entries: agentMemory.clear() }); }),
    'POST /api/agent/models': guard((req, res) => {
        return u.readJson(req, 8192).then(body => agentProvider.models(body)).then(data => u.sendJson(res, 200, data));
    }),
    'POST /api/sleep': guard(sleep.sleep),
    'GET /api/camera-stream/settings': guard((req, res) => {
        u.sendJson(res, 200, cameraController.settings());
    }),
    'POST /api/camera-stream/settings': guard((req, res) => {
        return u.readJson(req, 4096).then(body => cameraController.configure(body && body.enabled))
            .then(data => u.sendJson(res, 200, data));
    }),
    'GET /api/password': guard((req, res) => { u.sendJson(res, 200, { enabled: password.enabled() }); }),
    // Set or change (the gate already asked for the current password), or turn off with { password: null }.
    'POST /api/password': guard((req, res) => u.readJson(req, 4096).then(body => {
        if (body && body.password === null) { password.clear(); res.setHeader('Set-Cookie', password.cookie(null)); return u.sendJson(res, 200, { enabled: false }); }
        return password.set(body && body.password, req).then(id => { res.setHeader('Set-Cookie', password.cookie(id)); u.sendJson(res, 200, { enabled: true }); });
    })),
    'POST /api/login': guard((req, res) => u.readJson(req, 4096).then(body => password.login(body && body.password, req, !(body && body.remember === false)).then(id => {
        res.setHeader('Set-Cookie', password.cookie(id, !(body && body.remember === false)));
        u.sendJson(res, 200, { ok: true });
    }))),
    'POST /api/logout': guard((req, res) => { req.resume(); password.logout(req); res.setHeader('Set-Cookie', password.cookie(null)); u.sendJson(res, 200, { ok: true }); }),
    'GET /api/advanced-security': guard((req, res) => { u.sendJson(res, 200, { enabled: require('./lib/advanced-security').get() }); }),
    'POST /api/advanced-security': guard((req, res) => {
        return u.readJson(req, 4096).then(body => u.sendJson(res, 200, { enabled: require('./lib/advanced-security').set(body && body.enabled) }));
    }),
    // More › Remote access (Tailscale): on/off, the sign-in link, Jibo's tailnet address, and signing out.
    'GET /api/tailscale': guard((req, res) => { u.sendJson(res, 200, require('./lib/tailscale').status()); }),
    'POST /api/tailscale': guard((req, res) => {
        return u.readJson(req, 4096).then(body => require('./lib/tailscale').setEnabled(body && body.enabled)).then(data => u.sendJson(res, 200, data));
    }),
    'POST /api/tailscale/sign-out': guard((req, res) => require('./lib/tailscale').signOut().then(data => u.sendJson(res, 200, data))),
    'GET /api/auto-update': guard((req, res) => { u.sendJson(res, 200, { enabled: require('./lib/auto-update').get() }); }),
    'POST /api/auto-update': guard((req, res) => {
        return u.readJson(req, 4096).then(body => u.sendJson(res, 200, { enabled: require('./lib/auto-update').set(body && body.enabled) }));
    }),
    'GET /api/beta-updates': guard((req, res) => { u.sendJson(res, 200, require('./lib/beta-updates').status()); }),
    'POST /api/beta-updates': guard((req, res) => {
        return u.readJson(req, 4096).then(body => require('./lib/beta-updates').set(body && body.enabled)).then(data => u.sendJson(res, 200, data));
    }),
    'GET /api/battery': guard(battery.status),
    'POST /api/phone-battery': guard((req, res) => u.readJson(req).then(body => {
        const reading = phoneBattery.save(body);
        phoneBattery.forward(reading); // for the personal report; failures don't matter here
        u.sendJson(res, 200, reading);
    })),
    'GET /api/telemetry': guard(telemetry.status),
    'GET /api/activity': guard(telemetry.activity),
    // Home Assistant's media player (Jibo as a speaker).
    'GET /api/speaker': guard(speaker.status),
    'POST /api/speaker': guard(speaker.command),
    'GET /api/camera-stream/status': guard(cameraStream.status),
    'POST /api/camera-stream/control': guard(cameraStream.command),
    'GET /api/camera-stream/image': guard(cameraStream.image),
    'GET /api/camera-stream/video': guard(cameraStream.stream),
    'GET /api/status': guard((req, res) => {
        // beReady: Be has fully started (a current skill); Advanced Security Mode opens SSH while it isn't.
        // remoteUrl: Jibo's Tailscale address while it's on and signed in; BEep saves it as his remote address.
        u.sendJson(res, 200, Object.assign(system.status(), { battery: battery.summary(), beReady: !!(global.be && global.be.currentSkill),
            remoteUrl: require('./lib/tailscale').remoteUrl() }));
    }),

    'GET /api/skills': guard((req, res) => {
        u.sendJson(res, 200, skills.list());
    }),

    'POST /api/skills/install': guard((req, res) => {
        return u.readJson(req, 4096).then(body => customSkills.install(body.entryId, body.requestId, body.accept)).then(data => u.sendJson(res, 200, data));
    }),
    'GET /api/skills/custom': guard((req, res) => { u.sendJson(res, 200, customSkills.inventory()); }),
    'GET /api/skills/progress': guard((req, res, query) => { u.sendJson(res, 200, customSkills.progress(query.id)); }),
    'PUT /api/skills/upload': guard((req, res, query) => {
        return u.readBody(req, themePackage.MAX_ZIP, 120000).then(buf => customSkills.upload(buf, query.name, String(query.accept || '').split(','))).then(data => u.sendJson(res, 200, data));
    }),
    // A custom skill's own settings (manifest "settings"): read, save text/switches/sliders, upload or clear a file.
    'GET /api/skills/settings': guard((req, res, query) => {
        const item = settingsSkill(query.id);
        u.sendJson(res, 200, { settings: item.manifest.settings, values: skillSettings.values(item) });
    }),
    'POST /api/skills/settings': guard((req, res, query) => {
        return u.readJson(req, 64 * 1024).then(body => u.sendJson(res, 200, { values: skillSettings.save(settingsSkill(query.id), body && body.values) }));
    }),
    'PUT /api/skills/settings/file': guard((req, res, query) => {
        const item = settingsSkill(query.id);
        return u.readBody(req, skillSettings.FILES.music.max, 120000).then(buf => u.sendJson(res, 200, { values: skillSettings.saveFile(item, query.setting, query.name, buf) }));
    }),
    'GET /api/skills/settings/file': guard((req, res, query) => {
        const value = skillSettings.values(settingsSkill(query.id))[query.setting];
        if (typeof value !== 'string') { throw fail('No file is set.', 404); }
        const types = { '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg' };
        u.serveFile(req, res, value, { contentType: types[require('path').extname(value).toLowerCase()] });
    }),
    'DELETE /api/skills/settings/file': guard((req, res, query) => {
        u.sendJson(res, 200, { values: skillSettings.clearFile(settingsSkill(query.id), query.setting) });
    }),
    'DELETE /api/skills': guard((req, res, query) => { return customSkills.remove(query.id, query.data === '1').then(data => u.sendJson(res, 200, data)); }),
    'GET /api/skills/asset': guard((req, res, query) => { u.serveFile(req, res, customSkills.asset(query.id, query.name), { contentType: 'image/png' }); }),
    'GET /api/menu': guard((req, res) => { u.sendJson(res, 200, menuLayout.inventory()); }),
    'POST /api/menu/favorite': guard((req, res) => { return u.readJson(req, 4096).then(body => u.sendJson(res, 200, menuLayout.setFavorite(body && body.id || null))); }),
    'GET /api/menu/icon': guard((req, res, query) => { u.serveFile(req, res, menuLayout.icon(query.name), { contentType: 'image/png' }); }),

    'GET /api/photos': guard((req, res) => {
        return photos.scan().then((result) => u.sendJson(res, 200, result));
    }),

    'GET /api/photos/file': guard((req, res, query) => {
        photos.serve(req, res, query.id, query.download === '1' || query.download === 'true');
    }),

    'DELETE /api/photos': guard((req, res, query) => {
        return photos.remove(query.id).then((result) => u.sendJson(res, 200, result));
    }),

    'GET /api/store': guard((req, res) => { u.sendJson(res, 200, themes.catalog()); }),
    'GET /api/store/details': guard((req, res, query) => {
        const skill = customSkills.details(query.id) || voices.details(query.id);
        return Promise.resolve(skill || themes.details(query.id)).then(data => u.sendJson(res, 200, data));
    }),
    'GET /api/store/banner': guard((req, res, query) => {
        return themes.banner(query.id).then(file => {
            if (!file) { u.sendJson(res, 404, { error: 'No banner is available' }); return; }
            // The page asks with the listing's release in the URL, so the browser can keep it: the Store opens without re-downloading banners.
            res.setHeader('Cache-Control', 'private, max-age=604800');
            u.serveFile(req, res, file, { contentType: /\.jpg$/.test(file) ? 'image/jpeg' : 'image/png', noCache: false });
        });
    }),
    'POST /api/store/refresh': guard((req, res) => {
        return u.readJson(req, 4096).then(body => themes.refresh(body.id, body.automatic)).then(data => u.sendJson(res, 200, data));
    }),
    'POST /api/store/star': guard((req, res) => {
        return u.readJson(req, 4096).then(body => themes.star(body.id, body.starred)).then(data => u.sendJson(res, 200, data));
    }),
    'GET /api/store/sources': guard((req, res) => { u.sendJson(res, 200, themes.catalog().sources); }),
    'POST /api/store/sources': guard((req, res) => {
        return u.readJson(req, 4096).then(body => themes.addSource(body.url)).then(data => u.sendJson(res, 200, data));
    }),
    'DELETE /api/store/sources': guard((req, res, query) => {
        return themes.removeSource(query.id).then(data => u.sendJson(res, 200, data));
    }),
    'GET /api/themes': guard((req, res) => { u.sendJson(res, 200, themes.inventory()); }),
    'GET /api/themes/progress': guard((req, res, query) => { u.sendJson(res, 200, themes.progress(query.id)); }),
    'POST /api/themes/install': guard((req, res) => {
        return u.readJson(req, 4096).then(body => themes.install(body.entryId, body.themeId, body.requestId)).then(data => u.sendJson(res, 200, data));
    }),
    // One ZIP button: the manifest's type decides whether it installs as a theme or a skill.
    'PUT /api/store/upload': guard((req, res, query) => {
        return u.readBody(req, themePackage.MAX_ZIP, 120000).then(buf => themePackage.unzip(buf, { skill: true })
            .then(files => themePackage.manifest(files['manifest.json']).type)
            .then(type => { if (type === 'voice' && !voices.ENABLED) { throw fail('Custom voices are turned off.'); } return type; })
            .then(type => (type === 'skill' ? customSkills : type === 'voice' ? voices : themes).upload(buf, query.name, String(query.accept || '').split(','), query.accept === undefined).then(data => Object.assign({ type: type }, data))))
            .then(data => u.sendJson(res, 200, data));
    }),
    'GET /api/voices': guard((req, res) => { u.sendJson(res, 200, voices.ENABLED ? Object.assign({ enabled: true }, voices.inventory()) : { enabled: false, voices: [], active: null }); }),
    'GET /api/voices/progress': guard((req, res, query) => { u.sendJson(res, 200, voices.progress(query.id)); }),
    'POST /api/voices/install': guard((req, res) => {
        return u.readJson(req, 4096).then(body => voices.install(body.entryId, body.requestId)).then(data => u.sendJson(res, 200, data));
    }),
    // A theme's suggested voice (its manifest "voice" GitHub link), after the owner says yes.
    'POST /api/voices/theme': guard((req, res) => {
        return u.readJson(req, 4096).then(body => {
            const theme = themes.inventory().themes.filter(t => t.id === body.themeId)[0];
            if (!theme || !theme.manifest.voice) { throw themePackage.fail('This theme has no voice'); }
            return voices.installFromTheme(theme.manifest.voice, theme.manifest.name);
        }).then(data => u.sendJson(res, 200, data));
    }),
    'POST /api/voices/apply': guard((req, res) => {
        return u.readJson(req, 4096).then(body => voices.activate(body.id === undefined ? null : body.id)).then(data => {
            u.sendJson(res, 200, data);
            // Let the owner hear the new voice.
            try { require('jibo').tts.speak(data.active ? 'Hi! This is my new voice.' : 'Hi! I am back to my normal voice.').catch(() => {}); } catch (err) { /* not on a robot */ }
        });
    }),
    'DELETE /api/voices': guard((req, res, query) => { return voices.remove(query.id).then(data => u.sendJson(res, 200, data)); }),
    'GET /api/voices/asset': guard((req, res, query) => {
        u.serveFile(req, res, voices.asset(query.id, query.name), { contentType: query.name === 'breath.mp3' ? 'audio/mpeg' : 'image/png' });
    }),
    'PUT /api/themes/upload': guard((req, res, query) => {
        return u.readBody(req, themePackage.MAX_ZIP, 120000).then(buf => themes.upload(buf, query.name)).then(data => u.sendJson(res, 200, data));
    }),
    'POST /api/themes/apply': guard((req, res) => {
        return u.readJson(req, 4096).then(body => themes.activate(body.id === undefined ? null : body.id, body.mix)).then(data => u.sendJson(res, 200, data));
    }),
    'DELETE /api/themes': guard((req, res, query) => {
        return themes.remove(query.id).then(data => u.sendJson(res, 200, data));
    }),
    'GET /api/themes/asset': guard((req, res, query) => {
        u.serveFile(req, res, themes.asset(query.id, query.name), { contentType: /\.svg$/.test(query.name) ? 'image/svg+xml' : 'image/png' });
    }),

    'GET /api/services': guard((req, res) => services.list().then(list => u.sendJson(res, 200, { services: list }))),
    'GET /api/server': guard((req, res) => {
        u.sendJson(res, 200, system.serverConfig());
    }),

    'POST /api/server': guard((req, res) => {
        return u.readJson(req).then((body) => {
            u.sendJson(res, 200, system.setServer(body));
        });
    }),

    'GET /api/credentials': guard((req, res) => {
        u.sendJson(res, 200, system.credentialsState());
    }),

    'POST /api/credentials': guard((req, res) => {
        return u.readJson(req).then((body) => {
            u.sendJson(res, 200, system.setCredentialsEndpoint(body));
        });
    }),

    'GET /api/location': guard((req, res) => {
        return location.current().then((result) => commute.homeAddress().then((home) => {
            result.homeAddress = home.address;
            result.commuteAvailable = home.available;
            u.sendJson(res, 200, result);
        }));
    }),

    'PUT /api/location/address': guard((req, res) => {
        return u.readJson(req).then((body) => commute.setHome(body && body.address))
            .then((result) => u.sendJson(res, 200, result));
    }),

    'PUT /api/people/work': guard((req, res) => {
        return u.readJson(req).then((body) => sendPeople(res, commute.setWork(body && body.id, body && body.address, body && body.mode)));
    }),

    'DELETE /api/people/work': guard((req, res, query) => {
        return sendPeople(res, commute.clearWork(query && query.id));
    }),

    'PUT /api/people/home': guard((req, res) => {
        return u.readJson(req).then((body) => sendPeople(res, commute.setPersonHome(body && body.id, body && body.address)));
    }),

    'DELETE /api/people/home': guard((req, res, query) => {
        return sendPeople(res, commute.clearPersonHome(query && query.id));
    }),

    'PUT /api/people/news': guard((req, res) => {
        return u.readJson(req).then((body) => sendPeople(res, newsTopics.set(body && body.id, body && body.disabledTopics)));
    }),

    'POST /api/location/detect': guard((req, res) => {
        return location.detect().then((result) => u.sendJson(res, 200, {
            available: true,
            location: result
        }));
    }),

    'POST /api/location': guard((req, res) => {
        return u.readJson(req).then((body) => {
            return location.apply(body && body.location).then((result) => {
                u.sendJson(res, 200, result);
            });
        });
    }),

    'GET /api/units': guard((req, res) => {
        u.sendJson(res, 200, units.get());
    }),

    'POST /api/units': guard((req, res) => {
        return u.readJson(req).then((body) => {
            u.sendJson(res, 200, units.set(body && body.temperature));
        });
    }),

    'GET /api/language': guard((req, res) => { u.sendJson(res, 200, speechLanguage.get()); }),
    'POST /api/language': guard((req, res) => u.readJson(req).then((body) => { u.sendJson(res, 200, speechLanguage.set(body && body.language)); })),
    'GET /api/bluetooth/chime': guard((req, res) => { u.sendJson(res, 200, bluetoothChime.get()); }),
    'POST /api/bluetooth/chime': guard((req, res) => u.readJson(req, 4096).then((body) => { u.sendJson(res, 200, bluetoothChime.set(body && body.sound)); })),
    'PUT /api/bluetooth/chime': guard((req, res) => u.readBody(req, bluetoothChime.MAX_WAV + 1).then((buf) => { u.sendJson(res, 200, bluetoothChime.upload(buf)); })),
    'GET /api/wake-time': guard((req, res) => { u.sendJson(res, 200, wakeTime.get()); }),
    'POST /api/wake-time': guard((req, res) => u.readJson(req).then((body) => { u.sendJson(res, 200, wakeTime.set(body && body.time)); })),
    'GET /api/captions': guard((req, res) => { u.sendJson(res, 200, { enabled: captions.get() }); }),
    'POST /api/captions': guard((req, res) => u.readJson(req, 4096).then((body) => { u.sendJson(res, 200, { enabled: captions.set(body && body.enabled) }); })),
    // 5x1 or Local: what understands Jibo's turns. Only the switch's own facts leave here, not the recent turns' words.
    'GET /api/mode': guard((req, res) => offlineMode().status().then((s) => u.sendJson(res, 200, modeFacts(s)))),
    'POST /api/mode': guard((req, res) => u.readJson(req, 4096).then((body) => {
        if (!body || (body.mode !== '5x1' && body.mode !== 'local')) { throw fail('Choose 5x1 or Local.'); }
        return offlineMode().setMode(body.mode);
    }).then((s) => u.sendJson(res, 200, modeFacts(s)))),
    'GET /api/skill-offers': guard((req, res) => { u.sendJson(res, 200, { enabled: skillOffers.enabled() }); }),
    'POST /api/skill-offers': guard((req, res) => u.readJson(req).then((body) => { u.sendJson(res, 200, skillOffers.setEnabled(body && body.enabled)); })),

    'GET /api/ota': guard((req, res) => {
        u.sendJson(res, 200, ota.state());
    }),

    'POST /api/ota/check': guard((req, res) => {
        return u.readJson(req).then((body) => {
            u.sendJson(res, 200, ota.check(body || {}));
        });
    }),

    'POST /api/ota/apply': guard((req, res) => {
        return u.readJson(req).then((body) => {
            const offer = (body && body.offer) || body;
            res.writeHead(200, {
                'Content-Type': 'application/x-ndjson',
                'Cache-Control': 'no-cache'
            });
            ota.apply(offer, (event) => {
                try { res.write(JSON.stringify(event) + '\n'); } catch (err) { /* client gone */ }
            }, (err, result) => {
                try {
                    if (err) {
                        res.write(JSON.stringify({
                            phase: 'error',
                            error: u.errorMessage(err),
                            detail: err.detail || null
                        }) + '\n');
                    } else {
                        res.write(JSON.stringify({ phase: 'done', result: result }) + '\n');
                    }
                } catch (writeErr) { /* client gone */ }
                try { res.end(); } catch (endErr) { /* already closed */ }
            });
        });
    }),

    'GET /api/people': guard((req, res) => {
        return sendPeople(res, people.list());
    }),

    'POST /api/people': guard((req, res) => {
        return u.readJson(req).then((body) => {
            return sendPeople(res, people.addMember(body));
        });
    }),

    'POST /api/people/robot-birthday': guard((req, res) => {
        return u.readJson(req).then((body) => sendPeople(res, people.setRobotBirthday(body && body.birthday)));
    }),

    'POST /api/body-firmware': guard((req, res) => {
        u.sendJson(res, 200, system.updateBodyFirmware());
    }),

    'POST /api/people/owner': guard((req, res) => {
        return u.readJson(req).then((body) => {
            return sendPeople(res, people.setOwner(body && body.id));
        });
    }),

    'PUT /api/people': guard((req, res) => {
        return u.readJson(req).then((body) => {
            // Jibo learns names in Introductions; a page left open would send back the old one.
            if (body) delete body.phoneticName;
            return sendPeople(res, people.updateMember(body && body.id, body));
        });
    }),

    'DELETE /api/people': guard((req, res, query) => {
        return sendPeople(res, people.removeMember(query && query.id));
    }),

    'PUT /api/people/calendar': guard((req, res) => {
        return u.readJson(req).then((body) => {
            const enabled = !(body && body.isEnabled === false);
            return sendPeople(res, calendars.save(body && body.id, body && body.icalUrl, enabled));
        });
    }),

    'DELETE /api/people/calendar': guard((req, res, query) => {
        return sendPeople(res, calendars.clear(query && query.id));
    }),

    'POST /api/people/calendar/test': guard((req, res) => {
        return u.readJson(req).then((body) => {
            return sendPeople(res, calendars.testFeed(body && body.id, body && body.icalUrl));
        });
    }),

    'GET /api/people/photo': guard((req, res, query) => {
        return people.readPhoto(query.id).then((buf) => {
            u.sendBuffer(res, 200, buf, 'image/jpeg');
        });
    }),

    'PUT /api/people/photo': guard((req, res, query) => {
        return u.readBody(req, people.PHOTO_MAX_BYTES).then((buf) => {
            return sendPeople(res, people.setPhoto(query && query.id, buf));
        });
    }),

    'DELETE /api/people/photo': guard((req, res, query) => {
        return sendPeople(res, people.clearPhoto(query && query.id));
    }),

    'GET /api/screen': guard((req, res) => {
        u.sendJson(res, 200, screen.state());
    }),

    'GET /api/screen.jpg': guard((req, res, query) => {
        const quality = query && query.q ? Number(query.q) : undefined;
        return screen.capture(quality).then((buf) => {
            u.sendBuffer(res, 200, buf, 'image/jpeg');
        });
    }),

    'GET /api/screen/stream': guard((req, res) => {
        screen.stream(req, res);
    }),

    'POST /api/screen/input': guard((req, res) => {
        // Whoever asked to pair must not be able to press Yes on Jibo's screen themselves.
        if (homeassistant.isPairing()) { req.resume(); throw fail('Jibo is asking about a Home Assistant pairing; answer it on the robot.', 409); }
        return u.readJson(req).then((body) => {
            return screen.input(body).then((result) => u.sendJson(res, 200, result));
        });
    }),

    'GET /api/orchestra': guard((req, res) => {
        u.sendJson(res, 200, orchestra.clock());
    }),

    'POST /api/orchestra': guard((req, res) => {
        return u.readBody(req, 4096).then((buf) => {
            return orchestra.play(orchestra.commandFromBody(buf)).then((result) => {
                u.sendJson(res, 200, result);
            });
        });
    }),

    'GET /api/setup': guard((req, res) => {
        u.sendJson(res, 200, setup.state());
    }),

    'POST /api/setup/update': guard((req, res) => {
        setup.update((err, result) => {
            if (err) {
                handleError(res, err);
                return;
            }
            u.sendJson(res, 200, result);
        });
    }),

    'POST /api/setup/finish': guard((req, res) => {
        u.sendJson(res, 200, setup.finish());
    }),

    'POST /api/homeassistant/pair': guard((req, res) => {
        return u.readJson(req).then((body) => {
            return homeassistant.pair(req, body).then((result) => {
                u.sendJson(res, result.status || 200, result.body);
            });
        });
    })
};

function serveStatic (req, res, pathname) {
    const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
    const abs = u.safeJoin(paths.publicDir, rel);
    if (!abs) {
        u.sendText(res, 400, 'Bad path');
        return;
    }
    u.serveFile(req, res, abs);
}

/** True when a browser says this request comes from a page on another host. Non-browser clients send neither header. */
function crossSite (req) {
    const source = req.headers.origin || req.headers.referer;
    if (!source) { return false; }
    const match = /^[a-z][a-z0-9+.-]*:\/\/([^\/?#]*)/i.exec(source);
    return !match || match[1].toLowerCase() !== String(req.headers.host || '').toLowerCase();
}

// DNS rebinding: a web page can point its own name at Jibo's address and then use BEacon as its own site. Answer only
// names no outside website can own: IP addresses, single labels, .local, the tailnet's .ts.net and home-router suffixes.
function foreignHost (req) {
    const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
    return !!host && !/^(\[[0-9a-f:.]+\]|\d+\.\d+\.\d+\.\d+|[^.]+|.+\.(local|ts\.net|lan|home|home\.arpa|internal|localdomain))\.?$/.test(host);
}

// What answers without a BEacon password: robot discovery (BEep, BEetle), the login itself, JiboSync's
// robot-to-robot calls (lanOnly, checked by cluster id) and Jibo's own skills on this robot.
// Home Assistant pairing still needs a Yes on Jibo's screen, and setup only reports the robot's name.
const OPEN = ['GET /api/status', 'GET /api/password', 'POST /api/login', 'GET /api/setup', 'POST /api/homeassistant/pair', 'GET /api/jibosync/info', 'GET /api/jibosync/person',
    'POST /api/jibosync/join', 'POST /api/jibosync/leave'];
function loopback (req) { return /^(127\.|::1$|::ffff:127\.)/.test((req.socket && req.socket.remoteAddress) || ''); }
// Home Assistant's own routes accept its pairing secret instead of the BEacon password.
const HOME_ASSISTANT = /^(GET|POST) \/api\/(camera-stream\/|telemetry$|activity$|sleep$|speaker$)/;
function homeAssistant (req, key) {
    if (!HOME_ASSISTANT.test(key)) { return false; }
    try { cameraStream.authenticate(req); return true; } catch (err) { return false; }
}
function allowed (req, key) { return OPEN.indexOf(key) !== -1 || loopback(req) || !password.enabled() || password.check(req) || homeAssistant(req, key); }

function requestHandler (req, res) {
    // beacon-tailnet (lib/tailscale.js) proxies each tailnet visitor on its own loopback socket, naming them in
    // X-Forwarded-For: treat the request as theirs, so the password, JiboSync's Wi-Fi-only check and Home Assistant apply.
    // Tailnet addresses are IPv4 100.x or IPv6 fd7a:115c:a1e0::/48; anything else counts as no address, never as loopback.
    if (loopback(req) && req.headers['x-beacon-tailnet']) {
        const visitor = String(req.headers['x-forwarded-for'] || '');
        Object.defineProperty(req.socket, 'remoteAddress', { value: /^(100\.\d+\.\d+\.\d+|fd7a:115c:a1e0:[0-9a-f:]+)$/i.test(visitor) ? visitor : '', configurable: true });
    }
    // Hand-rolled rather than url.parse(): this also has to run on the
    // robot's Node 6, which predates the WHATWG URL parser.
    const raw = req.url || '/';
    const split = raw.indexOf('?');
    const query = split === -1 ? {} : querystring.parse(raw.slice(split + 1));
    let pathname;
    try {
        pathname = decodeURIComponent(split === -1 ? raw : raw.slice(0, split));
    } catch (err) {
        u.sendText(res, 400, 'Bad request path');
        return;
    }

    const method = req.method === 'HEAD' ? 'GET' : req.method;
    if (foreignHost(req)) {
        req.resume();
        handleError(res, fail('Open BEacon at Jibo\'s IP address or ' + require('os').hostname() + '.local.', 403));
        return;
    }
    if (method !== 'GET' && crossSite(req)) {
        req.resume();
        handleError(res, fail('Cross-site requests are not allowed', 403));
        return;
    }
    if (cameraStream.isRestricted() && method !== 'GET' && pathname !== '/api/camera-stream/control' &&
            pathname !== '/api/camera-stream/settings') {
        handleError(res, fail('Stop camera streaming before using other robot controls', 409));
        return;
    }
    if (!allowed(req, method + ' ' + pathname)) {
        req.resume();
        if (pathname.indexOf('/api/') === 0 || method !== 'GET') { handleError(res, fail('Log in to BEacon first.', 401)); return; }
        // Pages get the login form; scripts, styles and icons still load so the form looks like BEacon.
        if (pathname === '/' || /\.html$/.test(pathname)) { serveStatic(req, res, '/login.html'); return; }
    }
    const route = routes[method + ' ' + pathname];
    if (route) {
        route(req, res, query);
        return;
    }

    if (pathname.indexOf('/api/') === 0) {
        handleError(res, fail('Unknown endpoint: ' + method + ' ' + pathname, 404));
        return;
    }

    if (method === 'GET') {
        serveStatic(req, res, pathname);
        return;
    }

    u.sendText(res, 405, 'Method not allowed');
}

function create () {
    const server = http.createServer(requestHandler);
    // Uploads over slow wifi should not be cut short.
    server.timeout = 0;
    return server;
}

module.exports = {
    create: create,
    requestHandler: requestHandler,
    routes: routes
};

if (require.main === module) {
    const port = Number(process.argv[2]) || Number(process.env.BEACON_PORT) || 8123;
    themes.start();
    create().listen(port, '0.0.0.0', () => {
        try { homeassistant.startWatcher(); }
        catch (err) { console.warn('[beacon] home assistant watcher:', err && err.message); }
        console.log('[beacon] listening on http://localhost:' + port);
        console.log('[beacon] be root   :', paths.BE_ROOT);
        console.log('[beacon] data dir  :', paths.dataDir());
        console.log('[beacon] public    :', path.relative(paths.BE_ROOT, paths.publicDir));
    });
}
