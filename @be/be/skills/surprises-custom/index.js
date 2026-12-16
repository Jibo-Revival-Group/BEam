'use strict';
const fs = require('fs');
const path = require('path');
const jibo = require('jibo');
const SurpriseElement = require('@be/surprises').SurpriseElement;
const offers = require('../../beacon/lib/skill-offers');

// Element of Surprise for custom skills' "proactive" lines (beacon/lib/skill-offers.js has the rules): right after
// Jibo greets someone he sees, he asks one line as a yes/no question; yes opens that skill with
// nlu.intent 'proactive' and the line's entities. Category priority 1 keeps every stock offer ahead of it.
let rootPromise = null;
function root() {
    if (!rootPromise) {
        rootPromise = jibo.kb.createModel('/surprises-custom').loadRoot().then(node => {
            node.data = node.data || {};
            return node;
        });
        rootPromise.catch(() => { rootPromise = null; });
    }
    return rootPromise;
}
// The person Jibo just greeted: a face-identified walk-up sets them as the active speaker.
function person() {
    const speaker = jibo.lps.identity.getActiveSpeaker();
    const id = speaker && speaker.idInfo && speaker.idInfo.id;
    return new Promise(resolve => {
        if (!id) { return resolve({ id: null, name: '' }); }
        // shortcut: matches "person" against the spoken name, which is the first name unless the owner set a pronunciation.
        jibo.kb.loop.getSpokenNameById(id, (err, spoken) => resolve({ id: id, name: (!err && spoken) || '' }));
    });
}

class SurprisesCustom extends SurpriseElement {
    getCategoryPriority() {
        return 1;
    }
    getContextualPriority(context) {
        this.pick = null;
        if (!context || context.lastSkill !== '@be/greetings') { return Promise.resolve(0); }
        // Not over AirPlay or Home Assistant audio, which plays outside any skill.
        if ([global.beAirplay, global.beSpeaker].some(p => p && p.state && p.state.playing)) { return Promise.resolve(0); }
        return Promise.all([root(), person()]).then(results => {
            const skills = require('../../beacon/lib/custom-skills').inventory().skills;
            this.pick = offers.choose(skills, results[0].data, { lastSkill: context.lastSkill, personId: results[1].id,
                personName: results[1].name, now: new Date() });
            return this.pick ? 1 : 0;
        }).catch(err => {
            this.log.warn('custom skill offers unavailable', err && err.message);
            return 0;
        });
    }
    open() {
        const pick = this.pick;
        this.pick = null;
        if (!pick) { return this.exit(); }
        root().then(node => {
            offers.mark(node.data, pick, Date.now());
            return node.save();
        }).then(() => this.ask(pick), err => {
            this.log.error('custom skill offer failed', err);
            this.exit();
        });
    }
    ask(pick) {
        const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'mims/en-us/OfferCustomSkill.mim'), 'utf8'));
        config.prompts[0].prompt = config.gui.data.title = pick.offer.say;   // plain text, checked at install
        let answer = null;
        const mim = this.mim = new jibo.bt.behaviors.Mim({
            mimPath: 'mims/en-us/OfferCustomSkill.mim',
            mimConfig: config,
            assetPack: this.assetPack,
            getPromptData: () => ({}),
            onSuccess: result => { answer = result.asrResults && result.asrResults.intent; }
        });
        this.log.info('offering', pick.skill, 'to', pick.who);
        this.tick = () => {
            if (mim.update() === jibo.bt.Status.IN_PROGRESS) { return; }
            this.stopMim();
            if (answer === 'yes') { this.launch(pick); } else { this.exit(); }
        };
        jibo.timer.on('update', this.tick);
        mim.start();
    }
    // Opened the way a background script's api.open() does, so the skill sees who started it.
    launch(pick) {
        this.redirect(pick.skill, {
            asr: { text: '' },
            nlu: { intent: 'proactive', entities: Object.assign({}, pick.offer.entities) },
            match: { skillID: pick.skill, onRobot: true, skipSurprises: true }
        });
    }
    stopMim() {
        if (this.tick) { jibo.timer.removeListener('update', this.tick); }
        if (this.mim) { this.mim.stop(); }
        this.tick = this.mim = null;
    }
    close(done) {
        this.stopMim();
        done();
    }
}
module.exports = SurprisesCustom;
