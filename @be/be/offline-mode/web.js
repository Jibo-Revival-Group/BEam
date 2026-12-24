'use strict';
// Local mode's answers from the web: Jibo asks services that need no key himself. Weather and news are put into words by
// BEefy's own engine (nlu/) with what is found here; the rest is worded here as BEefy does. Nothing about the robot or its owner is sent: only the question, and for the weather the home's
// coordinates rounded to about a kilometre.
//   weather    Open-Meteo (free for non-commercial use, data CC BY 4.0: the card names it)
//   sports     ESPN's public scoreboard (MLB, NFL, NBA, NHL)
//   news       Google News RSS headlines
//   questions  Wikidata, Wikipedia, MusicBrainz, freedictionaryapi.com; the time in other places from Open-Meteo
//   fun facts  uselessfacts.jsph.pl
const BUDGET_MS = 6500;            // Nimbus gives up on an answer after 8 s
const MAX_BYTES = 3 * 1024 * 1024;   // a team's schedule at ESPN is 1 MB
const HOUR = 3600000, DAY = 24 * HOUR;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ---- fetching ----
let trusted = null;   // Jibo's Node is too old to know today's certificate authorities, so BEacon's list is used
function fetch(url, ms) {   // -> Promise of the body; rejects with err.status when the service answered something else than 200
    const https = require('https'), zlib = require('zlib');
    if (!trusted) {
        trusted = require('tls').createSecureContext({ ca: require('fs').readFileSync(require('path').join(__dirname, '../beacon/certs/mozilla-ca.pem'), 'utf8') });
    }
    return new Promise((resolve, reject) => {
        let req = null, done = false;
        const finish = (err, body) => {
            if (done) { return; }
            done = true;
            clearTimeout(timer);
            if (err) { if (req) { req.abort(); } reject(err); } else { resolve(body); }
        };
        const timer = setTimeout(() => finish(new Error('timed out')), Math.max(0, ms));
        const go = (address, hops) => {
            const options = require('url').parse(address);
            if (options.protocol !== 'https:') { return finish(new Error('not https')); }
            options.secureContext = trusted;
            // ESPN refuses agents with a contact in them; Wikimedia and MusicBrainz ask for one.
            options.headers = { 'User-Agent': '5x1-Jibo/1.0' + (/espn\.com$/.test(options.hostname) ? '' : ' (https://5x1.com)'), 'Accept-Encoding': 'gzip' };
            req = https.get(options, res => {
                if (res.statusCode > 300 && res.statusCode < 400 && res.headers.location && hops < 3) {
                    res.resume();
                    return go(require('url').resolve(address, res.headers.location), hops + 1);
                }
                if (res.statusCode !== 200) { return finish(Object.assign(new Error('HTTP ' + res.statusCode), { status: res.statusCode })); }
                const body = res.headers['content-encoding'] === 'gzip' ? res.pipe(zlib.createGunzip()) : res, chunks = [];
                let size = 0;
                body.on('data', chunk => {
                    size += chunk.length;
                    if (size > MAX_BYTES) { finish(new Error('answer too big')); } else if (!done) { chunks.push(chunk); }
                });
                body.on('end', () => finish(null, Buffer.concat(chunks).toString('utf8')));
                body.on('error', finish);
            });
            req.on('error', finish);
        };
        go(url, 0);
    });
}
// q: one question's { until, stats }. All its requests share the deadline; stats.asked / up = a service was asked / answered.
function get(q, url) {
    q.stats.asked = true;
    return module.exports.fetch(url, q.until - Date.now()).then(body => { q.stats.up = true; return body; }, err => {
        if (err.status === 404) { q.stats.up = true; }
        throw err;
    });
}
function getJson(q, url) { return get(q, url).then(JSON.parse); }
function within(q, ms) { return { until: Math.min(q.until, Date.now() + ms), stats: q.stats }; }

// ---- words ----
const enc = encodeURIComponent;
function plain(text) { return String(text || '').toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function title(text) { return String(text).replace(/(^|[ -])([a-z])/g, (m, a, b) => a + b.toUpperCase()); }
function capital(text) { return text.charAt(0).toUpperCase() + text.slice(1); }
function unescape(text) {
    const NAMED = { quot: '"', apos: '\'', lt: '<', gt: '>', nbsp: ' ', amp: '&' };
    return String(text).replace(/&(?:#(\d+)|#x([0-9a-f]+)|(quot|apos|lt|gt|nbsp|amp));/gi,
        (m, dec, hex, name) => name ? NAMED[name.toLowerCase()] : String.fromCharCode(dec ? Number(dec) : parseInt(hex, 16)));
}
function commas(n) { const p = String(Math.round(n * 100) / 100).split('.'); p[0] = p[0].replace(/\B(?=(\d{3})+$)/g, ','); return p.join('.'); }
function said(text) { return { parts: [{ text: text }] }; }
function failed(text) { return { failed: true, parts: [{ text: text }] }; }
// A moment on the wall clock of a place `offset` ms from UTC: read it with getUTC*.
function wall(ms, offset) { return new Date(ms + offset); }
function clock(d) {
    const h = d.getUTCHours(), m = d.getUTCMinutes();
    return ((h + 11) % 12 + 1) + (m ? ':' + (m < 10 ? '0' : '') + m : '') + (h < 12 ? ' AM' : ' PM');
}

// BEefy's own report around what is looked up here: its lines, their weights, animations, order and cards.
// look: BEefy's request -> what its provider would have found; null: nothing came, and BEefy says so.
function report(words, home, look) { return { failed: !look, action: require('./nlu').answer(words, home.context, look).action }; }

// ---- weather ----
// Open-Meteo's WMO codes in OpenWeather's words, which BEefy says and picks the picture by.
const SKY = { 0: 'clear sky', 1: 'few clouds', 2: 'scattered clouds', 3: 'overcast clouds', 45: 'fog', 48: 'fog', 51: 'light intensity drizzle', 53: 'drizzle', 55: 'heavy intensity drizzle',
    56: 'freezing rain', 57: 'freezing rain', 61: 'light rain', 63: 'moderate rain', 65: 'heavy intensity rain', 66: 'freezing rain', 67: 'freezing rain', 71: 'light snow', 73: 'snow', 75: 'heavy snow',
    77: 'snow', 80: 'light intensity shower rain', 81: 'shower rain', 82: 'heavy intensity shower rain', 85: 'light shower snow', 86: 'heavy shower snow', 95: 'thunderstorm', 96: 'thunderstorm', 99: 'thunderstorm' };
const WHEN = /\b(?:(?:on |this |next )*(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|day after tomorrow|today|tonight|tomorrow|outside|right now|now|later|(?:this |next |the )?(?:weekend|week)|(?:this )?(?:morning|afternoon|evening|night)|please|thanks|thank you|for (?:me|us)|gee bo|jibo|(?:in )?(?:celsius|centigrade|fahrenheit))\b/g;
const DAY_WORDS = /\b(?:day after tomorrow|tomorrow|today|tonight|(?:this |next |the )week(?:end)?|(?:next |this )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/;
const HERE = /^(?:here|hear|her|inside|indoors|me|us|the|(?:this|the|my|our) (?:room|area|city|town|street|neighborhood))?$/;

function placeIn(text) {   // "will it snow in ohio later" -> "ohio"; null for here
    const m = / (?:in|for|at) ([a-z][a-z ']+)$/.exec(plain(text).replace(WHEN, ' ').replace(/\s+/g, ' ').trim());
    return m && !HERE.test(m[1].trim()) ? m[1].trim() : null;
}
// Open-Meteo knows cities; for states and countries it finds a village of that name, so those come from Wikidata.
function findPlace(q, name) {
    return getJson(q, 'https://geocoding-api.open-meteo.com/v1/search?count=1&name=' + enc(name)).then(r => {
        const city = r.results && r.results[0], short = city && city.name.replace(/ D\.C\.$/, '');
        const found = city && { name: short + (city.admin1 && city.admin1 !== short && city.country_code === 'US' ? ', ' + city.admin1 + ', U.S.' : ''), lat: city.latitude, lng: city.longitude };
        if (found && plain(short) === name && city.population >= 50000) { return found; }
        return wikidataItem(q, name).then(item => item && claims(q, item.id, 'P625').then(at => at[0] ? { name: item.label, lat: at[0].latitude, lng: at[0].longitude } : found)) .then(p => p || found);
    });
}
// "um will it going to rain in ohio later please" is a weather command to the matcher, but BEefy doesn't know every such form: it gets a plain one.
// (To BEefy "this weekend" is the day after tomorrow, whatever day it is; Jibo looks at Saturday.)
function weatherWords(text) {
    const t = plain(text), place = placeIn(text), day = DAY_WORDS.exec(t), unit = /\b(?:celsius|centigrade|fahrenheit)\b/.exec(t);
    return 'what\'s the ' + (/forecast/.test(t) ? 'forecast' : 'weather') + (unit ? ' ' + unit[0] : '') + (place ? ' in ' + place : '') + (day ? ' ' + day[0].replace(/.*weekend$/, 'on saturday').replace('the week', 'this week') : '');
}
function weather(q, text, slot, home) {
    const words = weatherWords(text), asked = require('./nlu').answer(words, home.context), request = asked.requests[0];
    if (!request) { return Promise.resolve({ action: asked.action }); }   // more than five days ahead
    const place = request.LocationQuery;
    const town = (((home.context || {}).runtime || {}).location || {}).city;   // a home address saved without its city
    if (!place && request.Latitude === null) { return Promise.resolve(said('I\u2019m not sure where I am, so I can\u2019t check the weather here.')); }
    // As from 5x1: where BEacon is set to Celsius, Nimbus turns the Fahrenheit of a report into it.
    const celsius = request.UseCelsius === true && require('../beacon/lib/units').get().temperature !== 'celsius';
    return Promise.resolve(place ? findPlace(q, plain(place)) : { name: request.PreferredLocationName || town, lat: request.Latitude, lng: request.Longitude }).then(at => at &&
        getJson(q, 'https://api.open-meteo.com/v1/forecast?latitude=' + Number(at.lat).toFixed(2) + '&longitude=' + Number(at.lng).toFixed(2) +
            '&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,cloud_cover_mean&timezone=auto&past_days=1&forecast_days=6' +
            (celsius ? '' : '&temperature_unit=fahrenheit')).then(r => { snapshot(r, 0, at.name, celsius); return day => snapshot(r, day.ForecastDayOffset, at.name, celsius); }))
        .catch(err => { console.log('[offline-mode] weather:', err.message); })
        .then(look => { const r = report(words, home, look); r.action = credited(r.action); return r; });
}
// One day as BEefy's weather provider gives it; day -1 is yesterday, whose sky it reads off the day's rain (1 mm or more) and clouds.
function snapshot(r, day, name, celsius) {
    const d = r.daily, i = day + 1, high = Math.round(d.temperature_2m_max[i]), rain = d.precipitation_sum[i], clouds = d.cloud_cover_mean[i];
    const before = rain >= 1 ? (high <= (celsius ? 1 : 34) ? 'snow' : 'rain') : clouds >= 85 ? 'cloudy' : clouds > 25 ? 'partly cloudy' : 'clear';
    return { LocationName: name, Summary: day < 0 ? before : SKY[day ? d.weather_code[i] : r.current.weather_code] || SKY[3], Temperature: day ? high : Math.round(r.current.temperature_2m),
        HighTemperature: high, LowTemperature: Math.round(d.temperature_2m_min[i]), Condition: null, UseCelsius: celsius };
}
// Open-Meteo's licence asks for its name on the card.
function credited(action) {
    return JSON.parse(JSON.stringify(action), (key, v) => {
        if (v && v.viewConfig && v.viewConfig.id === 'weatherTempView') {
            v.componentConfigs.push({ id: 'creditLabel', type: 'Label', text: 'Weather data by Open-Meteo.com', style: { fontSize: '28', fontFamily: 'Proxima Nova Light', fill: '#FFFFFF', align: 'center' },
                position: { x: 640, y: 706 }, targetAnchor: { x: 0.5, y: 1 } });
        }
        return v;
    });
}

// ---- cards (BEefy's ResponsePlanToSocketMessagesMapper) ----
function view(id, components) {
    return { viewConfig: { type: 'View', id: id, category: 'gui' }, open: { transitionOpen: 'trans_in', removeAll: true },
        defaultSelect: { transitionClose: 'trans_out', removeAll: true, leaveEmpty: false }, componentConfigs: components };
}
function clip(id, asset, src, x, y) { return { id: id, type: 'Clip', assets: [{ id: asset, src: src, type: 'texture' }], position: { x: x, y: y } }; }
// Team colours: each half a strong fade, darker toward the outer edges, with a pill behind the status line.
function sportsBackground(away, home) {
    const canvas = document.createElement('canvas'), c = canvas.getContext('2d');
    canvas.width = 1280; canvas.height = 720;
    const rgb = hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
    const css = channels => 'rgb(' + channels.map(Math.round).join(',') + ')';
    [[away, 0], [home, 640]].forEach(side => {
        const g = c.createLinearGradient(0, 0, 0, 720), color = rgb(side[0]);
        g.addColorStop(0, css(color.map(v => v + (255 - v) / 2))); g.addColorStop(0.4, css(color)); g.addColorStop(0.6, css(color)); g.addColorStop(1, css(color.map(v => v * 0.2)));
        c.fillStyle = g; c.fillRect(side[1], 0, 640, 720);
    });
    const shade = c.createLinearGradient(0, 0, 1280, 0);
    [0, 0.17, 0.33, 0.5, 0.67, 0.83, 1].forEach(x => shade.addColorStop(x, 'rgba(0,0,0,' + (0.97 * Math.pow(Math.abs(x - 0.5) * 2, 1.5)).toFixed(3) + ')'));
    c.fillStyle = shade; c.fillRect(0, 0, 1280, 720);
    c.strokeStyle = 'rgba(0,0,0,0.45)'; c.lineWidth = 64; c.lineCap = 'round';
    c.beginPath(); c.moveTo(432, 50); c.lineTo(848, 50); c.stroke();
    return canvas.toDataURL('image/jpeg', 0.9);
}
function sportsView(away, home, status) {
    const text = (id, words, size, fill, x, y, spacing, shadow) => ({ id: id, type: 'Label', text: words,
        style: { fontSize: String(size), fontFamily: 'Proxima Nova Soft', fontWeight: 'bold', fill: fill, align: 'center', letterSpacing: spacing, padding: 12,   // PIXI 4 clips the last letter without it
            dropShadow: !!shadow, dropShadowColor: '#000000', dropShadowAlpha: 0.25, dropShadowBlur: 14, dropShadowDistance: 6, dropShadowAngle: Math.PI / 2 },
        position: { x: x, y: y }, targetAnchor: { x: 0.5, y: 0.5 } });
    const parts = [clip('sportsBgClip', 'sportsBgLocal-' + away.color + '-' + home.color, sportsBackground(away.color, home.color), 0, 0), text('sportsStatus', status, 32, '#FFFFFF', 640, 50, 3)];
    [[away, home, 320, 'AWAY'], [home, away, 960, 'HOME']].forEach(s => {
        const x = s[2], losing = s[0].score < s[1].score;
        parts.push(text('sportsSide' + x, s[3], 28, 'rgba(255,255,255,0.7)', x, 125, 8), text('sportsName' + x, s[0].name.toUpperCase(), 52, '#FFFFFF', x, 178, 2),
            text('sportsScore' + x, String(s[0].score), losing ? 150 : 220, losing ? 'rgba(255,255,255,0.55)' : '#FFFFFF', x, 345, 0, true));
        if (s[0].logo) { parts.push(clip('sportsLogo' + x, 'sportsLogo-' + s[0].logo, s[0].logo, x - 100, 500)); }
    });
    return view('sportsScoreView', parts);
}

// ---- sports ----
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/';
const LEAGUES = [['baseball/mlb', 'baseball', 'inning'], ['football/nfl', 'football', 'quarter'], ['basketball/nba', 'basketball', 'quarter'], ['hockey/nhl', 'hockey', 'period']];
const GAME_WORDS = /^(?!(?:play|put on|shuffle|open|launch|start)\b).*\b(?:play|plays|playing|played|games?|scores?|wins?|won|winning|lose|lost|losing|beat|beating|how (?:did|are|is) .+ do(?:ing)?)\b/;
let teamCache = null;
function teams(q) {
    if (teamCache && Date.now() - teamCache.at < DAY) { return Promise.resolve(teamCache.list); }
    return Promise.all(LEAGUES.map(l => getJson(q, ESPN + l[0] + '/teams'))).then(all => {
        const list = [];
        all.forEach((r, league) => r.sports[0].leagues[0].teams.forEach(entry => {
            const t = entry.team, color = /^[0-9a-f]{6}$/i.test(t.color) ? t.color : '555555', c = [0, 2, 4].map(i => parseInt(color.slice(i, i + 2), 16));
            const light = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] > 200, logo = t.logos && t.logos[0] && require('url').parse(t.logos[0].href);
            list.push({ id: t.id, name: t.name.toLowerCase(), location: t.location.toLowerCase(), league: league,
                color: light && /^[0-9a-f]{6}$/i.test(t.alternateColor) ? t.alternateColor : color,   // white scores need a dark side
                // Plain http and resized: the screen can't load https pictures.
                logo: logo && logo.host === 'a.espncdn.com' ? 'http://a.espncdn.com/combiner/i?img=' + logo.pathname + '&h=200&w=200' : null });
        }));
        teamCache = { at: Date.now(), list: list };
        return list;
    });
}
function readGame(e, teamId) {
    const c = e.competitions[0], us = c.competitors.filter(s => s.id === teamId)[0], them = c.competitors.filter(s => s.id !== teamId)[0];
    if (!us || !them) { return null; }
    const status = c.status || e.status, score = s => { const v = s.score && typeof s.score === 'object' ? s.score.displayValue : s.score; return /^\d+$/.test(v) ? Number(v) : null; };
    return { start: Date.parse(e.date), state: status.type.state || 'pre', opponent: them.team.shortDisplayName, opponentId: them.id, us: score(us), them: score(them), won: us.winner,
        period: status.period || 0, home: us.homeAway === 'home', detail: status.type.shortDetail };
}
function gameDay(ms, now, offset) {
    const d = wall(ms, offset), days = Math.floor((ms + offset) / DAY) - Math.floor((now + offset) / DAY), late = d.getUTCHours() >= 17;
    return days === 0 ? (late ? 'tonight' : 'today') : days === -1 ? (late ? 'last night' : 'yesterday') : 'on ' + DAYS[d.getUTCDay()] + ', ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate();
}
function ordinal(n) { return n === 1 || n <= 0 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : n + 'th'; }
function describe(team, g, now, offset) {
    const us = 'The ' + title(team.name), them = 'the ' + g.opponent, day = gameDay(g.start, now, offset), score = Math.max(g.us, g.them) + ' to ' + Math.min(g.us, g.them);
    if (g.state === 'pre') { return us + ' play ' + them + ' ' + day + ' at ' + clock(wall(g.start, offset)) + '.'; }
    if (g.us === null || g.them === null) { return us + ' played ' + them + ' ' + day + '.'; }
    if (g.state === 'in') {
        const when = ' in the ' + ordinal(g.period) + ' ' + LEAGUES[team.league][2] + '.';
        return g.us === g.them ? us + ' are tied with ' + them + ', ' + score + ',' + when : us + (g.us > g.them ? ' are beating ' : ' are losing to ') + them + ' ' + score + when;
    }
    if (g.us === g.them) { return us + ' tied ' + them + ' ' + score + ' ' + day + '.'; }
    return us + (g.won === true || g.us > g.them ? ' beat ' : ' lost to ') + them + ' ' + score + ' ' + day + '.';
}
// The card shows a game with a score: away on the left, home on the right.
function scored(text, team, g, all, now, offset) {
    if (g.us === null || g.them === null || typeof document === 'undefined') { return said(text); }
    const other = all.filter(t => t.league === team.league && t.id === g.opponentId)[0] || { color: '555555' };
    const mine = { name: title(team.name), score: g.us, color: team.color, logo: team.logo }, theirs = { name: g.opponent, score: g.them, color: other.color, logo: other.logo };
    const d = wall(g.start, offset), day = gameDay(g.start, now, offset), when = /^on /.test(day) ? DAYS[d.getUTCDay()].slice(0, 3) + ', ' + MONTHS[d.getUTCMonth()].slice(0, 3) + ' ' + d.getUTCDate() : day;
    const status = (g.detail || 'Final') + '  \u00b7  ' + when;
    return { parts: [{ text: text, view: g.home ? sportsView(theirs, mine, status.toUpperCase()) : sportsView(mine, theirs, status.toUpperCase()) }] };
}
// Text -> Promise of an answer; null when it names no team or league.
function sports(q, text, slot, home) {
    const now = Date.now(), offset = home ? home.offset : 0;
    const names = t => t.replace(/\bforty niners\b/, '49ers').replace(/\b(?:seventy )?sixers\b/, '76ers');
    const t = ' ' + names(plain(text)).replace(/'s?\b/g, '') + ' ', has = w => t.indexOf(' ' + w + ' ') >= 0, date = wall(now, offset).toISOString().slice(0, 10).replace(/-/g, '');
    let asked = '';
    return teams(q).then(all => {
        // People say "the (last) (Detroit) Lions (game)"; without "the" it's "his jazz combo". A command's slot is always a team.
        let found = slot ? all.filter(x => x.name === names(slot)) : all.filter(x => new RegExp(' the (?:(?:last|latest|most recent|previous|next) )?(?:' + x.location.replace(/\W/g, '.') + ' )?' + x.name + 's? ').test(t));
        if (!found.length) { return leagueGames(q, t, has, date, now, offset); }
        const meant = found.filter(x => has(LEAGUES[x.league][1]) || has(x.location));   // Giants, Rangers, Kings... play in two leagues
        found = meant.length ? meant : found;
        asked = found[0].name;
        const past = !/ (?:gonna|going to|will) /.test(t) && (/ (?:won|win|lost|lose|beat|score|how did) /.test(t) || / did .* (?:play|game) /.test(t) && !/ (?:tonight|today) /.test(t));
        const todays = Promise.all(found.map(team => getJson(q, ESPN + LEAGUES[team.league][0] + '/scoreboard?dates=' + date).then(r => {
            const g = r.events.map(e => readGame(e, team.id)).filter(x => x && Math.floor((x.start + offset) / DAY) === Math.floor((now + offset) / DAY))[0];
            return g && { team: team, game: g };
        }))).then(list => list.filter(Boolean)[0]);
        return todays.then(today => {
            if (today && today.game.state !== 'pre') { return scored(describe(today.team, today.game, now, offset), today.team, today.game, all, now, offset); }
            if (today && !past) { return said('Yes, t' + describe(today.team, today.game, now, offset).slice(1)); }
            return schedule(q, today ? [today.team] : found, now).then(s => {
                if (past && s.last) {
                    const next = today ? ' They play the ' + today.game.opponent + ' ' + gameDay(today.game.start, now, offset) + ' at ' + clock(wall(today.game.start, offset)) + '.' : '';
                    return scored(describe(s.last.team, s.last.game, now, offset) + next, s.last.team, s.last.game, all, now, offset);
                }
                if (today) { return said(describe(today.team, today.game, now, offset)); }
                const team = (s.last || s.next || { team: found[0] }).team, none = 'The ' + title(team.name) + ' don\u2019t play today.';
                if (s.next) { return said(none + ' Their next game is ' + gameDay(s.next.game.start, now, offset).replace(/^on /, '') + ' against the ' + s.next.game.opponent + '.'); }
                return s.last ? scored(none + ' ' + describe(s.last.team, s.last.game, now, offset), s.last.team, s.last.game, all, now, offset) : said(none);
            });
        });
    }).catch(err => {
        console.log('[offline-mode] sports:', err.message);
        return failed('I couldn\u2019t get the ' + (asked ? title(asked) + ' score' : 'scores') + ' right now. Try again in a bit.');
    });
}
function schedule(q, list, now) {   // -> { last, next } game of these teams
    return Promise.all(list.map(team => {
        const base = ESPN + LEAGUES[team.league][0] + '/teams/' + team.id, of = game => ({ team: team, game: game });
        return getJson(q, base + '/schedule').then(r => {
            const games = (r.events || []).map(e => readGame(e, team.id)).filter(Boolean);
            const last = games.filter(g => g.state === 'post').sort((a, b) => b.start - a.start)[0], next = games.filter(g => g.state === 'pre' && g.start > now).sort((a, b) => a.start - b.start)[0];
            if (next) { return { last: last && of(last), next: of(next) }; }
            // Off-season the schedule is last season's; the team page still has the next game.
            return getJson(q, base).then(p => {
                const e = p.team.nextEvent && p.team.nextEvent[0], g = e && readGame(e, team.id);
                return { last: last && of(last), next: g && g.state === 'pre' && g.start > now ? of(g) : null };
            });
        });
    })).then(all => ({
        last: all.map(s => s.last).filter(Boolean).sort((a, b) => b.game.start - a.game.start)[0],
        next: all.map(s => s.next).filter(Boolean).sort((a, b) => a.game.start - b.game.start)[0]
    }));
}
// "is there an nfl game tonight": no team named, so the league's games today.
function leagueGames(q, t, has, date, now, offset) {
    const league = LEAGUES.filter(l => has(l[1]) || has(l[0].split('/')[1]))[0];
    if (!league || !/ games? .*(?:tonight|today) /.test(t)) { return null; }
    const name = league[0].split('/')[1].toUpperCase(), when = has('tonight') ? 'tonight' : 'today';
    return getJson(q, ESPN + league[0] + '/scoreboard?dates=' + date).then(r => {
        const games = r.events.map(e => ({ start: Date.parse(e.date), teams: e.competitions[0].competitors.map(s => 'the ' + s.team.shortDisplayName) }))
            .filter(g => { const day = gameDay(g.start, now, offset); return day === 'tonight' || day === 'today' && when === 'today'; }).sort((a, b) => a.start - b.start);
        if (!games.length) { return said('There are no ' + name + ' games ' + when + '.'); }
        return said('There ' + (games.length === 1 ? 'is 1 ' + name + ' game ' : 'are ' + games.length + ' ' + name + ' games ') + when + '. ' +
            games.slice(0, 3).map(g => capital(g.teams.join(' and ')) + ' at ' + clock(wall(g.start, offset))).join('. ') + '.');
    });
}

// ---- news ----
const TOPICS = ['general', 'world', 'nation', 'business', 'technology', 'entertainment', 'science', 'sports', 'health'];
const TOPIC_WORDS = /\b(?:sports?|football|baseball|basketball|hockey|technology|tech|ai|a i|artificial intelligence|science|business|finance|market|stocks?|politics|political|world|entertainment|movies?|music)\b/g;   // BEefy's
const UNFIT = /\b(?:murder|homicide|suicide|porn|pornography|sex\s+crime|sexual\s+assault|graphic\s+violence|beheading|massacre)\b/i;
const newsCache = {};
function headlines(q, topic) {
    if (newsCache[topic] && Date.now() - newsCache[topic].at < HOUR / 2) { return Promise.resolve(newsCache[topic].list); }
    return get(q, 'https://news.google.com/rss' + (topic === 'general' ? '' : '/headlines/section/topic/' + topic.toUpperCase()) + '?hl=en-US&gl=US&ceid=US:en').then(xml => {
        const field = (item, name) => { const m = new RegExp('<' + name + '[^>]*>([^<]*)</' + name + '>').exec(item); return m ? unescape(unescape(m[1])).replace(/\s+/g, ' ').trim() : ''; };
        const list = xml.split('<item>').slice(1).map(item => {
            const source = ' - ' + field(item, 'source'), t = field(item, 'title');
            return source.length > 3 && t.slice(-source.length) === source ? t.slice(0, -source.length).trim() : t;
        }).filter(t => t && !UNFIT.test(t) && !/^(?:correction|corrected|updated?)\s*:| correction/i.test(t)).slice(0, 6);
        if (list.length) { newsCache[topic] = { at: Date.now(), list: list }; }
        return list;
    });
}
function news(q, text, slot, home) {
    // A plain sentence with the topics, as for the weather; BEefy answers with the ones to look up: asked for, or left on in BEacon.
    const words = ['tell me the'].concat(plain(text).match(TOPIC_WORDS) || [], 'news').join(' ');
    const request = require('./nlu').answer(words, home.context).requests[0], topics = request.PreferredCategories.filter(t => TOPICS.indexOf(t) >= 0);
    const list = topics.length ? topics : TOPICS.slice(), seen = [];
    while (list.length > 5) { list.splice(Math.floor(Math.random() * list.length), 1); }
    const each = list.length === 1 ? 3 : list.length === 2 ? 2 : 1;
    return Promise.all(list.map(t => headlines(q, t).catch(err => { console.log('[offline-mode] news:', err.message); return []; }))).then(all => {
        all.forEach((titles, i) => titles.filter(t => !seen.some(h => h.Title === t)).slice(0, each).forEach(t => seen.push({ Title: t, Summary: t, Category: list[i] })));
        return report(words, home, seen.length ? () => ({ Headlines: seen, SourceName: 'Google News', ProviderStatus: 'success' }) : null);
    });
}

// ---- questions ----
const QUESTION = /^(?:who|what|when|where|why|how|which|whose|define|tell (?:me|us) about|do you know (?:who|what|when|where|why|how|about)|look up)(?:'s|'re|\b)/;
/** Do these recognized words ask for a fact? (Also read off the command grammar's word salad, which keeps the question word.) */
function isQuestion(text) { return QUESTION.test(normalize(text)); }
function normalize(text) {   // no "hey jibo, can you tell me"
    return plain(text).replace(/^(?:(?:hey|hi|okay|ok|oh|so|um|uh|well|please|jibo|gee bo) )+/, '').replace(/\b(?:can|could) you tell me\b(?! about)|\bplease\b|\btell me (?=who|what|when|where|why|how)/g, ' ')
        .replace(/\b(what|who|when|where|how)'?s\b/g, '$1 is').replace(/\s+/g, ' ').trim();
}
const NOT_SUBJECTS = ['it', 'he', 'she', 'they', 'that', 'this', 'you', 'your', 'yourself', 'jibo', 'me', 'i', 'him', 'her', 'them'];
const WIKIDATA = 'https://www.wikidata.org/w/api.php?format=json';
// [question, property, answer]: {s} = the subject's name, {v} = the value, {verb} = the question's own verb (last group).
const FACTS = [
    [/^how tall is (.+)$/, 'P2048', '{s} is {v} tall.'], [/^how high is (.+)$/, 'P2044', '{s} is {v} high.'],
    [/^when (?:was|is) (.+) born$/, 'P569', '{s} was born {at} {v}.'], [/^when is (.+?)(?:'s| s) birthday$/, 'P569', '{s} was born {at} {v}.'],
    [/^where (?:was|is) (.+) born$/, 'P19', '{s} was born in {v}.'], [/^when did (.+) die$/, 'P570', '{s} died {at} {v}.'], [/^how old is (.+)$/, 'age', '{s} is {v} years old.'],
    [/^what is the capital (?:city )?of (.+)$/, 'P36', 'The capital of {s} is {v}.'], [/^(?:what is the population of|how many people live in) (.+)$/, 'P1082', '{s} has a population of {v}.'],
    [/^who (?:wrote|is the author of) (.+)$/, 'P50', '{s} was written by {v}.'], [/^who directed (.+)$/, 'P57', '{s} was directed by {v}.'],
    [/^who (?:founded|started) (.+)$/, 'P112', '{s} was founded by {v}.'], [/^who invented (.+)$/, 'P61', '{s} was invented by {v}.'], [/^who painted (.+)$/, 'P170', '{s} was painted by {v}.'],
    [/^who (?:sings|sang|performs|performed) (.+)$/, 'P175', '{s} is by {v}.'], [/^when did (.+) come out$/, 'P577', '{s} came out {at} {v}.'], [/^when was (.+) released$/, 'P577', '{s} came out {at} {v}.'],
    [/^when was (.+?) (founded|built|made|created|established|started)$/, 'P571', '{s} was {verb} {at} {v}.'], [/^what (?:currency|money) (?:does|do) (.+?) use$/, 'P38', '{s} uses the {v}.'],
    [/^what languages? (?:do they speak|is spoken|are spoken|do people speak) in (.+)$/, 'P37', 'The official language of {s} is {v}.'], [/^(?:how big is|what is the area of) (.+)$/, 'P2046', '{s} covers {v}.']
];
const MEASURES = { deep: 'depth', long: 'length', wide: 'width', heavy: 'mass', hot: 'temperature', cold: 'temperature', far: 'distance', fast: 'speed' };
const UNITS = { Q11573: 'meters', Q174728: 'centimeters', Q828224: 'kilometers', Q3710: 'feet', Q712226: 'square kilometers', Q25343: 'square meters', Q11570: 'kilograms', Q25267: 'degrees Celsius' };

function wikidataItem(q, name, type) {
    return getJson(q, WIKIDATA + '&action=wbsearchentities&language=en&type=' + (type || 'item') + '&limit=1&search=' + enc(name)).then(r => r.search && r.search[0] || null);
}
// Current values: the newest dated one (population), else the preferred ones, else all.
function claims(q, id, property) {
    return getJson(q, WIKIDATA + '&action=wbgetclaims&entity=' + id + '&property=' + property).then(r => {
        const all = (r.claims && r.claims[property] || []).filter(c => c.rank !== 'deprecated' && c.mainsnak.datavalue);
        const at = c => { const p = c.qualifiers && c.qualifiers.P585; return p && p[0].datavalue ? p[0].datavalue.value.time : ''; };
        const dated = all.filter(at).sort((a, b) => at(a) < at(b) ? 1 : -1).slice(0, 1), preferred = all.filter(c => c.rank === 'preferred');
        return (dated.length ? dated : preferred.length ? preferred : all).map(c => c.mainsnak.datavalue.value);
    });
}
function labels(q, ids) {
    return getJson(q, WIKIDATA + '&action=wbgetentities&props=labels&languages=en|mul&ids=' + ids.join('|')).then(r => ids.map(id => {
        const l = r.entities[id] && r.entities[id].labels || {};
        return (l.en || l.mul || {}).value;
    }).filter(Boolean));
}
function spokenDate(time, precision) {   // "+1989-12-13T00:00:00Z"; precision 11 = day, 10 = month, 9 = year
    const m = /^([+-])0*(\d+)-(\d\d)-(\d\d)/.exec(time);
    if (!m) { return null; }
    if (m[1] === '-') { return m[2] + ' BC'; }
    return precision < 10 ? m[2] : MONTHS[m[3] - 1] + (precision < 11 ? ' ' : ' ' + Number(m[4]) + ', ') + m[2];
}
function inUsUnits(n, unit) {   // most owners are in the US
    const feet = unit === 'Q11573' ? n * 3.28084 : unit === 'Q174728' ? n * 0.0328084 : 0;
    if (feet > 0 && feet < 10) { const inches = Math.round(feet * 12); return ', or about ' + Math.floor(inches / 12) + ' feet ' + inches % 12 + ' inches'; }
    if (feet) { return ', or about ' + commas(Math.round(feet)) + ' feet'; }
    if (unit === 'Q25267') { return ', or about ' + commas(Math.round(n * 9 / 5 + 32)) + ' degrees Fahrenheit'; }
    return unit === 'Q712226' ? ', or about ' + commas(Math.round(n * 0.386102 / 100) * 100) + ' square miles' : '';
}
function age(q, id) {
    return Promise.all([claims(q, id, 'P570'), claims(q, id, 'P569')]).then(r => {
        const born = r[1][0];
        if (r[0].length || !born || born.precision < 11) { return null; }   // died: "how old" has no plain answer
        const b = born.time.slice(1, 11).split('-').map(Number), now = new Date();
        return String(now.getUTCFullYear() - b[0] - ((now.getUTCMonth() + 1) * 100 + now.getUTCDate() < b[1] * 100 + b[2] ? 1 : 0));
    });
}
function value(q, id, property) {
    return claims(q, id, property).then(values => {
        const v = values[0];
        if (!v) { return null; }
        if (v.id) { return labels(q, values.slice(0, 3).map(x => x.id)).then(n => n.length > 1 ? n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1] : n[0]); }
        if (v.time) { return spokenDate(v.time, v.precision); }
        if (!v.amount) { return null; }
        const n = Number(v.amount), unit = String(v.unit).split('/').pop();
        if (unit === '1') { return commas(n); }
        return Promise.resolve(UNITS[unit] || labels(q, [unit]).then(l => l[0])).then(name => name && commas(n) + ' ' + name + inUsUnits(n, unit));
    });
}
// Simple facts from Wikidata: a question pattern names the subject and one property.
function wikidata(q, text) {
    let subject, property, answer, verb = '';
    const rule = FACTS.filter(f => f[0].test(text))[0];
    if (rule) {
        const m = rule[0].exec(text);
        subject = m[1]; property = rule[1]; answer = rule[2]; verb = m[2] || '';
    } else {   // any other "the <property> of <subject>": the property is looked up by its name
        const m = /^what (?:is|are|was) the ([a-z ]+?) of (.+)$/.exec(text), own = /^what (?:is|are|was) ([^']+?)'s ([a-z ]+)$/.exec(text), how = /^how (deep|long|wide|heavy|hot|cold|far|fast) is (.+)$/.exec(text);
        if (!m && !own && !how) { return Promise.resolve(null); }
        subject = m ? m[2] : own ? own[1] : how[2]; property = m ? m[1] : own ? own[2] : MEASURES[how[1]];
        answer = '{s}\u2019s ' + property + ' is {v}.'; property = '?' + property;
    }
    subject = subject.trim();
    if (subject.length < 2 || NOT_SUBJECTS.indexOf(subject) >= 0 || /^your /.test(subject)) { return Promise.resolve(null); }
    return Promise.all([wikidataItem(q, subject), property[0] === '?' ? wikidataItem(q, property.slice(1), 'property') : { id: property }]).then(r => {
        const item = r[0], p = r[1];
        return !item || !p ? null : (p.id === 'age' ? age(q, item.id) : value(q, item.id, p.id)).then(v => {
            if (!v) { return null; }
            const cut = v.indexOf(', or about '), extra = cut < 0 ? '' : v.slice(cut), main = cut < 0 ? v : v.slice(0, cut);
            // "on April 1, 1976", "in 1976"; the feet part goes last: "330 meters tall, or about 1,083 feet."
            const line = answer.replace('{s}', () => capital(item.label || subject)).replace('{verb}', verb).replace('{at}', /,/.test(main) ? 'on' : 'in').replace('{v}', () => main);
            return extra ? line.replace(/\.$/, '') + extra + '.' : line;
        });
    });
}

const WIKIPEDIA = 'https://en.wikipedia.org/';
function tokens(text) {
    return String(text).replace(/\([^)]*\)/g, ' ').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(w => (w.length > 1 || /\d/.test(w)) && ['an', 'the'].indexOf(w) < 0);
}
function closeTitle(query, name) {   // the same words, one inside the other, or three quarters shared
    const a = tokens(query), b = tokens(name), inside = (x, y) => (' ' + y.join(' ') + ' ').indexOf(' ' + x.join(' ') + ' ') >= 0;
    if (!a.length || !b.length) { return false; }
    const both = a.filter((w, i) => b.indexOf(w) >= 0 && a.indexOf(w) === i).length;
    return inside(a, b) || inside(b, a) || both / (new Set(a.concat(b))).size >= 0.75;
}
function summary(q, name) {   // an article's first paragraph
    return getJson(q, WIKIPEDIA + 'api/rest_v1/page/summary/' + enc(name.replace(/ /g, '_'))).then(r => r.type !== 'disambiguation' && r.extract ? r.extract.replace(/\s+/g, ' ').trim() : null);
}
function article(q, text) {   // "who is ada lovelace": the article of that name
    const m = /^(?:who|what) (?:is|was|are|were) (?:an? )?(.*[a-z].*)$/.exec(text);
    if (!m) { return Promise.resolve(null); }
    return getJson(q, WIKIPEDIA + 'w/api.php?action=opensearch&limit=5&namespace=0&format=json&search=' + enc(m[1])).then(r => {
        const name = (r[1] || []).filter(n => closeTitle(m[1], n))[0];
        return name ? summary(q, name) : null;
    });
}
const STOP_WORDS = ('what who whom whose when where why which how is are was were be been do does did the a an of in on at to for from by with about and or it its that this there can could will would should ' +
    'much many next last first has have had i me my we us our know tell get go look up').split(' ');
function searchWords(text) {   // null for questions to Jibo himself, or with nothing left to search
    const w = text.replace(/'s\b/g, '').split(' ');
    if (w[0] === 'why' || w.some(x => /^(?:you|your|yours|yourself|jibo)$/.test(x))) { return null; }   // a first paragraph doesn't explain "why"
    const kept = w.filter((x, i) => STOP_WORDS.indexOf(x) < 0 && !(i === 1 && w[0] === 'how'));
    return kept.length ? kept : null;
}
function search(q, text) {   // last resort: Wikipedia's full-text search, two sentences (some album's article is no answer to "how many albums")
    const words = searchWords(text);
    if (!words || MUSIC.slice(1).some(m => m[0].test(text))) { return Promise.resolve(null); }
    return getJson(q, WIKIPEDIA + 'w/api.php?action=query&list=search&srlimit=1&format=json&srsearch=' + enc(words.join(' '))).then(r => {
        const hit = r.query.search[0];
        if (!hit || !hit.title.toLowerCase().split(/[^a-z0-9]+/).some(w => words.indexOf(w) >= 0)) { return null; }
        return summary(q, hit.title).then(s => s && s.replace(/([.!?])\s+(?=[A-Z])/g, '$1\n').split('\n').slice(0, 2).join(' '));
    });
}

// Music facts: release dates, the newest album, the number of albums. One search per question (MusicBrainz allows one a second).
const KIND = '(?:newest|latest|most recent|new|last) (album|song|single|release)';
const MUSIC = [[/^when (?:did|was) (.+?) by (.+?) (?:come out|get released|released|drop)$/, 'released'], [new RegExp('^what is (.+?)(?:\'s| s) ' + KIND + '$'), 'newest'],
    [new RegExp('^when did (.+?)(?:\'s| s) ' + KIND + ' (?:come out|drop|get released)$'), 'newest'], [new RegExp('^when did (.+?) (?:release|drop|put out) (?:her|his|their|its|the) ' + KIND + '$'), 'newest'],
    [new RegExp('^what is the ' + KIND + ' (?:by|from) (.+)$'), 'newest by'],
    [/^how many (?:studio )?albums (?:does|do|did|has|have) (.+?) (?:have|has|made|make|released|put out)$/, 'count']];
function music(q, text) {
    const rule = MUSIC.filter(r => r[0].test(text))[0];
    if (!rule) { return Promise.resolve(null); }
    const m = rule[0].exec(text), by = rule[1] === 'newest by', ask = by ? 'newest' : rule[1];
    const artist = by || ask === 'released' ? m[2] : m[1], kind = ask === 'newest' ? m[by ? 1 : 2] : 'album';
    if (NOT_SUBJECTS.indexOf(artist) >= 0) { return Promise.resolve(null); }
    const same = (a, b) => { const key = s => String(s).toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9]/g, ''); return key(a) === key(b); };
    const query = ask === 'released' ? 'releasegroup:"' + m[1] + '" AND artist:"' + artist + '"'
        : 'artist:"' + artist + '" AND status:official' + (kind === 'album' ? ' AND primarytype:album' : kind === 'release' ? '' : ' AND primarytype:single');   // a song comes out as a single
    const url = 'https://musicbrainz.org/ws/2/release-group/?fmt=json&limit=100&query=' + enc(query);
    // It often answers "busy" (503); one more try usually gets through.
    return getJson(q, url).catch(err => { if (err.status !== 503) { throw err; } return new Promise(r => setTimeout(r, 1000)).then(() => getJson(q, url)); }).then(r => {
        const date = g => /^\d{4}(-\d\d){0,2}$/.test(g['first-release-date']) ? g['first-release-date'] : '', name = g => g['artist-credit'][0].name;
        const spoken = g => { const d = date(g); return (d.length === 10 ? 'on ' : 'in ') + spokenDate('+' + (d + '-00-00').slice(0, 10), { 4: 9, 7: 10, 10: 11 }[d.length]); };
        const own = r['release-groups'].filter(g => g['artist-credit'] && g['artist-credit'][0] && same(name(g), artist));
        if (ask === 'released') {
            const first = own.filter(g => same(g.title, m[1]) && date(g)).sort((a, b) => date(a) < date(b) ? -1 : 1)[0];
            return first ? first.title + ' by ' + name(first) + ' came out ' + spoken(first) + '.' : null;
        }
        const albums = own.filter(g => !(g['secondary-types'] || []).length);   // not live, compilation, remix...
        if (!albums.length || r.count > 100) { return null; }
        if (ask === 'count') { return name(albums[0]) + ' has ' + albums.length + ' studio ' + (albums.length === 1 ? 'album' : 'albums') + '.'; }
        const newest = albums.filter(date).sort((a, b) => date(a) < date(b) ? 1 : -1)[0];
        return newest ? name(newest) + '\u2019s latest ' + kind + ', ' + newest.title + ', came out ' + spoken(newest) + '.' : null;
    });
}

function define(q, word) {
    if (!word || /^(?:the )?word$/.test(word)) { return Promise.resolve(said('I didn\u2019t catch what word you wanted me to define. Can you ask me again with a hey jibo?')); }
    const none = 'I couldn\u2019t find a definition for that word.';
    return getJson(q, 'https://freedictionaryapi.com/api/v1/entries/en/' + enc(word)).then(r => {
        const flat = senses => (senses || []).reduce((out, s) => out.concat(s, flat(s.subsenses)), []);
        const found = (r.entries || []).reduce((out, e) => out.concat(flat(e.senses)), []).filter(s => (s.tags || []).indexOf('vulgar') < 0)
            .map(s => String(s.definition || '').replace(/^(?:\([^)]+\)\s*)+/, '').trim()).filter(Boolean)[0];
        return said(found ? 'The definition is. ' + found : none);
    }).catch(err => err.status === 404 ? said(none) : sourcesDown());
}
function timeIn(q, place) {
    return findPlace(q, place).then(at => at && getJson(q, 'https://api.open-meteo.com/v1/forecast?latitude=' + Number(at.lat).toFixed(2) + '&longitude=' + Number(at.lng).toFixed(2) + '&current=is_day&timezone=auto')
        .then(r => said('In ' + at.name + ', it\u2019s ' + clock(wall(Date.now(), r.utc_offset_seconds * 1000)) + '.')));
}
// Abbreviations are said letter by letter, as BEefy spells them for Jibo's voice.
const LETTERS = { a: 'ae', c: 'see', d: 'dee', g: 'jee', i: 'eye', j: 'jay', k: 'kay', n: 'en', o: 'hoh', p: 'pee', q: 'queue', r: 'are', s: 'es', t: 'tea', u: 'you', v: 'vee', w: 'double you', x: 'ex', y: 'why', z: 'zee' };
const WORDS = 'AM AN AS AT BE BY DO GO HE IF IN IS IT ME MY NO OF ON OR SO TO UP US WE ALL AND ARE BUT CAN DID FOR GET HAD HAS HER HIM HIS HOW ITS LET MAY NEW NOT NOW OLD ONE OUR OUT OWN PUT SAY SEE SHE THE TOO TWO USE WAS WAY WHO YOU'.split(' ');
function speakable(text) {
    return unescape(text).replace(/\b([A-Z]{2,8})(s)?\b/g, (m, letters, s) => WORDS.indexOf(letters) >= 0 ? m : letters.toLowerCase().split('').map(l => LETTERS[l] || l).join(' ') + (s || ''));
}
function sourcesDown() {
    return failed('Huh, it seems like my info sources are down. Try asking me again a little later.');
}
const WEATHER_QUESTION = /\b(?:weather|forecast|humidity)\b|\btemperature (?:outside|today|tonight|tomorrow|in)\b|\bit (?:going to |gonna )?(?:be )?(?:rain|snow|sunny|cloudy|windy|foggy|stormy|rainy|snowy)/;
// BEefy's order: the dictionary, weather and sports claim theirs, then Wikidata, Wikipedia by name, MusicBrainz, Wikipedia's search.
// -> null for a question to Jibo himself or with nothing to look up.
function question(q, text, slot, home) {
    const t = normalize(text), word = /^(?:what is the definition of|define the word|define)(?: (.+))?$/.exec(t) || /^what does (.+) mean$/.exec(t);
    if (word) { return define(q, word[1]); }
    if (WEATHER_QUESTION.test(t)) { return weather(q, t, null, home); }
    if (!isQuestion(t)) { return Promise.resolve(said('Sure, just ask me. Something like, who is Ada Lovelace?')); }   // "google something"
    if (!searchWords(t) && t.split(' ')[0] !== 'why') { return Promise.resolve(null); }
    const place = /\btime\b.*\bin (?!here\b|the (?:morning|afternoon|evening)\b|\d)([a-z][a-z ']+)$/.exec(t), quiet = p => p.catch(err => { console.log('[offline-mode] lookup:', err.message); return null; });
    const first = place ? quiet(timeIn(q, place[1])) : GAME_WORDS.test(t) ? sports(within(q, 3000), t, null, home).then(r => r && !r.failed ? r : null) : Promise.resolve(null);
    // "what is the speed of sound" is a description, not a name: search before looking for an article called that.
    const named = ['wikipedia dot org', () => article(q, t)], byDescription = /^(?:who|what) (?:is|was|are|were) the /.test(t);
    const sources = [['wikipedia dot org', () => wikidata(within(q, 3000), t)]].concat(byDescription ? [] : [named], [['music brains', () => music(within(q, 4500), t)], ['wikipedia dot org', () => search(q, t)]], byDescription ? [named] : []);
    return first.then(r => r || sources.reduce((before, source) => before.then(found => found || (q.until <= Date.now() ? null : quiet(source[1]()).then(a => a && [source[0], a]))), Promise.resolve(null)).then(found => {
        if (!found) { return q.stats.up || !q.stats.asked ? said('I can\u2019t find anything.') : sourcesDown(); }
        return said('According to ' + found[0] + '. ' + speakable(found[1]));
    }));
}

// The fun facts are not checked by anybody and some are crude. shortcut: a word list; use a curated source if one slips through.
const CRUDE = /\b(sex\w*|erect\w*|penis\w*|vagina\w*|genital\w*|testic\w*|orgasm\w*|ejaculat\w*|semen|sperm\w*|masturbat\w*|intercourse|copulat\w*|condoms?|porn\w*|prostitut\w*|naked|nud(?:e|ity)|breasts?|nipples?|rap(?:e[ds]?|ist)|suicid\w*|murder\w*|urin\w*|feces|fart\w*|shit\w*|fuck\w*|bitch\w*|phall\w*)\b/i;
function fact(q) {   // null: the caller has recorded ones
    return getJson(within(q, 2500), 'https://uselessfacts.jsph.pl/api/v2/facts/random?language=en').then(r => r.text && !CRUDE.test(r.text) ? said(unescape(r.text).replace(/`/g, '\u2019').trim()) : null, () => null);
}

const KINDS = { weather: weather, sports: sports, news: news, question: question, fact: fact };
/**
 * kind: a key of KINDS; text: the recognized words; slot: the matched command's (a team); home: { offset, context: the robot's CONTEXT data }.
 * until: when Nimbus must have it, if that is sooner than BUDGET_MS from now.
 * -> Promise (never rejects, done by then) of { parts: [{ text, view }] or action: BEefy's own SKILL_ACTION, failed: no service answered }, or null
 */
function answer(kind, text, slot, home, until) {
    const q = { until: Math.min(Date.now() + BUDGET_MS, until || Infinity), stats: {} };
    return Promise.resolve().then(() => KINDS[kind](q, text, slot, home)).then(r => {
        if (r || kind !== 'sports') { return r; }
        return said('Which team? Ask me something like, did the Red Sox win?');
    }).catch(err => { console.log('[offline-mode] web:', err && err.stack || err); return sourcesDown(); });
}

module.exports = { answer: answer, isQuestion: isQuestion, fetch: fetch };
