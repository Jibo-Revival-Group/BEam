'use strict';

// Etc › BEacon password: optional, off unless set. The file keeps a salted hash, never the password,
// plus the browsers that logged in (a session lasts 30 days; without "Remember me" the cookie ends with the browser session). Settings › About's secret code
// (robot-password-reset.js in Settings) deletes the file when the owner forgot the password.
// The file is re-read on every check so Settings and BEacon never disagree.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const paths = require('./paths');

const COOKIE = 'beacon_session';
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const ITERATIONS = 50000;
const MIN_LENGTH = 4, MAX_LENGTH = 128;
const TRIES = 5, LOCK_MS = 5 * 60 * 1000;
const JIBO = 'jibo'; // who is guessing, when it's on Jibo's own screen

function file() { return path.join(paths.dataDir(), 'beacon-password.json'); }
function read() {
    try {
        const data = JSON.parse(fs.readFileSync(file(), 'utf8'));
        return data && data.hash && data.salt ? data : null;
    } catch (error) { return null; }
}
function write(data) {
    paths.ensureDir(paths.dataDir());
    fs.writeFileSync(file() + '.tmp', JSON.stringify(data) + '\n', { mode: 0o600 });
    fs.renameSync(file() + '.tmp', file());
}
function fail(message, status) { const error = new Error(message); error.status = status; return error; }
// Async so hashing runs off the renderer thread that also draws Jibo's face.
function hash(password, salt) {
    return new Promise((resolve, reject) => crypto.pbkdf2(String(password), salt, ITERATIONS, 32, 'sha256',
        (error, key) => error ? reject(error) : resolve(key.toString('hex'))));
}
// Constant-time compare by hand: Electron 1.4's Node 6.5 predates crypto.timingSafeEqual.
function same(a, b) {
    if (a.length !== b.length) { return false; }
    let diff = 0;
    for (let i = 0; i < a.length; i++) { diff |= a.charCodeAt(i) ^ b.charCodeAt(i); }
    return diff === 0;
}

function enabled() { return !!read(); }
/** True when the password is six numbers, so Jibo's own screen can ask with a number pad. */
function isPin() { const data = read(); return !!(data && data.pin); }

// Five wrong guesses in a row from one place (a device's address, or Jibo's screen) make it wait five minutes. Kept in
// memory: restarting Jibo starts over, which nobody can do faster than waiting.
const wrong = {};
function locked(who) { const w = wrong[who]; if (w && w.until && w.until <= Date.now()) { delete wrong[who]; return 0; } return w && w.until ? w.until - Date.now() : 0; }
function triesLeft(who) { return TRIES - (locked(who) ? TRIES : wrong[who] ? wrong[who].count : 0); }
function missed(who) {
    const w = wrong[who] || (wrong[who] = { count: 0, until: 0 }); w.count++;
    if (w.count >= TRIES) { w.until = Date.now() + LOCK_MS; }
}
/** Resolves with the saved data when password is right; otherwise counts a wrong guess against who. */
function verify(password, who) {
    const data = read();
    if (!data) { return Promise.reject(fail('BEacon has no password.', 400)); }
    const tooMany = () => fail('Too many tries. Wait ' + Math.ceil(locked(who) / 60000) + ' minutes and try again.', 429);
    if (locked(who)) { return Promise.reject(tooMany()); }
    if (typeof password !== 'string') { return Promise.reject(fail('Wrong password.', 401)); }
    // Counted before hashing, so many guesses sent at once can't slip past; a right one clears it.
    missed(who);
    return hash(password, data.salt).then(key => {
        // A wrong guess answers after a second, which slows guessing over the network.
        if (!same(key, data.hash)) { return new Promise((resolve, reject) => setTimeout(() => reject(fail('Wrong password.', 401)), 1000)); }
        delete wrong[who]; return data;
    });
}

function token(req) {
    const match = /(?:^|;\s*)beacon_session=([0-9a-f]{64})(?:;|$)/.exec((req && req.headers && req.headers.cookie) || '');
    return match ? match[1] : null;
}

// shortcut: trusts a device by its IP address, so anything else sharing that IP (e.g. behind one NAT) is let in too; upgrade by having BEep send its own token.
function address(req) { return String((req && req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, ''); }

/** True when this browser has a session that hasn't expired, or the request comes from a device
 *  (IP address) that logged in with "Remember me": BEep's own requests (phone battery, photos,
 *  calendars) don't share its web view's cookie. */
function check(req) {
    const data = read(), id = token(req), now = Date.now();
    if (!data) { return false; }
    if (id && data.sessions && data.sessions[id] > now) { return true; }
    const ip = address(req);
    return !!(ip && data.devices && data.devices[ip] > now);
}

function rememberDevice(data, ip) {
    const now = Date.now(), devices = {};
    Object.keys(data.devices || {}).forEach(key => { if (data.devices[key] > now) { devices[key] = data.devices[key]; } });
    if (ip) { devices[ip] = now + SESSION_MS; }
    data.devices = devices;
}

function newSession(data) {
    const id = crypto.randomBytes(32).toString('hex'), now = Date.now(), sessions = {};
    Object.keys(data.sessions || {}).forEach(key => { if (data.sessions[key] > now) { sessions[key] = data.sessions[key]; } });
    sessions[id] = now + SESSION_MS;
    data.sessions = sessions;
    return id;
}

/** Turns the password on or changes it; every other browser has to log in again. Resolves this browser's session. */
function set(password, req) {
    if (typeof password !== 'string' || password.length < MIN_LENGTH || password.length > MAX_LENGTH) {
        return Promise.reject(fail('The password needs ' + MIN_LENGTH + ' to ' + MAX_LENGTH + ' characters.', 400));
    }
    const salt = crypto.randomBytes(16).toString('hex');
    return hash(password, salt).then(key => {
        const data = { salt: salt, hash: key, pin: /^\d{6}$/.test(password), sessions: {}, devices: {} };
        const id = newSession(data);
        rememberDevice(data, address(req));
        write(data);
        return id;
    });
}

/** Checks the password and resolves a new 30-day session (and remembers the device unless remember is false). */
function login(password, req, remember) {
    return verify(password, address(req)).then(data => {
        const fresh = read(); // re-read: another browser may have logged in, or the password changed, while hashing
        if (!fresh || fresh.hash !== data.hash) { throw fail('The password just changed. Try again.', 409); }
        const id = newSession(fresh);
        if (remember !== false) { rememberDevice(fresh, address(req)); }
        write(fresh);
        return id;
    });
}

function logout(req) {
    const data = read(), id = token(req);
    if (!data) { return; }
    if (id && data.sessions) { delete data.sessions[id]; }
    if (data.devices) { delete data.devices[address(req)]; }
    write(data);
}

/** Every browser and phone has to log in again. */
function signOutAll() {
    const data = read();
    if (data) { data.sessions = {}; data.devices = {}; write(data); }
}

function clear() {
    try { fs.unlinkSync(file()); }
    catch (error) { if (error.code !== 'ENOENT') { throw error; } }
}

// Without remember it's a browser-session cookie (gone when the browser closes); the robot still expires it after 30 days.
function cookie(id, remember) {
    return id ? COOKIE + '=' + id + (remember === false ? '' : '; Max-Age=' + SESSION_MS / 1000) + '; Path=/; HttpOnly; SameSite=Lax'
        : COOKIE + '=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax';
}

module.exports = { enabled, isPin, check, set, verify, locked, triesLeft, login, logout, signOutAll, clear, cookie, SESSION_MS, JIBO };
