'use strict';
// Every BEacon screen on Jibo. Each is a function of its argument returning a screen (see parts.js) or a promise of one.
const jibo = require('jibo');
const password = require('../../../beacon/lib/password');
const art = require('../../main-menu/menu-art');
const ui = require('./ui');
const p = require('./parts');

const TOPICS = { general: 'Top Stories', world: 'World', nation: 'U.S.', business: 'Business', technology: 'Technology', entertainment: 'Entertainment', science: 'Science', sports: 'Sports', health: 'Health' };
const MODES = [['driving', 'Car', 'directions-car'], ['bicycling', 'Bike', 'directions-bike'], ['walking', 'Walk', 'directions-walk']];
const CHIMES = [['jibo', 'Chime'], ['lady', 'Voice'], ['custom', 'Custom'], ['off', 'Off']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const AIS = { free: 'Free', openai: 'OpenAI', claude: 'Claude', gemini: 'Gemini', openrouter: 'OpenRouter', ollama: 'Ollama', openclaw: 'OpenClaw', hermes: 'Hermes', custom: 'Custom' };
// What a skill asks for, short enough for a card. The last three can change Jibo himself.
const ASKS = { microphone: ['mic', 'Hear you', 'While it\u2019s open'], camera: ['videocam', 'See', 'While it\u2019s open'], background: ['update', 'Always run', 'Even when closed'],
    'local-network': ['wifi', 'Use your network', 'Other devices at home'], 'jibo-apis': ['hub', 'Use Jibo', 'His own services'], 'read-jibo-files': ['article', 'Read his files', 'System files'],
    'read-kb': ['memory', 'Know what he knows', 'People and photos'], 'edit-kb': ['memory', 'Change what he knows', 'People and photos', true], 'edit-jibo-files': ['edit', 'Change his files', 'System files', true], 'run-programs': ['error', 'Run programs', 'Full access to Jibo', true] };
const OFFICIAL = 'https://store.5x1.com/manifest.json', KIND = { skill: 'skills', theme: 'themes' };

const clock = time => { const t = time.split(':'), h = Number(t[0]); return (h % 12 || 12) + ':' + t[1] + (h < 12 ? ' AM' : ' PM'); };
const onOff = on => on ? 'On' : 'Off';
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
const colorsOf = (manifest, kind) => {
    const c = (manifest && manifest.buttonColor) || (kind === 'theme' ? ['#3A3A5C', '#17161F'] : ['#58586D', '#282735']);
    // White text has to stay readable on a skill's own colours, however light they are.
    const dim = v => { const l = [1, 3, 5].reduce((a, i, n) => a + parseInt(v.slice(i, i + 2), 16) * [0.3, 0.59, 0.11][n], 0); return l > 135 ? ui.mix(v, '#000000', 135 / l) : v; };
    return [dim(c[0]), ui.mix(dim(c[1]), '#000000', 0.8)];
};

module.exports = app => {
    const go = (name, arg) => () => app.go(name, arg), back = () => app.back();
    const soon = (work, ms) => Promise.race([work.catch(() => null), new Promise(r => setTimeout(() => r(null), ms))]);
    const flip = (path, value) => () => app.save(() => app.api('POST', path, { enabled: value }));
    // A question with one thing it does; Cancel goes back.
    const confirm = o => () => app.go('confirm', o);
    const person = (people, id) => { const m = people.members.filter(x => x.id === id)[0]; if (!m) { throw new Error('That person isn\u2019t in Jibo\u2019s Loop any more.'); } return m; };
    const others = people => people.members.filter(m => !m.isJibo).sort((a, b) => (b.type === 'owner') - (a.type === 'owner'));
    const nameOf = m => m.firstName || m.writtenName || 'Someone';

    // ---- Store ----
    // Skills and themes: what the Store lists plus what is on this Jibo, matched the way BEacon's web page matches them.
    function shelf(kind) {
        return Promise.all([app.get('store'), app.get(kind === 'skill' ? 'skills/custom' : 'themes')]).then(r => {
            const here = r[1][KIND[kind]], used = {}, listed = r[0].entries.filter(e => (e.type || 'theme') === kind && !e.error && !(e.compatibility && e.compatibility.blocked)).map(e => {
                const same = here.filter(i => i.origin && i.origin.url ? i.origin.url === e.url : i.manifest.name.toLowerCase() === (e.name || '').toLowerCase())[0]; if (same) { used[same.id] = true; }
                return item(kind, e, same, r[0].sources);
            });
            return listed.concat(here.filter(i => !used[i.id]).map(i => item(kind, null, i, r[0].sources)));
        });
    }
    function item(kind, entry, here, sources) {
        const manifest = (here && here.manifest) || entry.manifest || {}, was = here && here.origin && here.origin.release, source = entry && sources.filter(s => s.id === entry.sourceId)[0];
        const block = here && here.compatibility.status === 'incompatible' ? here.compatibility : entry && entry.compatibility && entry.compatibility.status === 'incompatible' ? entry.compatibility : null;
        const next = here && entry && entry.manifest && (entry.release && was ? entry.release.id > was.id : here.manifest.version !== entry.manifest.version);
        return { key: here ? here.id : entry.id, kind: kind, entry: entry, here: here, name: manifest.name || entry.name, version: manifest.version, author: (entry && entry.developer) || (here && here.origin && here.origin.developer) || '',
            banner: entry && entry.bannerUrl ? '/api/store/banner?id=' + encodeURIComponent(entry.id) : here && here.images['banner.png'] ? '/api/' + KIND[kind] + '/asset?id=' + here.id + '&name=banner.png' : null,
            icon: here && kind === 'skill' ? '/api/skills/asset?id=' + here.id + '&name=icon.png' : null, stars: (entry && entry.stars) || 0, colors: colorsOf(manifest, kind), readme: (here && here.readme) || (entry && (entry.readme || entry.description)) || '',
            outside: source && source.url !== OFFICIAL ? source.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0] : null, asks: ((entry && entry.manifest) || manifest).permissions || [], update: !!next, block: block, marks: !!(entry && entry.burnInWarning) };
    }
    const find = (kind, key, url) => shelf(kind).then(all => { const i = all.filter(x => x.key === key || url && x.entry && x.entry.url === url)[0]; if (!i) { throw new Error('That isn\u2019t in the Store any more.'); } return i; });
    const cover = (ctx, i, im, x, y, w, h, r) => {
        const pic = im[i.banner] || im[i.icon]; ctx.save(); ctx.translate(x, y); ui.fill(ctx, w, h, r, im[i.banner] ? '#0D1119' : i.colors[0], im[i.banner] ? '#0D1119' : i.colors[1]); ctx.restore();
        // Banners close to widescreen fill the box; the rest are shown whole.
        if (pic) { ui.picture(ctx, pic, x, y, w, h, r, !im[i.banner] || Math.abs(pic.width / pic.height - w / h) > 0.35); } else { ui.text(ctx, i.name, x + w / 2, y + h / 2 - 40, { size: 72, width: w - 80, center: true }); }
    };
    function install(i, sure) {
        if (!sure && i.kind === 'skill' && !i.here && (i.asks.length || i.outside)) { app.go('asks', { kind: i.kind, key: i.key }); return; }
        if (!sure && i.marks && !i.here) { app.go('marks', { kind: i.kind, key: i.key, then: 'install' }); return; }
        if (app.job && !app.job.over) { app.ui.toast('Still installing ' + app.job.name + '.'); return; }
        const job = app.job = { id: 'jibo-' + Date.now(), name: i.name, kind: i.kind, url: i.entry.url, colors: i.colors, icon: i.icon, banner: i.banner, percent: 0 };
        const watching = () => { const top = app.stack[app.stack.length - 1]; return !app.closed && top.name === 'installing'; };
        app.api('POST', KIND[i.kind] + '/install', { entryId: i.entry.id, themeId: i.here && i.kind === 'theme' ? i.here.id : undefined, requestId: job.id, accept: sure ? i.asks : undefined }).then(() => {
            job.over = true; if (watching()) { app.swap('installed', { kind: i.kind, url: i.entry.url }); } else if (!app.closed) { app.ui.toast(i.name + ' is ready.'); }
        }, err => { job.over = true; if (app.closed) { return; } 
            // An update that wants something new has to ask first.
            if (err.status === 409 && !sure && watching()) { app.swap('asks', { kind: i.kind, key: i.key }); return; }
            if (watching()) { app.back(); } setTimeout(() => app.ui.toast(err.message), 350); });
        if (sure) { app.swap('installing'); } else { app.go('installing'); }
    }
    const use = (i, id) => app.save(() => app.api('POST', 'themes/apply', { id: id }));
    const wear = i => () => { if (i.marks) { app.go('marks', { kind: i.kind, key: i.key, then: 'use' }); } else { use(i, i.here.id); } };
    const main = i => i.block ? null : i.update || !i.here ? { label: i.here ? 'Update' : 'Install', tap: () => install(i) } : i.kind === 'skill' ? { label: 'Open', tap: () => app.launch(i.here.packageName) } : i.here.active ? { label: 'In use', dim: true } : { label: 'Use', tap: wear(i) };
    function posters(name, list, o) {
        const nodes = p.head(name, back, 800), c = p.COLORS.store; let x = 52;
        list.forEach(i => {
            const act = main(i), w = act ? Math.max(180, art.measure(act.label, 'bold 44px ' + ui.FONT) + 80) : 0;
            nodes.push({ strip: true, x: x, y: 150, w: 740, h: 530, images: [i.banner, i.banner ? null : i.icon], tap: go('item', { kind: i.kind, key: i.key, url: i.entry && i.entry.url }), paint: (ctx, pw, ph, im) => { cover(ctx, i, im, 0, 0, 740, 416, 40); ui.text(ctx, i.name, 4, 440, { size: 56, width: 720 - w }); } });
            if (act) { const b = p.button(act.label, { x: x + 740 - w, y: 582, w: w, h: 92, size: 44, look: act.dim ? 'dark' : null, tap: act.tap, dim: act.dim }); b.strip = true; nodes.push(b); }
            x += 768;
        });
        if (!list.length) { nodes.push({ x: 60, y: 260, w: 1100, h: 200, paint: ctx => ui.text(ctx, o.empty, 0, 0, { size: 56, width: 1080, bold: false, lines: 3 }) }); }
        nodes.push({ x: 1110, y: 0, w: 170, h: 150, tap: o.search, paint: ctx => ui.icon(ctx, 'search', 50, 34, 84, '#FFFFFF') });
        return { color: c[1], nodes: nodes, back: back, scroll: { axis: 'x', size: x + 24, room: ui.W, step: 768 } };
    }

    // ---- numbers: unlocking and choosing a PIN ----
    function numbers(section, side, done) {
        let typed = ''; const screen = p.split(section, Object.assign({ dots: () => typed.length }, side), back, p.pad(k => {
            if (k === 'back') { typed = typed.slice(0, -1); } else if (typed.length < 6) { typed += k; } screen.dots.repaint(); if (typed.length === 6) { const pin = typed; setTimeout(() => done(pin), 150); }
        })); return screen;
    }

    const screens = {
        confirm: o => p.ask(o.section, o.side, back, o.title, o.text, [{ label: o.yes, tap: () => app.save(o.run, o.then || (() => app.back())) }].concat(o.also ? { label: o.also.label, dark: true, tap: () => app.save(o.also.run, o.then || (() => app.back())) } : [], { label: o.no || 'Cancel', dark: true, tap: back }), { colors: o.colors }),

        unlock: wrong => {
            const wait = password.locked(password.JIBO);
            if (wait) {
                const until = Date.now() + wait, left = () => Math.max(0, Math.ceil((until - Date.now()) / 1000)); let shown = left();
                const time = { x: 584, y: 270, w: 660, h: 240, paint: ctx => { const s = left(); ui.text(ctx, Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2), 0, 0, { size: 210, width: 650 }); } };
                const screen = p.split('jibo', { icon: 'timer', label: 'Too many tries' }, back, [{ x: 584, y: 200, w: 660, h: 70, paint: ctx => ui.text(ctx, 'Try again in', 0, 0, { size: 50, width: 650, bold: false }) }, time]);
                screen.tick = () => { const s = left(); if (s !== shown) { shown = s; time.repaint(); if (!s) { app.swap('unlock'); } } }; return screen;
            }
            const check = typed => app.save(() => password.verify(typed, password.JIBO).then(() => true, err => { if (err.status === 401 || err.status === 429) { return false; } throw err; }), ok => { if (ok) { app.stack = []; app.go('home'); } else { app.swap('unlock', true); } });
            // A password made on the web page can have letters, so it needs the keyboard.
            if (!password.isPin()) { return p.ask(wrong ? 'jibo' : 'privacy', { icon: 'lock' }, back, wrong ? 'Not that one' : 'BEacon is locked', 'Type the password you use for BEacon on your phone.', [{ label: 'Type it', tap: () => app.type({ prompt: 'BEacon password', min: 1, max: 128, words: false }, check) }]); }
            return numbers(wrong ? 'jibo' : 'privacy', { icon: 'lock', label: wrong ? 'Not that one' : 'Your PIN', sub: wrong ? plural(password.triesLeft(password.JIBO), 'try', 'tries') + ' left' : '' }, check);
        },
        newPin: first => numbers('privacy', { icon: 'key', label: first ? 'Same PIN again' : 'Pick six numbers' }, pin => {
            if (!first) { app.swap('newPin', pin); return; }
            if (pin !== first) { app.swap('newPin'); app.ui.toast('Those didn\u2019t match. Start again.'); return; }
            app.save(() => password.set(pin), () => { app.back(); app.ui.toast('PIN saved. Your phone will ask for it too.'); });
        }),

        home: () => {
            // Shown at once with what was known last time; the little facts fill in when they arrive.
            const know = app.state.home || (app.state.home = {}), at = app.token, asked = app.asked === at; let changed = false;
            if (!asked) {
                const learn = (key, work) => work.then(d => { changed = changed || JSON.stringify(know[key]) !== JSON.stringify(d); know[key] = d; }, () => {}), show = () => { if (changed && app.token === at && !app.closed && !app.ui.press) { changed = false; app.asked = at + 1; app.refresh(); } };
                Promise.all([learn('skills', app.get('skills/custom').then(d => ({ count: d.skills.length, last: d.skills.slice(-2).map(x => ({ id: x.id, colors: colorsOf(x.manifest) })) }))), learn('wake', app.get('wake-time')), learn('mode', app.get('mode').then(d => ({ local: d.mode === 'local', outage: d.outage }))), learn('plex', app.get('plex')), learn('ai', app.get('agent/settings'))]).then(show);
                learn('people', app.people().then(d => others(d).map(nameOf))).then(show);
            }
            const local = !!know.mode && know.mode.local, use = mode => app.api('POST', 'mode', { mode: mode }).then(d => { know.mode = { local: d.mode === 'local', outage: d.outage }; });
            const switchMode = () => {
                if (!know.mode) { return; }
                if (local) { app.save(() => use('5x1')); return; }
                app.go('confirm', { section: 'jibo', side: { icon: 'home' }, title: 'Switch to Local?', text: 'Local can do much less than 5x1 and is less accurate. Bug fixes also arrive a lot later than on 5x1.', yes: 'Use Local', no: 'Stay on 5x1', run: () => use('local') });
            };
            return Promise.resolve([know.skills, know.wake, know.plex, know.ai]).then(r => {
                const skills = r[0], people = know.people;
                const icons = skills ? skills.last.map(s => ({ url: '/api/skills/asset?id=' + s.id + '&name=icon.png', colors: s.colors })) : [];
                const tile = (col, row, w, h, section, label, value, glyph, name, more) => Object.assign({ x: 20 + col * 251, y: 20 + row * 232, w: w * 251 - 17, h: h * 232 - 17, tap: name, paint: (ctx, tw, th, im) => {
                    const c = p.COLORS[section]; ui.fill(ctx, tw, th, 36, c[0], p.shade(c)); if (glyph) { ui.icon(ctx, glyph, 20, 20, 88, '#FFFFFF'); }
                    if (more && more.extra) { more.extra(ctx, im); }
                    const used = value ? ui.text(ctx, value, 26, th - 22, { size: 34, width: tw - 44, bold: false, bottom: true }) + 2 : 0; ui.text(ctx, label, 26, th - 22 - used, { size: 44, width: tw - 44, bottom: true });
                } }, more);
                return { color: '#000000', back: () => app.leave(), nodes: [
                    tile(0, 0, 2, 2, 'store', 'Store', skills ? plural(skills.count, 'skill') + ' added' : '', icons.length ? null : 'storefront', go('store'), { images: icons.map(i => i.url), extra: (ctx, im) => icons.forEach((i, n) => {
                        ctx.save(); ctx.translate(26 + n * 222, 30); ui.fill(ctx, 200, 200, 100, i.colors[0], i.colors[1]); if (im[i.url]) { ui.picture(ctx, im[i.url], 0, 0, 200, 200, 100, true); } ctx.restore(); }) }),
                    tile(2, 0, 1, 1, 'people', 'People', people ? people.length > 2 ? plural(people.length, 'person', 'people') : people.join(' and ') : '', 'group', go('people')),
                    tile(3, 0, 1, 1, 'jibo', 'Jibo', r[1] ? 'Up at ' + clock(r[1].time).slice(0, -3) : '', 'jibo', go('jibo')), tile(4, 0, 1, 1, 'reports', 'Reports', 'Weather, news', 'article', go('reports')),
                    tile(2, 1, 1, 1, 'music', 'Music', !r[2] ? '' : r[2].linked || r[2].server ? 'Plex' : 'Not set up', 'music-note', go('music')), tile(3, 1, 1, 1, 'chat', 'Chat', !r[3] ? '' : r[3].ready ? AIS[r[3].provider] : 'Not set up', 'chat-bubble', go('chat')),
                    tile(4, 1, 1, 1, 'connect', 'Connect', 'Other devices', 'hub', go('connect')), tile(0, 2, 2, 1, local ? 'local' : 'cloud', '5x1 or Local', !know.mode ? '' : local ? 'Using Local' : know.mode.outage ? '5x1 is out, using Local' : 'Using 5x1', local ? 'home' : 'cloud', switchMode, { extra: ctx => { // a small switch, set the way it is
                        if (!know.mode) { return; } ctx.fillStyle = 'rgba(0,0,0,0.3)'; art.rounded(ctx, 336, 34, 118, 62, 31); ctx.fill(); ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(local ? 423 : 367, 65, 23, 0, 7); ctx.fill(); } }),
                    tile(2, 2, 1, 1, 'privacy', 'Privacy', password.enabled() ? (password.isPin() ? 'PIN is on' : 'Password on') : 'No PIN', 'lock', go('privacy')),
                    tile(3, 2, 1, 1, 'privacy', 'Phone', 'Photos, screen', 'smartphone', go('phone')), tile(4, 2, 1, 1, 'privacy', 'Close', '', 'close', () => app.leave())] };
            });
        },
        phone: () => p.link('privacy', app.link('status'), back, 'BEacon on your phone', 'Scan this on the same Wi-Fi as Jibo, or type ' + app.link('').replace(/^http:\/\/|\/#$/g, '') + '. The BEep app works too.'),

        // ---- Store ----
        store: () => Promise.all([app.get('skills/custom'), app.get('themes')]).then(r => p.cards('store', 'Store', back, [
            { icon: 'extension', label: 'Skills', value: 'New things to do', tap: go('browse', { kind: 'skill' }) }, { icon: 'palette', label: 'Themes', value: 'A new look', tap: go('browse', { kind: 'theme' }) },
            { icon: 'jibo', label: 'On this Jibo', value: plural(r[0].skills.length, 'skill') + ', ' + plural(r[1].themes.length, 'theme'), tap: go('mine') }])),
        browse: a => shelf(a.kind).then(all => {
            const q = (a.find || '').toLowerCase(), list = all.filter(i => i.entry && (!q || (i.name + ' ' + i.author).toLowerCase().indexOf(q) >= 0)).sort((x, y) => y.stars - x.stars || x.name.localeCompare(y.name));
            return posters(a.find ? '\u201c' + a.find + '\u201d' : a.kind === 'skill' ? 'Skills' : 'Themes', list, { empty: a.find ? 'Nothing in the Store matches that.' : 'The Store hasn\u2019t loaded yet. Check Jibo\u2019s Wi-Fi and try again.',
                search: () => app.type({ prompt: a.kind === 'skill' ? 'Find a skill' : 'Find a theme', min: 1 }, text => { if (!text) { return; } if (a.find) { app.swap('browse', { kind: a.kind, find: text }); } else { app.go('browse', { kind: a.kind, find: text }); } }) });
        }),
        mine: () => Promise.all([shelf('skill'), shelf('theme')]).then(r => p.cards('store', 'On this Jibo', back, r[0].concat(r[1]).filter(i => i.here).map(i => ({ image: i.icon, icon: i.icon ? null : 'palette', label: i.name, on: i.here.active,
            value: i.block ? 'Turned off' : i.update ? 'Update ready' : i.here.active ? 'In use' : i.kind === 'theme' ? 'Theme' : '', tap: go('item', { kind: i.kind, key: i.key, url: i.entry && i.entry.url }) })))),
        item: a => find(a.kind, a.key, a.url).then(i => {
            const about = i.readme && go('about', { kind: a.kind, key: i.key }), act = main(i);
            if (i.here && !(i.kind === 'theme' && i.banner && !i.here.active)) {
                const theme = i.kind === 'theme', settings = i.here.manifest.settings;
                return Object.assign(p.cards('store', i.name, back, [i.block && { icon: 'error', label: 'Turned off', warn: true, w: 576, value: i.block.message || 'It needs a newer Jibo.' },
                    !i.block && !theme && { icon: 'open-in-new', label: 'Open', tap: () => app.launch(i.here.packageName) },
                    theme && !i.block && { icon: 'palette', label: i.here.active ? 'In use' : 'Use it', on: i.here.active, value: i.here.active ? 'Tap to stop' : '', tap: i.here.active ? () => use(i, null) : wear(i) },
                    i.update && { icon: 'update', label: 'Update', value: 'Version ' + i.entry.manifest.version, on: true, tap: () => install(i) }, settings && { icon: 'settings', label: 'Settings', tap: go('settings', { key: i.key }) },
                    about && { icon: 'article', label: 'About', value: [i.author, i.version].filter(x => x).join(' \u2022 '), tap: about }, { icon: 'delete', label: 'Remove', tap: go('remove', { kind: a.kind, key: i.key }) }], { colors: i.colors }), { swipeUp: about });
            }
            const nodes = [{ x: 0, y: 0, w: 1280, h: 470, images: [i.banner], paint: (ctx, w, h, im) => cover(ctx, i, im, 0, 0, w, h, 0) },
                { x: 0, y: 470, w: 760, h: 250, tap: about, paint: ctx => { ui.text(ctx, i.name, 60, 34, { size: 76, width: 690 }); ui.text(ctx, i.block ? i.block.message || 'It needs a newer Jibo.' : [i.author, i.version].filter(x => x).join(' \u2022 '), 60, 124, { size: 42, width: 690, bold: false, lines: 2 }); if (about && !i.block) { ui.icon(ctx, 'expand-less', 48, 180, 56, '#FFFFFF'); ui.text(ctx, 'About', 108, 184, { size: 40, width: 400, bold: false }); } } }, p.back(back)];
            if (act) { nodes.push(p.button(act.label === 'Use' ? 'Use theme' : act.label, { x: 800, y: 520, w: 420, h: 150, size: 58, tap: act.tap, dim: act.dim })); }
            return { color: i.colors[1], nodes: nodes, back: back, swipeUp: about };
        }),
        about: a => find(a.kind, a.key).then(i => p.page(i.colors, i.name, i.readme, back)),
        asks: a => find(a.kind, a.key).then(i => p.cards('jibo', i.name + (i.asks.length ? ' wants to' : ''), back, (i.outside ? [{ icon: 'error', label: 'Not checked by 5x1', value: 'From ' + i.outside, warn: true }] : [])
            .concat(i.asks.map(x => { const k = ASKS[x] || ['error', x, '', true]; return { icon: k[0], label: k[1], value: k[2], warn: k[3] }; }).sort((x, y) => !!y.warn - !!x.warn)),
            { height: 370, nodes: p.buttons([{ label: i.asks.length ? 'Allow and install' : 'Install', tap: () => install(i, true) }, { label: 'Cancel', dark: true, tap: back }], 52, 566, 1000) })),
        marks: a => find(a.kind, a.key).then(i => p.ask('people', { image: i.banner, contain: true, icon: 'error' }, back, 'This could mark his screen', i.name + ' may leave a faint image behind on some screens.', [
            { label: a.then === 'use' ? 'Use it' : 'Install', tap: () => { if (a.then === 'use') { app.save(() => app.api('POST', 'themes/apply', { id: i.here.id }), () => app.back()); } else { install(i, true); } } }, { label: 'Go back', dark: true, tap: back }])),
        installing: () => {
            const job = app.job; let next = 0, shown = 0;
            const flood = { x: 0, y: 0, w: 1280, h: 720, images: [job.icon || job.banner], paint: (ctx, w, h, im) => {
                ctx.fillStyle = job.colors[1]; ctx.fillRect(0, 0, w, h); ctx.fillStyle = job.colors[0]; ctx.fillRect(0, 0, w * shown / 100, h); const pic = im[job.icon || job.banner];
                if (pic) { ui.picture(ctx, pic, 400, 90, 480, 300, 40, true); } else { ui.icon(ctx, job.kind === 'theme' ? 'palette' : 'extension', 520, 110, 240, '#FFFFFF'); }
                ui.text(ctx, 'Installing ' + job.name, 640, 440, { size: 72, width: 1160, center: true }); ui.text(ctx, 'You can swipe down and keep looking around', 640, 540, { size: 46, width: 1160, center: true, bold: false });
            } };
            return { color: job.colors[1], nodes: [flood, p.back(back)], back: back, tick: () => {
                const now = Date.now(); if (now > next) { next = now + 700; app.get(KIND[job.kind] + '/progress?id=' + job.id).then(s => { if (typeof s.percent === 'number') { job.percent = Math.max(job.percent, s.percent * 0.9); } else { job.percent = Math.min(90, job.percent + 2); } }, () => {}); }
                if (job.percent - shown > 1.5) { shown += Math.min(4, (job.percent - shown) * 0.3); flood.repaint(); }
            } };
        },
        installed: a => find(a.kind, null, a.url).then(i => ({ color: i.colors[0], back: back, nodes: [{ x: 0, y: 0, w: 1280, h: 520, images: [i.icon || i.banner], paint: (ctx, w, h, im) => {
            const pic = im[i.icon || i.banner]; if (pic) { ui.picture(ctx, pic, 400, 60, 480, 320, 40, true); } ui.text(ctx, i.name + ' is ready', w / 2, 405, { size: 76, width: 1160, center: true }); } }, p.back(back)]
            .concat(p.buttons([i.kind === 'skill' ? { label: 'Open', tap: () => app.launch(i.here.packageName) } : { label: 'Use theme', tap: wear(i) }, { label: 'Done', dark: true, tap: back }], i.kind === 'skill' ? 430 : 390, 545, 620)) })),
        remove: a => find(a.kind, a.key).then(i => {
            const gone = data => app.api('DELETE', KIND[i.kind] + '?id=' + encodeURIComponent(i.here.id) + (data ? '&data=1' : '')), skill = i.kind === 'skill';
            return screens.confirm({ section: 'jibo', side: { image: i.icon || i.banner, contain: true, icon: 'delete' }, title: 'Remove ' + i.name + '?', text: skill ? 'Remove keeps its settings and saves for next time. Remove all deletes them too.' : i.here.active ? 'Jibo goes back to his normal look.' : '',
                yes: 'Remove', run: () => gone(false), also: skill ? { label: 'Remove all', run: () => gone(true) } : null, no: 'Keep it', then: () => app.back(app.stack.length > 2 && !i.entry ? 2 : 1) });
        }),
        // A skill's own settings: switches, sliders, choices and words here; pictures and music from a phone.
        settings: a => find('skill', a.key).then(i => app.get('skills/settings?id=' + encodeURIComponent(i.here.packageName)).then(s => [i, s])).then(r => {
            const i = r[0], values = r[1].values, put = (id, v) => { const body = { values: {} }; body.values[id] = v; return app.api('POST', 'skills/settings?id=' + encodeURIComponent(i.here.packageName), body); };
            return p.cards('store', i.name, back, r[1].settings.map(s => {
                const v = values[s.id], card = { label: s.label, icon: { text: 'edit', slider: 'tune', image: 'image', music: 'music-note', boolean: 'check', select: 'tune' }[s.type] };
                if (s.type === 'boolean') { return Object.assign(card, { on: v, value: onOff(v), tap: () => app.save(() => put(s.id, !v)) }); }
                if (s.type === 'text') { return Object.assign(card, { value: v || 'Not set', tap: () => app.type({ prompt: s.label, text: v || '', max: s.maxLength }, text => app.save(() => put(s.id, text))) }); }
                if (s.type === 'slider') { return Object.assign(card, { value: String(v), tap: go('slider', { name: s.label, setting: s, value: v, colors: i.colors, save: n => put(s.id, n) }) }); }
                if (s.type === 'select') { return Object.assign(card, { value: s.options.filter(o => o.value === v)[0].label, tap: go('choices', { setting: s, value: v, colors: i.colors, save: x => put(s.id, x) }) }); }
                return Object.assign(card, { value: v ? 'Set' : 'Not set', tap: go('store-link') });
            }), { colors: i.colors });
        }),
        'store-link': () => p.link('store', app.link('store'), back, 'Finish on your phone', 'Scan this to choose the file. It opens the Store, where this skill has a Settings button.'),
        choices: a => p.cards('store', a.setting.label, back, a.setting.options.map(o => ({ icon: 'tune', label: o.label, on: o.value === a.value, tap: () => app.save(() => a.save(o.value), () => app.back()) })), { colors: a.colors }),
        slider: a => {
            const s = a.setting; let v = a.value; const places = (String(s.step).split('.')[1] || '').length, clean = n => Number(Math.max(s.min, Math.min(s.max, s.min + Math.round((n - s.min) / s.step) * s.step)).toFixed(places));
            const bar = { x: 584, y: 130, w: 650, h: 330, paint: (ctx, w) => { ui.text(ctx, String(v), w / 2, 0, { size: 150, width: w, center: true }); ctx.fillStyle = 'rgba(0,0,0,0.35)'; art.rounded(ctx, 20, 232, w - 40, 48, 24); ctx.fill(); const k = 20 + (w - 88) * (v - s.min) / (s.max - s.min); ctx.fillStyle = '#FFFFFF'; art.rounded(ctx, 20, 232, k + 28, 48, 24); ctx.fill(); ctx.beginPath(); ctx.arc(k + 24, 256, 42, 0, 7); ctx.fill(); } };
            const set = n => { const next = clean(n); if (next !== v) { v = next; bar.repaint(); } }; let raw = v;
            bar.tap = x => { raw = s.min + (s.max - s.min) * Math.max(0, Math.min(1, (x - 40) / 570)); set(raw); }; bar.drag = dx => { raw = Math.max(s.min, Math.min(s.max, raw + dx * (s.max - s.min) / 570)); set(raw); }; bar.drop = () => { raw = v; };
            return p.split('store', { icon: 'tune', label: a.name }, back, [bar].concat(p.buttons([{ label: 'Save', tap: () => app.save(() => a.save(v), () => app.back()) }], 584, 520, 640)), { colors: a.colors });
        },

        // ---- People ----
        people: () => app.people().then(people => p.cards('people', 'People', back, others(people).map(m => ({ person: m, label: nameOf(m), value: m.type === 'owner' ? 'Owner' : '', tap: go('person', m.id) }))
            .concat({ icon: 'person-add', label: 'Add', value: 'Someone new', tap: () => app.type({ prompt: 'What\u2019s their name?', min: 1 }, name => { if (name) { app.save(() => app.api('POST', 'people', split(name)).then(d => app.keep(d))); } }) }))),
        person: id => app.people().then(people => {
            const m = person(people, id), knows = m.enrolled || {}, name = nameOf(m), put = (path, method, body) => app.save(() => app.api(method, path, body).then(d => app.keep(d)));
            return p.cards('people', name, back, [
                { icon: 'face', label: 'Face and voice', value: knows.face && knows.voice ? 'Knows both' : knows.face ? 'Knows the face' : knows.voice ? 'Knows the voice' : 'Not yet', tap: go('learn', id) },
                { icon: 'cake', label: 'Birthday', value: m.birthday ? MONTHS[Number(m.birthday.slice(5, 7)) - 1] + ' ' + Number(m.birthday.slice(8)) : 'Not set', tap: go('birthday', id) },
                m.canEdit && { icon: 'badge', label: 'Name', value: [m.firstName, m.lastName].filter(x => x).join(' '), tap: () => app.type({ prompt: 'Their name', text: [m.firstName, m.lastName].filter(x => x).join(' '), min: 1 }, t => { if (t) { put('people', 'PUT', Object.assign({ id: id }, split(t))); } }) },
                { icon: 'image', label: 'Photo', value: m.hasPhoto ? 'Set' : 'Add one', tap: go('photo', id) }, { icon: 'article', label: 'Report', value: 'Weather, news', tap: go('reports', id) },
                m.canSetOwner && { icon: 'key', label: 'Make owner', value: 'In charge of Jibo', tap: confirm({ section: 'people', side: { person: m }, title: 'Make ' + name + ' the owner?', text: 'There is one owner. The owner\u2019s home also sets Jibo\u2019s town and weather.', yes: 'Make owner', run: () => app.api('POST', 'people/owner', { id: id }).then(d => app.keep(d)) }) },
                m.canRemove && { icon: 'close', label: 'Remove', value: 'From his Loop', tap: confirm({ section: 'jibo', side: { person: m }, title: 'Remove ' + name + '?', text: 'Jibo forgets their face, voice, photo and birthday.', yes: 'Remove', no: 'Keep', run: () => app.api('DELETE', 'people?id=' + encodeURIComponent(id)).then(d => app.keep(d)), then: () => app.back(2) }) }]);
        }),
        // Taking one and clearing it each need a second screen: a double tap on Photo must not clear it.
        photo: id => app.people().then(people => {
            const m = person(people, id), name = nameOf(m);
            return p.cards('people', name + '\u2019s photo', back, [
                { icon: 'videocam', label: 'Take one', value: 'With Jibo\u2019s camera', tap: () => { if (jibo.privacyController && jibo.privacyController.enabled) { app.ui.toast('Privacy Mode is on, so Jibo can\u2019t use his camera.'); } else { app.go('camera', id); } } },
                { icon: 'smartphone', label: 'From a phone', value: 'Pick a picture', tap: go('photo-link', id) },
                m.hasPhoto && { person: m, label: 'Clear', value: 'Back to a letter', tap: confirm({ section: 'jibo', side: { person: m }, title: 'Clear ' + name + '\u2019s photo?', text: '', yes: 'Clear', no: 'Keep', run: () => app.api('DELETE', 'people/photo?id=' + encodeURIComponent(id)).then(d => app.keep(d)), then: () => app.back(2) }) }]);
        }),
        'photo-link': id => app.people().then(people => p.link('people', app.link('people'), back, nameOf(person(people, id)) + '\u2019s photo', 'Scan this to pick a photo on your phone.')),
        camera: id => app.people().then(people => {
            const name = nameOf(person(people, id)), nodes = p.head(name + '\u2019s photo', back); let left = 0;
            const words = { x: 60, y: 610, w: 760, h: 80, paint: ctx => ui.text(ctx, 'Put your face in the middle.', 0, 10, { size: 46, width: 760, bold: false }) };
            const shoot = { x: 880, y: 260, w: 340, h: 200, tap: () => { if (!left) { left = 3; count(); } }, paint: (ctx, w, h) => { ui.fill(ctx, w, h, 48, '#FFFFFF'); ui.text(ctx, left || 'Take photo', w / 2, left ? 36 : 68, { size: left ? 120 : 56, width: w - 40, center: true, color: p.COLORS.people[1] }); } };
            // Three seconds to step back from the screen.
            const screen = { color: p.COLORS.people[1], nodes: nodes.concat(words, shoot), back: back, finder: { x: 60, y: 160, width: 760, height: 428, camera: 1 } };
            const count = () => { shoot.repaint(); setTimeout(() => {
                if (app.closed || screen.gone) { return; } if (--left) { count(); return; }
                app.snap().then(shot => { if (!app.closed && !screen.gone) { app.swap('shot', { id: id, shot: shot }); } }, err => { if (!app.closed && !screen.gone) { shoot.repaint(); app.ui.toast(err.message); } });
            }, 1000); };
            return screen;
        }),
        shot: a => app.people().then(people => {
            const c = p.COLORS.people, picture = { x: 60, y: 160, w: 500, h: 500, paint: ctx => ui.picture(ctx, a.shot, 0, 0, 500, 500, 250) };
            const use = () => app.save(() => app.api('PUT', 'people/photo?id=' + encodeURIComponent(a.id), new Buffer(a.shot.toDataURL('image/jpeg', 0.9).split(',')[1], 'base64')).then(d => app.keep(d)), () => app.back(2));
            return { color: c[1], back: back, nodes: p.head(nameOf(person(people, a.id)) + '\u2019s photo', back).concat(picture, p.button('Use it', { x: 660, y: 270, w: 480, h: 120, tap: use }), p.button('Try again', { x: 660, y: 420, w: 480, h: 120, look: 'dark', tap: () => app.swap('camera', a.id) })) };
        }),
        learn: id => app.people().then(people => { const m = person(people, id); return p.ask('people', { icon: 'face' }, back, 'Teach him ' + nameOf(m) + '\u2019s face and voice?', nameOf(m) + ' looks at Jibo and says a few things. It takes a couple of minutes.', [
            { label: 'Start', tap: () => app.launch('@be/introductions', { nlu: { intent: 'enrollment', entities: { domain: 'introductions', loopMemberReferent: id, enrollmentType: 'all' } } }) }, { label: 'Later', dark: true, tap: back }]); }),
        birthday: id => app.people().then(people => {
            const m = person(people, id), now = new Date(), was = (m.birthday || '1990-01-01').split('-').map(Number), years = []; for (let y = 1900; y <= now.getFullYear(); y++) { years.push(String(y)); }
            const days = []; for (let d = 1; d <= 31; d++) { days.push(String(d)); } const cols = [{ values: MONTHS, at: was[1] - 1, w: 290 }, { values: days, at: was[2] - 1, w: 120 }, { values: years, at: was[0] - 1900, w: 190 }];
            const save = value => app.save(() => app.api('PUT', 'people', { id: id, birthday: value }).then(d => app.keep(d)), () => app.back()), two = n => ('0' + n).slice(-2);
            const wheels = p.wheels(cols, 584, 130, p.COLORS.people[0], () => { const most = new Date(1900 + cols[2].at, cols[0].at + 1, 0).getDate(); if (cols[1].at >= most) { wheels[1].set(most - 1); } });
            return p.split('people', { icon: 'cake', label: nameOf(m) + '\u2019s birthday' }, back, wheels.concat(p.buttons([{ label: 'Save', tap: () => save(1900 + cols[2].at + '-' + two(cols[0].at + 1) + '-' + two(cols[1].at + 1)) }].concat(m.birthday ? { label: 'Clear', dark: true, tap: () => save('') } : []), 584, 510, 640)));
        }),

        // ---- Reports ----
        reports: id => Promise.all([app.people(), soon(app.get('location'), 2500)]).then(r => {
            const list = others(r[0]); if (!list.length) { return p.ask('reports', { icon: 'group' }, back, 'Nobody here yet', 'Add someone under People first. Reports are for one person at a time.', []); }
            const m = (id && list.filter(x => x.id === id)[0]) || list[0], cal = m.calendar || {}, town = r[1] && r[1].location && r[1].location.city, topics = r[0].newsTopics, off = m.disabledNewsTopics || [], at = list.indexOf(m), after = list[(at + 1) % list.length];
            return p.cards('reports', nameOf(m) + '\u2019s report', back, [{ icon: 'wb-sunny', label: 'Weather', value: town || 'Set a town', tap: go('weather', m.id) },
                { icon: 'calendar-month', label: 'Calendar', value: !cal.configured ? 'Not set' : cal.isEnabled === false ? 'Off' : cal.lastError ? 'Not working' : 'On', tap: go('calendar', m.id) },
                { icon: 'directions-car', label: 'Commute', value: m.homeAddress && m.workAddress ? 'On' : m.homeAddress ? 'Home only' : 'Not set', tap: go('commute', m.id) },
                { icon: 'article', label: 'News', value: topics ? plural(topics.filter(t => off.indexOf(t) < 0).length, 'topic') : 'Not available', dim: !topics, tap: go('news', m.id) }],
                // The faces switch to the next person.
                { right: list.length > 1 ? { images: [m.photoUrl, after.photoUrl], tap: () => app.swap('reports', after.id), paint: (ctx, w, h, im) => { ctx.globalAlpha = 0.45; p.face(ctx, after, 154, 26, 96, im); ctx.globalAlpha = 1; p.face(ctx, m, 44, 26, 96, im); } } : null });
        }),
        news: id => app.people().then(people => {
            const m = person(people, id), off = m.disabledNewsTopics || (m.disabledNewsTopics = []), c = p.COLORS.reports;
            const nodes = p.head(nameOf(m) + '\u2019s news', back).concat((people.newsTopics || []).map((t, i) => { const n = { x: 52 + i % 3 * 400, y: 160 + Math.floor(i / 3) * 180, w: 376, h: 156, paint: (ctx, w, h) => {
                const on = off.indexOf(t) < 0; ctx.fillStyle = on ? '#FFFFFF' : c[0]; if (!on) { ctx.globalAlpha = 0.55; } art.rounded(ctx, 0, 0, w, h, 40); ctx.fill(); ctx.globalAlpha = on ? 1 : 0.8; ui.text(ctx, TOPICS[t] || t, w / 2, h / 2 - 30, { size: 50, width: w - 40, center: true, color: on ? c[1] : '#FFFFFF' }); ctx.globalAlpha = 1; },
            tap: () => { // shows at once; the list is saved when the taps stop
                const k = off.indexOf(t); if (k < 0) { off.push(t); } else { off.splice(k, 1); } n.repaint(); clearTimeout(app.newsTimer);
                app.newsTimer = setTimeout(() => app.api('PUT', 'people/news', { id: id, disabledTopics: off }).catch(err => { app.state.peopleAt = 0; if (!app.closed) { app.ui.toast(err.message); } }), 700);
            } }; return n; }));
            return { color: c[1], nodes: nodes, back: back };
        }),
        weather: id => Promise.all([app.get('units'), soon(app.get('location'), 4000), app.people()]).then(r => {
            const c = r[0].temperature === 'celsius', town = r[1] && r[1].location && r[1].location.city, set = v => () => app.save(() => app.api('POST', 'units', { temperature: v })), owner = others(r[2])[0];
            return p.cards('reports', town ? town + ' weather' : 'Weather', back, [{ big: '72\u00b0', label: 'Fahrenheit', on: !c, value: c ? '' : 'How he says it now', tap: set('fahrenheit') }, { big: '22\u00b0', label: 'Celsius', on: c, value: c ? 'How he says it now' : '', tap: set('celsius') },
                { icon: 'location-on', label: 'Town', value: town || 'Not set', tap: go('town', owner && owner.id) }]);
        }),
        town: id => p.ask('reports', { icon: 'location-on' }, back, 'Where does Jibo live?', 'He uses this for the weather, the time and the news. Type the owner\u2019s home address, or let him look it up from his Wi-Fi.', [
            { label: 'Look it up', tap: () => app.save(() => app.api('POST', 'location/detect').then(d => app.api('POST', 'location', { location: d.location })), () => { app.back(); }) }, { label: 'Type it', dark: true, dim: !id, tap: () => address(id, 'home', () => app.back()) }]),
        calendar: id => app.people().then(people => {
            const m = person(people, id), cal = m.calendar || {}, name = nameOf(m); if (!cal.configured) { return p.link('reports', app.link('reports/' + id), back, 'Finish on your phone', 'Calendar links are too long to type here. Scan this to add ' + name + '\u2019s.'); }
            return p.cards('reports', name + '\u2019s calendar', back, [{ icon: 'calendar-month', label: 'Calendar', value: cal.lastError || onOff(cal.isEnabled !== false), on: cal.isEnabled !== false && !cal.lastError, tap: () => app.save(() => app.api('PUT', 'people/calendar', { id: id, isEnabled: cal.isEnabled === false }).then(d => app.keep(d))) },
                { icon: 'smartphone', label: 'Change it', value: 'On your phone', tap: go('calendar-link', id) },
                { icon: 'delete', label: 'Remove', tap: confirm({ section: 'jibo', side: { icon: 'calendar-month' }, title: 'Remove ' + name + '\u2019s calendar?', text: 'Jibo stops reading it. The calendar itself stays as it is.', yes: 'Remove', no: 'Keep it', run: () => app.api('DELETE', 'people/calendar?id=' + encodeURIComponent(id)).then(d => app.keep(d)) }) }]);
        }),
        'calendar-link': id => p.link('reports', app.link('reports/' + id), back, 'Change it on your phone', 'Scan this to paste a new calendar link.'),
        commute: id => app.people().then(people => {
            const m = person(people, id), mode = MODES.filter(x => x[0] === (m.commuteMode || 'driving'))[0], next = MODES[(MODES.indexOf(mode) + 1) % 3];
            return p.cards('reports', nameOf(m) + '\u2019s commute', back, [{ icon: 'home', label: 'Home', value: m.homeAddress || 'Not set', tap: go('address', { id: id, what: 'home' }) }, { icon: 'work', label: 'Work or school', value: m.workAddress || 'Not set', tap: go('address', { id: id, what: 'work' }) },
                { icon: mode[2], label: mode[1], value: m.workAddress ? 'Tap to change' : 'Set work first', dim: !m.workAddress, tap: () => app.save(() => app.api('PUT', 'people/work', { id: id, address: m.workAddress, mode: next[0] }).then(d => app.keep(d))) }]);
        }),
        address: a => app.people().then(people => {
            const m = person(people, a.id), now = m[a.what + 'Address'], where = a.what === 'home' ? 'home' : 'work or school';
            return p.ask('reports', { icon: a.what }, back, now ? now : 'Where is ' + nameOf(m) + '\u2019s ' + where + '?', now ? nameOf(m) + '\u2019s ' + where + '.' : 'A street and a town, like 1 Main St, Boston.', [{ label: now ? 'Change' : 'Type it', tap: () => address(a.id, a.what, () => app.back(), now) }]
                .concat(now ? { label: 'Clear', dark: true, tap: () => app.save(() => app.api('DELETE', 'people/' + a.what + '?id=' + encodeURIComponent(a.id)).then(d => app.keep(d)), () => app.back()) } : { label: 'Use my phone', dark: true, tap: go('address-link', a.id) }));
        }),
        'address-link': id => p.link('reports', app.link('reports/' + id), back, 'Finish on your phone', 'Scan this to type the address there.'),

        // ---- Jibo ----
        jibo: () => Promise.all(['wake-time', 'menu', 'skill-offers', 'auto-update', 'bluetooth/chime', 'captions'].map(app.get, app)).then(r => {
            const fav = r[1].skills.filter(s => s.id === r[1].favorite)[0];
            return p.cards('jibo', 'Jibo', back, [{ icon: 'bedtime', label: 'Wakes up', value: clock(r[0].time), tap: go('wake') }, { icon: 'star', label: 'Favorite skill', value: fav ? fav.label : 'None', tap: go('favorite') },
                { icon: 'closed-caption', label: 'Captions', value: onOff(r[5].enabled), on: r[5].enabled, tap: flip('captions', !r[5].enabled) },
                { icon: 'notifications', label: 'Suggest skills', value: onOff(r[2].enabled), on: r[2].enabled, tap: flip('skill-offers', !r[2].enabled) }, { icon: 'update', label: 'Update skills', value: r[3].enabled ? 'By himself' : 'When you ask', on: r[3].enabled, tap: flip('auto-update', !r[3].enabled) },
                { icon: 'bluetooth', label: 'Bluetooth sound', value: CHIMES.filter(c => c[0] === r[4].sound)[0][1], tap: go('chime') }]);
        }),
        wake: () => app.get('wake-time').then(d => {
            const at = d.time.split(':').map(Number), hours = [], minutes = []; for (let h = 2; h <= 11; h++) { hours.push(String(h)); } for (let m = 0; m < 60; m += 5) { minutes.push(('0' + m).slice(-2)); }
            const now = ('0' + at[1]).slice(-2); if (minutes.indexOf(now) < 0) { minutes.push(now); minutes.sort(); }
            const cols = [{ values: hours, at: at[0] - 2, w: 190 }, { values: minutes, at: minutes.indexOf(now), w: 190 }], wheels = p.wheels(cols, 584, 130, p.COLORS.jibo[0], () => { if (cols[0].at === 9 && cols[1].at) { wheels[1].set(0); } }); // 11:00 is the latest
            return p.split('jibo', { icon: 'bedtime', label: 'Wakes up at' }, back, wheels.concat({ x: 1020, y: 250, w: 200, h: 100, paint: ctx => ui.text(ctx, 'AM', 0, 10, { size: 66, width: 190, bold: false }) },
                p.buttons([{ label: 'Save', tap: () => app.save(() => app.api('POST', 'wake-time', { time: ('0' + hours[cols[0].at]).slice(-2) + ':' + minutes[cols[1].at] }), () => app.back()) }], 584, 510, 640)));
        }),
        favorite: () => app.get('menu').then(d => { const pick = id => () => app.save(() => app.api('POST', 'menu/favorite', { id: id }), () => app.back()); return p.cards('jibo', 'Favorite skill', back, [{ icon: 'close', label: 'None', on: !d.favorite, tap: pick(null) }]
            .concat(d.skills.slice().sort((a, b) => a.label.localeCompare(b.label)).map(s => ({ image: s.iconUrl, label: s.label, on: s.id === d.favorite, tap: pick(s.id) })))); }),
        chime: () => app.get('bluetooth/chime').then(d => p.cards('jibo', 'Bluetooth sound', back, CHIMES.map(c => ({ icon: c[0] === 'off' ? 'volume-off' : 'volume-up', label: c[1], on: d.sound === c[0], value: c[0] === 'custom' && !d.hasCustom ? 'Add on your phone' : '',
            tap: c[0] === 'custom' && !d.hasCustom ? go('chime-link') : () => app.save(() => app.api('POST', 'bluetooth/chime', { sound: c[0] })) })))),
        'chime-link': () => p.link('jibo', app.link('group-jibo'), back, 'Pick a sound on your phone', 'Scan this, then choose Custom under Bluetooth.'),

        // ---- Music ----
        music: () => app.get('plex').then(d => {
            if (d.code) { app.go('plex-code'); return screens.musicOff(); }
            return d.linked || d.server ? p.cards('music', 'Music', back, [{ icon: 'music-note', label: 'Plex', value: 'Connected', on: true }, { icon: 'queue-music', label: 'Library', value: d.library ? d.library.title : 'Pick one', tap: go('libraries') },
                { icon: 'logout', label: 'Disconnect', tap: confirm({ section: 'jibo', side: { icon: 'music-note' }, title: 'Disconnect Plex?', text: 'Jibo stops playing your own music. Nothing on Plex changes.', yes: 'Disconnect', run: () => app.api('DELETE', 'plex') }) }]) : screens.musicOff();
        }),
        musicOff: () => p.ask('music', { icon: 'music-note' }, back, 'Play your own music', 'Connect Plex, and Jibo plays from your library.', [{ label: 'Connect Plex', tap: () => app.save(() => app.api('POST', 'plex/link'), () => app.go('plex-code')) }]),
        'plex-code': () => app.get('plex').then(d => {
            if (!d.code) { setTimeout(() => { if (d.linked) { app.swap('libraries'); } else { app.back(); } }, 0); return screens.musicOff(); } let next = Date.now() + 3000;
            const c = p.COLORS.music, screen = { color: c[1], back: back, nodes: [p.back(back), { x: 170, y: 34, w: 940, h: 110, paint: (ctx, w) => ui.text(ctx, 'plex.tv/link', w / 2, 4, { size: 88, width: w, center: true }) },
                { x: 140, y: 170, w: 1000, h: 310, paint: (ctx, w, h) => { ui.fill(ctx, w, h, 48, c[0], p.shade(c)); ui.text(ctx, d.code.split('').join(' '), w / 2, 22, { size: 236, width: w - 60, center: true }); } },
                { x: 90, y: 516, w: 1100, h: 180, paint: (ctx, w) => ui.text(ctx, 'Go to plex.tv/link on your phone or computer and enter the code above. That pairs Jibo with your Plex library, so he can play your music.', w / 2, 0, { size: 44, width: w, center: true, bold: false, lines: 3, leading: 1.2 }) }] };
            screen.tick = () => { if (Date.now() > next) { next = Date.now() + 3000; app.get('plex').then(n => { if (!n.code && app.ui.screen === screen) { app.refresh(); } }, () => {}); } }; return screen;
        }),
        libraries: () => app.get('plex/libraries').then(d => d.items.length ? p.cards('music', 'Music library', back, d.items.map(i => ({ icon: 'queue-music', label: i.title, value: i.serverName || i.server, tap: () => app.save(() => app.api('POST', 'plex/library', { server: i.server, key: i.key }), () => app.back()) })))
            : p.ask('music', { icon: 'queue-music' }, back, 'No music found', 'None of your Plex servers has a music library Jibo can see.', [])),

        // ---- Chat ----
        chat: () => Promise.all([app.get('agent/settings'), app.get('agent/memory')]).then(r => {
            const a = r[0], n = r[1].entries.length, set = body => app.save(() => app.api('POST', 'agent/settings', body));
            return p.cards('chat', 'Chat', back, [{ icon: 'smart-toy', label: 'AI', value: a.ready ? AIS[a.provider] : 'Not set up', tap: go('ai') }, { icon: 'memory', label: 'Memory', on: a.memory, value: onOff(a.memory), dim: !a.ready, tap: () => set({ memory: !a.memory }) },
                { icon: 'badge', label: 'Nickname', value: a.nickname || 'None', dim: !a.ready, tap: () => app.type({ prompt: 'What else is he called?', text: a.nickname, max: 30 }, t => set({ nickname: t })) }, { icon: 'article', label: 'Remembers', value: n ? plural(n, 'thing') : 'Nothing yet', dim: !n, tap: go('memory') }]);
        }),
        ai: () => app.get('agent/settings').then(a => p.cards('chat', 'Who he chats with', back, [{ icon: 'smart-toy', label: 'Free', value: 'From 5x1, no account needed', on: a.provider === 'free', w: 576, tap: () => app.save(() => app.api('POST', 'agent/settings', { provider: 'free' })) },
            { icon: 'key', label: a.provider === 'free' || !a.ready ? 'Your own AI' : AIS[a.provider], value: 'Set up on your phone', on: a.provider !== 'free' && a.ready, w: 576, tap: go('ai-link') }])),
        'ai-link': () => p.link('chat', app.link('group-chat'), back, 'Use your own AI', 'Keys are too long to type here. Scan this to set it up on your phone.'),
        memory: () => app.get('agent/memory').then(d => !d.entries.length ? p.ask('chat', { icon: 'memory' }, back, 'Nothing yet', 'Things Jibo remembers from your chats show up here.', []) : p.cards('chat', 'He remembers', back, d.entries.slice().reverse().map(e => ({ text: e.text, bin: true, tap: confirm({ section: 'chat', side: { icon: 'memory' }, title: 'Forget this?', text: e.text.length > 130 ? e.text.slice(0, 130) + '\u2026' : e.text, yes: 'Forget it', no: 'Keep it', run: () => app.api('DELETE', 'agent/memory?id=' + e.id) }) }))
            .concat(d.entries.length > 1 ? { icon: 'delete', label: 'Forget everything', tap: confirm({ section: 'jibo', side: { icon: 'memory' }, title: 'Forget everything?', text: 'All ' + d.entries.length + ' things Jibo remembers from chats.', yes: 'Forget all', no: 'Keep them', run: () => app.api('DELETE', 'agent/memory/all'), then: () => app.back(2) }) } : []))),

        // ---- Connections ----
        connect: () => Promise.all(['jibosync/status', 'tailscale', 'camera-stream/settings'].map(app.get, app)).then(r => {
            const others = ((r[0].last && r[0].last.robots) || []).filter(x => x.status !== 'not in cluster').length, t = r[1];
            return p.cards('connect', 'Connections', back, [{ icon: 'sync', label: 'JiboSync', value: r[0].inCluster ? plural(others + 1, 'robot') : 'Not set up', tap: go('sync') },
                { icon: 'public', label: 'From anywhere', value: !t.enabled ? 'Off' : t.ip ? 'On' : t.authUrl ? 'Sign in' : t.error || 'Starting', on: !!t.ip, tap: go('anywhere') },
                { icon: 'videocam', label: 'Camera', value: r[2].enabled ? 'Home Assistant' : 'Off', on: r[2].enabled, tap: r[2].enabled ? flip('camera-stream/settings', false) : confirm({ section: 'connect', side: { icon: 'videocam' }, title: 'Turn on camera streaming?', text: 'Home Assistant will be able to see through Jibo\u2019s camera.', yes: 'Turn on', run: () => app.api('POST', 'camera-stream/settings', { enabled: true }) }) }]);
        }),
        sync: () => app.get('jibosync/status').then(d => {
            const list = (d.last && d.last.robots) || [], act = (path, id) => () => app.save(() => app.api('POST', 'jibosync/' + path, id ? { robotId: id } : {})); let next = Date.now() + 2000;
            const short = id => String(id).split('-').slice(0, 2).join(' ');
            const screen = p.cards('connect', 'JiboSync', back, [{ icon: 'sync', label: d.syncing ? 'Working\u2026' : d.inCluster ? 'Sync now' : 'Find robots', value: d.inCluster ? 'People and reports' : 'On this Wi-Fi', dim: d.syncing, tap: act('sync') }].concat(list.map(x => x.status === 'not in cluster' ? { icon: 'jibo', label: short(x.robotId), value: 'Tap to add', tap: act('add', x.robotId) }
                : { icon: 'jibo', label: short(x.robotId), on: x.status === 'synced', value: x.status === 'synced' ? 'Synced' : x.status === 'different version' ? 'Different version' : 'Can\u2019t reach', tap: confirm({ section: 'jibo', side: { icon: 'sync' }, title: 'Remove ' + short(x.robotId) + '?', text: 'It stops sharing people and reports with this Jibo. Nothing is deleted.', yes: 'Remove', no: 'Keep', run: () => app.api('POST', 'jibosync/remove', { robotId: x.robotId }) }) }),
                d.inCluster ? { icon: 'logout', label: 'Leave', value: 'Stop syncing', tap: confirm({ section: 'jibo', side: { icon: 'sync' }, title: 'Leave JiboSync?', text: 'This Jibo keeps its people but stops sharing them.', yes: 'Leave', no: 'Stay', run: () => app.api('POST', 'jibosync/leave') }) } : []));
            if (d.syncing) { screen.tick = () => { if (Date.now() > next) { next = Infinity; app.refresh(); } }; } return screen;
        }),
        anywhere: () => app.get('tailscale').then(t => {
            const off = { label: 'Turn off', dark: true, tap: flip('tailscale', false) }; let next = Date.now() + 3000, screen;
            if (!t.enabled) { return p.ask('connect', { icon: 'public' }, back, 'Reach Jibo from anywhere?', 'This uses Tailscale, a free private network. Only your own devices can get in.', [{ label: 'Turn on', tap: flip('tailscale', true) }, { label: 'Cancel', dark: true, tap: back }]); }
            if (t.ip) { return p.ask('connect', { icon: 'public' }, back, 'You can reach him', 'On a device signed in to Tailscale, go to ' + t.url.replace('http://', '') + '.', [off, { label: 'Sign out', dark: true, tap: () => app.save(() => app.api('POST', 'tailscale/sign-out')) }]); }
            if (t.authUrl) { screen = p.link('connect', t.authUrl, back, 'Sign in to Tailscale', 'Scan this and sign in. This page moves on by itself.', [off]); } else { screen = p.ask('connect', { icon: 'public' }, back, t.error ? 'That didn\u2019t work' : 'Getting ready\u2026', t.error || 'The first time takes a minute or two.', [off]); }
            screen.tick = () => { if (Date.now() > next) { next = Date.now() + 3000; app.get('tailscale').then(n => { if (app.ui.screen === screen && (n.ip !== t.ip || n.authUrl !== t.authUrl || n.error !== t.error)) { app.refresh(); } }, () => {}); } }; return screen;
        }),

        // ---- 5x1 or Local ----

        // ---- Privacy ----
        privacy: () => app.get('advanced-security').then(d => {
            const on = password.enabled(), pin = password.isPin();
            return p.cards('privacy', 'Privacy', back, [{ icon: 'lock', label: on && !pin ? 'Password' : 'PIN', on: on, value: on ? 'On' : 'Off', tap: go('pin') }, { icon: 'shield', label: 'Block outside', on: d.enabled, value: d.enabled ? 'Only BEacon' : 'Off', tap: d.enabled ? flip('advanced-security', false) : go('shield') },
                { icon: 'smartphone', label: 'Sign out', value: on ? 'All phones' : 'Needs a PIN', dim: !on, tap: confirm({ section: 'privacy', side: { icon: 'smartphone' }, title: 'Sign out all phones?', text: 'Every phone and computer needs the ' + (pin ? 'PIN' : 'password') + ' again.', yes: 'Sign out', run: () => Promise.resolve(password.signOutAll()) }) }]);
        }),
        shield: () => screens.confirm({ section: 'privacy', side: { icon: 'shield' }, title: 'Block outside access?', text: 'Other devices can only reach BEacon and AirPlay. Developer tools stop working.', yes: 'Block', run: () => app.api('POST', 'advanced-security', { enabled: true }) }),
        pin: () => { const on = password.enabled(); return p.ask('privacy', { icon: 'lock' }, back, on ? 'BEacon is locked' : 'Lock BEacon with a PIN?', on ? 'Jibo and your phone both ask before anyone changes these settings.' : 'Jibo and your phone will both ask for six numbers before anyone changes these settings.',
            [{ label: on ? 'New PIN' : 'Pick a PIN', tap: () => app.swap('newPin') }, on ? { label: 'Turn off', dark: true, tap: () => app.save(() => { password.clear(); }, () => app.back()) } : { label: 'Not now', dark: true, tap: back }]); }
    };
    function split(name) { const words = name.split(/\s+/); return { firstName: words[0], lastName: words.slice(1).join(' ') }; }
    function address(id, what, then, now) { app.type({ prompt: what === 'home' ? 'Home address' : 'Work or school address', text: now || '', placeholder: '1 Main St, Boston', min: 3, max: 200 }, t => { if (t) { app.save(() => app.api('PUT', 'people/' + what, { id: id, address: t }).then(d => app.keep(d)), then); } }); }
    return screens;
};
