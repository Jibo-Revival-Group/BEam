'use strict';
// BEefy's language engine on the robot: the same rules in the same order, and the same lines, for any text. engine.js and
// the data are generated from BEefy (tools/offline-mode/port-nlu); runtime.js is what .NET gives BEefy; this file loads the
// data and stands in for the server around the engine: one session, the lookups (web.js does those) and the random picks.
const fs = require('fs'), path = require('path'), $B = require('./runtime'), grammar = require('./grammar'), $lazy = $B.kit.$lazy;
const file = name => path.join(__dirname, name);
const text = name => fs.readFileSync(file(name), 'utf8');
const MIMS = 'packages/skills/resources/mims/';
let data = null, service = null, session = null, wanted = null, requests = null, find = null, settings = null;

const last = {};   // per list, the line said last
/** One of the items by weight, but never the same twice in a row. */
function pick(items, weight) {
    const name = x => typeof x === 'string' ? x : JSON.stringify(x), key = items.length + name(items[0]);
    const others = items.length > 1 ? items.filter(x => name(x) !== last[key]) : items, from = others.length ? others : items;
    let left = Math.random() * from.reduce((sum, x) => sum + weight(x), 0);
    const one = from.filter(x => (left -= weight(x)) < 0)[0] || from[0];
    last[key] = name(one);
    return one;
}
const randomizer = {
    Choose: items => module.exports.choose(items, () => 1),
    ChooseWeighted: (items, weight) => module.exports.choose(items, x => { const w = weight(x); return w > 0 ? w : 1; }),
    NextUnitInterval: () => Math.random()
};
// A dictionary whose values are read when they are asked for.
class Shelf extends $B.Dictionary {
    constructor(names, read, ignoreCase) { super(ignoreCase); names.forEach(n => { const e = { Key: n }; $lazy(e, 'Value', () => read(n)); this.map.set(this.norm(n), e); }); }
}
let mims = null;
/** A line of mims.txt. */
function line(at) {
    const buffer = Buffer.alloc(at[1]);
    if (mims === null) { mims = fs.openSync(file('mims.txt'), 'r'); }
    fs.readSync(mims, buffer, 0, at[1], at[0]);
    return JSON.parse(buffer.toString());
}
$B.mims = () => $B.Lazy_new(() => {
    const names = {};
    Object.keys(data.mims).filter(p => /^chitchat/.test(p)).forEach(p => { names[$B.Path_GetFileNameWithoutExtension(p)] = p; });
    return new Shelf(Object.keys(names), n => new $B.JsonElement(line(data.mims[names[n]])));
});
// BEefy's lines by their words alone -> [MIM, prompt id, ESML].
$B.linesByWords = () => $B.Lazy_new(() => ({ find: words => {
    const at = data.lines.indexOf('\n' + words + '\t');
    if (at < 0) { return undefined; }
    const entry = data.lines.slice(at + 1, data.lines.indexOf('\n', at + 1)).split('\t');
    const prompt = $B.Lazy_Value(require('./engine').$NativeScriptedReplies.Mims).find(entry[1]).v.prompts[entry[2]];
    return [entry[1], prompt.prompt_id || null, prompt.prompt];
} }));
$B.resources = () => ({
    Files: new Shelf(Object.keys(data.manifests).concat(Object.keys(data.lists), Object.keys(data.mims).map(n => MIMS + n)),
        p => data.manifests[p] ? JSON.stringify(data.manifests[p]) : data.lists[p] || JSON.stringify(line(data.mims[p.slice(MIMS.length)])))
});
// EquivalentWordLexicon's reading of the sound-alikes: without apostrophes, and a word's first line counts.
$B.wordClasses = () => {
    const lines = grammar.alike().replace(/'/g, ''), known = new Map();
    return { find: word => {
        if (!known.has(word)) {
            const at = [' ' + word + '\n', ' ' + word + ' ', '\n' + word + ' ', '\n' + word + '\n'].map(x => lines.indexOf(x)).filter(i => i >= 0).sort((x, y) => x - y)[0];
            const start = at === undefined ? 0 : lines[at] === '\n' ? at + 1 : lines.lastIndexOf('\n', at) + 1;
            known.set(word, at === undefined ? undefined : /^[^ \n]*/.exec(lines.slice(start, start + 60))[0]);
        }
        return known.get(word);
    } };
};
$B.loadGrammar = self => { self._grammars = grammar.grammars(); return self; };
$B.matchGrammar = grammar.match;
// A lookup BEefy would make: it is noted, and finds what answer()'s caller already looked up, or nothing.
const provider = kind => new Proxy({}, { get: () => request => { wanted = wanted || kind; requests.push(request); return find ? find(request) : null; } });
// BEacon's report settings (home address, news topics) come with the robot's CONTEXT.
const store = { UseLocalFirstSettings: (scope, s) => { settings = s; }, GetCommuteAddresses: () => settings ? settings.CommuteAddresses : [], GetNewsTopics: () => settings ? settings.NewsTopics : [] };
// What people told BEefy about themselves (pizza, favourites) stays there.
const memory = { GetAffinities: () => new $B.Dictionary(), GetAffinity: () => null, GetPreference: () => null };

function load() {
    if (service) { return; }
    data = data || JSON.parse(text('data.json'));
    const e = require('./engine');
    grammar.action = e.$NativeSemanticAction.Apply;
    const catalog = data.catalog, imported = catalog.MimReplies;
    const reply = r => { r.Condition = r.Condition || ''; r.Reply = r.Reply || ''; r.Weight = r.Weight === undefined ? 1 : r.Weight; return r; };
    Object.keys(catalog).forEach(k => { if (Array.isArray(catalog[k]) && typeof catalog[k][0] === 'object') { catalog[k].forEach(reply); } });
    catalog.MimReplies = new Shelf(Object.keys(imported), k => line(imported[k]).map(reply), true);
    const interaction = new e.$JiboInteractionService().ctor0(new e.$JiboExperienceContentCache().ctor0({ GetCatalogAsync: () => catalog }), randomizer, memory,
        provider('weather'), provider('calendar'), provider('commute'), provider('news'), provider('fact'), provider('definition'), null,
        new e.$HolidayCountdownCatalogLoader().ctor0().LoadFromJson(JSON.stringify(data.holidays)), new e.$MeasurementConversionCatalogLoader().ctor0().LoadFromJson(JSON.stringify(data.units)),
        { IsConfigured: true, lookup: provider('question').lookup }, null, null, null, null, null, null,
        null, null, null, null, null, null, provider('sports'), store, provider('image'), null, null, null);
    service = new e.$WebSocketTurnFinalizationService().ctor0(new e.$DemoConversationBroker().ctor0(interaction), null, null, null, null, null, null, null, null, null, null, null);
    session = () => { const s = new e.$CloudSession().ctor0(); s.DeviceId = 'jibo'; s.TurnState.ListenHotphrase = s.TurnState.SawListen = s.TurnState.SawContext = true; s.TurnState.ListenRules = ['launch', 'globals/global_commands_launch']; return s; };
}

// Zane's one exception to "as BEefy does it": how long until a holiday or a birthday is the clock skill's, however it is asked.
const DATE = /^whenIs(?:Holiday|Birthday)$/;
const UNTIL = /\b(?:how (?:many|much|long)\b.* (?:until|till|til|before)|(?:days|sleeps|weeks|time) (?:until|till|til|before|to)|count ?down (?:until|till|til|to)) (.+)$/;
/** A text after "Hey Jibo" -> { listen, action, wanted }: BEefy's LISTEN and SKILL_ACTION data, the lookup it needs, if any, and
    BEefy's requests for it. context: the robot's CONTEXT data; look: request -> what was found, when asked again with that. */
function answer(heard, context, look) {
    const own = ask(heard, context, look), target = UNTIL.exec(heard), clock = target && !DATE.test(own.listen.nlu.intent) && ask('when is ' + target[1], context);
    if (!clock || !DATE.test(clock.listen.nlu.intent)) { return own; }
    clock.listen.asr.text = heard;
    return clock;
}
/** BEefy's answer to words it can't place: no match, so @be/idle shows them and looks confused; spoken: "I don't understand." instead. */
function notUnderstood(heard, spoken) {
    const r = ask('purple monkey dishwasher', null, null, spoken);
    return JSON.parse(JSON.stringify(r).split('purple monkey dishwasher').join(JSON.stringify(heard).slice(1, -1)));
}
/** What someone says while a skill of Jibo's listens, by that skill's own rules -> the LISTEN data BEefy sends the skill. */
function followUp(heard, rules, context) { return ask(heard, context, null, false, rules.concat('globals/global_commands_launch')).listen; }
function ask(heard, context, look, spoken, skillRules) {
    load();
    wanted = settings = null; requests = []; find = look;
    const s = session(), e = require('./engine'), id = 'tid-local';
    s.TurnState.TransId = id; s.TurnState.ContextPayload = JSON.stringify(context || {});
    if (spoken) { s.TurnState.ListenRules = ['globals/global_commands_launch']; }   // BEefy speaks it when the listen was no launch
    if (skillRules) { s.TurnState.ListenHotphrase = false; s.TurnState.ListenRules = skillRules; }
    const envelope = Object.assign(new e.$WebSocketMessageEnvelope().ctor0(), { Text: JSON.stringify({ type: 'CLIENT_ASR', transID: id, data: { text: heard } }) });
    const out = { listen: null, action: null };
    service.FinalizeTurnAsync(s, envelope, 'CLIENT_ASR', false, null, false).forEach(r => {
        const m = JSON.parse(r.Text);
        if (m.type === 'LISTEN') { out.listen = m.data; } else if (/^SKILL_/.test(m.type)) { out.action = m.data; }
    });
    // BEefy leaves these ("do i") waiting for more words until its watchdog ends the turn.
    if (!out.listen) { out.listen = { asr: { annotation: 'SOS_TIMEOUT', confidence: 0.95, final: true, text: '' }, nlu: { confidence: 0.95, intent: '', rules: s.TurnState.ListenRules, entities: {} } }; }
    // Only Nimbus waits for something to say; a robot skill that is launched speaks for itself.
    if (!out.listen.match || out.listen.match.onRobot !== false) { out.action = null; }
    out.wanted = wanted; out.requests = requests;
    return out;
}
/** Gets ready in the background, in steps: all at once would hold Jibo's renderer up for seconds. The last ones run the code hot. */
function warm() {
    const steps = [() => { data = data || JSON.parse(text('data.json')); }, grammar.grammars, grammar.warm, () => { require('./engine'); }, load, () => require('./engine').$NativeCommandRegistry.Instance]
        .concat(['hello', 'what time is it', 'i like pizza', 'tell me a joke', 'how old are you', 'set a timer for five minutes', 'who was the first president'].map(t => () => { ask(t); }));
    const next = () => { if (steps.length && !closed) { steps[0](); steps.shift(); setTimeout(next, 10); } };
    next();
}
let closed = false;
/** Before the module is dropped from memory: a warm() still going would load the engine again. */
function close() { closed = true; if (mims !== null) { fs.closeSync(mims); mims = null; } }
module.exports = { close: close, answer: answer, followUp: followUp, notUnderstood: notUnderstood, warm: warm, choose: pick };
