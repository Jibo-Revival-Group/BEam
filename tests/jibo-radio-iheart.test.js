'use strict';
// Node 6-compatible, no network. Drives the bundled jibo-radio IHeartPlayer against
// stubbed iHeart responses: US (unchanged behaviour); Australia, where locationConfig
// returns an empty config and the anonymous login fails (seen 16 Oct 2026); a failed
// market lookup; and a country with no iHeart API.
const assert = require('assert');
const Module = require('module');
const path = require('path');
const radioPath = path.resolve(__dirname, '../@be/be/node_modules/jibo-radio/lib/jibo-radio.js');

const location = {
    us: { countryCode: 'US', config: { apiUrl: 'https://us.api.iheart.com', hostName: 'jibo.appliance.us', terminalId: 385, defaultLiveMarketId: 159 } },
    au: { countryCode: 'AU', config: {} },
    zz: { countryCode: 'ZZ', config: {} }
};
const auMarkets = { hits: [
    { marketId: 715, name: 'REGIONAL-NSW', stationCount: 81 },
    { marketId: 460, name: 'Sydney-NSW', stationCount: 52 },
    { marketId: 576, name: 'DIGITALAU-NAT', stationCount: 44 }
] };
let country, opts, calls;
const axios = { default: {
    get(url, o) {
        calls.push({ method: 'GET', url, params: o && o.params, headers: o && o.headers });
        if (/locationConfig/.test(url)) { return Promise.resolve({ data: location[country] }); }
        if (/zz\.api\.iheart\.com/.test(url)) { return Promise.reject(new Error('getaddrinfo ENOTFOUND zz.api.iheart.com')); }
        if (/content\/markets/.test(url)) { return opts.marketsFail ? Promise.reject(new Error('markets 500')) : Promise.resolve({ data: auMarkets }); }
        // A genre iHeart emptied in the market and nearby still has stations genre-wide.
        if (opts.emptyGenre && /liveStations/.test(url) && o.params.genreId === 11) {
            return Promise.resolve({ data: { hits: o.params.marketId || o.params.lat ? [] : [{ callLetters: 'ACIRDS44-FL', streams: { hls_stream: 'x' } }] } });
        }
        return Promise.resolve({ data: { hits: [] } });
    },
    post(url) {
        calls.push({ method: 'POST', url });
        return opts.loginFails ? Promise.reject(new Error('login 400')) : Promise.resolve({ data: {} });
    }
} };
function Session() {}
Session.prototype.wrap = function (p) { return p; };
Session.prototype.cancel = function () {};
function log() { return { info() {}, debug() {}, error() {}, warn(msg) { calls.push({ method: 'WARN', url: msg }); }, createChild: log }; }
const stubs = {
    axios,
    'jibo-cai-utils': { CancelTokenSession: Session, PromiseUtils: { promisify: f => () => new Promise(r => f(r)) } },
    'jibo-log': { Log: log, default: log },
    'hls.js': Object.assign(function () {}, { isSupported: () => true }),
    icecast: { get(options, cb) { return icyServer(options, cb); } }
};
// Fake stream hosts: radiojar-style 302 hop, an https-only port answering 400 over http, a dead host.
let icyRequests = [];
function icyServer(options, cb) {
    const { EventEmitter } = require('events');
    const req = new EventEmitter();
    req.abort = () => { req.aborted = true; };
    icyRequests.push({ href: options.href, https: !!options.agent && options.agent.protocol === 'https:' });
    setImmediate(() => {
        if (/dead/.test(options.hostname)) { return req.emit('error', new Error('ECONNREFUSED')); }
        if (/loop/.test(options.hostname)) { return cb({ statusCode: 302, headers: { location: options.href } }); }
        if (/jar\.example$/.test(options.hostname)) { return cb({ statusCode: 302, headers: { location: 'http://n06.jar.example2/s?tok=1' } }); }
        if (/casthost/.test(options.hostname) && options.protocol === 'http:') { return cb({ statusCode: 400, headers: {} }); }
        cb({ statusCode: 200, headers: { 'content-type': 'audio/mpeg' } });
    });
    return req;
}
const load = Module._load;
Module._load = function (request) { return Object.prototype.hasOwnProperty.call(stubs, request) ? stubs[request] : load.apply(this, arguments); };
const IHeartPlayer = require(radioPath).createRadio().constructor;
Module._load = load;

function run(c, o) {
    country = c; opts = o || {}; calls = [];
    const p = Object.create(IHeartPlayer.prototype);
    p._promises = new Session(); p._iHeartLog = log(); p._deviceId = 'test'; p._stationCache = {};
    p._locationConfigPromise = p._getLocation().catch(e => { p._locationConfigError = e; });
    p._initPromise = p._init().catch(e => { p._initError = e; });
    return p.getStations(opts.genreName ? { limit: 3, genreName: opts.genreName } : { limit: 3 }).then(() => ({ ok: true, calls, p }), e => ({ ok: false, error: e, calls, p }));
}
// Every genre the skill can play has a default station ("ReggaeAndIsland" had none, and iHeart emptied its genre).
const assets = path.resolve(__dirname, '../@be/be/skills/radio/assets/');
const defaults = require(assets + '/defaultStations.json');
Object.keys(require(assets + '/genres.json')).forEach(g => assert(defaults[g], 'Default station for ' + g));

const stations = r => r.calls.filter(c => /liveStations/.test(c.url));
const warned = (r, re) => r.calls.some(c => c.method === 'WARN' && re.test(c.url));

run('us').then(r => {
    assert(r.ok, 'US radio works');
    assert(!r.calls.some(c => /content\/markets/.test(c.url)), 'US does not look up markets');
    assert(/^https:\/\/us\.api\.iheart\.com\//.test(stations(r)[0].url), 'US uses the configured API');
    assert.strictEqual(stations(r)[0].params.marketId, 575, 'US keeps the national digital market');
    return run('au', { loginFails: true });
}).then(r => {
    assert(r.ok, 'Australia works with an empty config and a failed login: ' + (r.error && r.error.message));
    assert(/^https:\/\/au\.api\.iheart\.com\//.test(stations(r)[0].url), 'Uses the regional API');
    assert.strictEqual(stations(r)[0].headers['X-hostName'], 'webapp.AU', 'Sends the regional host name');
    assert.strictEqual(r.p._iHeartTerminal, 159, 'Has a terminal id for streams');
    assert.strictEqual(stations(r)[0].params.marketId, 576, "Uses the country's national digital market");
    assert(warned(r, /login failed/), 'Logs the failed login');
    assert(!r.calls.some(c => /undefined\/api/.test(c.url)), 'Never calls undefined/api/...');
    return run('au', { marketsFail: true });
}).then(r => {
    assert(r.ok, 'A failed market lookup does not stop the radio');
    assert.strictEqual(stations(r)[0].params.marketId, 575, 'Falls back to the US national market');
    assert(warned(r, /market lookup failed/), 'Logs the failed market lookup');
    return run('us', { emptyGenre: true, genreName: 'ReggaeAndIsland' });
}).then(r => {
    assert(r.ok, 'An emptied genre still plays: ' + (r.error && r.error.message));
    assert.strictEqual(stations(r).length, 2, 'Asks the market, then the whole genre');
    assert.strictEqual(stations(r)[1].params.marketId, undefined, 'Genre-wide lookup has no market');
    assert(r.p._stationCache['ACIRDS44-FL'], 'Genre-wide station is playable');
    return run('zz');
}).then(r => {
    assert(!r.ok && /ENOTFOUND zz\.api\.iheart\.com/.test(r.error.message), 'A country with no iHeart API fails with the network error');
    const RP = Object.getPrototypeOf(IHeartPlayer);
    icyRequests = [];
    return RP._icyGet('http://stream.jar.example/abc').then(res => {
        assert.strictEqual(res.headers['content-type'], 'audio/mpeg', 'Follows a 302 to the stream');
        assert.deepStrictEqual(icyRequests.map(q => q.href), ['http://stream.jar.example/abc', 'http://n06.jar.example2/s?tok=1']);
        icyRequests = [];
        return RP._icyGet('https://secure.casthost.example:8609/;');
    }).then(res => {
        assert.strictEqual(res.statusCode, 200);
        assert(icyRequests[0].https, 'https streams go over a TLS agent');
        return RP._icyGet('http://secure.casthost.example:8609/;').then(() => assert.fail('400 must fail'), e => assert(/400/.test(e.message), e.message));
    }).then(() => RP._icyGet('http://dead.example/').then(() => assert.fail('dead must fail'), e => assert(/ECONNREFUSED/.test(e.message))))
      .then(() => { icyRequests = []; return RP._icyGet('http://loop.example/').then(() => assert.fail('loop must fail'), e => {
          assert(/redirects/.test(e.message)); assert.strictEqual(icyRequests.length, 6, 'At most 5 redirects'); }); })
      .then(() => RP._icyGet('ftp://x.example/').then(() => assert.fail('ftp must fail'), e => assert(/protocol/.test(e.message))));
}).then(() => {
    // A failed plain Shoutcast stream tries the station's secure one before PLS or giving up.
    const p = Object.create(IHeartPlayer.prototype);
    const tried = [];
    p._iHeartLog = log(); p._mode = 'Shoutcast';
    p._station = { streams: { shoutcast_stream: 'http://a.example/;', secure_shoutcast_stream: 'https://a.example/;' } };
    p._streamShoutcast = uri => { tried.push(uri); p._shoutcastURI = uri; };
    p._shoutcastURI = 'http://a.example/;';
    p._handleStreamError('MEDIA_ERR_NETWORK');
    assert.deepStrictEqual(tried, ['https://a.example/;']);
    let failed = null;
    Object.getPrototypeOf(IHeartPlayer.prototype)._handleStreamError = e => { failed = e; };
    p._handleStreamError('MEDIA_ERR_NETWORK');
    assert.strictEqual(failed, 'MEDIA_ERR_NETWORK', 'Secure stream failing too gives up');
}).then(() => {
    console.log('jibo-radio iHeart: regional API fallback, non-fatal login, country market, stream redirects and secure fallback');
}).catch(e => { console.error(e); process.exit(1); });
