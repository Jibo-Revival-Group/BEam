'use strict';

// More › Remote access: Tailscale. Jibo's 3.10 kernel can't run Tailscale's own app, so this runs beacon-tailnet
// (tools/beacon-tailnet, built from Tailscale's tsnet library), which puts only BEacon on the owner's tailnet.
// It is downloaded from BEaker the first time Tailscale is turned on and checked against SHA256 before it runs.
const childProcess = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');
const paths = require('./paths');

const VERSION = '1.106.5';
const NAME = 'beacon-tailnet-' + VERSION + '-arm';
const URL = process.env.BEACON_TAILNET_URL || 'http://joap.5x1.com/packages/09af16c1849c383cd839aaaa928fce80cc39cfe7/' + NAME;
const SHA256 = process.env.BEACON_TAILNET_SHA256 || '6cf591a372bf7ed15cbdc8b5306700fe0138397d86607bdc8b4c7aff6073a47b';
const MAX_BYTES = 64 * 1024 * 1024;
const RESTART_MS = 10000;

let child = null, restartTimer = null, downloading = null, lastError = null;

function dir () { return path.join(paths.dataDir(), 'tailscale'); }
function binary () { return path.join(dir(), NAME); }
function settingsFile () { return path.join(paths.dataDir(), 'tailscale.json'); }
function statusFile () { return path.join(dir(), 'status.json'); }
function readJson (file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { return null; } }

function enabled () { const s = readJson(settingsFile()); return !!(s && s.enabled === true); }
function saveEnabled (on) {
    paths.ensureDir(paths.dataDir());
    fs.writeFileSync(settingsFile() + '.tmp', JSON.stringify({ enabled: on }) + '\n');
    fs.renameSync(settingsFile() + '.tmp', settingsFile());
}

function sha256 (file) {
    try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch (err) { return null; }
}

/** Downloads beacon-tailnet once, keeping it only if its SHA256 matches the one pinned above. */
function ensureBinary () {
    if (sha256(binary()) === SHA256) { return Promise.resolve(binary()); }
    if (downloading) { return downloading; }
    downloading = new Promise((resolve, reject) => {
        paths.ensureDir(dir());
        const req = http.get(URL, res => {
            if (res.statusCode !== 200) { res.resume(); return reject(new Error('Tailscale couldn’t be downloaded (' + res.statusCode + ').')); }
            const hash = crypto.createHash('sha256'), parts = [];
            let size = 0;
            res.on('data', chunk => {
                size += chunk.length;
                if (size > MAX_BYTES) { req.abort(); return reject(new Error('Tailscale’s download was too big.')); }
                hash.update(chunk); parts.push(chunk);
            });
            res.on('end', () => {
                if (hash.digest('hex') !== SHA256) { return reject(new Error('Tailscale’s download didn’t match. Try again later.')); }
                const tmp = binary() + '.tmp';
                fs.writeFileSync(tmp, Buffer.concat(parts), { mode: 0o755 });
                fs.renameSync(tmp, binary());
                // Drop older versions so updates don't fill the disk.
                fs.readdirSync(dir()).forEach(n => { if (/^beacon-tailnet-/.test(n) && n !== NAME) { try { fs.unlinkSync(path.join(dir(), n)); } catch (err) {} } });
                resolve(binary());
            });
            res.on('error', reject);
        });
        req.setTimeout(120000, () => req.abort());
        req.on('error', () => reject(new Error('Tailscale couldn’t be downloaded. Check Jibo’s internet.')));
    });
    const done = () => { downloading = null; };
    downloading.then(done, done);
    return downloading;
}

function hostname () {
    try { return String(require('./system').status().hostname || os.hostname()).toLowerCase().replace(/[^a-z0-9-]/g, '-'); }
    catch (err) { return os.hostname(); }
}

function spawn () {
    if (child || !enabled()) { return; }
    // A copy left from before BEacon restarted would hold the same state; stop it first.
    try { childProcess.execFileSync('pkill', ['-f', NAME + ' -dir'], { stdio: 'ignore' }); } catch (err) {} // no shell: its own command line would match
    const proc = childProcess.spawn(binary(), ['-dir', path.join(dir(), 'state'), '-hostname', hostname(), '-status', statusFile()], { stdio: 'ignore' });
    child = proc;
    proc.on('error', err => { lastError = err.message; });
    proc.on('exit', () => {
        if (child !== proc) { return; }
        child = null;
        if (enabled() && !restartTimer) { restartTimer = setTimeout(() => { restartTimer = null; start(); }, RESTART_MS); }
    });
}

/** Starts beacon-tailnet when Tailscale is on (BEacon startup, or turning it on). */
function start () {
    if (!enabled()) { return Promise.resolve(); }
    return ensureBinary().then(() => { lastError = null; spawn(); }, err => { lastError = err.message; });
}

function stop () {
    clearTimeout(restartTimer); restartTimer = null;
    const proc = child; child = null;
    if (proc) { proc.kill(); }
    try { fs.unlinkSync(statusFile()); } catch (err) {}
}

function setEnabled (on) {
    if (typeof on !== 'boolean') { const error = new Error('enabled must be true or false'); error.status = 400; throw error; }
    saveEnabled(on);
    if (on) { return start().then(status); }
    stop();
    return Promise.resolve(status());
}

/** Signs Jibo out of the tailnet: forgets its Tailscale identity, then (if still on) asks for a new sign-in. */
function signOut () {
    stop();
    try { childProcess.execFileSync('rm', ['-rf', path.join(dir(), 'state')], { stdio: 'ignore' }); } catch (err) {}
    return start().then(status);
}

function status () {
    const s = (child && readJson(statusFile())) || {};
    const running = s.state === 'Running' && !!s.ip;
    return {
        enabled: enabled(), downloading: !!downloading, error: lastError,
        state: !enabled() ? 'Off' : downloading ? 'Downloading' : (s.state || 'Starting'),
        authUrl: s.state === 'NeedsLogin' ? s.authUrl || null : null,
        ip: running ? s.ip : null, dnsName: running ? s.dnsName || null : null, tailnet: running ? s.tailnet || null : null,
        url: running ? 'http://' + s.ip + ':8123' : null
    };
}

/** The address BEep can save as Jibo's remote address, or null. */
function remoteUrl () { return status().url; }

module.exports = { start, stop, setEnabled, signOut, status, remoteUrl, ensureBinary, NAME, SHA256 };
