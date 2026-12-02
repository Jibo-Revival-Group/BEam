'use strict';
// Bluetooth connect sound setting (BEacon Etc tab), read by BEnch's jibo-bluetooth daemon.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const paths = require('../@be/be/beacon/lib/paths');
const chime = require('../@be/be/beacon/lib/bluetooth-chime');

const dir = paths.dataDir();
['bluetooth-chime', 'bluetooth-chime.wav'].forEach(name => { try { fs.unlinkSync(path.join(dir, name)); } catch (err) { /* absent */ } });

assert.deepStrictEqual(chime.get(), { sound: 'jibo', hasCustom: false }, 'Default is the new chime');
assert.strictEqual(chime.set('lady').sound, 'lady');
assert.strictEqual(fs.readFileSync(path.join(dir, 'bluetooth-chime'), 'utf8'), 'lady\n', 'The daemon reads the plain word');
assert.strictEqual(chime.set('off').sound, 'off');
assert.throws(() => chime.set('custom'), /Upload a custom sound first/);
assert.throws(() => chime.set('../etc/passwd'), /must be one of/);
assert.throws(() => chime.upload(Buffer.from('not a wav at all, definitely not one, no sir, nope')), /PCM WAV/);
assert.throws(() => chime.upload(Buffer.alloc(chime.MAX_WAV + 1)), /too long/);

const wav = Buffer.alloc(48);
wav.write('RIFF', 0); wav.write('WAVEfmt ', 8); wav.writeUInt16LE(1, 20);
assert.deepStrictEqual(chime.upload(wav), { sound: 'custom', hasCustom: true });
assert(fs.readFileSync(path.join(dir, 'bluetooth-chime.wav')).equals(wav));
assert.strictEqual(chime.set('jibo').sound, 'jibo');
assert.strictEqual(chime.get().hasCustom, true, 'Switching away keeps the uploaded sound');

['bluetooth-chime', 'bluetooth-chime.wav'].forEach(name => fs.unlinkSync(path.join(dir, name)));
console.log('Bluetooth connect sound setting passed');
