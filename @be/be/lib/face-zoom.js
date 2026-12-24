'use strict';
// Face ID second opinion from the regular camera. LPS (and its face ID) only sees the wide camera, where faces are small
// and the face box jitters, so ResNet scores for a known face often stay under the 0.58 naming bar. When LPS leaves a
// visible person unnamed, this takes one photo from the regular camera (same middle of the view, ~1.5x closer) and hands
// it to the identity service, which finds the face itself (ModernFace, the detector that cut the enrolment crops) and
// scores it. A face over the same 0.58 bar, whose name nobody else in view already has, names that person through
// DataConverter's carried_id (the same path as a carried-over name). Frames stay in memory.
const http = require('http');

const MIN_CONFIDENCE = 0.58;   // IdentityFusion names a face only above this (min_face_confidence 0.4 + 0.3 x 0.6)
const FIRST_DELAY = 3000, MAX_DELAY = 30000;   // a stranger in view costs a look per 6 s, backing off to one per 30 s
// A detection without "kind" makes /identity/recognize find the face in the photo itself: one face -> { hypotheses },
// otherwise HTTP 400 + { detections } (each then scored on its own, "kind" set, so its box is used as is).
const WHOLE_PHOTO = { cameraId: 1, confidence: 1, frameId: 0, imagePoints: [], rollAngle: 0, timestamp: [0, 0],
    chipDetails: { angle: 0, cols: 1280, rows: 720, rect: { left: 0, top: 0, right: 1279, bottom: 719 } },
    sourceRect: { left: 0, top: 0, right: 1280, bottom: 720 }, searchRect: { left: 0, top: 0, right: 1279, bottom: 719 } };

function httpRequest(options, body) {
    return new Promise((resolve, reject) => {
        const req = http.request(options, res => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                if (res.statusCode < 300) { resolve(Buffer.concat(chunks)); return; }
                reject(Object.assign(new Error('HTTP ' + res.statusCode + ' ' + options.path), { status: res.statusCode, body: Buffer.concat(chunks) }));
            });
        });
        req.on('error', reject);
        req.setTimeout(5000, () => req.abort());
        req.end(body);
    });
}

// The real camera and identity service, as used on the robot.
function robotDeps(jibo) {
    const port = name => { const r = (jibo.records || []).filter(x => x.name === name)[0]; return r ? Number(r.port) : { media: 8486, identity: 8489 }[name]; };
    return {
        // One 1280x720 JPEG from the regular camera (LPS hands a photo out once, then forgets it).
        photo: () => new Promise((resolve, reject) => jibo.media.takePhoto({ camera: jibo.media.CameraID.RIGHT, photoType: jibo.media.PhotoType.FULL,
            store: false, undistort: false, flip: false, colorCorrection: false }, (error, data) => error ? reject(error) : resolve(data)))
            .then(data => httpRequest({ host: '127.0.0.1', port: port('media'), path: '/media/photo?id=' + encodeURIComponent(data.id) })),
        recognize: (jpeg, detection) => {
            const b = '----facezoom' + Date.now();
            const head = name => '--' + b + '\r\nContent-Disposition: form-data; name="' + name + '"; filename="' + name + '"\r\nContent-Type: ';
            const body = Buffer.concat([Buffer.from(head('json') + 'application/json\r\n\r\n' + JSON.stringify({ kind: 'face', detection: detection }) + '\r\n'),
                Buffer.from(head('file') + 'image/jpeg\r\n\r\n'), jpeg, Buffer.from('\r\n--' + b + '--\r\n')]);
            return httpRequest({ host: '127.0.0.1', port: port('identity'), path: '/identity/recognize', method: 'POST',
                headers: { 'Content-Type': 'multipart/form-data; boundary=' + b, 'Content-Length': body.length } }, body)
                .catch(error => { if (error.status === 400 && error.body.length) { return error.body; } throw error; })   // 400 = not exactly one face
                .then(JSON.parse);
        },
        isPrivate: () => !!(jibo.privacyController && jibo.privacyController.enabled),
        now: () => Date.now()
    };
}

// Returns secondOpinion(namesInView) -> Promise<{ name, confidence } | null> for DataConverter. It runs at most one
// look at a time and waits between looks that named nobody.
function faceZoom(deps, log) {
    let busy = false, next = 0, delay = FIRST_DELAY, lastCall = 0;
    return function secondOpinion(namesInView) {
        if (deps.now() - lastCall > 5000) { delay = FIRST_DELAY; }   // no unnamed person in view for a while: start fresh
        lastCall = deps.now();
        if (busy || deps.now() < next || deps.isPrivate()) { return Promise.resolve(null); }
        busy = true;
        const started = deps.now();
        return deps.photo().then(jpeg => deps.recognize(jpeg, WHOLE_PHOTO).then(found => {
            if (found.hypotheses) { return [found.hypotheses]; }
            const lists = [];
            return (found.detections || []).reduce((chain, d) => chain.then(() => deps.recognize(jpeg, Object.assign({}, d, { kind: 'face' })))
                .then(r => { lists.push(r.hypotheses || []); }), Promise.resolve()).then(() => lists);
        })).then(lists => {
            // Best name per face; a face whose name someone in view already has is that person, not the unnamed one.
            const named = lists.map(h => h.slice().sort((a, b) => b.confidence - a.confidence)[0])
                .filter(best => best && best.confidence > MIN_CONFIDENCE && namesInView.indexOf(best.name) < 0);
            if (log) { log.info('Regular camera: ' + lists.length + ' face(s), ' + named.length + ' new name(s), ' + (deps.now() - started) + ' ms'); }
            // Two new names at once: can't tell which one is the unnamed person.
            return named.length === 1 ? { name: named[0].name, confidence: named[0].confidence } : null;
        }).catch(error => { if (log) { log.warn('Regular camera face ID failed: ' + error.message); } return null; })
            .then(result => {
                busy = false;
                delay = result ? FIRST_DELAY : Math.min(MAX_DELAY, delay * 2);
                next = deps.now() + delay;
                return result;
            });
    };
}

module.exports = faceZoom;
module.exports.robotDeps = robotDeps;
module.exports.WHOLE_PHOTO = WHOLE_PHOTO;
