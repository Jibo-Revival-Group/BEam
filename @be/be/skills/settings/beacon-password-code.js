'use strict';

// Settings › About: swiping up, up, down, down, left, right, left, right and then tapping three times turns
// the BEacon password off, for owners who forgot it. Jibo's touchscreen reaches the page as mouse events.
const path = require('path');

const CODE = ['up', 'up', 'down', 'down', 'left', 'right', 'left', 'right', 'tap', 'tap', 'tap'];
const TAP_PX = 40;   // moved less than this: a tap
const GAP_MS = 4000; // a longer pause starts over

function move(dx, dy) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < TAP_PX) { return 'tap'; }
    if (Math.abs(dx) > Math.abs(dy)) { return dx > 0 ? 'right' : 'left'; }
    return dy > 0 ? 'down' : 'up';
}

/**
 * Watches the document while About is open; onCode runs when the code is entered. Swiping down normally closes
 * About, so holdDown(true) is called while the next move of the code is a down (after up, up) and
 * holdDown(false) once it isn't, or after a pause. Returns a detach function.
 */
function attach(doc, onCode, holdDown) {
    let start = null, moves = [], last = 0, held = false, timer = null;
    const expectingDown = () => { const tail = moves.slice(-3).join(); return /(^|,)up,up$/.test(tail) || tail === 'up,up,down'; };
    const hold = (on) => {
        if (on !== held && holdDown) { held = on; holdDown(on); }
        clearTimeout(timer);
        if (on) { timer = setTimeout(() => { moves = []; hold(false); }, GAP_MS); }
    };
    const down = (event) => { start = { x: event.clientX, y: event.clientY }; };
    const up = (event) => {
        if (!start) { return; }
        const now = Date.now();
        if (now - last > GAP_MS) { moves = []; }
        last = now;
        moves.push(move(event.clientX - start.x, event.clientY - start.y));
        start = null;
        moves = moves.slice(-CODE.length);
        if (moves.join() === CODE.join()) { moves = []; onCode(); }
        // Release only after this mouseup is done: the SDK's swipe recognizer listens on window, after us.
        if (expectingDown()) { hold(true); } else { setTimeout(() => { if (!expectingDown()) { hold(false); } }, 50); }
    };
    doc.addEventListener('mousedown', down);
    doc.addEventListener('mouseup', up);
    return () => { hold(false); doc.removeEventListener('mousedown', down); doc.removeEventListener('mouseup', up); };
}

/** The About page's hook: turn the password off and say so where the release version is shown. */
function forAbout(view) {
    return attach(document, () => {
        let text = 'BEacon password turned off';
        try { require(path.join(__dirname, '..', '..', 'beacon', 'lib', 'password')).clear(); }
        catch (error) { text = 'Couldn\u2019t turn the BEacon password off'; console.error('[settings] BEacon password reset:', error); }
        try { view.getComponentById('releaseVersion').text = text; } catch (error) { /* view already closed */ }
    }, (on) => { try { view.lockInput(on); } catch (error) { /* view already closed */ } });
}

module.exports = { attach: attach, forAbout: forAbout, CODE: CODE };
