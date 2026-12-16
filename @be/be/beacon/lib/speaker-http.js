'use strict';
// Home Assistant's media player: play a URL (or announce one over whatever is playing), pause, resume, stop,
// volume and mute. Same pairing secret as HA's other routes; HA sends absolute http(s) URLs.
const authenticate = require('./camera-stream-http').authenticate;
const u = require('./http-util');

function speaker() { return require('../../skills/music/speaker'); }
function fail(message, status) { const error = new Error(message); error.status = status || 400; return error; }

function status(req, res) {
    authenticate(req);
    res.setHeader('Cache-Control', 'no-store');
    u.sendJson(res, 200, speaker().status());
}

function command(req, res) {
    authenticate(req);
    return u.readJson(req, 16384).then(body => {
        const player = speaker(), action = body && body.action;
        const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
        let done;
        if (action === 'play') {
            const url = body.url;
            if (typeof url !== 'string' || url.length > 8192 || !/^https?:\/\/[^\s]+$/i.test(url)) throw fail('Send an absolute http(s) URL.');
            done = body.announce === true ? player.announce(url) : player.play(url, { title: text(body.title, 200), artist: text(body.artist, 200) });
            done = done.catch(error => { throw fail(error.message, 502); });
        } else if (action === 'pause') player.pause();
        else if (action === 'resume') player.resume();
        else if (action === 'stop') player.stop();
        else if (action === 'volume') {
            if (typeof body.volume !== 'number' || !(body.volume >= 0 && body.volume <= 1)) throw fail('Volume is 0 to 1.');
            player.setVolume(body.volume);
        } else if (action === 'mute') {
            if (typeof body.muted !== 'boolean') throw fail('muted is true or false.');
            player.mute(body.muted);
        } else throw fail('Unknown speaker action.');
        return Promise.resolve(done).then(() => u.sendJson(res, 200, player.status()));
    });
}

module.exports = { status: status, command: command };
