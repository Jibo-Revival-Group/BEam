'use strict';

// Do Not Disturb (the shortcut shade's moon button): while on, Jibo starts no unsolicited speech.
// Be checks it before Elements of Surprise, proactive greetings and cloud launches marked proactive;
// anything the user asked for (Hey Jibo, timers, alarms, reminders) is untouched.
const fs = require('fs');
const path = require('path');
const paths = require('./paths');

function file() { return path.join(paths.dataDir(), 'dnd.json'); }
function get() {
    try { return JSON.parse(fs.readFileSync(file(), 'utf8')).enabled === true; }
    catch (error) { return false; } // unset or unreadable: off, Jibo behaves as before
}
function set(enabled) {
    if (typeof enabled !== 'boolean') {
        const error = new Error('Do Not Disturb must be true or false');
        error.status = 400;
        throw error;
    }
    paths.ensureDir(paths.dataDir());
    const destination = file();
    fs.writeFileSync(destination + '.tmp', JSON.stringify({ enabled: enabled }) + '\n');
    fs.renameSync(destination + '.tmp', destination);
    return enabled;
}
// A skill launch nobody asked for: the action system's greeting when someone walks up, or a proactive cloud match.
function isPrivate(jibo) { return !!(jibo && jibo.privacyController && jibo.privacyController.enabled); }
// Privacy mode is quiet like Do Not Disturb.
function quiet(jibo) { return isPrivate(jibo) || get(); }
function silences(options, jibo) {
    if (!options) return false;
    const proactive = (options.nlu && options.nlu.intent === 'proactiveGreeting') || (options.match && options.match.isProactive === true);
    return !!proactive && quiet(jibo);
}
module.exports = { get: get, set: set, quiet: quiet, silences: silences };
