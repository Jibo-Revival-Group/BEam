'use strict';
// Local mode: what Jibo does with a matched command, in exactly the shape the 5x1 cloud sends it (the LISTEN data:
// asr/nlu/match, plus the SKILL_ACTION for spoken replies), so the skills that act on it can't tell the difference.
// The understanding and the lines are BEefy's own (nlu/); commands.json says which sentence stands for what was heard. Things
// that need a lookup come back with `live` instead of an action: index.js asks web.js, or says why Jibo can't.
const nlu = require('./nlu');
const CANT = {
    weather: 'get the weather', news: 'get the news', sports: 'get sports scores', calendar: 'check your calendar',
    commute: 'check your commute', personal_report: 'get your personal report', radio: 'play the radio',
    radio_genre: 'play the radio', updates: 'check for updates', music_stream: 'play music', knowledge: 'look that up'
};
const LAN = 'control your smart home';   // Home Assistant commands are understood by the cloud, which then tells Jibo what to send
const WEB = { weather: 'weather', news: 'news', sports: 'sports', knowledge: 'question', fun_fact: 'fact' };   // command -> web.js
const OFFLINE = ['I\u2019m offline, so I can\u2019t {x}.', 'I\u2019m not connected to the internet, so I can\u2019t {x}.',
    'Sorry, I can\u2019t {x} without the internet.', 'I can\u2019t {x} right now, because I don\u2019t have an internet connection.'];
const LOCAL = ['I\u2019m in local mode, so I can\u2019t {x}.', 'I can\u2019t {x} while I\u2019m in local mode.',
    'Sorry, I can\u2019t {x} in local mode.', 'That one needs the five ex one servers. I\u2019m in local mode, so I can\u2019t {x}.'];
// Answers to a yes/no question (also the yes/no Vosk grammar).
const YES_NO = {
    yes: 'yes', yeah: 'yes', yep: 'yes', sure: 'yes', okay: 'yes', 'of course': 'yes', 'yes please': 'yes', absolutely: 'yes',
    no: 'no', nope: 'no', 'no thanks': 'no', 'not now': 'no', 'no thank you': 'no'
};
const SPEECH_RULES = ['launch', 'globals/global_commands_launch'];
const last = {};   // the last line said per list
// One of the lines at random, but never the same one twice in a row.
function pick(key, lines) {
    const others = lines.filter(l => l !== last[key]), line = others[Math.floor(Math.random() * others.length)];
    return last[key] = line;
}

function asr(text) { return { confidence: 0.95, final: true, text: text }; }

function escape(text) { return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
// The SKILL_ACTION for Nimbus: one spoken part, or a sequence of them. A part: { text, view }.
function action(parts) {
    const slims = parts.map(p => {
        const config = { play: {
            esml: '<speak><es cat=\'neutral\' filter=\'!ssa-only, !sfx-only\' endNeutral=\'true\'>' + escape(p.text) + '</es></speak>',
            meta: { prompt_id: 'RUNTIME_PROMPT', prompt_sub_category: 'AN', mim_id: 'offline-mode', mim_type: 'announcement' } } };
        if (p.view) {
            const view = { type: 'Javascript', data: p.view, pause: true };
            config.display = { view: Object.assign({ context: view }, view) };
        }
        return { type: 'SLIM', config: config };
    });
    return { skill: { id: 'chitchat-skill' }, action: { config: { jcp: slims.length > 1 ? { type: 'SEQUENCE', children: slims } : slims[0] } },
        analytics: {}, final: true };
}
// Adds a sentence to the end of a spoken reply.
function append(act, text) {
    const jcp = act.action.config.jcp, play = (jcp.children ? jcp.children[jcp.children.length - 1] : jcp).config.play;
    play.esml = /<\/speak>\s*$/.test(play.esml) ? play.esml.replace(/<\/speak>\s*$/, () => ' ' + text + '</speak>') : play.esml + ' ' + text;
    return act;
}
const REPORT = /^(?:weather|news|calendar|commute|personal_report)/;   // no surprise ("want to hear something fun?") right after these, as from the cloud
// Nimbus shows the thinking eye while it waits when cloudSkill is 'answer': like the cloud's, only for questions and the news.
function launch(heard, intent, cloudSkill) {
    return {
        asr: asr(heard),
        nlu: { confidence: 0.95, intent: intent, rules: SPEECH_RULES, entities: {} },
        match: { intent: intent, rule: 'launch', score: 0.95, skillID: '@be/nimbus', onRobot: false, launch: true, cloudSkill: cloudSkill || 'chitchat-skill', skipSurprises: REPORT.test(intent) }
    };
}
function say(heard, intent, line) { return Object.assign(launch(heard, intent), { action: action([{ text: line }]) }); }
/** Why Jibo can't: no internet, or local mode (chosen, or 5x1 is down). -> SKILL_ACTION */
function cant(what, online) { return action([{ text: pick(online ? 'local' : 'offline', online ? LOCAL : OFFLINE).replace('{x}', what) }]); }
function live(heard, intent, kind, more) { return Object.assign(launch(heard, intent, kind === 'question' ? 'answer' : kind === 'news' && kind), { live: Object.assign({ kind: kind, text: heard }, more) }); }
/** As from the cloud: no match, so @be/idle shows the words and looks confused. */
function notUnderstood(heard) { return shape(heard, nlu.notUnderstood(heard)); }
// Once Nimbus is open for a search only words can end it: BEefy's "I don't understand." with what was heard on screen.
function dontUnderstand(words) { return nlu.notUnderstood(words, true).action; }
function shape(heard, r) {
    // Songs come from chitchat-skill: the robot plays them through Nimbus like every line.
    const match = r.listen.match && r.listen.match.onRobot === false ? Object.assign({}, r.listen.match, { skillID: '@be/nimbus' }) : r.listen.match;
    return { asr: Object.assign({}, r.listen.asr, { text: heard }), nlu: r.listen.nlu, match: match || undefined, action: r.action || undefined };
}
/** A free question in the open recognizer's words: only ever answered or looked up, never run as a command. */
function question(words) { return live(words, 'knowledge_search', 'question', { what: CANT.knowledge, action: dontUnderstand(words) }); }

let teams = null;   // "red sox|yankees|...": the sports commands' slots
function namesTeam(data, text) {
    if (!teams) { const all = new Set(); data.rows.forEach(r => { if (r[1] === 'sports' && r[3]) { all.add(r[3]); } }); teams = Array.from(all).join('|'); }
    // As BEefy's sports service reads it: "the (last) (Detroit) Lions (game)", or a league's games today.
    const t = ' ' + text.replace(/'s\b/g, '') + ' ';
    return new RegExp(' the (?:\\w+ ){0,3}(?:' + teams + ')s? ').test(t) || / games? .*(?:tonight|today) /.test(t) && / (?:baseball|football|basketball|hockey|mlb|nfl|nba|nhl) /.test(t);
}
const SKILL_KIND = { '@be/radio': 'radio', '@be/music': 'music_stream', '@be/hue-control': 'lan' };
// What stops Jibo from doing this himself: a command of CANT / WEB, 'lan', or null.
function needs(data, text, r) {
    const intent = r.listen.nlu.intent, skill = r.listen.match && r.listen.match.skillID;
    if (/^personal_report/.test(intent)) { return 'personal_report'; }   // BEefy would look up each of its parts
    if (r.wanted === 'sports') { return namesTeam(data, text) ? 'sports' : SKILL_KIND[skill] || null; }
    if (r.wanted) { return { question: 'knowledge', definition: 'knowledge', image: 'knowledge', fact: 'fun_fact' }[r.wanted] || r.wanted; }
    return SKILL_KIND[skill] || (/^ha_/.test(intent) ? 'lan' : null);
}
/** What BEefy makes of these very words. heard: what the recognizer heard, if that differs. -> like reply() */
function understand(data, words, context, heard) {
    const text = words.replace(/\bgee bo\b/g, 'jibo'), r = nlu.answer(text, context), need = needs(data, text, r), own = shape(heard || words, r);
    if (!need) { return own; }
    return live(heard || words, r.listen.nlu.intent, WEB[need], { what: need === 'lan' ? LAN : CANT[need] || CANT.knowledge,
        action: need === 'fun_fact' ? own.action : need === 'knowledge' ? dontUnderstand(words) : undefined });
}

/**
 * data: commands.json; heard: what the recognizer heard; row: the matched [sentence, command, tag, slot, meaning] or null;
 * context: the robot's CONTEXT data (who is there, the local time...).
 * -> { asr, nlu, match, action? | live? }   live: { kind: web.js's or undefined, text, slot, what: 'get the weather', action: reply to fall back on }
 */
function reply(data, heard, row, context) {
    if (!row) { return notUnderstood(heard.replace(/\s*\[unk\]\s*/g, ' ').trim()); }
    const command = row[1], tag = row[2];
    if (row[4] < 0) { return live(row[0], command, WEB[command], { slot: row[3], what: tag === 'lan' ? LAN : CANT[command] }); }
    return understand(data, data.meanings[row[4]], context, row[0]);
}

/** A skill's yes/no question: the cloud's result for the words, or null (no input). */
function localReply(text, rules) {
    const intent = YES_NO[String(text || '').trim()];
    if (!intent || !rules.some(r => /yes_no/.test(r))) { return null; }
    const rule = rules.filter(r => /yes_no/.test(r))[0];
    return {
        asr: asr(text),
        nlu: { confidence: 0.95, intent: intent, rules: rules, entities: {} },
        match: { intent: intent, rule: rule, score: 0.95, skillID: null, onRobot: null, cloudSkill: null }
    };
}

module.exports = { reply: reply, understand: understand, question: question, localReply: localReply, say: say, cant: cant, action: action, append: append, pick: pick,
    YES_NO: YES_NO };
