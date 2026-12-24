'use strict';
// BEacon asks in its own popup (public/dialog.js), never the browser's confirm/alert/prompt, so buttons can say "Keep" or "Remove".
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '../@be/be/beacon/public');
const found = [];
fs.readdirSync(dir).filter(name => /\.(js|html)$/.test(name)).forEach(name => {
    const code = fs.readFileSync(path.join(dir, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');
    code.split('\n').forEach((line, i) => {
        if (/(^|[^.\w$])(window\.)?(confirm|alert|prompt)\s*\(/.test(line)) { found.push(name + ':' + (i + 1) + ' ' + line.trim()); }
    });
});
assert.deepStrictEqual(found, [], 'native dialogs left:\n' + found.join('\n'));
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
assert(html.indexOf('src="dialog.js"') >= 0 && html.indexOf('src="dialog.js"') < html.indexOf('src="themes.js"'), 'dialog.js loads before the scripts that use it');
console.log('No browser confirm/alert/prompt in BEacon passed');
