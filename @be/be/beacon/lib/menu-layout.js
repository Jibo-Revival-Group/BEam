'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const paths = require('./paths');
const pkg = require('./theme-package');
const custom = require('./custom-skills');

const FUN = 'folder-fun'; // Fun stuff is locked: it can move, but its name, look and skills never change

function create(options) {
    const opts = options || {}, root = opts.root || path.join(paths.dataDir(), 'menu');
    const menuRoot = path.join(paths.skillsRoot(), 'main-menu');
    const customSkills = opts.skills || custom;
    function config(file) { return JSON.parse(fs.readFileSync(path.join(menuRoot, 'resources/views', file), 'utf8')); }
    const main = config('main-menu-verbal.json');
    const folders = { fun: config('fun-stuff-verbal.json'), 'personal-report': config('personal-report-verbal.json') };
    function destination(button) { return button.action.data.utterance.entities.destination; }
    const built = [];
    [main].concat(Object.keys(folders).map(k => folders[k])).forEach(c => c.viewConfig.list.forEach(b => {
        if (!folders[destination(b)] && !built.some(s => s.id === destination(b))) { built.push(Object.assign({}, b, { id: destination(b), type: 'skill', icon: b.iconSrc, colors: (b.colors || c.viewConfig.listDefault.colors || ['0x58BCEB', '0x246487']).map(color => color.replace(/^0x/i, '#')) })); }
    }));
    function available() {
        // Turned-off (incompatible) custom skills get no menu button.
        return built.concat(customSkills.inventory().skills.filter(s => s.manifest.menuButton !== false && s.compatibility.status !== 'incompatible').map(s => ({ id: s.packageName, type: 'skill', label: s.manifest.name,
            colors: s.manifest.buttonColor, icon: customSkills.asset(s.id, 'icon.png'), customId: s.id })));
    }
    function initial() {
        return main.viewConfig.list.map(b => {
            const id = destination(b);
            return folders[id] ? { type: 'folder', id: 'folder-' + id, name: b.label, colors: b.colors.map(c => c.replace(/^0x/i, '#')), icon: b.iconSrc,
                children: folders[id].viewConfig.list.map(child => ({ type: 'skill', id: destination(child) })) } : { type: 'skill', id: id };
        });
    }
    // funReset marks a layout that has had Fun stuff put back (once, see read()); an older BEam's save drops it.
    function write(tree) {
        paths.ensureDir(root); const file = path.join(root, 'layout.json'), temp = file + '.tmp';
        fs.writeFileSync(temp, JSON.stringify({ tree: tree, funReset: true }, null, 2)); fs.renameSync(temp, file);
    }
    // Fun stuff as it shipped: its own skills leave every other place, skills added to it go beside it on the main menu.
    function resetFun(tree) {
        const fun = initial().filter(n => n.id === FUN)[0], own = fun.children.map(n => n.id); let added = [];
        function strip(list) { return list.filter(n => own.indexOf(n.id) < 0).map(n => {
            if (n.id === FUN) { added = strip(n.children); return fun; }
            return n.children ? Object.assign({}, n, { children: strip(n.children) }) : n;
        }); }
        function holds(n) { return n.id === FUN || !!n.children && n.children.some(holds); }
        const out = strip(tree); let at = out.findIndex(holds);
        if (at < 0) {
            const stock = initial().map(n => n.id), before = stock.slice(0, stock.indexOf(FUN));
            out.forEach((n, i) => { if (before.indexOf(n.id) >= 0) { at = i; } });
            out.splice(++at, 0, fun);
        }
        out.splice.apply(out, [at + 1, 0].concat(added)); return out;
    }
    function read() {
        const file = path.join(root, 'layout.json'); let data = null;
        if (!fs.existsSync(file)) { return normalize(initial(), false); }
        try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { console.warn('[menu] layout unreadable:', err.message); }
        const readable = !!data && Array.isArray(data.tree);
        if (readable && data.funReset) { return normalize(data.tree, false); }
        const tree = normalize(resetFun(normalize(readable ? data.tree : initial(), false)), false);
        try {
            const backup = path.join(root, readable ? 'layout.before-reset.json' : 'layout.unreadable.json');
            if (!readable || !fs.existsSync(backup)) { fs.writeFileSync(backup, fs.readFileSync(file)); }
            write(tree);
        } catch (err) { console.warn('[menu] layout reset not saved:', err.message); }
        return tree;
    }
    function icons() { return fs.readdirSync(path.join(menuRoot, 'resources/icons')).filter(n => /\.png$/.test(n)).map(n => 'resources/icons/' + n); }
    function validIcon(icon) { return icons().indexOf(icon) >= 0 || typeof icon === 'string' && /^custom-[a-f0-9]{24}\.png$/.test(icon) && fs.existsSync(path.join(root, 'icons', icon)); }
    // strict (saving): anything wrong is refused. Otherwise (reading) it is repaired, so a damaged file can't take the menu away.
    function normalize(tree, strict) {
        const skills = available(), ids = Object.create(null), seen = Object.create(null); let count = 0;
        skills.forEach(s => { ids[s.id] = true; });
        function walk(list, depth) {
            if (!Array.isArray(list) || depth > 5 || list.length > 200) { if (strict) { throw pkg.fail('Invalid menu folders'); } return []; }
            const result = [];
            list.forEach(n => {
                if (!n || typeof n.id !== 'string' || ++count > 300 || seen[n.id]) { if (strict) { throw pkg.fail('Duplicate or invalid menu item'); } return; }
                seen[n.id] = true;
                if (n.type === 'skill') {
                    if (!ids[n.id]) { if (strict) { throw pkg.fail('Skill is no longer installed; reload the menu'); } return; }
                    result.push({ type: 'skill', id: n.id });
                } else if (n.type === 'folder') {
                    if (!/^folder-[a-z0-9-]{1,90}$/.test(n.id) || typeof n.name !== 'string' || !n.name.trim() || n.name.length > 80 || /[\u0000-\u001f]/.test(n.name) ||
                        !Array.isArray(n.colors) || n.colors.length !== 2 || n.colors.some(c => !/^#[a-f0-9]{6}$/i.test(c)) || !validIcon(n.icon)) {
                        if (strict) { throw pkg.fail('Invalid folder name, colors or icon'); }
                        n = Object.assign(newFolder(n.children), { id: /^folder-[a-z0-9-]{1,90}$/.test(n.id) ? n.id : 'folder-repaired-' + count });
                    }
                    const children = walk(n.children, depth + 1), folder = { type: 'folder', id: n.id, name: n.name.trim(), colors: n.colors, icon: n.icon, children: children };
                    if (n.minis === true) { folder.minis = true; }
                    if (children.length) { result.push(folder); }
                } else if (strict) { throw pkg.fail('Invalid menu item type'); }
            }); return result;
        }
        const out = walk(tree, 0);
        skills.forEach(s => { if (!seen[s.id]) { out.unshift({ type: 'skill', id: s.id }); } });
        if (strict && JSON.stringify(find(out, FUN)) !== JSON.stringify(initial().filter(n => n.id === FUN)[0])) { throw pkg.fail('Fun stuff can’t be changed'); }
        return out;
    }
    // Folders made on Jibo draw their skills in miniature. The stock icon and grey keep the file valid for an older BEam.
    function newFolder(children) {
        return { type: 'folder', id: 'folder-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex'), name: 'New folder',
            colors: ['#58586D', '#282735'], icon: 'resources/icons/fun-stuff.png', minis: true, children: children };
    }
    function find(list, id) {
        for (let i = 0; i < list.length; i++) {
            const n = list[i], child = n.id === id ? n : n.type === 'folder' && find(n.children, id);
            if (child) { return child; }
        }
        return null;
    }
    // The list holding id: the main menu or a folder's children.
    function listOf(list, id) {
        if (list.some(n => n.id === id)) { return list; }
        for (let i = 0; i < list.length; i++) { const inner = list[i].children && listOf(list[i].children, id); if (inner) { return inner; } }
        return null;
    }
    // Edits from Jibo's own menu: each one reads, changes and saves the whole tree, so save()'s checks (and the lock) always apply.
    function edit(work) { const tree = read(); work(tree); return save(tree); }
    function take(tree, id) {
        const list = listOf(tree, id); if (!list) { throw pkg.fail('Unknown menu item'); }
        return list.splice(list.findIndex(n => n.id === id), 1)[0];
    }
    function order(folderId, ids) { return edit(tree => {
        const list = folderId ? find(tree, folderId).children : tree;
        list.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    }); }
    // Drop a skill on another skill (new folder in its place) or on a folder (joins it).
    function group(id, targetId) { return edit(tree => {
        const target = find(tree, targetId);
        if (!target || id === targetId || find(tree, id).type !== 'skill') { throw pkg.fail('Only skills go in folders'); }
        const item = take(tree, id);
        if (target.type === 'folder') { target.children.push(item); return; }
        const list = listOf(tree, targetId); list[list.indexOf(target)] = newFolder([target, item]);
    }); }
    function takeOut(id, folderId) { return edit(tree => {
        const item = take(tree, id), list = listOf(tree, folderId);
        list.splice(list.findIndex(n => n.id === folderId) + 1, 0, item);
    }); }
    function rename(folderId, name) { return edit(tree => { find(tree, folderId).name = name; }); }
    // The shortcut panel's favorite skill (set in BEacon). Forgotten skills read as none.
    function favoriteId() {
        let id = null;
        try { id = JSON.parse(fs.readFileSync(path.join(root, 'favorite.json'), 'utf8')).id; } catch (e) { return null; }
        return available().some(s => s.id === id) ? id : null;
    }
    function favorite() {
        const id = favoriteId(), s = id && available().filter(x => x.id === id)[0];
        return s ? { id: s.id, label: s.label, colors: s.colors.map(c => Number(c.replace('#', '0x'))), iconSrc: s.customId ? s.icon : path.join(menuRoot, s.icon) } : null;
    }
    function setFavorite(id) {
        if (id !== null && (typeof id !== 'string' || !available().some(s => s.id === id))) { throw pkg.fail('Skill is no longer installed; reload the page'); }
        paths.ensureDir(root); const file = path.join(root, 'favorite.json'), temp = file + '.tmp';
        fs.writeFileSync(temp, JSON.stringify({ id: id })); fs.renameSync(temp, file); return inventory();
    }
    function sync() { write(read()); return inventory(); }
    function inventory() {
        return { tree: read(), skills: available().map(s => Object.assign({}, s, {
            iconUrl: s.customId ? '/api/skills/asset?id=' + encodeURIComponent(s.customId) + '&name=icon.png' : '/api/menu/icon?name=' + encodeURIComponent(s.icon)
        })), favorite: favoriteId() };
    }
    function save(tree) { const normalized = normalize(tree, true); write(normalized); return inventory(); }
    function icon(name) {
        if (!validIcon(name)) { throw pkg.fail('Unknown menu icon'); }
        return name.indexOf('custom-') === 0 ? path.join(root, 'icons', name) : path.join(menuRoot, name);
    }
    // The menu's own config, or one folder's. Folders go back with main-menu's top-left arrow (addBackIcon), not a list button.
    function view(folderId) {
        const data = inventory(), map = Object.create(null); data.skills.forEach(s => { map[s.id] = s; });
        const folder = folderId && find(data.tree, folderId);
        function look(source) { return { label: source.label || source.name, colors: source.colors.map(c => c.replace('#', '0x')),
            iconSrc: source.customId ? source.icon : source.icon.indexOf('custom-') === 0 ? icon(source.icon) : source.icon }; }
        function button(n) {
            const dest = n.type === 'folder' ? '__folder:' + n.id : n.id, result = Object.assign({ id: dest }, look(map[n.id] || n));
            if (n.minis) { delete result.iconSrc; result.minis = n.children.slice(0, 4).map(c => look(map[c.id] || c)); }
            result.action = { type: 'utterance', data: { utterance: { intent: 'loadMenu', entities: { destination: dest } } } };
            return result;
        }
        const result = JSON.parse(JSON.stringify(main)); result.viewConfig.list = (folder ? folder.children : data.tree).map(button);
        // MimBehavior reuses the current view when IDs match. A folder/layout
        // change must create a fresh shared MenuView instead of reusing old buttons.
        result.viewConfig.id = 'main-menu-' + crypto.createHash('sha256').update(JSON.stringify(data.tree) + JSON.stringify(customSkills.inventory().skills.map(s => s.revision))).digest('hex').slice(0, 12);
        if (folder) { result.viewConfig.id += '-' + folder.id; result.viewConfig.title = folder.name; }
        return result;
    }
    // Jibo's own skills are described in one file: a "# <id>" heading, then that skill's text.
    function describe(id) {
        const part = fs.readFileSync(path.join(menuRoot, 'resources/about.md'), 'utf8').split(/^# /m).filter(p => p.split(/\r?\n/)[0].trim() === id)[0];
        return part ? part.slice(part.indexOf('\n') + 1).trim() : '';
    }
    // What the About page shows. Built-in skills came with Jibo: an author, no version.
    function about(id) {
        const s = available().filter(x => x.id === id)[0]; if (!s) { return null; }
        if (!s.customId) { return { name: s.label, customId: null, author: 'Jibo Inc.', version: null, readme: describe(id), dir: null }; }
        const item = customSkills.inventory().skills.filter(x => x.id === s.customId)[0];
        return { name: s.label, customId: s.customId, author: item && item.origin && item.origin.developer || null, version: item && item.manifest.version || null,
            readme: item && item.readme || '', dir: path.dirname(s.icon) };
    }
    function choose(skill, destination) {
        const stack = skill._beamMenuStack || (skill._beamMenuStack = []);
        if (destination === 'fun' || destination === 'personal-report') { destination = '__folder:folder-' + destination; }
        if (destination.indexOf('__folder:') === 0) { stack.push(destination.slice(9)); return '__menu'; }
        if (destination === '__back') { stack.pop(); return '__menu'; }
        return destination;
    }
    return { inventory: inventory, save: save, order: order, group: group, takeOut: takeOut, rename: rename, about: about, has: id => !!find(read(), id), favorite: favorite, setFavorite: setFavorite,
        sync: sync, icon: icon, view: view, choose: choose };
}
module.exports = Object.assign(create(), { create: create, FUN: FUN });
