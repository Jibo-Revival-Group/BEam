'use strict';
// Music › MusicBrainz release queue: BEefy sends "play reactor by femtanyl" as the EP's tracks (nlu.entities.tracks);
// the player queues them in order and looks each one up on YouTube only when it comes up. A song (no tracks) and
// requests from an older BEefy play exactly as before; a linked Plex is still tried first.
// Runs on Node 6 too: /root/node6/node-v6.17.1-linux-x64/bin/node tests/music-musicbrainz-queue.test.js
const assert = require('assert'), path = require('path'), Module = require('module');
const RealClient = require('../@be/be/skills/music/client');
const asked = [];
// The YouTube helper, as a fake answering /api/resolve (nothing for "MISSING").
class FakeClient extends RealClient {
    get(pathname) {
        const query = require('querystring').parse(pathname.split('?')[1]);
        asked.push(query.artist + ' - ' + query.title);
        if (query.title === 'MISSING') return Promise.reject(Error('song_not_found'));
        return Promise.resolve({ id: 'yt-' + query.title, title: query.title, artist: query.artist });
    }
}
const load = Module._load;
Module._load = function (request) {
    if (request === 'jibo') return { tts: { speak: () => Promise.resolve() } };
    if (request === '@be/be-framework') return { BeSkill: class {} };
    if (request === './client') return FakeClient;
    if (request === './service') return { settings: () => ({ base: 'http://127.0.0.1:1', token: 't' }), ensure: () => Promise.resolve(true), stop: () => Promise.resolve() };
    return load.apply(this, arguments);
};
const plex = require('../@be/be/beacon/lib/plex');
const MusicSkill = require(path.join(__dirname, '../@be/be/skills/music'));
const tracks = ['IT’S TIME', 'WEIGHTLESS!', 'MISSING', 'DINNER!'].map(title => ({ title: title, artist: 'femtanyl' }));

// Launch request: tracks kept in order (junk dropped); without tracks it is today's request.
const request = MusicSkill.launchRequest({ nlu: { entities: { query: 'REACTOR', artist: 'femtanyl', tracks: tracks.concat([null, { title: ' ' }, { title: 5 }]) } } });
assert.deepStrictEqual(request, { title: 'REACTOR', artist: 'femtanyl', tracks: tracks });
assert.deepStrictEqual(MusicSkill.launchRequest({ nlu: { entities: { query: 'KATAMARI', artist: 'femtanyl' } } }), { title: 'KATAMARI', artist: 'femtanyl' }, 'a song is one song');
assert.deepStrictEqual(MusicSkill.launchRequest({ nlu: { entities: { query: 'x', artist: '', tracks: 'no' } } }), { title: 'x', artist: '' });

const skillWith = client => {
    const skill = new MusicSkill(); skill.client = client; skill.played = []; skill.generation = 1; skill.view = {};
    skill.play = song => skill.played.push(song.title); skill.fail = code => skill.played.push('fail ' + code);
    skill.state = { song: {} }; skill.session = {}; skill.startAt = s => skill.played.push('restart ' + s);
    return skill;
};
const settle = () => new Promise(resolve => setTimeout(resolve, 10));

// Plex first: a Plex without the EP falls back to the online queue.
plex.linked = () => true;
plex.tracks = () => Promise.reject(Error('song_not_found'));
const owner = new MusicSkill();
owner.find(request, () => true).then(first => {
    assert.strictEqual(first.title, 'IT’S TIME');
    assert.deepStrictEqual(asked, ['femtanyl - IT’S TIME'], 'only the first track is looked up at the start');
    const skill = skillWith(owner.client);
    assert.strictEqual(skill.skip(-1), false, 'Previous on the first track restarts it');
    assert.strictEqual(skill.skip(1), true);
    return settle().then(() => {
        assert.deepStrictEqual(skill.played, ['restart 0', 'WEIGHTLESS!']);
        assert.strictEqual(skill.skip(1), true, 'a track YouTube lacks is passed over');
        return settle();
    }).then(() => {
        assert.deepStrictEqual(skill.played.slice(2), ['DINNER!']);
        assert.deepStrictEqual(asked, ['femtanyl - IT’S TIME', 'femtanyl - WEIGHTLESS!', 'femtanyl - MISSING', 'femtanyl - DINNER!']);
        assert.strictEqual(skill.skip(1), false, 'the last track ends the queue');
        // Two quick Previous presses (the first lands on the missing track): the last one wins and the queue stays there.
        skill.skip(-1); skill.skip(-1);
        return settle();
    }).then(() => {
        assert.deepStrictEqual(skill.played.slice(3), ['WEIGHTLESS!']);
        assert.strictEqual(owner.client.at, 1);
    });
}).then(() => {
    // One song online (no tracks): no queue, so Next/Previous stay ±15 s seeks.
    const client = new FakeClient({ base: 'http://127.0.0.1:1', token: 't' });
    return client.resolve({ title: 'KATAMARI', artist: 'femtanyl' }).then(song => {
        assert.strictEqual(song.title, 'KATAMARI');
        const skill = skillWith(client);
        assert.strictEqual(skill.skip(1), false);
        assert.ok(!client.queue);
    });
}).then(() => {
    // A Plex that has the release still plays it from Plex.
    plex.tracks = r => Promise.resolve([{ id: 'p1', title: r.title + ' 1' }, { id: 'p2', title: r.title + ' 2' }]);
    const skill = new MusicSkill(); asked.length = 0;
    return skill.find(request, () => true).then(first => {
        assert.strictEqual(first.id, 'p1'); assert.deepStrictEqual(asked, []);
    });
}).then(() => console.log('music-musicbrainz-queue: ok'), error => { console.error(error); process.exit(1); });
