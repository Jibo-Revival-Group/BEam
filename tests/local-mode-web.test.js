'use strict';
// Local mode's web answers (offline-mode/web.js) from recorded responses of the real services: what Jibo says, the cards,
// what is asked of whom, and that a dead service ends in a friendly line within the time Nimbus waits.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'local-mode-web-'));
process.env.TMPDIR = tmp;   // units.json and report-settings.json below
const BE = path.join(__dirname, '..', '@be', 'be'), web = require(path.join(BE, 'offline-mode', 'web'));
const data = require(path.join(BE, 'beacon', 'lib', 'paths')).dataDir();
const recorded = require('./fixtures/local-mode-web.json');
const place = { city: 'Boston', lat: 42.3601, lng: -71.0589, iso: '2026-12-23T22:40:00-05:00' };
const context = (localFirst) => ({ runtime: { location: place, localFirst: localFirst } });
const home = { offset: -5 * 3600000, context: context() };
const nlu = require(path.join(BE, 'offline-mode', 'nlu')), pick = nlu.choose;
nlu.choose = items => items[0];   // weather and news: always the first of BEefy's lines
const realNow = Date.now, realFetch = web.fetch, log = console.log;
console.log = function () { if (String(arguments[0]).indexOf('[offline-mode]') !== 0) { log.apply(console, arguments); } };
Date.now = () => recorded.now;   // 10:40 PM in Boston
let asked = [];
web.fetch = url => {
    asked.push(url);
    const a = recorded.answers[url];
    return typeof a === 'string' ? Promise.resolve(a) : Promise.reject(Object.assign(new Error('not recorded: ' + url), a));
};
const say = (kind, text, slot) => { asked = []; return web.answer(kind, text, slot, home); };
const parts = r => { const jcp = r.action.action.config.jcp; return (jcp.children || [jcp]).map(c => c.config); };
const spoken = esml => esml.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replace(/ (?=[.,!?])/g, '').trim();
const text = r => r.parts ? r.parts.map(p => p.text).join(' ') : parts(r).map(c => spoken(c.play.esml)).join(' ');
const card = c => c.display.view.context.data;
const label = (view, id) => view.componentConfigs.filter(c => c.id === id)[0].text;
// Stands in for the renderer's canvas (the sports card's background).
const say2 = localFirst => web.answer('weather', 'what is the weather', null, { context: context(localFirst) });
const canvas = () => ({ getContext: () => new Proxy({}, { get: (t, k) => t[k] || (() => ({ addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } }), toDataURL: () => 'data:image/jpeg;base64,xx' });

say('weather', 'what is the weather').then(r => {
    // Yesterday was clear and as cold: BEefy has nothing to remark on.
    assert.strictEqual(text(r), "Let's get meteorological. In Boston, it's overcast clouds and 45 degrees Fahrenheit. I'm sure there's a silver lining to this cloudy day. Today's high is 49, and the low is 29.");
    const p = parts(r), v = card(p[1]);
    assert(/<anim cat='weather' meta='cloudy' nonBlocking='true' \/>/.test(p[0].play.esml), p[0].play.esml);
    assert.deepStrictEqual([label(v, 'hiNumLabel'), label(v, 'loNumLabel'), label(v, 'hiUnitLabel')], ['49\u00b0', '29\u00b0', 'F']);
    v.componentConfigs.filter(c => c.type === 'Clip').forEach(c => assert(fs.existsSync(path.join(BE, 'skills', 'nimbus', c.assets[0].src)), c.assets[0].src));
    assert(/Open-Meteo/.test(label(v, 'creditLabel')), 'its licence asks for a credit');
    assert.deepStrictEqual([r.action.skill.id, asked.length], ['report-skill', 1]);
    assert(/latitude=42\.36&longitude=-71\.06&/.test(asked[0]), 'only about a kilometre exact');
    // Every line comes by its weight, not the same intro each time.
    nlu.choose = pick;
    return Promise.all(Array.from({ length: 12 }, () => web.answer('weather', 'what is the weather', null, home)));
}).then(all => {
    nlu.choose = items => items[0];
    assert(new Set(all.map(r => text(r).split('.')[0])).size > 3, 'different intros');
    // A day later: a wet day after a dry one, and 11 degrees warmer.
    const url = Object.keys(recorded.answers).filter(u => /latitude=42\.36/.test(u))[0], before = recorded.answers[url], r = JSON.parse(before);
    Object.keys(r.daily).forEach(k => r.daily[k].shift());
    r.current.weather_code = 65; r.daily.cloud_cover_mean[0] = 0;
    recorded.answers[url] = JSON.stringify(r);
    return say('weather', 'what is the weather').then(x => { recorded.answers[url] = before; return x; });
}).then(r => {
    assert.strictEqual(parts(r)[0].play.meta.mim_id, 'WeatherChangeClearWet', 'how the sky changed since yesterday');
    assert(/ Today will be warmer, with a high of 61 degrees, and a low of 45$/.test(text(r)), text(r));
    return say('weather', 'um will it going to snow in ohio later please gee bo', 'ohio|later');
}).then(r => {
    assert(/ In Ohio, it's overcast clouds and 57 degrees/.test(text(r)), 'the state, not a village of that name: ' + text(r));
    return Promise.all(['what\'s the forecast', 'will it rain tomorrow', 'what\'s the weather like this weekend', 'is it going to rain on saturday for me', 'what\'s the weather on tuesday'].map(t => web.answer('weather', t, null, home)));
}).then(r => {
    assert.strictEqual(parts(r[0]).length, 5, 'the next five days, a card each');
    assert(parts(r[0]).every(c => /Open-Meteo/.test(label(card(c), 'creditLabel'))));
    assert(/^Thursday: .*, high \d+, low \d+\. .* Monday: .*\.$/.test(text(r[0])), text(r[0]));
    assert.strictEqual(text(r[1]), "Weather predictions for tomorrow. Tomorrow in Boston, it looks heavy intensity rain. Bring your umbrella and rain boots! Tomorrow's high will be 61 and the low will be 45.");
    assert(/ On Saturday in Boston, it looks overcast clouds with a high near 46 /.test(text(r[2])), 'the weekend is Saturday: ' + text(r[2]));
    assert(/ On Saturday in Boston, it looks overcast clouds with a high near 46 degrees Fahrenheit and a low around 34/.test(text(r[3])), text(r[3]));
    assert(/^I can forecast up to 5 days ahead\./.test(text(r[4])), text(r[4]));
    // The home address from BEacon wins over the robot's own guess.
    return say('weather', 'what is the weather').then(() => say2({ commuteAddresses: [{ memberId: 'home', address: '1 Main St', city: 'Mansfield', lat: 40.5, lng: -82.5 }] }));
}).then(r => {
    assert(/ In Mansfield, it's overcast clouds and 57 degrees/.test(text(r)), text(r));
    return say2({ commuteAddresses: [{ memberId: 'home', address: '1 Main St', lat: 40.5, lng: -82.5 }] });
}).then(r => {
    assert(/ In Boston, it's/.test(text(r)), 'a home address without its city: ' + text(r));
    // Asked in Celsius; where BEacon is set to it, Nimbus converts the Fahrenheit instead: every line, or it says 60 for 16.
    return say('weather', 'what is the weather in celsius').then(() => { assert(!/fahrenheit/.test(asked[0])); fs.writeFileSync(path.join(data, 'units.json'), '{"temperature":"celsius"}'); return say('weather', 'what is the weather'); });
}).then(r => {
    assert(/fahrenheit/.test(asked[0]));
    const nimbus = fs.readFileSync(path.join(BE, 'skills', 'nimbus', 'index.js'), 'utf8'), at = nimbus.indexOf('class TemperatureUnits {');
    const Units = new Function(nimbus.slice(at, nimbus.indexOf('exports.TemperatureUnits', at)) + 'return TemperatureUnits;')();
    const mims = JSON.parse(fs.readFileSync(path.join(BE, 'offline-mode', 'nlu', 'data.json'), 'utf8')).mims, lines = fs.readFileSync(path.join(BE, 'offline-mode', 'nlu', 'mims.txt'));
    const highLow = Object.keys(mims).filter(m => /report\/en-us\/WeatherTo/.test(m));
    assert(highLow.length >= 6);
    highLow.forEach(m => JSON.parse(lines.slice(mims[m][0], mims[m][0] + mims[m][1])).prompts.forEach(p => {
        const said = Units.convertSpokenText(p.prompt.replace(/\$\{[^}]*highTemp\}/, '50').replace(/\$\{[^}]*lowTemp\}/, '32'));
        assert.deepStrictEqual(spoken(said).match(/\d+/g), ['10', '0'], said);
    }));
}).then(() => web.answer('weather', 'how is the weather', null, {})).then(r => {
    assert(/not sure where I am/.test(text(r)));

    // ---- sports ----
    return say('sports', 'did the celtics win last night', 'celtics');
}).then(r => {
    assert(/^The Celtics beat the Trail Blazers 107 to 104 tonight\.$/.test(text(r)), text(r));
    assert.strictEqual(r.parts[0].view, undefined, 'no canvas, no card');
    global.document = { createElement: canvas };
    return say('sports', 'did the celtics win last night', 'celtics');
}).then(r => {
    const v = r.parts[0].view;
    assert.deepStrictEqual([label(v, 'sportsName320'), label(v, 'sportsScore320'), label(v, 'sportsName960'), label(v, 'sportsScore960')], ['TRAIL BLAZERS', '104', 'CELTICS', '107'], 'away left, home right');
    assert.strictEqual(label(v, 'sportsStatus'), 'FINAL/OT  \u00b7  TONIGHT');
    assert(v.componentConfigs.filter(c => /Logo/.test(c.id)).every(c => c.assets[0].src.indexOf('http://a.espncdn.com/') === 0));
    return Promise.all([web.answer('sports', 'when is the next red sox game', 'red sox', home), web.answer('question', 'who won the celtics game', null, home),
        web.answer('question', 'what nba games are on tonight', null, home), web.answer('sports', 'what is the score', '', home)]);
}).then(r => {
    assert.strictEqual(text(r[0]), 'The Red Sox don\u2019t play today. Their next game is Thursday, September 23 against the Royals.');
    assert(/107 to 104/.test(text(r[1])), 'a free question about a team');
    assert(/^There are 3 NBA games tonight\. The Hawks and the Pistons at 7 PM\./.test(text(r[2])), text(r[2]));
    assert(/team/i.test(text(r[3])), 'which team?');

    // ---- news ----
    return say('news', 'tell me the tech news');
}).then(r => {
    const p = parts(r);
    assert.strictEqual(p.length, 5, 'intro, three stories for one topic, outro');
    assert.deepStrictEqual([spoken(p[0].play.esml), spoken(p[4].play.esml)], ["Sure. Here's technology news from Google News.", "And that's what's new in the news."]);
    assert(p.slice(1, 4).every(c => /^<speak><anim cat='news' meta='news-stinger' nonBlocking='true' \/><break size='0.75'\/><pitch band='0.9'>/.test(c.play.esml)), 'the newsreader voice');
    assert(p.slice(1, 4).every(c => /\.$/.test(spoken(c.play.esml)) && !/ - |&\w+;|</.test(spoken(c.play.esml))), text(r));
    // No topic said: the only person with settings has just technology left on.
    asked = [];
    return web.answer('news', 'what are the top stories gee bo', null, { context: context({ newsTopics: [{ memberId: 'a', disabledTopics: ['general', 'world', 'nation', 'business', 'entertainment', 'science', 'sports', 'health'] }] }) });
}).then(r => {
    assert.strictEqual(parts(r).length, 5);
    assert(asked.length === 0 || asked.every(u => /TECHNOLOGY/.test(u)), 'the topics left on in BEacon');
    return web.answer('news', 'read me the science headlines', null, home);
}).then(r => {
    assert.deepStrictEqual([r.failed, text(r)], [true, 'Sorry, the news service seems to be down. Maybe it wasn\'t very interesting anyway.']);
    // Every topic word BEefy knows still asks for the news.
    'sports football baseball basketball hockey technology tech ai science business finance market stocks politics political world entertainment movies music'.split(' ').forEach(w =>
        assert(nlu.answer('tell me the ' + w + ' news', home.context).requests[0].PreferredCategories.length, w));

    // ---- questions ----
    const expect = [['who is ada lovelace', /wikipedia dot org.* English mathematician and writer/], ['what\'s the capital of france', /The capital of France is Paris\.$/],
        ['hey jibo can you tell me how tall is the eiffel tower', /Eiffel Tower is 330 meters tall, or about 1,083 feet\.$/], ['tell me about the roman empire', /The Roman Empire was a state .* 27 b see\.$/],
        ['what time is it in tokyo', /^In Tokyo, it\u2019s 12:40 PM\.$/], ['define serendipity', /^The definition is\. The phenomenon of/], ['what does qwrtzx mean', /definition|dictionary/],
        ['what is the newest album by adele', /music brains.* Adele\u2019s latest album, 30, came out on November 19, 2021\.$/], ['how many albums does adele have', /Adele has 4 studio albums\.$/],
        ['why is the grass green', /find/], ['google something', /ask/]];
    return expect.reduce((p, e) => p.then(() => say('question', e[0])).then(r => {
        assert(e[1].test(text(r)), e[0] + ' -> ' + text(r));
        assert(asked.every(u => !/5x1|robot|serial|42\.3|-71\.0/i.test(u.replace(/search=[^&]*/, ''))), 'a question carries nothing about Jibo or his home');
    }), Promise.resolve());
}).then(() => say('question', 'how are you feeling')).then(r => {
    assert.deepStrictEqual([r, asked.length], [null, 0], 'questions to Jibo himself are not looked up');
    ['who is ada lovelace', 'what\'s the capital of friends', 'tell me about the rome an m player', 'hey gee bo how far a ways the moon', 'define serendipity'].forEach(t => assert(web.isQuestion(t), t));
    ['i think we should painter kitchen yellow', 'turn off the lights', 'whatever', 'however you like', 'show me a picture', ''].forEach(t => assert(!web.isQuestion(t), t));
    return web.answer('fact', '', null, home);
}).then(r => {
    assert.strictEqual(text(r), 'Ingrown toenails are hereditary.');
    const recordedFetch = web.fetch;
    web.fetch = () => Promise.resolve('{"text":"Fear of having an erect penis has a name."}');
    return web.answer('fact', '', null, home).then(x => { assert.strictEqual(x, null, 'crude: a recorded one instead'); web.fetch = recordedFetch; });
}).then(() => {

    // ---- trouble ----
    web.fetch = () => Promise.resolve('<html>captive portal</html>');
    return Promise.all(['weather', 'news', 'question'].map(k => web.answer(k, 'who is grace hopper', null, home)).concat(web.answer('fact', '', null, home)));
}).then(r => {
    assert(r.slice(0, 3).every(x => x && text(x)), 'nonsense from a service is answered with a line');
    assert.strictEqual(r[3], null, 'the caller has recorded facts');
    web.fetch = () => Promise.reject(new Error('down'));
    return web.answer('question', 'who is grace hopper', null, home).then(x => assert(x.failed && /info sources are down/.test(text(x))));
}).then(() => {
    // Every service hangs: done within the budget (Nimbus gives up after 8 s).
    Date.now = realNow;
    web.fetch = (url, ms) => new Promise((res, rej) => setTimeout(() => rej(new Error('timed out')), Math.max(0, ms)));
    const t0 = realNow();
    return Promise.all([web.answer('question', 'who won the celtics game', null, home), web.answer('sports', 'did the red sox win', 'red sox', home), web.answer('weather', 'weather in ohio', null, home)]).then(r => {
        assert(r.every(x => x.failed) && realNow() - t0 < 7200, (realNow() - t0) + ' ms');
    });
}).then(() => new Promise((resolve, reject) => {
    // The real fetch: a server that accepts and never answers, and plain http.
    const silent = net.createServer(() => {}).listen(0, '127.0.0.1', () => {
        const t0 = realNow();
        realFetch('https://127.0.0.1:' + silent.address().port + '/', 300).then(() => assert.fail('no answer'), err => assert(/timed out/.test(err.message) && realNow() - t0 < 1500, err.message))
            .then(() => realFetch('http://127.0.0.1/', 300)).then(() => assert.fail('http'), err => assert(/not https/.test(err.message))).then(resolve, reject);
    });
})).then(() => { log('local-mode-web: ok'); process.exit(0); }).catch(err => { log(err); process.exit(1); });
