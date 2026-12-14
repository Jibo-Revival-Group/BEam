'use strict';

/**
 * Plex: the owner links their Plex account with a code at plex.tv/link (no password typed
 * into Jibo), Jibo finds their server on this Wi-Fi, and Music plays from it.
 * The token stays in Jibo's own BEacon data (0600) and is only sent to plex.tv and that server.
 */

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const url = require('url');
const paths = require('./paths');

const PLEX_TV = 'https://plex.tv';
let pin = null; // the code on BEacon while the owner links: { id, code, expires }
let authorities = null;
let down = { uri: '', until: 0 }; // a server that didn't answer: Music goes online at once for a minute
let offered = {}; // the servers behind the last library list, by id, so choosing one needs no second search

function fail (message, status) { const error = new Error(message); error.status = status || 400; return error; }
function file () { return path.join(paths.dataDir(), 'plex.json'); }
function read () { try { return JSON.parse(fs.readFileSync(file(), 'utf8')) || {}; } catch (_) { return {}; } }
function write (config) {
    const target = file(), temporary = target + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(config), { mode: 0o600 });
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, target);
}
function clientId () {
    const config = read();
    if (!config.clientId) { config.clientId = crypto.randomBytes(12).toString('hex'); write(config); }
    return config.clientId;
}
function headers (token) {
    const result = { Accept: 'application/json', 'X-Plex-Product': 'Jibo', 'X-Plex-Device-Name': 'Jibo', 'X-Plex-Platform': 'Chrome', 'X-Plex-Client-Identifier': clientId() };
    if (token) result['X-Plex-Token'] = token;
    return result;
}

// One JSON call. Errors are codes the Music player already knows (network_unavailable, timeout) or plex_*.
// connectMs: give up sooner when nothing even answers the connection (a server that's off), however long the reply may take.
function request (method, address, token, timeoutMs, connectMs) {
    return new Promise((resolve, reject) => {
        const options = url.parse(address);
        options.method = method; options.headers = headers(token);
        if (options.protocol === 'https:') {
            if (!authorities) authorities = fs.readFileSync(path.join(__dirname, '../certs/mozilla-ca.pem'), 'utf8');
            options.ca = authorities;
        }
        let done = false, req = null, connecting = null;
        const finish = (error, value) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(connecting); if (error) { if (req) req.abort(); reject(error); } else resolve(value); };
        const timer = setTimeout(() => finish(Error('timeout')), timeoutMs || 15000);
        try {
            req = (options.protocol === 'https:' ? https : http).request(options, response => {
                const chunks = []; let size = 0;
                response.on('data', chunk => { size += chunk.length; if (size > 8 * 1024 * 1024) finish(Error('plex_error')); else chunks.push(chunk); });
                response.on('aborted', () => finish(Error('network_unavailable')));
                response.on('end', () => {
                    if (response.statusCode === 401) { finish(Error('plex_unauthorized')); return; }
                    if (response.statusCode < 200 || response.statusCode >= 300) { finish(Error('plex_error')); return; }
                    try { finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (_) { finish(Error('plex_error')); }
                });
            });
            req.on('error', () => finish(Error('network_unavailable')));
            if (connectMs) req.on('socket', socket => {
                if (!socket.connecting) return;
                connecting = setTimeout(() => finish(Error('network_unavailable')), connectMs);
                socket.once('connect', () => clearTimeout(connecting));
            });
            req.end();
        } catch (_) { finish(Error('network_unavailable')); }
    });
}

function status () {
    const config = read();
    return { linked: !!config.token, server: config.server ? { name: config.server.name, address: config.server.uri } : null,
        library: config.server && config.section ? { title: config.section.title, server: config.server.name } : null, code: pin ? pin.code : null };
}

// Linking: show a 4-character code; the owner enters it at plex.tv/link, BEacon polls until it's used.
function startLink () {
    return request('POST', PLEX_TV + '/api/v2/pins?strong=false').then(data => {
        if (!data.id || !data.code) throw Error('plex_error');
        pin = { id: data.id, code: data.code, expires: Date.now() + (data.expiresIn || 900) * 1000 };
        return status();
    });
}
function check () {
    if (!pin) return Promise.resolve(status());
    if (Date.now() > pin.expires) { pin = null; return Promise.resolve(Object.assign(status(), { expired: true })); }
    const waiting = pin;
    return request('GET', PLEX_TV + '/api/v2/pins/' + waiting.id).then(data => {
        if (!data.authToken || pin !== waiting) return status();
        pin = null;
        return linkToken(data.authToken);
    });
}
function linkToken (token) {
    const config = read(); config.token = token; config.server = null; config.section = null; config.manual = false; write(config);
    // Only one music library on the whole account: that's the one. Otherwise the owner picks in BEacon.
    return libraries().then(list => list.length === 1 ? chooseLibrary(list[0]).catch(() => status()) : status(), () => status());
}

// Every music ('artist') library Jibo can reach: on each of the account's servers, or only on the typed address.
// Servers without a music library are never offered.
function libraries () {
    const config = read();
    let servers;
    if (config.manual || !config.token) {
        if (!config.server) return Promise.reject(Error('plex_not_linked'));
        servers = Promise.resolve([config.server]);
    } else {
        servers = request('GET', PLEX_TV + '/api/v2/resources?includeHttps=1', config.token).then(resources => {
            const byId = {}, order = [];
            candidates(resources).forEach(c => { if (!byId[c.id]) { byId[c.id] = []; order.push(c.id); } byId[c.id].push(c); });
            return Promise.all(order.map(id => findServer(byId[id])));
        });
    }
    return servers.then(list => Promise.all(list.filter(Boolean).map(server =>
        request('GET', server.uri + '/library/sections', server.token || config.token || null, 8000, 2000)
            .then(data => ((data.MediaContainer || {}).Directory || []).filter(d => d.type === 'artist')
                .map(d => ({ server: server.id, serverName: server.name, key: String(d.key), title: d.title || 'Music' })), () => [])
            .then(found => { if (found.length) offered[server.id] = server; return found; })
    ))).then(lists => [].concat.apply([], lists));
}
// The owner's pick (from the list above): Jibo plays only that library on that server.
function chooseLibrary (body) {
    body = body || {};
    const server = offered[body.server], key = String(body.key || '');
    if (!server || !/^\d{1,12}$/.test(key)) return Promise.reject(fail('Pick one of the music libraries listed.'));
    const config = read();
    return request('GET', server.uri + '/library/sections', server.token || config.token || null, 8000, 2000).then(data => {
        const section = ((data.MediaContainer || {}).Directory || []).filter(d => d.type === 'artist' && String(d.key) === key)[0];
        if (!section) throw fail('That isn’t a music library on ' + server.name + '.');
        const saved = read(); saved.server = server; saved.section = { key: key, title: section.title || 'Music' }; write(saved);
        down = { uri: '', until: 0 };
        return status();
    }, error => { throw error.status ? error : fail(message(error), 502); });
}

// The owner's servers, with this Wi-Fi's addresses first (plain http to the LAN address, then
// Plex's own local https name), remote addresses last. Relays are slow and need Plex Pass, so skip them.
function candidates (resources) {
    const list = [];
    (Array.isArray(resources) ? resources : []).filter(r => /(^|,)server(,|$)/.test(r.provides || ''))
        .sort((a, b) => (b.owned ? 1 : 0) - (a.owned ? 1 : 0))
        .forEach(server => {
            const connections = (server.connections || []).filter(c => !c.relay);
            const local = connections.filter(c => c.local), remote = connections.filter(c => !c.local);
            local.forEach(c => { if (c.address && c.port) list.push({ name: server.name, id: server.clientIdentifier, uri: 'http://' + c.address + ':' + c.port, token: server.accessToken }); });
            local.concat(remote).forEach(c => { if (c.uri) list.push({ name: server.name, id: server.clientIdentifier, uri: c.uri.replace(/\/+$/, ''), token: server.accessToken }); });
        });
    return list;
}
// The first address that answers as that same server (another device could have its old IP).
function findServer (list) {
    if (!list.length) return Promise.resolve(null);
    const next = list[0];
    return request('GET', next.uri + '/identity', null, 4000, 2000).then(data => {
        const id = data.MediaContainer && data.MediaContainer.machineIdentifier;
        if (next.id && id !== next.id) throw Error('plex_error');
        return { name: next.name, uri: next.uri, id: next.id || id, token: next.token || undefined };
    }).catch(() => findServer(list.slice(1)));
}

// A server address the owner typed: "192.168.1.20", "nas.local:32400" or a full http(s) address.
function setServer (address) {
    const text = String(address || '').trim();
    const parsed = url.parse(/^https?:\/\//i.test(text) ? text : 'http://' + text);
    if (!text || text.length > 200 || !parsed.hostname || parsed.auth || (parsed.path && parsed.path !== '/') || parsed.hash) {
        return Promise.reject(fail('Enter your Plex server’s address, like 192.168.1.20.'));
    }
    const uri = parsed.protocol + '//' + parsed.hostname + ':' + (parsed.port || 32400);
    return request('GET', uri + '/identity', null, 5000).then(data => {
        const config = read();
        config.server = { name: parsed.hostname, uri: uri, id: data.MediaContainer && data.MediaContainer.machineIdentifier };
        config.section = null; config.manual = true;
        write(config);
        return libraries().then(list => list.length === 1 ? chooseLibrary(list[0]).catch(() => status()) : status(), () => status());
    }, () => { throw fail('Jibo couldn’t reach a Plex server at that address.', 502); });
}
function disconnect () {
    pin = null;
    write({ clientId: clientId() });
    return status();
}

function server () {
    const config = read();
    if (!config.server || !config.section) throw Error('plex_not_linked');
    // A shared server has its own access token; the owner's account token works for their own.
    return { uri: config.server.uri, token: config.server.token || config.token || '' };
}
function library (pathname, retried) {
    let target;
    try { target = server(); } catch (error) { return Promise.reject(error); }
    if (down.uri === target.uri && Date.now() < down.until) return Promise.reject(Error('network_unavailable'));
    return request('GET', target.uri + pathname, target.token, 15000, 2000).then(data => data.MediaContainer || {}, error => {
        if (error.message !== 'network_unavailable') throw error;
        // The server may have a new address: look for the same server (by id) among the account's before giving up.
        return (retried ? Promise.resolve(false) : refind()).then(moved => {
            if (moved) return library(pathname, true);
            down = { uri: target.uri, until: Date.now() + 60000 };
            throw error;
        });
    });
}
function refind () {
    const config = read();
    if (!config.token || config.manual || !config.server || !config.server.id) return Promise.resolve(false);
    return request('GET', PLEX_TV + '/api/v2/resources?includeHttps=1', config.token, 8000)
        .then(resources => findServer(candidates(resources).filter(c => c.id === config.server.id && c.uri !== config.server.uri)), () => null)
        .then(found => {
            const saved = read();
            if (!found || !saved.server || saved.server.id !== found.id) return false;
            saved.server.uri = found.uri; write(saved); return true;
        });
}
function withToken (pathname) {
    const target = server();
    return target.uri + pathname + (pathname.indexOf('?') < 0 ? '?' : '&') + 'X-Plex-Client-Identifier=' + clientId() +
        '&X-Plex-Product=Jibo&X-Plex-Platform=Chrome' + (target.token ? '&X-Plex-Token=' + encodeURIComponent(target.token) : '');
}
// Jibo's browser can't play FLAC/ALAC, so Plex converts every track to MP3 as it plays.
// shortcut: always transcodes, even MP3/AAC that could play directly; switch to direct play if a server's CPU struggles.
function streamUrl (id, seconds) {
    return withToken('/music/:/transcode/universal/start.mp3?path=' + encodeURIComponent('/library/metadata/' + id) +
        '&protocol=http&directPlay=0&directStream=1&musicBitrate=320&offset=' + Math.max(0, Math.floor(seconds || 0)) +
        '&session=' + crypto.randomBytes(8).toString('hex'));
}
function artUrl (thumb) {
    return thumb ? withToken('/photo/:/transcode?width=418&height=418&minSize=1&upscale=1&url=' + encodeURIComponent(thumb)) : '';
}

// Plex items as the Music player's songs and BEacon's list rows.
function song (item) {
    return { id: String(item.ratingKey), title: item.title || '', artist: item.originalTitle || item.grandparentTitle || '', album: item.parentTitle || '',
        duration: Math.round((Number(item.duration) || 0) / 1000), art: artUrl(item.parentThumb || item.thumb || item.grandparentThumb), format: 'cover' };
}
function row (item) {
    const subtitle = item.type === 'album' ? item.parentTitle : item.type === 'track' ? [item.originalTitle || item.grandparentTitle, item.parentTitle].filter(Boolean).join(' · ') : '';
    return { key: String(item.ratingKey), type: item.type, title: item.title || '', subtitle: subtitle || '' };
}
const MUSIC = ['artist', 'album', 'track'];
function section () { const config = read(); return config.section ? config.section.key : ''; }
function search (query) {
    const key = section();
    return library('/hubs/search?limit=10&sectionId=' + key + '&query=' + encodeURIComponent(query)).then(data => {
        const items = [];
        (data.Hub || []).forEach(hub => (hub.Metadata || []).forEach(item => {
            if (MUSIC.indexOf(item.type) >= 0 && (item.librarySectionID === undefined || String(item.librarySectionID) === key)) items.push(item);
        }));
        return items;
    });
}
// BEacon's picker: artists, then an artist's albums, then an album's songs; or search results.
function browse (key, query) {
    if (query) return search(String(query).slice(0, 100)).then(items => items.map(row));
    if (key) {
        if (!/^\d{1,12}$/.test(String(key))) return Promise.reject(fail('Unknown item.'));
        return library('/library/metadata/' + key + '/children').then(data => (data.Metadata || []).filter(i => MUSIC.indexOf(i.type) >= 0).map(row));
    }
    return library('/library/sections/' + section() + '/all?type=8&sort=titleSort').then(list => (list.Metadata || []).map(row));
}

function normal (text) { return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
// Best match for "play <title> [by <artist>]": an exact name wins (artist, then album, then song), else Plex's first hit.
function best (items, title, artist) {
    const wanted = normal(title), by = normal(artist);
    const artistOf = item => item.type === 'artist' ? item.title : item.type === 'album' ? item.parentTitle : item.originalTitle || item.grandparentTitle;
    const fits = items.filter(item => !by || normal(artistOf(item)).indexOf(by) >= 0);
    const exact = fits.filter(item => normal(item.title) === wanted).sort((a, b) => MUSIC.indexOf(a.type) - MUSIC.indexOf(b.type));
    return exact[0] || fits[0] || null;
}
function shuffle (list) {
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = list[i]; list[i] = list[j]; list[j] = t; }
    return list;
}
// The songs for one request, in play order: an artist plays shuffled, an album in order, no name shuffles everything.
function tracks (request) {
    request = request || {};
    let found;
    if (request.key) found = library('/library/metadata/' + request.key).then(data => (data.Metadata || [])[0]);
    else if (request.title) found = search(request.artist ? request.title + ' ' + request.artist : request.title)
        .then(items => best(items, request.title, request.artist) || (request.artist ? search(request.title).then(more => best(more, request.title, request.artist)) : null));
    let list;
    if (!found) {
        list = library('/library/sections/' + section() + '/all?type=10&sort=random&X-Plex-Container-Start=0&X-Plex-Container-Size=300')
            .then(result => shuffle(result.Metadata || []));
    } else {
        list = found.then(item => {
            if (!item) return [];
            if (item.type === 'track') return [item];
            const all = item.type === 'artist' ? '/allLeaves' : '/children';
            return library('/library/metadata/' + item.ratingKey + all).then(data => {
                const songs = (data.Metadata || []).filter(i => i.type === 'track');
                return item.type === 'artist' ? shuffle(songs) : songs;
            });
        });
    }
    return list.then(items => {
        if (request.shuffle) shuffle(items);
        if (!items.length) throw Error('song_not_found');
        return items.map(song);
    });
}

function linked () { const config = read(); return !!(config.server && config.section); }
// "Play some music" (and "shuffle my music") opens the radio; with Plex linked it shuffles the owner's Plex music instead.
const ANY_MUSIC = /^(?:(?:hey )?jibo,? )?(?:please )?(?:play|shuffle) (?:(?:some|my|a|any|all|the|of) )*(?:music|songs?|tunes)(?: please)?[.!?]*$/i;
function route (skillName, data) {
    const text = data && data.asr && data.asr.text;
    if (skillName !== '@be/radio' || !ANY_MUSIC.test(String(text || '').trim()) || !linked()) return null;
    return { asr: data.asr, transID: data.transID, nlu: { intent: 'playSong', entities: { plex: true, shuffle: true } },
        match: Object.assign({}, data.match, { skillID: '@be/music' }) };
}

// BEacon's Play button: open the Music player as if the owner had asked for it.
function play (body) {
    body = body || {};
    const key = body.key === undefined ? '' : String(body.key);
    if (key && !/^\d{1,12}$/.test(key)) throw fail('Unknown item.');
    server();
    require('jibo').globalEvents.onSkillRelaunch({ result: { asr: { text: '' }, nlu: { intent: 'playSong', entities: { plex: true, key: key, shuffle: body.shuffle === true } },
        match: { skillID: '@be/music', onRobot: true, skipSurprises: true } } });
    return { ok: true };
}
// Owner words for BEacon.
function message (error) {
    const code = error && error.message;
    if (code === 'plex_not_linked') return 'Connect Plex first.';
    if (code === 'plex_unauthorized') return 'Plex signed Jibo out. Disconnect and connect again.';
    if (code === 'network_unavailable' || code === 'timeout') return 'Jibo couldn’t reach Plex. Check that your Plex server is on.';
    return 'Plex didn’t answer. Try again.';
}

module.exports = { status: status, linked: linked, route: route, startLink: startLink, check: check, linkToken: linkToken, candidates: candidates, findServer: findServer,
    setServer: setServer, libraries: libraries, chooseLibrary: chooseLibrary, disconnect: disconnect, browse: browse, best: best, tracks: tracks, streamUrl: streamUrl, artUrl: artUrl,
    play: play, message: message, file: file };
