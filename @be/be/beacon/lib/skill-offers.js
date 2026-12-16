'use strict';
// Skill offers: a custom skill's manifest lists "proactive" lines ("Hey! Want to play your daily Wordle?") that Jibo may
// ask right after he greets someone he sees; yes opens the skill. @be/surprises-custom asks them as an Element of
// Surprise, so stock offers win, and Do Not Disturb and the surprise rules (not while people talk, not after a "Hey Jibo"
// request) apply first. This file holds the manifest check, the owner's switches and the choice.
const fs = require('fs'), path = require('path'), paths = require('./paths'), settings = require('./skill-settings');

const SETTING = 'jibo-proactive';     // per-skill switch, added to the skill's Settings popup in BEacon
const GAP_MS = 4 * 60 * 60 * 1000;    // at most one skill offer per person every 4 hours
const PLAIN = /^[A-Za-z0-9 .,!?'\u2019-]+$/;   // spoken as text: no markup, no ${} template data

function fail(message) { const error = new Error(message); error.status = 400; return error; }

// manifest.json "proactive" -> a clean list, or a thrown message for the installer.
function schema(list) {
    if (!Array.isArray(list) || list.length < 1 || list.length > 3) throw fail('proactive must list 1 to 3 offers');
    return list.map((p, n) => {
        const which = 'proactive offer ' + (n + 1) + ': ';
        const say = p && typeof p.say === 'string' ? p.say.trim() : '';
        if (!say || say.length > 100 || !PLAIN.test(say)) throw fail(which + 'say must be up to 100 characters of words and . , ! ? \' -');
        const out = { say: say };
        if (p.hours !== undefined) {
            if (!Array.isArray(p.hours) || p.hours.length !== 2 || !p.hours.every(h => Number.isInteger(h) && h >= 0 && h <= 24) || p.hours[0] === p.hours[1]) {
                throw fail(which + 'hours must be [from, to], whole hours 0 to 24');
            }
            out.hours = p.hours.slice();
        }
        if (p.person !== undefined) {
            if (typeof p.person !== 'string' || !p.person.trim() || p.person.length > 40) throw fail(which + 'person must be a first name');
            out.person = p.person.trim();
        }
        if (p.entities !== undefined) {
            const keys = p.entities && typeof p.entities === 'object' && !Array.isArray(p.entities) ? Object.keys(p.entities) : null;
            if (!keys || keys.length > 10 || keys.some(k => k.length > 40 || typeof p.entities[k] !== 'string' || p.entities[k].length > 100)) {
                throw fail(which + 'entities must be up to 10 short text values');
            }
            out.entities = Object.assign({}, p.entities);
        }
        return out;
    });
}
// The on/off switch every offering skill gets in its BEacon Settings popup.
function withSwitch(list) {
    if ((list || []).some(s => s.id === SETTING)) throw fail('setting id ' + SETTING + ' is reserved');
    return (list || []).concat({ id: SETTING, type: 'boolean', label: 'Jibo may suggest this skill',
        description: 'After Jibo greets someone, he may ask if they want to open it.', default: true });
}

// Owner's global switch (BEacon Etc). Unset = on.
function file() { return path.join(paths.dataDir(), 'skill-offers.json'); }
function enabled() {
    try { return JSON.parse(fs.readFileSync(file(), 'utf8')).enabled !== false; } catch (error) { return true; }
}
function setEnabled(value) {
    if (typeof value !== 'boolean') throw fail('enabled must be true or false');
    paths.ensureDir(paths.dataDir());
    fs.writeFileSync(file() + '.tmp', JSON.stringify({ enabled: value }) + '\n');
    fs.renameSync(file() + '.tmp', file());
    return { enabled: value };
}

// A skill can hush its own offers, e.g. once today's game is played: /opt/jibo/Knowledge/<skill>/proactive.json
// {"quietUntil": <ms since 1970>}. Its own Knowledge folder needs no permission.
function quietUntil(item) {
    try { return Number(JSON.parse(fs.readFileSync(path.join(settings.folder(item), 'proactive.json'), 'utf8')).quietUntil) || 0; } catch (error) { return 0; }
}
const inside = (hours, h) => hours[0] < hours[1] ? h >= hours[0] && h < hours[1] : h >= hours[0] || h < hours[1];

// The offer to ask now, or null. skills: custom-skills inventory; state: {offered:{key:ms}, person:{who:ms}} kept by
// the caller; ctx: {lastSkill, personId, personName, now: Date}.
function choose(skills, state, ctx) {
    if (ctx.lastSkill !== '@be/greetings' || !enabled()) return null;   // only right after he greets someone he sees
    const who = ctx.personId || 'someone', now = ctx.now.getTime(), today = ctx.now.toDateString();
    if (now - ((state.person || {})[who] || 0) < GAP_MS) return null;
    const found = [];
    skills.forEach(item => {
        if (!item.manifest || !item.manifest.proactive || (item.compatibility && item.compatibility.status === 'incompatible')) return;
        if (settings.values(item)[SETTING] === false || quietUntil(item) > now) return;
        item.manifest.proactive.forEach((offer, n) => {
            const key = item.packageName + '#' + n + '@' + who, last = (state.offered || {})[key] || 0;
            if (new Date(last).toDateString() === today) return;   // each line at most once a day per person
            if (offer.person && offer.person.toLowerCase() !== String(ctx.personName || '').toLowerCase()) return;
            if (offer.hours && !inside(offer.hours, ctx.now.getHours())) return;
            found.push({ skill: item.packageName, offer: offer, key: key, who: who, last: last });
        });
    });
    found.sort((a, b) => a.last - b.last);   // longest-unasked first, so skills take turns
    return found[0] || null;
}
function mark(state, pick, now) {
    state.offered = state.offered || {}; state.person = state.person || {};
    state.offered[pick.key] = state.person[pick.who] = now;
}

module.exports = { SETTING: SETTING, GAP_MS: GAP_MS, schema: schema, withSwitch: withSwitch, enabled: enabled, setEnabled: setEnabled, choose: choose, mark: mark };
