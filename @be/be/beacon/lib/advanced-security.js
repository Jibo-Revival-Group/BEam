'use strict';

// Etc › Advanced Security Mode: BEnch's advanced-security (root) reads this file and closes every port but
// BEacon's 8123, opening SSH (22) only while Be or BEacon is unhealthy. Off unless turned on.
const fs = require('fs');
const path = require('path');
const paths = require('./paths');

function file() { return path.join(paths.dataDir(), 'advanced-security.json'); }
function get() {
    try { return JSON.parse(fs.readFileSync(file(), 'utf8')).enabled === true; }
    catch (error) { return false; }
}
function set(enabled) {
    if (typeof enabled !== 'boolean') {
        const error = new Error('Advanced Security Mode must be true or false');
        error.status = 400;
        throw error;
    }
    paths.ensureDir(paths.dataDir());
    fs.writeFileSync(file() + '.tmp', JSON.stringify({ enabled: enabled }) + '\n');
    fs.renameSync(file() + '.tmp', file());
    return enabled;
}

module.exports = { get, set };
