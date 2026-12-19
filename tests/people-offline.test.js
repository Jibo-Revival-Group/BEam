'use strict';
// BEacon People with the cloud down: Zane saw an empty Loop because /api/people waited ~35 s on two cloud reads
// (commute "is address lookup on?", news topic list) and then also dropped the addresses and news choices saved on the
// robot. Local-first data must show at once; the cloud reads give up after a short timeout. A robot the cloud doesn't
// know (401/403/404) goes local-first instead of retrying the import forever.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const EventEmitter = require('events');
const lib = path.resolve(__dirname, '../@be/be/beacon/lib');
const load = (name, stubs) => {
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', fs.readFileSync(path.join(lib, name), 'utf8'))(
        n => (n in stubs ? stubs[n] : require(n.indexOf('./') === 0 ? path.join(lib, n) : n)), mod, mod.exports);
    return mod.exports;
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'people-offline-'));
const store = load('local-first.js', { './paths': { dataDir: () => dir } });
fs.writeFileSync(store.file(), JSON.stringify({ imported: true, calendarFeeds: [],
    commuteAddresses: [{ memberId: 'zane', address: '1 Work St', mode: 'walking' }, { memberId: 'home:zane', address: '2 Home Rd' }],
    newsTopics: [{ memberId: 'zane', disabledTopics: ['sports'] }] }));

// A cloud that never answers: the request only ends through its timeout.
const timeouts = [];
const http = { request: () => {
    const req = new EventEmitter();
    req.setTimeout = (ms, onTimeout) => { timeouts.push(ms); setImmediate(onTimeout); };
    req.write = () => {}; req.end = () => {}; req.destroy = () => {};
    return req;
} };
const roster = () => ({ members: [{ id: 'zane', firstName: 'Zane' }, { id: 'robot', isJibo: true }] });
const people = { list: () => Promise.resolve(roster()) };
const calendars = load('calendars.js', {
    './local-first': store, './people': people, http: http,
    './paths': { credentialsPath: () => '/creds', isFile: () => true },
    fs: { readFileSync: f => (f === '/creds' ? JSON.stringify({ accessKeyId: 'k', secretAccessKey: 's', endpoint: 'http://cloud' }) : '{"name":"Robot-Name"}') }
});
const stubs = { './calendars': calendars, './people': people, './local-first': store, './location': {} };
const commute = load('commute.js', stubs), newsTopics = load('news-topics.js', stubs);

(async () => {
    let snap = await commute.attach(roster());
    const zane = snap.members[0];
    assert.strictEqual(zane.workAddress, '1 Work St', 'saved work address shows with the cloud down');
    assert.strictEqual(zane.homeAddress, '2 Home Rd', 'saved home address shows with the cloud down');
    assert.strictEqual(zane.commuteMode, 'walking');
    assert.strictEqual(snap.commuteAvailable, false, 'only address lookup is unavailable');
    snap = await newsTopics.attach(roster());
    assert.deepStrictEqual(snap.members[0].disabledNewsTopics, ['sports'], 'news choices saved here survive the cloud being down');
    assert.strictEqual(snap.newsTopics, null, 'the topic list itself comes from the cloud');
    assert.ok(timeouts.length === 2 && timeouts.every(ms => ms <= 5000), 'People reads give up within 5 s: ' + timeouts);

    // Import: the cloud says it doesn't know this robot -> local-first now, the robot's own entries kept.
    fs.writeFileSync(store.file(), JSON.stringify({ newsTopics: [{ memberId: 'zane', disabledTopics: ['health'] }] }));
    const unknown = () => Promise.reject(Object.assign(new Error('Invalid access key'), { status: 401 }));
    assert.strictEqual(await store.importFromCloud(unknown), true);
    assert.strictEqual(store.enabled(), true, 'local-first on');
    assert.deepStrictEqual(store.read().newsTopics, [{ memberId: 'zane', disabledTopics: ['health'] }], 'nothing lost');
    // Offline (no answer) keeps retrying, as before.
    fs.writeFileSync(store.file(), '{}');
    const offline = () => Promise.reject(Object.assign(new Error('timed out'), { status: 504 }));
    await assert.rejects(store.importFromCloud(offline), /timed out/);
    assert.strictEqual(store.enabled(), false);
    console.log('people offline ok');
})().catch(err => { console.error(err); process.exit(1); });
