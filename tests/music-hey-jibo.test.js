'use strict';
// "Hey Jibo" while Music plays: the music turns down instead of closing, the player's own commands work, spoken-only
// answers (and the time, and a new timer) play over it, and anything with a screen still closes it (skill-registry).
const assert = require('assert'), Module = require('module'), path = require('path');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const fake = { spoken: [], jobs: [], saved: [], kbTimer: null };
const jibo = {
    tts: { speak: () => Promise.resolve(), stop: () => Promise.resolve() },
    embodied: { speech: { speak: esml => { fake.spoken.push(esml); return wait(200).then(() => 'SUCCEEDED'); } } },
    scheduler: { addJob: (cron, erupt, done) => { fake.jobs.push({ cron: cron, erupt: erupt }); done(null, 'job-1'); } },
    kb: { createModel: id => ({ loadRoot: () => {
        assert.strictEqual(id, '/jibo/clock/alarm_timer', "Clock's own store");
        const root = { data: { timer: fake.kbTimer }, save: () => { fake.saved.push(JSON.parse(JSON.stringify(root.data))); return Promise.resolve(); } };
        return Promise.resolve(root);
    } }) },
    globalEvents: { skillRelaunch: null }, action: { setSkillSwitchHandler: () => {} }
};
// Local time 18:43:24 on Dec 14 whatever the host's zone, as Jibo's DateTime gives it.
const framework = { BeSkill: class {}, utils: { Location: { jiboHome: { timezone: 'America/New_York' } },
    DateTime: class { constructor(utc) { this.utc = utc; } getLocalTime() { const d = new Date(this.utc); return { hour: d.getUTCHours(), minute: d.getUTCMinutes(), seconds: d.getUTCSeconds(), date: d.getUTCDate(), monthNum: d.getUTCMonth() }; } } } };
const load = Module._load;
Module._load = function (request) {
    if (request === 'jibo') return jibo;
    if (request === '@be/be-framework') return framework;
    return load.apply(this, arguments);
};
const MusicSkill = require('../@be/be/skills/music');


// What's recognised on the robot (the words BEefy heard).
const command = MusicSkill.musicCommand;
[['pause', 'pause'], ['Pause the music.', 'pause'], ['resume the music', 'resume'], ['continue', 'resume'], ['play', 'resume'],
    ['next song', 'next'], ['skip this song', 'next'], ['previous song', 'back'], ['go back', 'back'],
    ['what song is this', 'what'], ["what's this song", 'what'], ['who sings this', 'what'], ['stop the music', 'stop'], ['stop playing', 'stop'],
    ['stop', null], ['play hello by adele', null], ["what's 9 times 7", null], ['volume up', null], ['what time is it', null], ['next', 'next']]
    .forEach(pair => assert.strictEqual(command(pair[0]), pair[1], pair[0]));

// Spoken-only cloud replies, as the robot receives them (SKILL_ACTION captured on .168).
const say = esml => ({ type: 'SLIM', config: { play: { esml: esml } } });
const reply = jcp => ({ action: { config: { jcp: jcp } }, skill: { id: 'chitchat-skill' } });
assert.deepStrictEqual(MusicSkill.spokenOnly(reply(say('<speak>9 times 7 is 63</speak>'))), ['<speak>9 times 7 is 63</speak>']);
assert.deepStrictEqual(MusicSkill.spokenOnly(reply({ type: 'SEQUENCE', children: [say('a'), say('b')] })), ['a', 'b']);
assert.strictEqual(MusicSkill.spokenOnly(reply({ type: 'SLIM', config: { play: { esml: 'x' }, display: { view: {} } } })), null, 'a screen');
assert.strictEqual(MusicSkill.spokenOnly(reply({ type: 'SLIM', config: { play: { esml: 'x' }, listen: { contexts: ['a/b'] } } })), null, 'a question');
assert.strictEqual(MusicSkill.spokenOnly(reply({ type: 'PARALLEL', children: [say('a'), { type: 'IMPACT_EMOTION' }] })), null, 'anything else');
assert.strictEqual(MusicSkill.spokenOnly({ message: 'error' }), null);

// Timers: only a timer start with a length Clock accepts without asking.
const clock = (intent, entities) => ({ match: { skillID: '@be/clock', onRobot: true }, nlu: { intent: intent, entities: entities }, asr: { text: 'x' }, transID: 'tid-' + Math.random() });
assert.deepStrictEqual(MusicSkill.timerRequest(clock('start', { domain: 'timer', hours: '0', minutes: '1', seconds: 'null' })), { length: 60000, said: '1 minute' });
assert.deepStrictEqual(MusicSkill.timerRequest(clock('start', { domain: 'timer', hours: '1', minutes: '0', seconds: '30' })), { length: 3630000, said: '1 hour and 30 seconds' });
assert.strictEqual(MusicSkill.timerRequest(clock('start', { domain: 'timer', seconds: '3' })), null);
assert.strictEqual(MusicSkill.timerRequest(clock('start', { domain: 'alarm', time: '7:00', ampm: 'am' })), null, 'alarms still open Clock');
assert.strictEqual(MusicSkill.timerRequest(clock('query', { domain: 'timer' })), null);

function playing() {
    const skill = new MusicSkill();
    skill.view = {}; skill.ui = { render() {} }; skill.generation = 1; skill.leaving = false; skill.level = 1; skill.events = [];
    skill.state = { phase: 'playing', position: 30, song: { id: 'x', title: 'Hello', artist: 'Adele', duration: 300 } };
    const elements = [{ volume: 1 }, { volume: 1 }];
    skill.session = { elements: elements, pause() { skill.state.phase = 'paused'; }, show() { skill.state.phase = 'playing'; } };
    skill.presses = []; skill.actions = { forward: () => skill.presses.push('forward'), back: () => skill.presses.push('back') };
    skill.redirects = []; skill.redirect = (id, data) => skill.redirects.push(id);
    skill.leave = () => { skill.left = true; };
    return skill;
}
const volume = skill => skill.session.elements.map(element => Math.round(element.volume * 100) / 100);
const music = (id, extra) => Object.assign({ match: { skillID: id, onRobot: false }, nlu: { intent: 'x', entities: {} }, asr: { text: '' }, transID: 'tid-' + Math.random() }, extra);

(async () => {
    // Hey Jibo: down to 20% (smoothly), back up when the turn is only "Hey Jibo".
    let skill = playing();
    skill.duck(true); assert(volume(skill)[0] < 1 && volume(skill)[0] > 0.2, 'a ramp, not a jump');
    await wait(400); assert.deepStrictEqual(volume(skill), [0.2, 0.2]);
    skill.duck(false); await wait(400); assert.deepStrictEqual(volume(skill), [1, 1]);

    // A command with no launch after it (BEefy: "next song" = no match): handled from the turn result.
    skill.duck(true);
    skill.turnResult({ status: 'SUCCEEDED', transID: 't1', result: { asr: { text: 'next song' }, match: null } });
    assert.deepStrictEqual(skill.presses, ['forward']);
    assert.strictEqual(skill.takeTurn(music('@be/nimbus', { transID: 't1', cloudSkillResponse: Promise.resolve(reply(say('I don\'t understand'))) })), true,
        'the same turn\'s launch is swallowed');
    await wait(400); assert.deepStrictEqual(volume(skill), [1, 1]);
    // ... or from the launch itself ("pause the music" comes as not_understood with a screen).
    assert.strictEqual(skill.takeTurn(music('@be/nimbus', { asr: { text: 'pause the music' }, cloudSkillResponse: Promise.resolve({}) })), true);
    assert.strictEqual(skill.state.phase, 'paused');
    assert.strictEqual(skill.takeTurn(music('@be/nimbus', { asr: { text: 'resume' }, cloudSkillResponse: Promise.resolve({}) })), true);
    assert.strictEqual(skill.state.phase, 'playing');
    assert.strictEqual(skill.takeTurn(music('@be/nimbus', { asr: { text: 'stop the music' } })), true); assert(skill.left, 'stop ends the music');

    // What song: said over the ducked music.
    skill = playing(); skill.duck(true); fake.spoken = [];
    assert.strictEqual(skill.takeTurn(music('@be/nimbus', { asr: { text: 'what song is this' }, cloudSkillResponse: Promise.resolve({}) })), true);
    await wait(700); assert.deepStrictEqual(fake.spoken, ['<speak>This is Hello by Adele.</speak>']); assert.deepStrictEqual(volume(skill), [1, 1]);

    // Spoken-only answers play over the music and then it comes back up; a reply with a screen goes to Nimbus.
    skill = playing(); skill.duck(true); fake.spoken = []; await wait(400);
    assert.strictEqual(skill.takeTurn(music('@be/nimbus', { asr: { text: "what's 9 times 7" }, cloudSkillResponse: Promise.resolve(reply(say('63'))) })), true);
    await wait(100); assert.deepStrictEqual(volume(skill), [0.2, 0.2], 'still down while he talks');
    await wait(600); assert.deepStrictEqual(fake.spoken, ['63']); assert.deepStrictEqual(volume(skill), [1, 1]); assert.deepStrictEqual(skill.redirects, []);
    const shown = music('@be/nimbus', { asr: { text: 'show me the weather' }, cloudSkillResponse: Promise.resolve(reply({ type: 'SLIM', config: { play: { esml: 'x' }, display: { view: {} } } })) });
    assert.strictEqual(skill.takeTurn(shown), true); await wait(50); assert.deepStrictEqual(skill.redirects, ['@be/nimbus']);

    // Skills and screens close the music as before (Be redirects); "play <song>" replaces it; AirPlay is unchanged.
    skill = playing();
    ['@be/gallery', '@be/music', '@be/idle'].forEach(id => assert.strictEqual(skill.takeTurn(music(id, { match: { skillID: id, onRobot: true } })), false, id));
    assert.strictEqual(skill.takeTurn(clock('start', { domain: 'alarm', time: '7:00', ampm: 'am' })), false, 'an alarm opens Clock');
    skill.state.airplay = true; assert.strictEqual(skill.takeTurn(music('@be/nimbus', { cloudSkillResponse: Promise.resolve(reply(say('a'))) })), false);

    // What time is it: said over the music in Jibo's home time.
    skill = playing(); fake.spoken = []; skill.clockTime = () => '6:40';
    assert.strictEqual(skill.takeTurn(clock('askForTime', {})), true); await wait(50); assert.deepStrictEqual(fake.spoken, ["<speak>It's 6:40.</speak>"]);

    // A timer while music plays: no Clock screen or sounds, stored and scheduled the way Clock does so Clock rings it.
    skill = playing(); fake.spoken = []; fake.jobs = []; fake.saved = []; fake.kbTimer = null;
    const realNow = Date.now; Date.now = () => Date.UTC(2026, 11, 14, 18, 42, 24);
    try {
        assert.strictEqual(skill.takeTurn(clock('start', { domain: 'timer', hours: '0', minutes: '1', seconds: 'null' })), true);
        await wait(50);
    } finally { Date.now = realNow; }
    await wait(300);
    assert.deepStrictEqual(fake.jobs, [{ cron: '24 43 18 14 12 *', erupt: { skill: '@be/clock', domain: 'timer', intent: 'finished' } }]);
    assert.deepStrictEqual(fake.saved[0].timer, { endTime: Date.UTC(2026, 11, 14, 18, 43, 24), length: 60000, jobID: 'job-1', cronString: '24 43 18 14 12 *' });
    assert.deepStrictEqual(fake.spoken, ['<speak>You got it. 1 minute.</speak>']); assert.deepStrictEqual(skill.redirects, []);
    // A timer already running: Clock asks about it as usual (closing the music).
    skill = playing(); fake.jobs = []; fake.kbTimer = { endTime: Date.now() + 30000 };
    assert.strictEqual(skill.takeTurn(clock('start', { domain: 'timer', minutes: '5' })), true); await wait(50);
    assert.deepStrictEqual(fake.jobs, []); assert.deepStrictEqual(skill.redirects, ['@be/clock']);
    fake.kbTimer = null;

    // skill-registry: the open skill gets first say; without music (idle has no takeTurn) a timer opens Clock with its screen.
    const registry = require('../@be/be/skill-registry');
    let relaunch = null;
    jibo.globalEvents.skillRelaunch = { removeAllListeners() {}, on: handler => { relaunch = handler; } };
    const be = { skills: {}, log: null, _beamWarmStarted: true, constructor: { SkillSwitchData: function (skill, data) { this.skill = skill; this.data = data; } },
        redirect: data => be.redirected.push(data.skill.assetPack), redirected: [], currentSkill: { assetPack: '@be/idle' } };
    registry.install(be); be.enableSkillSwitching();
    const timer = clock('start', { domain: 'timer', minutes: '1' });
    be.skills['@be/clock'] = { assetPack: '@be/clock' };
    be.packageInfo = { jibo: { skills: ['@be/clock'], lazySkills: [] } }; be.ensureSkill = id => be.skills[id];
    require.cache[path.resolve(__dirname, '../@be/be/runtime-state.js')] = { exports: { ensureBeam() {} } };
    relaunch(timer);
    assert.deepStrictEqual(be.redirected, ['@be/clock'], 'no music: Clock opens as today (screen and sounds)');
    be.currentSkill = playing(); be.currentSkill.takeTurn = MusicSkill.prototype.takeTurn; fake.jobs = [];
    relaunch(clock('start', { domain: 'timer', minutes: '1' }));
    assert.deepStrictEqual(be.redirected, ['@be/clock'], 'music: the turn stays with Music'); await wait(50);
    assert.strictEqual(fake.jobs.length, 1, 'and the timer is set quietly');
    console.log('music Hey Jibo tests passed');
    process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
