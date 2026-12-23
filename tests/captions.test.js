'use strict';
// Captions: the setting, how speech is cut into captions, and that they follow the speech engine's own times and events.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'captions-'));
require('../@be/be/beacon/lib/paths').dataDir = () => temp;
const captions = require('../@be/be/beacon/lib/captions');

assert.strictEqual(captions.get(), false, 'off unless turned on'); assert.throws(() => captions.set('yes'), /true or false/);
captions.set(true); captions._reset(); assert.strictEqual(captions.get(), true, 'kept on disk');

const fits = t => t.length <= 60, texts = (t, pauses) => captions.split(t, pauses || [], fits).map(c => c.text);
assert.deepStrictEqual(texts('Last night I was a muffler. I woke up exhausted.'), ['Last night I was a muffler.', 'I woke up exhausted.']);
assert.deepStrictEqual(texts('Dr. Smith ran 3.5 miles. Wow!'), ['Dr. Smith ran 3.5 miles.', 'Wow!']);
assert.deepStrictEqual(texts('Wait for it'.concat(' now'), [9]), ['Wait for it', 'now'], 'a pause starts a new one');
const long = 'He led the United States through the American Civil War, defeating the Confederacy and playing a major role in the abolition of slavery.';
assert.ok(texts(long).length > 2 && texts(long).every(fits)); assert.strictEqual(texts(long).join(' '), long, 'nothing is lost');
assert.deepStrictEqual(texts('x'.repeat(90)), ['x'.repeat(90)], 'one endless word'); assert.deepStrictEqual(texts('...'), [], 'nothing to read');
assert.strictEqual(captions.tidy("<speak> hi Zane ! it's the 16 th , 3 . 5 miles &amp; more . ok ? </speak>"), "Hi Zane! It's the 16th, 3.5 miles & more. Ok?");

// A pretend engine: speech lasts as long as its word times say.
const wait = ms => new Promise(r => setTimeout(r, ms)), shown = []; let hear, times = null;
const draw = { fits: fits, show: t => shown.push(t), clear: () => shown.push('') };
const token = (name, start, end) => ({ name: name, start: start, end: end });
const tts = { word: { on: f => { hear = f; } }, speak: () => Promise.resolve('spoken'), getWordTimings: () => Promise.resolve({ tokentimes: { tokens: times } }) }, speech = { speak: () => 'written' };
captions.install(tts, speech, draw); captions.install(tts, speech, draw);
const event = (status, name) => hear({ status: status, token: name || '' });

times = [token('<break>', 0, 0.05), token('hi', 0.05, 0.1), token('zane', 0.1, 0.15), token('!', 0.15, 0.2), token("it's", 0.2, 0.25), token('72', 0.25, 0.3), token('.', 0.3, 0.35)];
const engine = "<speak> hi zane ! it's 72 . </speak>";
assert.strictEqual(speech.speak("<anim cat='happy'/>Hi Zane! It's 72."), 'written');
tts.getWordTimings(engine).then(() => tts.speak(engine)).then(result => {
    assert.strictEqual(result, 'spoken'); assert.deepStrictEqual(shown, []); event('STOP'); // the end of whatever he said before
    event('PLAYING'); return wait(120);
}).then(() => { assert.deepStrictEqual(shown, ['Hi Zane!'], 'as it was written, and nothing early'); return wait(140); })
.then(() => { assert.deepStrictEqual(shown, ['Hi Zane!', "It's 72."]); event('STOP'); return wait(1000); })
.then(() => {
    assert.strictEqual(shown.pop(), '', 'gone after he stops'); shown.length = 0;
    // Without word times, word events move it along.
    tts.speak('Hello there! I am here.'); event('PLAYING'); event('PLAY', 'Hello'); event('PLAY', 'there!'); assert.deepStrictEqual(shown, ['Hello there!']);
    event('PLAY', 'I'); assert.deepStrictEqual(shown, ['Hello there!', 'I am here.']);
    tts.speak('Next.'); assert.strictEqual(shown.pop(), '', 'a new line clears the old one'); shown.length = 0;
    draw.show = () => { throw new Error('no screen'); }; const warn = console.warn; console.warn = () => {}; event('PLAYING'); event('PLAY', 'Next.'); console.warn = warn; // never breaks speech
    draw.show = t => shown.push(t); captions.set(false); tts.speak('Quiet.'); event('PLAYING'); event('PLAY', 'Quiet.'); assert.ok(shown.indexOf('Quiet.') < 0, 'off means off');
    return tts.speak(null);
}).then(() => { console.log('PASS captions'); process.exit(0); }).catch(err => { console.error(err); process.exit(1); });
