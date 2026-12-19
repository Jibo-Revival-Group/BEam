'use strict';
// Store cards show banners at most ~640 px wide, but listings ship them up to full HD (up to 1.3 MB each).
// Inside Be's renderer, a canvas re-encodes a banner once per release: JPEG when it has no see-through
// pixels, else a smaller PNG. Resolves { buf, ext } or null (no canvas here, or it wouldn't be smaller).
const WIDTH = 640;

function shrink(buf) {
    if (typeof document === 'undefined' || typeof Image === 'undefined') { return Promise.resolve(null); }
    return new Promise(resolve => {
        const image = new Image();
        image.onerror = () => resolve(null);
        image.onload = () => {
            try {
                const scale = Math.min(1, WIDTH / image.naturalWidth);
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
                const context = canvas.getContext('2d');
                context.drawImage(image, 0, 0, canvas.width, canvas.height);
                const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
                let opaque = true;
                for (let i = 3; i < pixels.length; i += 4) { if (pixels[i] < 255) { opaque = false; break; } }
                const out = Buffer.from(canvas.toDataURL(opaque ? 'image/jpeg' : 'image/png', 0.85).split(',')[1], 'base64');
                resolve(out.length < buf.length ? { buf: out, ext: opaque ? 'jpg' : 'png' } : null);
            } catch (err) { resolve(null); }
        };
        // A data URL (not file://) keeps the canvas readable.
        image.src = 'data:image/png;base64,' + buf.toString('base64');
    });
}

module.exports = shrink;
