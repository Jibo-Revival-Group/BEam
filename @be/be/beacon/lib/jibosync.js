'use strict';
/**
 * JiboSync (BEacon › Etc): share the people Jibo knows — names, photos, phonetic names, faces and
 * voices — and each person's report settings (calendar, home and work/school address, news topics)
 * with the other 5x1 robots in this robot's cluster that run exactly the same os, services and BEam.
 *
 * A cluster is a random id. "Add" in BEacon sends it to a robot found on this Wi-Fi (POST
 * /api/jibosync/join); robots only answer reads that carry their cluster id (x-jibosync-cluster).
 * Every robot only changes itself: it finds the others (UDP broadcast on 8124), reads their people
 * (GET /api/jibosync/info), plans a merge (jibosync-merge.js) and pulls what it needs
 * (GET /api/jibosync/person). Face and voice files are root-only, so BEnch's jibo-sync-helper
 * (127.0.0.1:8494) reads and installs them. Report settings take the newest change per person and
 * setting. Runs on "Sync now", every 4 hours, and a minute after people or settings change here
 * (other robots are told to sync too).
 */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const merge = require('./jibosync-merge');

const PROTOCOL = 1;
const UDP_PORT = 8124;
const HELPER_PORT = 8494;
const EVERY_MS = 4 * 3600 * 1000;
const CHECK_MS = 60 * 1000;
const DISCOVER_MS = 2500;
const CLUSTER_HEADER = 'x-jibosync-cluster';
const FIELDS = ['calendar', 'work', 'home', 'news'];

function fail (message, status, httpStatus) {
    const err = new Error(message);
    err.status = status || 500;
    err.httpStatus = httpStatus || null;
    return err;
}

function requestJson (opts, body) {
    return new Promise((resolve, reject) => {
        const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
        const headers = Object.assign({}, opts.headers, data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {});
        const req = http.request({
            host: opts.host, port: opts.port, path: opts.path, method: opts.method || 'GET', headers: headers
        }, (res) => {
            const chunks = [];
            res.on('data', (d) => chunks.push(d));
            res.on('end', () => {
                let json = null;
                try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (err) { /* not JSON */ }
                if (res.statusCode >= 200 && res.statusCode < 300 && json) return resolve(json);
                reject(fail((json && json.error) || ('HTTP ' + res.statusCode + ' from ' + opts.host + opts.path), 502, res.statusCode));
            });
        });
        req.setTimeout(opts.timeout || 60000, () => req.abort());
        req.on('error', (err) => reject(fail(opts.host + ': ' + err.message, 502)));
        req.end(data);
    });
}

function errorText (err) {
    return (err && err.message) || (err && typeof err === 'object' ? JSON.stringify(err) : String(err));
}

function defaultVersions () {
    const ota = require('./ota');
    const pkgs = ota.listPackages();
    const find = (name) => (pkgs.filter((p) => p.subsystem === name)[0] || {}).version || null;
    let osVersion = null;
    try {
        const out = require('child_process').spawnSync('/usr/bin/jibo-version', [], { encoding: 'utf8', timeout: 8000 });
        const m = /Release-[0-9][0-9A-Za-z._-]*/.exec(String(out.stdout || '') + String(out.stderr || ''));
        osVersion = m ? m[0] : null;
    } catch (err) { /* not on a robot */ }
    return { os: osVersion, services: find('services'), beam: find('@be/be') };
}

const isEmpty = (v) => v === null || v === undefined || (Array.isArray(v) && !v.length);
const same = (a, b) => JSON.stringify(isEmpty(a) ? null : a) === JSON.stringify(isEmpty(b) ? null : b);

/** Report settings through BEacon's own modules; read() fails (never "everything empty") when the cloud can't answer. */
function defaultSettings (people) {
    const calendars = require('./calendars');
    const commute = require('./commute');
    const newsTopics = require('./news-topics');
    const localFirst = require('./local-first');
    const local = () => {
        const saved = localFirst.read();
        return [{ members: saved.calendarFeeds }, { addresses: saved.commuteAddresses }, { people: saved.newsTopics }];
    };
    return {
        // Local-first robots read their own file; writes go through the modules below, which save there too.
        read: () => (localFirst.enabled() ? Promise.resolve(local()) : people.list().then((snap) => {
            const robot = calendars.robotIdFrom(snap);
            return Promise.all([
                calendars.callCloud('GetCalendarFeeds', { includeUrls: true }, robot),
                calendars.callCloud('GetCommuteAddresses', {}, robot),
                calendars.callCloud('GetNewsTopics', {}, robot)
            ]);
        })).then((r) => {
            const out = {};
            const at = (id) => (out[id] = out[id] || {});
            (r[0].members || []).forEach((f) => { if (f.icalUrl) at(f.memberId).calendar = { url: f.icalUrl, enabled: f.isEnabled !== false }; });
            (r[1].addresses || []).forEach((a) => {
                const home = /^home:(.+)$/.exec(a.memberId);
                if (home) at(home[1]).home = a.address;
                else if (a.memberId !== 'home') at(a.memberId).work = a.address;
            });
            (r[2].people || []).forEach((n) => { at(n.memberId).news = (n.disabledTopics || []).slice().sort(); });
            return out;
        }),
        write: (id, field, v) => {
            if (field === 'calendar') return v ? calendars.save(id, v.url, v.enabled) : calendars.clear(id);
            if (field === 'work') return v ? commute.setWork(id, v) : commute.clearWork(id);
            if (field === 'home') return v ? commute.setPersonHome(id, v) : commute.clearPersonHome(id);
            return newsTopics.set(id, v || []);
        }
    };
}

function sameVersions (a, b) {
    return !!(a && b && a.os && a.os === b.os && a.services === b.services && a.beam === b.beam);
}

function create (deps) {
    deps = deps || {};
    const people = deps.people || require('./people');
    const jibo = deps.jibo || (() => require('jibo'));
    const now = deps.now || Date.now;
    const helperPort = deps.helperPort || HELPER_PORT;
    const udpPort = deps.udpPort === undefined ? UDP_PORT : deps.udpPort;
    const robotId = deps.robotId || os.hostname();
    const beaconPort = () => deps.httpPort || Number(process.env.BEACON_PORT) || 8123;
    const statePath = deps.statePath || path.join(require('./paths').dataDir(), 'jibosync.json');
    const versions = deps.versions || (() => { cachedVersions = cachedVersions || defaultVersions(); return cachedVersions; });
    let cachedVersions = null;
    const settings = deps.settings || defaultSettings(people);
    let state = loadState();
    let running = null;
    let socket = null;
    let collector = null;
    let changeTimer = null;

    function loadState () {
        const blank = { tombstones: {}, keys: null, signature: null, synced: null, last: null, cluster: null, settings: {}, stamps: {} };
        try { return Object.assign(blank, JSON.parse(fs.readFileSync(statePath, 'utf8'))); } catch (err) { return blank; }
    }
    function saveState () {
        const tmp = statePath + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(state));
        fs.renameSync(tmp, statePath);
    }
    const helper = (method, p, body) => requestJson({ host: '127.0.0.1', port: helperPort, path: p, method: method, timeout: 120000 }, body);

    /** This robot's people with their face/voice enrollment (robot member, removed and declined left out). */
    function snapshot () {
        return Promise.all([people.list(), helper('GET', '/summary')]).then((r) => {
            const sum = r[1];
            return (r[0].members || []).filter((m) => !m.isJibo && m.status !== 'removed' && m.status !== 'declined').map((m) => ({
                id: m.id, firstName: m.firstName, lastName: m.lastName, gender: m.gender, phoneticName: m.phoneticName || null,
                hasPhoto: !!m.hasPhoto, photoUrl: m.photoUrl || null, owner: m.type === 'owner', created: m.created || 0,
                face: sum.faces[m.id] || null, voice: sum.voices[m.id] || null
            }));
        }).then(noteStamps);
    }

    // When each person's photo and trained name last changed here. Like report settings, first seen counts as old (0).
    function noteStamps (list) {
        const next = {};
        list.forEach((p) => {
            const old = state.stamps[p.id], at = (value, field) => (old ? (old[field] === value ? old[field + 'At'] : now()) : 0);
            const photo = p.photoUrl || null, name = p.phoneticName || null;
            next[p.id] = { photo: photo, photoAt: at(photo, 'photo'), name: name, nameAt: at(name, 'name') };
            p.photoAt = next[p.id].photoAt; p.nameAt = next[p.id].nameAt;
        });
        state.stamps = next;
        return list;
    }
    // A copy from another robot keeps that robot's time, or the two would send it back and forth.
    function keepStamps (list, copied) {
        copied.forEach((c) => {
            const p = list.filter((x) => x.id === c.id)[0], stamp = state.stamps[c.id];
            if (p) p[c.field + 'At'] = stamp[c.field + 'At'] = c.at;
        });
        return list;
    }

    // Removed here = gone from the snapshot: remember the name so other robots remove them too.
    // A loop cleared to nobody is not a removal: passing it on would wipe every robot in the cluster.
    function noteChanges (list) {
        const keys = {};
        list.forEach((p) => { if (!merge.isPlaceholder(p)) keys[merge.personKey(p)] = true; });
        if (state.keys && Object.keys(keys).some((k) => k)) Object.keys(state.keys).forEach((k) => { if (!keys[k] && k) state.tombstones[k] = now(); });
        Object.keys(keys).forEach((k) => {
            if (state.tombstones[k] && list.some((p) => merge.personKey(p) === k && Math.max(p.created || 0, p.face ? p.face.last : 0, p.voice ? p.voice.stamp : 0) > state.tombstones[k])) {
                delete state.tombstones[k];
            }
        });
        state.keys = keys;
        state.signature = crypto.createHash('sha1').update(JSON.stringify(list.map((p) => [p.id, merge.personKey(p), p.face, p.voice, p.phoneticName, p.photoUrl, p.owner]))).digest('hex');
    }

    /**
     * Each person's report settings with when they last changed here: { key: { field: { value, at } } }.
     * A value seen for the first time counts as old (at 0); a change counts as now. raw = settings.read().
     */
    function noteSettings (list, raw) {
        if (!raw) return { settings: null, changed: false };
        const next = {};
        let changed = false;
        list.forEach((p) => {
            const key = merge.personKey(p);
            if (merge.isPlaceholder(p) || !key) return;
            const cur = raw[p.id] || {};
            const old = (state.settings || {})[key] || {};
            next[key] = {};
            FIELDS.forEach((f) => {
                const v = isEmpty(cur[f]) ? null : cur[f];
                if (old[f] && same(old[f].value, v)) { next[key][f] = old[f]; return; }
                next[key][f] = { value: v, at: old[f] ? now() : 0 };
                if (old[f]) changed = true;
            });
        });
        state.settings = next;
        return { settings: next, changed: changed };
    }

    function readSettings () { return Promise.resolve().then(() => settings.read()).catch(() => null); }

    function info () {
        return Promise.all([snapshot(), readSettings()]).then((r) => {
            noteChanges(r[0]);
            const s = noteSettings(r[0], r[1]).settings;
            saveState();
            return { jibosync: PROTOCOL, robotId: robotId, versions: versions(), people: r[0], tombstones: state.tombstones, settings: s };
        });
    }

    /** Peers' newest report settings win, per person and setting; ties keep a value over an empty one. */
    function applySettings (peers, done) {
        return Promise.all([snapshot(), Promise.resolve().then(() => settings.read())]).then((r) => {
            const mine = noteSettings(r[0], r[1]).settings;
            const writes = [];
            r[0].forEach((p) => {
                const key = merge.personKey(p);
                if (!mine[key]) return;
                FIELDS.forEach((f) => {
                    let win = mine[key][f];
                    peers.forEach((peer) => {
                        const c = peer.settings && peer.settings[key] && peer.settings[key][f];
                        if (c && (c.at > win.at || (c.at === win.at && isEmpty(win.value) && !isEmpty(c.value)))) win = c;
                    });
                    if (!same(win.value, mine[key][f].value)) writes.push({ id: p.id, key: key, field: f, win: win });
                });
            });
            let chain = Promise.resolve();
            writes.forEach((w) => {
                chain = chain.then(() => settings.write(w.id, w.field, isEmpty(w.win.value) ? null : w.win.value))
                    .then(() => { state.settings[w.key][w.field] = { value: w.win.value, at: w.win.at }; done.settings++; },
                        (err) => done.errors.push(w.key + ' ' + w.field + ': ' + errorText(err)));
            });
            return chain;
        }, (err) => { done.errors.push('report settings: ' + errorText(err)); });
    }

    // --- cluster: robots only sync with robots holding the same random id.
    function clusterId () { return state.cluster ? state.cluster.id : null; }
    function requireCluster (given) {
        if (!clusterId() || given !== clusterId()) throw fail('This robot is not in your JiboSync cluster.', 403);
    }
    function peerJson (peer, p, method, body) {
        return requestJson({ host: peer.address, port: peer.port, path: p, method: method, timeout: method ? 20000 : 120000, headers: { [CLUSTER_HEADER]: clusterId() || '' } }, body);
    }
    function findPeer (id) {
        const known = ((state.last && state.last.robots) || []).filter((r) => r.robotId === id)[0];
        return known && known.port ? Promise.resolve(known) : discover().then((found) => {
            const peer = found.filter((r) => r.robotId === id)[0];
            if (!peer) throw fail(id + ' is not on this Wi-Fi.', 404);
            return peer;
        });
    }
    /** "Add": start a cluster if needed and send its id to the robot. */
    function add (id) {
        return findPeer(id).then((peer) => {
            if (!clusterId()) { state.cluster = { id: crypto.randomBytes(16).toString('hex') }; saveState(); }
            return peerJson(peer, '/api/jibosync/join', 'POST', { cluster: clusterId(), from: robotId });
        }).then(() => { sync('added ' + id); return status(); });
    }
    /** Another robot added this one. */
    function join (body) {
        const id = body && body.cluster;
        if (!/^[0-9a-f]{32}$/.test(String(id))) throw fail('A cluster id is required.', 400);
        state.cluster = { id: id };
        saveState();
        scheduleSync('joined a cluster', 3000);
        return status();
    }
    function leave () {
        state.cluster = null;
        saveState();
        return status();
    }
    /** "Remove": the robot leaves this cluster (it keeps its people). */
    function removeRobot (id) {
        return findPeer(id).then((peer) => peerJson(peer, '/api/jibosync/leave', 'POST', {})).then(() => { sync('removed ' + id); return status(); });
    }

    /** One person's full data for another robot. */
    function person (id) {
        return Promise.all([people.findMember(id), helper('GET', '/export?id=' + encodeURIComponent(id))]).then((r) => {
            const m = r[0].member;
            return Promise.resolve().then(() => people.readPhoto(id)).then((buf) => buf.toString('base64'), () => null).then((photo) => ({
                id: id, firstName: m.firstName, lastName: m.lastName, gender: m.gender, phoneticName: m.phoneticName || null,
                photo: photo, face: r[1].face, voice: r[1].voice
            }));
        });
    }

    // --- discovery: {"jibosync":"hello"} broadcast; robots answer {"jibosync":"here"}; "changed" asks them to sync.
    function message (type) { return Buffer.from(JSON.stringify({ jibosync: type, robotId: robotId, port: beaconPort(), protocol: PROTOCOL })); }
    function broadcastAddresses () {
        const out = ['255.255.255.255'];
        const nets = os.networkInterfaces();
        Object.keys(nets).forEach((n) => nets[n].forEach((a) => {
            if (a.family !== 'IPv4' || a.internal || !a.netmask) return;
            const ip = a.address.split('.').map(Number);
            const mask = a.netmask.split('.').map(Number);
            out.push(ip.map((v, i) => (v & mask[i]) | (~mask[i] & 255)).join('.'));
        }));
        return out.filter((v, i, all) => all.indexOf(v) === i);
    }
    function send (type, address, port) {
        if (!socket) return;
        try { socket.send(message(type), port || udpPort, address); } catch (err) { /* network down */ }
    }
    function onMessage (buf, rinfo) {
        let msg;
        try { msg = JSON.parse(String(buf)); } catch (err) { return; }
        if (!msg || msg.robotId === robotId || msg.protocol !== PROTOCOL) return;
        if (msg.jibosync === 'hello') send('here', rinfo.address, rinfo.port);
        if ((msg.jibosync === 'here' || msg.jibosync === 'hello') && collector) collector[msg.robotId] = { robotId: msg.robotId, address: rinfo.address, port: Number(msg.port) || 8123 };
        if (msg.jibosync === 'changed') scheduleSync('another robot changed', 30000);
    }
    function discover () {
        if (deps.discover) return deps.discover();
        if (!socket) return Promise.resolve([]);
        collector = {};
        broadcastAddresses().forEach((a) => send('hello', a));
        return new Promise((resolve) => setTimeout(() => {
            const found = Object.keys(collector).map((k) => collector[k]);
            collector = null;
            resolve(found);
        }, DISCOVER_MS));
    }

    // --- voices. The speech service's replies don't match what it did (on .165 a build that worked answered
    // "File not found", and one removal left the speaker enrolled), so both check the enrolled list.
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    function enrolled (id) {
        return Promise.resolve(jibo().jetstream.getEnrolledSpeakers()).then((list) => (list || []).indexOf(id) >= 0);
    }
    function buildVoice (id) {
        let reply = null;
        return Promise.resolve().then(() => jibo().jetstream.createSpeakerModel(id)).catch((err) => { reply = err; })
            .then(() => enrolled(id)).then((ok) => { if (!ok) throw reply || new Error('the voice model was not built'); });
    }
    function dropVoice (id) {
        const js = jibo().jetstream;
        const remove = () => Promise.resolve().then(() => js.removeSpeakerModel(id)).catch(() => null).then(() => enrolled(id));
        return remove()
            .then((still) => (still ? wait(3000).then(remove) : false))
            .then((still) => { if (still) throw new Error('the voice model still has ' + id); })
            .then(() => Promise.resolve().then(() => js.removePendingSamples(id)).catch(() => null))
            .then(() => helper('POST', '/voice-gone?id=' + encodeURIComponent(id)));
    }

    // --- applying a plan
    function apply (plan, peers) {
        const done = { imported: 0, removed: 0, settings: 0, errors: [] };
        const copied = [];
        const byKey = {};
        const items = [];
        const extras = [];
        let chain = Promise.resolve();
        plan.imports.forEach((it) => {
            chain = chain.then(() => {
                const peer = peers[it.peer];
                const needData = it.face || it.voice || it.photo;
                const data = needData ? peerJson(peer, '/api/jibosync/person?id=' + encodeURIComponent(it.remoteId)) : Promise.resolve(null);
                return data.then((remote) => {
                    const id = it.localId || byKey[it.key];
                    const created = id ? Promise.resolve(id) : people.createMember(it.fields).then((newId) => { byKey[it.key] = newId; return newId; });
                    return created.then((localId) => {
                        if (remote && (it.face || it.voice)) items.push({ id: localId, from: it.remoteId, face: it.face ? remote.face : null, voice: it.voice ? remote.voice : null });
                        extras.push({ id: localId, photo: it.photo && remote ? remote.photo : null, photoAt: it.photoAt, phoneticName: it.phoneticName, nameAt: it.nameAt });
                        if (it.photo && !(remote && remote.photo)) done.errors.push(it.key + ': the photo could not be read on ' + peer.robotId);
                        done.imported++;
                    });
                });
            }).catch((err) => done.errors.push(it.key + ': ' + err.message));
        });
        chain = chain.then(() => {
            if (!items.length) return null;
            return helper('POST', '/import', { items: items }).then((res) => {
                (res.errors || []).forEach((e) => done.errors.push('face: ' + e));
                // One person at a time: these all save the same KB nodes.
                let steps = Promise.resolve();
                res.faceIds.forEach((id) => {
                    steps = steps.then(() => people.setEnrolled(id, { face: true })).catch((err) => done.errors.push('face: ' + errorText(err)));
                });
                // The helper staged the recordings; the speech service builds this person's voice model from them.
                res.voiceIds.forEach((id) => {
                    steps = steps.then(() => buildVoice(id))
                        .then(() => helper('POST', '/voice-done?id=' + encodeURIComponent(id)))
                        .then(() => people.setEnrolled(id, { voice: true }))
                        .catch((err) => done.errors.push('voice: ' + errorText(err)));
                });
                return steps;
            }).catch((err) => done.errors.push('faces/voices: ' + errorText(err)));
        });
        // One at a time: two saves of the same person would each write their own copy.
        chain = chain.then(() => {
            let steps = Promise.resolve();
            extras.forEach((x) => {
                const copy = (field, at, save) => { steps = steps.then(save).then(() => { copied.push({ id: x.id, field: field, at: at }); }).catch((err) => done.errors.push(field + ': ' + errorText(err))); };
                if (x.phoneticName) copy('name', x.nameAt, () => people.updateMember(x.id, { phoneticName: x.phoneticName }));
                if (x.photo) copy('photo', x.photoAt, () => people.setPhoto(x.id, Buffer.from(x.photo, 'base64')));
            });
            return steps;
        });
        chain = chain.then(() => {
            const owner = plan.setOwner && (plan.setOwner.id || byKey[plan.setOwner.key]);
            return owner ? people.setOwner(owner).catch((err) => done.errors.push('owner: ' + err.message)) : null;
        });
        chain = chain.then(() => snapshot()).then((list) => keepStamps(list, copied)).then((list) => {
            let rm = Promise.resolve();
            plan.removes.forEach((id) => {
                const p = list.filter((x) => x.id === id)[0];
                if (!p) return;
                // removeMember forgets the face as well.
                rm = rm.then(() => (p.voice ? dropVoice(id) : null))
                    .then(() => people.removeMember(id))
                    .then(() => { done.removed++; }, (err) => done.errors.push('remove: ' + err.message));
            });
            return rm;
        });
        return chain.then(() => done);
    }

    function sync (reason) {
        if (running) return running;
        const started = now();
        running = discover().then((found) => Promise.all(found.map((peer) => (!clusterId() ? Promise.resolve(Object.assign({}, peer, { outside: true }))
            : peerJson(peer, '/api/jibosync/info', 'GET')
                .then((data) => Object.assign({}, peer, { info: data }), (err) => Object.assign({}, peer, { error: err.message, outside: err.httpStatus === 403 }))))))
            .then((found) => info().then((local) => {
                const usable = [];
                const report = found.map((peer) => {
                    const where = { robotId: peer.robotId, address: peer.address, port: peer.port };
                    if (peer.outside) return Object.assign(where, { status: 'not in cluster' });
                    if (peer.error) return Object.assign(where, { status: 'unreachable', detail: peer.error });
                    if (!sameVersions(local.versions, peer.info.versions)) {
                        return Object.assign(where, { status: 'different version', detail: 'needs os ' + local.versions.os + ', services ' + local.versions.services + ', BEam ' + local.versions.beam, versions: peer.info.versions });
                    }
                    usable.push({ robotId: peer.robotId, address: peer.address, port: peer.port, people: peer.info.people, tombstones: peer.info.tombstones, settings: peer.info.settings });
                    return Object.assign(where, { status: 'synced', people: (peer.info.people || []).length });
                });
                if (!usable.length) return { report: report, done: { imported: 0, removed: 0, settings: 0, errors: [] } };
                const plan = merge.plan({ people: local.people, tombstones: state.tombstones }, usable, now());
                state.tombstones = plan.tombstones;
                return apply(plan, usable).then((done) => applySettings(usable, done).then(() => ({ report: report, done: done })));
            }))
            .then((r) => snapshot().then((list) => {
                // Our own removals of tombstoned names are already tombstoned; nothing new to record.
                noteChanges(list);
                state.synced = state.signature;
                state.last = { at: started, finished: now(), reason: reason || 'manual', ok: !r.done.errors.length, robots: r.report,
                    imported: r.done.imported, removed: r.done.removed, settings: r.done.settings, errors: r.done.errors.slice(0, 20) };
                saveState();
                return state.last;
            }))
            .catch((err) => {
                state.last = { at: started, finished: now(), reason: reason || 'manual', ok: false, robots: [], imported: 0, removed: 0, errors: [err.message] };
                try { saveState(); } catch (e) { /* data dir missing */ }
                return state.last;
            })
            .then((last) => { running = null; return last; });
        return running;
    }

    function scheduleSync (reason, delay) {
        if (changeTimer) return;
        changeTimer = setTimeout(() => { changeTimer = null; sync(reason); }, delay);
    }

    /** Once a minute in a cluster: people or report settings changed here → tell the other robots and sync; otherwise every 4 hours. */
    function check () {
        if (running || !clusterId()) return Promise.resolve();
        return Promise.all([snapshot(), readSettings()]).then((r) => {
            noteChanges(r[0]);
            const settingsChanged = noteSettings(r[0], r[1]).changed;
            saveState();
            if (state.synced && (state.signature !== state.synced || settingsChanged)) {
                broadcastAddresses().forEach((a) => send('changed', a));
                return sync('people changed');
            }
            if (!state.last || now() - state.last.at > EVERY_MS) return sync('every 4 hours');
            return null;
        }).catch(() => null);
    }

    function start () {
        if (socket || !udpPort) return;
        const dgram = require('dgram');
        socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        socket.on('message', onMessage);
        socket.on('error', () => { try { socket.close(); } catch (err) { /* closed */ } socket = null; });
        socket.bind(udpPort, () => { try { socket.setBroadcast(true); } catch (err) { /* no broadcast */ } });
        setTimeout(check, 2 * 60 * 1000);
        setInterval(check, CHECK_MS);
    }

    function status () {
        return { syncing: !!running, last: state.last, versions: versions(), robotId: robotId, inCluster: !!clusterId() };
    }

    return { start: start, sync: sync, check: check, status: status, info: info, person: person, onMessage: onMessage,
        add: add, join: join, leave: leave, removeRobot: removeRobot, requireCluster: requireCluster, _state: () => state };
}

let instance = null;
function get () { instance = instance || create(); return instance; }

/** Peer endpoints answer only to this Wi-Fi (private and link-local addresses). */
function isLanAddress (address) {
    const a = String(address || '').replace(/^::ffff:/, '');
    return /^(10\.|192\.168\.|169\.254\.|127\.)/.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a) || a === '::1' || (/^f[cde]/i.test(a) && !/^fd7a:115c:a1e0:/i.test(a)); // not tailnet visitors
}

module.exports = {
    CLUSTER_HEADER: CLUSTER_HEADER,
    create: create,
    sameVersions: sameVersions,
    isLanAddress: isLanAddress,
    start: () => get().start(),
    sync: (reason) => get().sync(reason),
    status: () => get().status(),
    info: (cluster) => { get().requireCluster(cluster); return get().info(); },
    person: (cluster, id) => { get().requireCluster(cluster); return get().person(id); },
    add: (id) => get().add(id),
    join: (body) => get().join(body),
    leave: () => get().leave(),
    removeRobot: (id) => get().removeRobot(id)
};
