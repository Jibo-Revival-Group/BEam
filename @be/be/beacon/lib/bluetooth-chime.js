'use strict';

// The sound Jibo plays when a phone connects over Bluetooth (BEacon Etc tab). BEnch's jibo-bluetooth daemon reads
// the choice from <dataDir>/bluetooth-chime and plays the custom sound from bluetooth-chime.wav next to it.
const fs = require('fs');
const path = require('path');
const paths = require('./paths');

const SOUNDS = ['jibo', 'lady', 'custom', 'off'];
const MAX_WAV = 4 * 1024 * 1024;

function fail (message) { const err = new Error(message); err.status = 400; return err; }
function file (ext) { return path.join(paths.dataDir(), 'bluetooth-chime' + (ext || '')); }
function write (target, data) { fs.writeFileSync(target + '.tmp', data); fs.renameSync(target + '.tmp', target); }

function get () {
    let sound = 'jibo';
    try { sound = fs.readFileSync(file(), 'utf8').trim(); } catch (err) { /* unset: the default */ }
    return { sound: SOUNDS.indexOf(sound) >= 0 ? sound : 'jibo', hasCustom: fs.existsSync(file('.wav')) };
}
function set (sound) {
    if (SOUNDS.indexOf(sound) < 0) { throw fail('sound must be one of ' + SOUNDS.join(', ')); }
    if (sound === 'custom' && !fs.existsSync(file('.wav'))) { throw fail('Upload a custom sound first.'); }
    write(file(), sound + '\n');
    return get();
}
// aplay plays PCM WAV only; BEacon's page converts whatever was picked into one before uploading.
function upload (buf) {
    if (buf.length > MAX_WAV) { throw fail('The sound is too long; keep it under about 20 seconds.'); }
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE' || buf.readUInt16LE(20) !== 1) {
        throw fail('The sound must be a PCM WAV file.');
    }
    write(file('.wav'), buf);
    return set('custom');
}

module.exports = { get, set, upload, MAX_WAV };
