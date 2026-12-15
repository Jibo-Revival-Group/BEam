'use strict';
// Songs from the owner's Plex server (linked in BEacon), with the same interface as the YouTube helper's Client.
const plex = require('../../beacon/lib/plex');
class PlexClient {
    constructor() { this.queue = []; this.at = 0; this.closed = false; }
    media(target) { return target; } // Plex URLs are already complete
    resolve(request) {
        return plex.tracks(request).then(songs => {
            if (this.closed) throw Error('cancelled');
            this.queue = songs; this.at = 0; return songs[0];
        });
    }
    stream(id, seconds) { return Promise.resolve({ video: plex.streamUrl(id, seconds), start: Math.max(0, Math.floor(seconds || 0)) }); }
    // The next or previous song in the queue, or null at either end.
    step(delta) {
        const at = this.at + delta;
        if (at < 0 || at >= this.queue.length) return null;
        this.at = at; return this.queue[at];
    }
    lyrics(song) { return plex.lyrics(song.id); }
    close() { this.closed = true; }
}
module.exports = PlexClient;
