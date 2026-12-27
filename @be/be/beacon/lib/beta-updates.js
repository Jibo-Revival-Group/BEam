'use strict';

// More › Beta updates (off unless turned on). The os's jibo-get-update (BEnch jibo-ota-updater/src/channel.js) reads
// this file on every check for updates, whoever asks, so nothing here or in Be has to pass it on.
const fs = require('fs');
const path = require('path');
const paths = require('./paths');

const UPDATER = '/usr/lib/node_modules/@jibo/jibo-ota-updater/src/channel.js';

function file() { return path.join(paths.dataDir(), 'beta-updates.json'); }
function get() {
    try { return JSON.parse(fs.readFileSync(file(), 'utf8')).enabled === true; }
    catch (error) { return false; }
}
function status() {
    const version = require('./themes').tbdVersion();
    // An older os ignores the setting, so the page hides the switch there.
    return { available: !paths.onRobot() || fs.existsSync(UPDATER), enabled: get(), version: version, beta: /-beta\./.test(version) };
}
// Each package is asked for on its own: switching halfway would mix a beta with a normal release.
function updating(jibo) {
    const ask = name => new Promise(resolve => {
        try { jibo.scheduler[name]((error, data) => resolve(!error && !!data)); }
        catch (error) { resolve(false); }
    });
    return Promise.all([ask('backupStatus'), ask('otaDownloadStatus')]).then(busy => busy[0] || busy[1]);
}
function set(enabled, jibo) {
    if (typeof enabled !== 'boolean') {
        const error = new Error('Beta updates must be true or false');
        error.status = 400;
        return Promise.reject(error);
    }
    const check = jibo || paths.onRobot() ? updating(jibo || require('jibo')) : Promise.resolve(false);
    return check.then(busy => {
        if (busy) {
            const error = new Error('Jibo is getting an update right now. Try again when he’s done.');
            error.status = 409;
            throw error;
        }
        paths.ensureDir(paths.dataDir());
        fs.writeFileSync(file() + '.tmp', JSON.stringify({ enabled: enabled }) + '\n');
        fs.renameSync(file() + '.tmp', file());
        return status();
    });
}

module.exports = { get: get, set: set, status: status };
