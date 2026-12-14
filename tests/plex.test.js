'use strict';
// Music › Plex (beacon/lib/plex.js + skills/music/plex-client.js): plex.tv/link code flow, choosing the
// home server, Plex first when linked with the online songs as fallback, voice/BEacon requests -> Music queue,
// and the player's Next/Previous/end-of-song.
// Runs on Node 6 too: /root/node6/node-v6.17.1-linux-x64/bin/node tests/plex.test.js
const assert = require('assert'), fs = require('fs'), http = require('http'), https = require('https'), os = require('os'), path = require('path'), Module = require('module');
process.env.TMPDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'plex-test-'));
const launched = [], online = [];
const load = Module._load;
Module._load = function (request) {
    if (request === 'jibo') return { globalEvents: { onSkillRelaunch: event => launched.push(event) }, tts: { speak: () => Promise.resolve() } };
    if (request === '@be/be-framework') return { BeSkill: class {} };
    // The online (YouTube) path, as a fake that records what it was asked.
    if (request === './client') return class { constructor() { this.asked = []; } resolve(r) { online.push(r.title); return Promise.resolve({ id: 'yt', title: r.title, format: 'video' }); } close() {} };
    if (request === './service') return { settings: () => ({}), ensure: () => Promise.resolve(true), stop: () => Promise.resolve() };
    return load.apply(this, arguments);
};
const plex = require('../@be/be/beacon/lib/plex');
const PlexClient = require('../@be/be/skills/music/plex-client');
const MusicSkill = require('../@be/be/skills/music');

// One fake answers as both plex.tv and the Plex server.
const TOKEN = 'tok-123';
let pinChecks = 0, port = 0;
const track = (key, title, album, artist, n) => ({ ratingKey: key, type: 'track', title: title, parentTitle: album, grandparentTitle: artist, duration: 200000 + n, parentThumb: '/library/metadata/' + album.length + '/thumb/1', index: n });
const routes = {
    'POST /api/v2/pins': () => ({ id: 77, code: 'AB12', expiresIn: 900 }),
    'GET /api/v2/pins/77': () => (++pinChecks < 2 ? { id: 77, authToken: null } : { id: 77, authToken: TOKEN }),
    'GET /api/v2/resources': () => [
        { name: 'Shared', provides: 'server', owned: false, clientIdentifier: 'other', connections: [{ local: true, address: '10.9.9.9', port: 1, uri: 'https://x.plex.direct:1' }] },
        { name: 'Player', provides: 'player', owned: true, connections: [{ local: true, address: '127.0.0.1', port: 9 }] },
        { name: 'Home', provides: 'server', owned: true, clientIdentifier: 'home', connections: [
            { local: false, relay: true, uri: 'https://relay.plex.direct:8443' },
            { local: false, address: '203.0.113.5', port: 32400, uri: 'https://203-0-113-5.abc.plex.direct:32400' },
            { local: true, address: '127.0.0.1', port: 0, uri: 'https://127-0-0-1.abc.plex.direct:0' }] },
        // Reachable, but no music library: never offered, never saved.
        { name: 'Movies', provides: 'server', owned: true, clientIdentifier: 'movies', accessToken: 'movie-tok', connections: [{ local: true, address: '127.0.0.1', port: 0 }] }],
    'GET /identity': () => ({ MediaContainer: { machineIdentifier: 'home' } }),
    'GET /library/sections': () => ({ MediaContainer: { Directory: [{ key: '1', type: 'artist', title: 'Music' }, { key: '2', type: 'movie', title: 'Films' }]
        .concat(oneLibrary ? [] : [{ key: '3', type: 'artist', title: 'Audiobooks' }]).filter(d => !noMusic || d.type !== 'artist') } }),
    'GET /hubs/search': query => ({ MediaContainer: { Hub: [
        { type: 'track', Metadata: /blue/i.test(query) ? [track('12', 'Blue Album', 'Other', 'Someone', 1)] : /yesterday/i.test(query) ? [track('5', 'Yesterday', 'Circuit Songs', 'Robot Choir', 3), track('15', 'Yesterday', 'Covers', 'Test Band', 1)] : [] },
        { type: 'album', Metadata: /blue/i.test(query) ? [{ ratingKey: '10', type: 'album', title: 'Blue Album', parentTitle: 'Test Band' }] : [] },
        { type: 'movie', Metadata: [{ ratingKey: '99', type: 'movie', title: 'Blue Album' }] },
        { type: 'album', Metadata: /blue/i.test(query) ? [{ ratingKey: '30', type: 'album', title: 'Blue Album', parentTitle: 'Narrator', librarySectionID: 3 }] : [] }] } }),
    'GET /library/metadata/10/children': () => ({ MediaContainer: { Metadata: [track('11', 'Morning Light', 'Blue Album', 'Test Band', 1), track('12', 'Paper Boats', 'Blue Album', 'Test Band', 2)] } }),
    'GET /library/metadata/10': () => ({ MediaContainer: { Metadata: [{ ratingKey: '10', type: 'album', title: 'Blue Album', parentTitle: 'Test Band' }] } }),
    'GET /library/metadata/6': () => ({ MediaContainer: { Metadata: [{ ratingKey: '6', type: 'artist', title: 'Test Band' }] } }),
    'GET /library/metadata/6/allLeaves': () => ({ MediaContainer: { Metadata: [track('11', 'a', 'Blue Album', 'Test Band', 1), track('12', 'b', 'Blue Album', 'Test Band', 2), track('8', 'c', 'Red', 'Test Band', 1)] } }),
    'GET /library/sections/1/all': () => ({ MediaContainer: { Metadata: [track('3', 'x', 'A', 'B', 1), track('4', 'y', 'A', 'B', 2)] } }),
    'GET /library/sections/3/all': () => ({ MediaContainer: { Metadata: [track('20', 'chapter', 'Book', 'Narrator', 1)] } })
};
let oneLibrary = false, noMusic = false;
// A second server with films only.
const movies = http.createServer((req, res) => {
    const pathname = req.url.split('?')[0];
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(pathname === '/identity' ? { MediaContainer: { machineIdentifier: 'movies' } } : pathname === '/library/sections' ? { MediaContainer: { Directory: [{ key: '7', type: 'movie', title: 'Films' }] } } : {}));
});
const seen = [];
const server = http.createServer((req, res) => {
    const parts = req.url.split('?'), handler = routes[req.method + ' ' + parts[0]];
    seen.push({ path: parts[0], query: parts[1] || '', token: req.headers['x-plex-token'], client: req.headers['x-plex-client-identifier'] });
    res.writeHead(handler ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(handler ? JSON.stringify(handler(decodeURIComponent(parts[1] || ''))) : '{}');
});
// plex.tv is https: send it to the fake instead.
const realRequest = https.request;
https.request = (options, callback) => http.request(Object.assign({}, options, { protocol: 'http:', hostname: '127.0.0.1', host: null, port: port, ca: null }), callback);

movies.listen(0, '127.0.0.1', () => server.listen(0, '127.0.0.1', () => {
    port = server.address().port;
    routes['GET /api/v2/resources'] = (original => () => { const list = original(); list[2].connections[2].port = port; list[3].connections[0].port = movies.address().port; return list; })(routes['GET /api/v2/resources']);
    run().then(() => { https.request = realRequest; server.close(); movies.close(); console.log('plex tests passed'); },
        error => { console.error(error); process.exit(1); });
}));

function run () {
    // Server choice: owned first, this Wi-Fi's plain address first, relays and players never.
    const list = plex.candidates(routes['GET /api/v2/resources']());
    assert.deepStrictEqual(list.map(c => c.uri), ['http://127.0.0.1:' + port, 'https://127-0-0-1.abc.plex.direct:0', 'https://203-0-113-5.abc.plex.direct:32400', 'http://127.0.0.1:' + movies.address().port, 'http://10.9.9.9:1', 'https://x.plex.direct:1']);
    // Best match: an exact name wins (artist > album > song); "by <artist>" picks that artist's song.
    const items = [{ type: 'track', title: 'Blue Album', grandparentTitle: 'X' }, { type: 'album', title: 'Blue Album', parentTitle: 'Test Band' }, { type: 'artist', title: 'Blue' }];
    assert.strictEqual(plex.best(items, 'blue album').type, 'album');
    assert.strictEqual(plex.best(items, 'Blue!').type, 'artist');
    assert.strictEqual(plex.best(items, 'something else').type, 'track', 'no exact name: Plex\'s first hit');
    assert.strictEqual(plex.best(items, 'blue album', 'test band').type, 'album');
    assert.strictEqual(plex.best(items, 'blue album', 'nobody'), null);

    assert.throws(() => plex.play({}), /plex_not_linked/, 'nothing to play before linking');
    const now = () => true;
    // Not linked: everything goes online exactly as before, and "play some music" stays the radio.
    assert.strictEqual(plex.route('@be/radio', { asr: { text: 'play some music' }, match: { skillID: '@be/radio' } }), null);
    return new MusicSkill().find({ title: 'Hello', artist: '' }, now).then(song => {
        assert.strictEqual(song.id, 'yt'); assert.deepStrictEqual(online, ['Hello']);
        return new MusicSkill().find({ title: '', artist: '', plex: true }, now).then(() => assert.fail('played'), error => assert.strictEqual(error.message, 'plex_not_linked'));
    }).then(() => plex.startLink()).then(data => {
        assert.deepStrictEqual(data, { linked: false, server: null, library: null, code: 'AB12' });
        return plex.check();
    }).then(data => {
        assert.strictEqual(data.linked, false, 'still waiting for the owner');
        assert.strictEqual(data.code, 'AB12');
        return plex.check();
    }).then(data => {
        // Two music libraries on the account: nothing is picked for the owner, and Plex isn't set up yet.
        assert.deepStrictEqual(data, { linked: true, server: null, library: null, code: null });
        assert.ok(seen.filter(s => s.path === '/api/v2/resources')[0].token === TOKEN);
        assert.strictEqual(fs.statSync(plex.file()).mode & 0o777, 0o600, 'the token file is private');
        assert.strictEqual(plex.linked(), false, 'no library chosen: not set up');
        assert.strictEqual(plex.route('@be/radio', { asr: { text: 'play some music' }, match: {} }), null, 'no library chosen: the radio');
        assert.throws(() => plex.play({}), /plex_not_linked/);
        return new MusicSkill().find({ title: 'blue album', artist: '' }, now);
    }).then(song => {
        assert.strictEqual(song.id, 'yt', 'no library chosen: online as before'); online.length = 0; online.push('Hello');
        return plex.libraries();
    }).then(list => {
        // Only music libraries, with their server; the films-only server and the unreachable shared one aren't offered.
        assert.deepStrictEqual(list, [{ server: 'home', serverName: 'Home', key: '1', title: 'Music' }, { server: 'home', serverName: 'Home', key: '3', title: 'Audiobooks' }]);
        assert.ok(JSON.stringify(list).indexOf(TOKEN) < 0);
        return plex.chooseLibrary({ server: 'movies', key: '7' }).then(() => assert.fail('chose films'), error => {
            assert.strictEqual(error.status, 400);
            return plex.chooseLibrary({ server: 'home', key: '2' });
        }).then(() => assert.fail('chose a movie library'), error => {
            assert.strictEqual(error.status, 400);
            return plex.chooseLibrary({ server: 'home', key: '1' });
        });
    }).then(data => {
        assert.deepStrictEqual(data, { linked: true, server: { name: 'Home', address: 'http://127.0.0.1:' + port }, library: { title: 'Music', server: 'Home' }, code: null });
        assert.ok(JSON.stringify(data).indexOf(TOKEN) < 0, 'BEacon never gets the token back');
        const saved = JSON.parse(fs.readFileSync(plex.file(), 'utf8'));
        assert.deepStrictEqual([saved.server.id, saved.server.uri, saved.section.key, saved.section.title], ['home', 'http://127.0.0.1:' + port, '1', 'Music'], 'the choice persists');
        assert.strictEqual(fs.statSync(plex.file()).mode & 0o777, 0o600);
        // Linked: a plain "play Blue Album" finds it in Plex; a song Plex doesn't have plays online.
        const skill = new MusicSkill();
        return skill.find({ title: 'blue album', artist: '' }, now).then(song => {
            assert.strictEqual(song.id, '11'); assert.ok(skill.client instanceof PlexClient); assert.deepStrictEqual(online, ['Hello']);
            const fallback = new MusicSkill();
            return fallback.find({ title: 'nothing like it', artist: '' }, now).then(song => {
                assert.strictEqual(song.id, 'yt', 'not in Plex: online'); assert.ok(!(fallback.client instanceof PlexClient));
                const routed = plex.route('@be/radio', { asr: { text: 'Play some music' }, match: { skillID: '@be/radio', onRobot: true }, transID: 't' });
                assert.deepStrictEqual(routed.nlu, { intent: 'playSong', entities: { plex: true, shuffle: true } });
                assert.strictEqual(routed.match.skillID, '@be/music'); assert.strictEqual(routed.match.onRobot, true);
                assert.strictEqual(plex.route('@be/radio', { asr: { text: 'play the jazz station' }, match: {} }), null, 'a station stays the radio');
                assert.strictEqual(plex.route('@be/clock', { asr: { text: 'play some music' }, match: {} }), null);
            });
        }).then(() => plex.tracks({ title: 'blue album' }));
    }).then(songs => {
        assert.deepStrictEqual(songs.map(s => s.id), ['11', '12']);
        assert.strictEqual(songs[0].artist, 'Test Band'); assert.strictEqual(songs[0].duration, 200);
        assert.strictEqual(songs[0].format, 'cover');
        assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/photo\/:\/transcode\?.*X-Plex-Token=tok-123/.test(songs[0].art));
        const stream = plex.streamUrl('11', 61.7);
        assert.ok(/\/music\/:\/transcode\/universal\/start\.mp3\?path=%2Flibrary%2Fmetadata%2F11&.*offset=61&/.test(stream) && /X-Plex-Token=tok-123/.test(stream));
        return plex.tracks({ title: 'yesterday', artist: 'test band' });
    }).then(songs => {
        assert.deepStrictEqual(songs.map(s => s.id), ['15'], '"by <artist>" picks their song');
        return plex.tracks({ key: '6' });
    }).then(songs => {
        assert.deepStrictEqual(songs.map(s => s.id).sort(), ['11', '12', '8'], 'an artist plays all their songs');
        return plex.tracks({});
    }).then(songs => {
        assert.deepStrictEqual(songs.map(s => s.id).sort(), ['3', '4'], 'shuffle: only the chosen library (not Audiobooks)');
        assert.ok(!seen.some(s => s.path === '/library/sections/3/all'), 'the other music library is never read');
        assert.ok(seen.filter(s => s.path === '/hubs/search').every(s => /(^|&)sectionId=1(&|$)/.test(s.query)), 'search asks the chosen library only');
        return plex.tracks({ title: 'nothing like it' }).then(() => assert.fail('found'), error => assert.strictEqual(error.message, 'song_not_found'));
    }).then(() => plex.browse(null, 'blue')).then(rows => {
        assert.deepStrictEqual(rows.map(r => r.type + ':' + r.key), ['track:12', 'album:10'], 'search shows music only, from the chosen library');
        assert.throws(() => plex.play({ key: '../x' }), /Unknown item/);
        plex.play({ key: '10' });
        assert.deepStrictEqual(launched.pop().result.nlu, { intent: 'playSong', entities: { plex: true, key: '10', shuffle: false } });
        // The Music player: Plex launch request, queue order, Next/Previous at the ends, next song at the end of one.
        const request = MusicSkill.launchRequest({ nlu: { entities: { plex: true, key: '10', shuffle: false, query: '' } } });
        assert.deepStrictEqual(request, { title: '', artist: '', plex: true, shuffle: false, key: '10' });
        assert.deepStrictEqual(MusicSkill.launchRequest({ nlu: { entities: { query: 'x', key: '10' } } }), { title: 'x', artist: '' }, 'key only with Plex');
        const said = query => MusicSkill.launchRequest({ nlu: { entities: { query: query, artist: '' } } });
        assert.deepStrictEqual(said('Abbey Road from Plex'), { title: 'Abbey Road', artist: '', plex: true }, '"from Plex" still works');
        assert.deepStrictEqual(said('my Plex music'), { title: '', artist: '', plex: true });
        assert.deepStrictEqual(said('music from flex'), { title: '', artist: '', plex: true });
        assert.deepStrictEqual(said('Flex'), { title: 'Flex', artist: '' }, 'a song called Flex is just a song');
        const client = new PlexClient();
        return client.resolve({ key: '10' }).then(first => {
            assert.strictEqual(first.id, '11');
            const skill = new MusicSkill(); skill.client = client; skill.played = [];
            skill.play = song => skill.played.push(song.id);
            skill.state = { song: first }; skill.session = {}; skill.startAt = s => skill.played.push('restart ' + s);
            assert.strictEqual(skill.skip(-1), false); assert.deepStrictEqual(skill.played, ['restart 0'], 'Previous on the first song restarts it');
            assert.strictEqual(skill.skip(1), true); assert.deepStrictEqual(skill.played, ['restart 0', '12']);
            assert.strictEqual(skill.skip(1), false, 'the last song ends the queue');
            assert.strictEqual(skill.skip(-1), true); assert.deepStrictEqual(skill.played, ['restart 0', '12', '11']);
        });
    }).then(() => {
        // The saved address stops answering: Jibo finds the same server (by id) among the account's addresses.
        const config = JSON.parse(fs.readFileSync(plex.file(), 'utf8'));
        config.server.uri = 'http://10.255.255.1:32400'; fs.writeFileSync(plex.file(), JSON.stringify(config));
        return plex.tracks({ title: 'blue album' }).then(songs => {
            assert.deepStrictEqual(songs.map(s => s.id), ['11', '12']);
            assert.strictEqual(JSON.parse(fs.readFileSync(plex.file(), 'utf8')).server.uri, 'http://127.0.0.1:' + port, 'the new address is saved');
        });
    }).then(() => {
        const data = plex.disconnect();
        assert.deepStrictEqual(data, { linked: false, server: null, library: null, code: null });
        assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(plex.file(), 'utf8'))), ['clientId']);
        return plex.setServer('http://user:pw@host');
    }).then(() => assert.fail('accepted'), error => {
        assert.strictEqual(error.status, 400, error.message);
        return plex.setServer('127.0.0.1:' + port);
    }).then(data => {
        assert.strictEqual(data.library, null, 'two music libraries there: the owner picks');
        return plex.libraries();
    }).then(list => {
        assert.deepStrictEqual(list.map(l => l.key), ['1', '3'], 'a typed address lists only that server');
        oneLibrary = true;
        return plex.setServer('127.0.0.1:' + port);
    }).then(data => {
        assert.deepStrictEqual(data.server, { name: '127.0.0.1', address: 'http://127.0.0.1:' + port }, 'a typed address works without an account');
        assert.deepStrictEqual(data.library, { title: 'Music', server: '127.0.0.1' }, 'its only music library is picked by itself');
        // A Plex that's off (nothing answers the connection): online within ~2 s, then at once for the next minute.
        const config = JSON.parse(fs.readFileSync(plex.file(), 'utf8')), reachable = config.server.uri;
        config.server.uri = 'http://10.255.255.1:32400'; fs.writeFileSync(plex.file(), JSON.stringify(config));
        const started = Date.now();
        return new MusicSkill().find({ title: 'Off Song', artist: '' }, now).then(song => {
            const first = Date.now() - started;
            assert.strictEqual(song.id, 'yt'); assert.ok(first < 3000, 'fell back after ' + first + ' ms');
            const again = Date.now();
            return new MusicSkill().find({ title: 'Off Again', artist: '' }, now).then(song => {
                assert.strictEqual(song.id, 'yt'); assert.ok(Date.now() - again < 200, 'remembered as off');
                config.server.uri = reachable; fs.writeFileSync(plex.file(), JSON.stringify(config));
                return plex.tracks({ title: 'blue album' });
            });
        }).then(songs => assert.deepStrictEqual(songs.map(s => s.id), ['11', '12'], 'a server that answers plays from Plex as before'));
    }).then(() => plex.linkToken(TOKEN)).then(data => {
        assert.deepStrictEqual(data.library, { title: 'Music', server: 'Home' }, 'one music library on the account: picked by itself');
        noMusic = true;
        return plex.linkToken(TOKEN);
    }).then(data => {
        assert.deepStrictEqual([data.linked, data.server, data.library], [true, null, null], 'no music anywhere: no server is saved');
        return plex.libraries();
    }).then(list => assert.deepStrictEqual(list, []));
}
