'use strict';

/**
 * Host-level actions: overall status, jetstream hub, and OTA credentials endpoint.
 */

const fs = require('fs');
const os = require('os');
const spawnSync = require('child_process').spawnSync;

const paths = require('./paths');
const themes = require('./themes');

/** Preset jetstream hubs offered in the Server panel. */
const KNOWN_HUBS = [
    {
        hostname: 'api.openjibo.com',
        port: 443,
        label: 'OpenJibo (recommended, paid)'
    },
    {
        hostname: 'api.5x1.com',
        port: 443,
        label: 'api.5x1.com:443'
    }
];

/** Preset credential endpoint for direct update checks. */
const KNOWN_UPDATE_ENDPOINTS = [
    {
        endpoint: 'http://joap.5x1.com:80',
        label: 'http://joap.5x1.com:80'
    }
];

function fail (message, status) {
    const err = new Error(message);
    err.status = status || 500;
    return err;
}

function lanAddresses () {
    const found = [];
    const ifaces = os.networkInterfaces();
    Object.keys(ifaces).forEach((name) => {
        (ifaces[name] || []).forEach((addr) => {
            if (addr.family === 'IPv4' && !addr.internal) {
                found.push({ iface: name, address: addr.address });
            }
        });
    });
    return found;
}

function remountRw () {
    if (!paths.onRobot()) { return; }
    const dirs = ['/usr/bin', '/usr/local/bin', '/bin'];
    let bin = null;
    for (let i = 0; i < dirs.length; i++) {
        const candidate = dirs[i] + '/jibo-mount';
        try {
            if (fs.existsSync(candidate)) { bin = candidate; break; }
        } catch (err) { /* next */ }
    }
    try {
        const result = spawnSync(bin || 'jibo-mount', ['--rw'], {
            encoding: 'utf8',
            env: (function () {
                const env = {};
                const src = process.env || {};
                Object.keys(src).forEach((k) => { env[k] = src[k]; });
                const pathVal = String(env.PATH || '');
                env.PATH = '/usr/bin:/usr/local/bin:/bin:/sbin:/usr/sbin' +
                    (pathVal ? ':' + pathVal : '');
                return env;
            })()
        });
        if (result.status !== 0 && result.error) {
            console.warn('[beacon] jibo-mount --rw:', result.error.message);
        }
    } catch (err) {
        console.warn('[beacon] jibo-mount --rw failed:', err && err.message);
    }
}

function status () {
    const pkg = paths.bePackage();
    let themeState;
    try {
        const inventory = themes.inventory();
        const active = inventory.themes.filter(t => t.active)[0];
        themeState = { name: active ? active.manifest.name : inventory.active === require('./eye3d').ID ? require('./eye3d').NAME :
            inventory.mix ? 'Mixed (' + inventory.mix.parts.join(', ') + ')' : 'None', live: inventory.live.live };
    } catch (err) { themeState = { name: 'Unavailable', error: err.message }; }

    return {
        name: 'BEacon',
        host: {
            name: pkg.name || '@be/be',
            // The Jibo-TBD version is the 5x1 release the robot is on (3.1.x); Be's own is the services build.
            version: themes.tbdVersion() || pkg.version || null
        },
        robot: paths.onRobot(),
        hostname: os.hostname(),
        platform: process.platform + ' ' + os.release(),
        versions: {
            node: process.versions.node,
            electron: process.versions.electron || null,
            chrome: process.versions.chrome || null
        },
        uptimeSeconds: Math.round(process.uptime()),
        addresses: lanAddresses(),
        paths: {
            beRoot: paths.BE_ROOT,
            skillsRoot: paths.skillsRoot(),
            photosDir: paths.photosDir(),
            photosDirExists: paths.isDir(paths.photosDir()),
            texturesDir: paths.texturesDir(),
            dataDir: paths.dataDir(),
            jetstreamConfig: paths.jetstreamConfig(),
            credentialsPath: paths.credentialsPath()
        },
        theme: themeState,
        skill: runningSkill()
    };
}

// The skill Be has open right now, e.g. "idle" or "clock" (null when Be isn't running, as in development).
function runningSkill () {
    const host = global.be, current = host && host.currentSkill;
    if (!current) { return null; }
    if (current === host.idle) { return 'idle'; }
    return String(current.assetPack || current.name || 'unknown').replace(/^@be\//, '');
}

// Be (jibo-skill) can't remount /usr/local or touch root's jetstream config, so BEacon saves the choice in its
// own data folder and BEnch's S64beacon-advanced applies it as root at every boot (also after an update).
function hubFile () { return paths.dataDir() + '/hub.json'; }

function serverConfig () {
    const file = paths.jetstreamConfig();
    const result = { configPath: file, current: null, options: KNOWN_HUBS, editable: paths.onRobot() };
    try {
        const saved = JSON.parse(fs.readFileSync(hubFile(), 'utf8'));
        result.current = { hostname: saved.hostname, port: saved.port, entrypoint: saved.hostname };
        return result;
    } catch (err) { /* nothing saved yet: show what jetstream uses */ }
    try {
        const override = (JSON.parse(fs.readFileSync(file, 'utf8')).HubClient || {}).override || {};
        result.current = { hostname: override.hub_hostname || null, port: override.hub_port || null, entrypoint: override.entrypoint_hostname || null };
    } catch (err) {
        result.error = paths.onRobot() ? 'Could not read ' + file + ': ' + err.message : 'Not running on a robot.';
    }
    return result;
}

/** body: { hostname, port }. Applied by S64beacon-advanced on the next boot. */
/** Jibo himself: pointing the hub at him cuts him off from 5x1 (nothing on Jibo answers as a hub). */
function isOwnAddress (hostname) {
    const name = String(hostname).toLowerCase().replace(/\.$/, '');
    const me = os.hostname().toLowerCase();
    if (name === 'localhost' || /^127\./.test(name) || name === '0.0.0.0' || name === me || name === me + '.local') { return true; }
    const ifaces = os.networkInterfaces();
    return Object.keys(ifaces).some((iface) => (ifaces[iface] || []).some((addr) => String(addr.address).toLowerCase() === name));
}

function setServer (body) {
    const hostname = body && String(body.hostname || '').trim();
    const port = Number(body && body.port);
    if (!/^[A-Za-z0-9.-]{1,253}$/.test(hostname || '')) throw fail('Enter an IP address or host name.', 400);
    if (isOwnAddress(hostname)) throw fail('That’s Jibo’s own address. Enter the address of the computer running your 5x1 Hub.', 400);
    if (!paths.onRobot()) throw fail('Changing the hub only works on the robot.', 503);
    if (!port || port < 1 || port > 65535 || port !== Math.floor(port)) {
        throw fail('port must be an integer between 1 and 65535', 400);
    }
    fs.writeFileSync(hubFile(), JSON.stringify({ hostname: hostname, port: port }) + '\n');
    return { ok: true, current: { hostname: hostname, port: port, entrypoint: hostname }, note: 'Restart Jibo to use ' + hostname + ':' + port + '.' };
}

/** jibo-bbfw-update needs root and a stopped body service: S64beacon-advanced runs it on the next boot, before both start. */
function updateBodyFirmware () {
    if (!paths.onRobot()) throw fail('Updating body firmware only works on the robot.', 503);
    fs.writeFileSync(paths.dataDir() + '/bbfw-update', '');
    return new Promise((resolve, reject) => {
        require('jibo').systemManager.reboot((err) => err ? reject(fail('Could not restart Jibo: ' + (err.message || err), 500)) : resolve({ ok: true }));
    });
}

function credentialsState () {
    const file = paths.credentialsPath();
    const result = {
        path: file,
        available: paths.isFile(file),
        editable: false,
        endpoint: null,
        region: null,
        hasKeys: false,
        options: KNOWN_UPDATE_ENDPOINTS,
        note: 'Only the endpoint is editable. accessKeyId, secretAccessKey, and ' +
            'region (unless it is not "api") are never changed from BEacon.'
    };

    if (!result.available) {
        result.error = paths.onRobot()
            ? 'Credentials file not found at ' + file
            : 'Not running on a robot — /var/jibo/credentials.json is unavailable.';
        return result;
    }

    try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        result.endpoint = data.endpoint || null;
        result.region = data.region || null;
        result.hasKeys = !!(data.accessKeyId && data.secretAccessKey);
        result.editable = paths.onRobot() && result.hasKeys;
        if (!result.hasKeys) {
            result.error = 'Credentials file is missing accessKeyId or secretAccessKey; ' +
                'BEacon will not invent or overwrite keys.';
            result.editable = false;
        }
    } catch (err) {
        result.error = 'Could not read ' + file + ': ' + err.message;
    }
    return result;
}

/**
 * Normalize user input like "joap.5x1.com:80" or "http://host:80" into an http URL.
 * Never accepts/changes API keys.
 */
function normalizeEndpoint (input) {
    let raw = String(input || '').trim();
    if (!raw) {
        throw fail('endpoint is required', 400);
    }
    if (raw.indexOf('://') === -1) {
        raw = 'http://' + raw;
    }
    // Electron/Node 6 has no URL global in all builds — parse lightly.
    const match = /^https?:\/\/([^\/\s]+)(\/.*)?$/i.exec(raw);
    if (!match) {
        throw fail('endpoint must look like http://host:port', 400);
    }
    const hostPort = match[1];
    if (!hostPort || hostPort.indexOf('.') === -1 && hostPort.indexOf(':') === -1) {
        throw fail('endpoint host looks invalid', 400);
    }
    // Keep path if present, default none.
    const pathPart = match[2] && match[2] !== '/' ? match[2] : '';
    if (hostPort.toLowerCase() === 'api.5x1.com:443' && !pathPart) {
        return 'http://joap.5x1.com:80';
    }
    if (hostPort.toLowerCase() === 'api.5x1.com' && !pathPart) {
        return 'http://joap.5x1.com:80';
    }
    const protocol = raw.toLowerCase().indexOf('https://') === 0 ? 'https' : 'http';
    return protocol + '://' + hostPort + pathPart;
}

/**
 * Update only credentials.endpoint. Preserve accessKeyId and secretAccessKey
 * byte-for-byte from disk. Force region to "api" when it is missing or wrong.
 * Rejects any attempt to supply keys in the request body.
 */
function setCredentialsEndpoint (body) {
    if (body && (body.accessKeyId != null || body.secretAccessKey != null || body.region != null)) {
        throw fail(
            'BEacon refuses to accept accessKeyId, secretAccessKey, or region in the request. ' +
            'Only endpoint may be set (region is forced to "api" if needed).',
            400
        );
    }
    if (!paths.onRobot()) {
        throw fail('Editing credentials only works on the robot.', 503);
    }

    const endpoint = normalizeEndpoint(body && body.endpoint);
    const file = paths.credentialsPath();
    if (!paths.isFile(file)) {
        throw fail('Credentials file not found at ' + file, 404);
    }

    remountRw();

    let data;
    try {
        data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
        throw fail('Could not read ' + file + ': ' + err.message, 500);
    }

    if (!data.accessKeyId || !data.secretAccessKey) {
        throw fail('Credentials file is missing keys; refusing to write.', 500);
    }

    // Rebuild object so keys/region/endpoint are explicit; values for keys
    // come only from the file we just read.
    const next = {
        secretAccessKey: data.secretAccessKey,
        region: data.region === 'api' ? data.region : 'api',
        endpoint: endpoint,
        accessKeyId: data.accessKeyId
    };
    const regionFixed = data.region !== 'api';

    try {
        fs.writeFileSync(file, JSON.stringify(next) + '\n');
    } catch (err) {
        throw fail('Could not write ' + file + ': ' + err.message, 500);
    }

    return {
        ok: true,
        path: file,
        endpoint: next.endpoint,
        region: next.region,
        regionForcedToApi: regionFixed,
        note: 'endpoint set to ' + next.endpoint +
            (regionFixed ? ' (region forced to "api")' : '')
    };
}

var JOAP_ENDPOINT = 'http://joap.5x1.com:80';
var LEGACY_HTTP_BEEFY_ENDPOINT = 'http://api.5x1.com:443';
var LEGACY_HTTPS_BEEFY_ENDPOINT = 'https://api.5x1.com';

/**
 * Point known BEefy OTA endpoints directly at joap on startup.
 * Keys are left alone. Any other endpoint is left alone.
 */
function rewriteLegacyEndpoint () {
    const file = paths.credentialsPath();
    try {
        if (!paths.isFile(file)) { return false; }
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!data || (data.endpoint !== LEGACY_HTTP_BEEFY_ENDPOINT &&
                data.endpoint !== LEGACY_HTTPS_BEEFY_ENDPOINT)) { return false; }
        data.endpoint = JOAP_ENDPOINT;
        if (!data.region) { data.region = 'api'; }
        fs.writeFileSync(file, JSON.stringify(data) + '\n');
        return true;
    } catch (err) {
        console.warn('[beacon] endpoint rewrite skipped:', err && err.message);
        return false;
    }
}

module.exports = {
    status: status,
    serverConfig: serverConfig,
    setServer: setServer,
    updateBodyFirmware: updateBodyFirmware,
    credentialsState: credentialsState,
    setCredentialsEndpoint: setCredentialsEndpoint,
    rewriteLegacyEndpoint: rewriteLegacyEndpoint,
    lanAddresses: lanAddresses,
    KNOWN_HUBS: KNOWN_HUBS,
    KNOWN_UPDATE_ENDPOINTS: KNOWN_UPDATE_ENDPOINTS
};
