// Jibo's burp and (stock) fart: listed in every copy of the animation database, with files that exist, ending at rest.
const assert = require('assert'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '../@be/be/node_modules/jibo-anim-db-animations');
for (const name of ['burp_01', 'Fart_01', 'Fart_02']) {
    for (const db of ['animdb', 'dev-animdb', 'release-animdb']) {
        const entry = JSON.parse(fs.readFileSync(path.join(root, db + '.json')))[name];
        assert(entry && entry.categories.includes('various') && entry.metaTerms.includes(name.slice(0, -3).toLowerCase()), db + ' ' + name);
    }
    const file = path.join(root, 'animations/various', name.toLowerCase());
    const { channels, events } = JSON.parse(fs.readFileSync(file + '.anim')).content;
    assert(channels.some(c => c.dofName === 'eyeVisibilityBn_r'), name + ' keeps his eye on screen');
    for (const dof of ['topSection_r', 'middleSection_r', 'bottomSection_r'])
        assert(Math.abs(channels.find(c => c.dofName === dof).values.slice(-1)[0]) < 0.001, name + ' ends at rest');
    const sounds = events.filter(e => e.eventName === 'play-audio').map(e => e.payload.file);
    assert(sounds.length, name + ' has a sound');
    const assets = JSON.parse(fs.readFileSync(file + '.assets')).filter(a => a.src);
    for (const s of sounds) assert(assets.some(a => a.src === s) && fs.existsSync(path.join(root, 'audio', s)), s);
    for (const a of assets.filter(a => a.type === 'texture')) assert(fs.existsSync(path.join(root, a.src.replace('project://', ''))), a.src);
}
console.log('burp and fart: ok');
