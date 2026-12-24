'use strict';

/**
 * Loop / People panel — local Knowledge Base loop roster management.
 *
 * BEacon owns household CRUD (add / rename / remove / profile photo).
 * Phonetic-name edits still go through jibo.kb.loop.setPhoneticName so SSM
 * keeps cloud enrollment in sync. BEefy recognizes people from
 * runtime.loop.users on each speech turn. Personal calendars are saved
 * from this panel through the robot's cloud credentials.
 */

const fs = require('fs');
const path = require('path');
const paths = require('./paths');

const PHOTO_MAX_BYTES = 2 * 1024 * 1024;

function fail (message, status) {
    const err = new Error(message);
    err.status = status || 500;
    return err;
}

function ensureRobot () {
    let jibo;
    try {
        jibo = require('jibo');
    } catch (err) {
        throw fail('BEacon is not running inside Be on the robot.', 503);
    }
    if (!jibo.kb || typeof jibo.kb.onInit !== 'function' || typeof jibo.kb.loop !== 'object') {
        throw fail('The local Knowledge Base is unavailable.', 503);
    }
    return jibo;
}

function asPromise (fn) {
    return new Promise((resolve, reject) => {
        try {
            const result = fn((err, value) => {
                if (err) reject(err);
                else resolve(value);
            });
            // Some KB methods return a Promise when no callback is used.
            if (result && typeof result.then === 'function') {
                result.then(resolve, reject);
            }
        } catch (err) {
            reject(err);
        }
    });
}

function photoPathFor (looper) {
    try {
        const assets = looper.getAssets && looper.getAssets('photo');
        if (!assets || !assets.length) return null;
        return (assets[0].fullFilenameOrURL && assets[0].fullFilenameOrURL()) || null;
    } catch (err) {
        return null;
    }
}

function isRobotMember (looper) {
    const data = looper.data || {};
    return !!looper.isJibo || !data.firstName || data.type === 'robot';
}

function isOwnerMember (looper) {
    const data = looper.data || {};
    return data.type === 'owner';
}

function canEditMember (looper) {
    return !isRobotMember(looper);
}

function canRemoveMember (looper) {
    return !isRobotMember(looper) && !isOwnerMember(looper);
}

function canSetOwner (looper) {
    return !isRobotMember(looper) && !isOwnerMember(looper);
}

// The face/voice models on the robot are the truth: the node's enrolled flag was set only when the cloud call (and
// SSM's boot-time copy of the person) worked, so people added after boot showed "not enrolled" after enrolling.
// Each list is a Set of member ids, or null when its service can't answer (then the flag is used).
function localModels (jibo) {
    const faces = jibo.ics ? asPromise((cb) => jibo.ics.getIdentityList(cb))
        .then((r) => new Set(((r && r.face) || []).map((s) => s.name))).catch(() => null) : Promise.resolve(null);
    const voices = jibo.jetstream ? Promise.resolve().then(() => jibo.jetstream.getEnrolledSpeakers())
        .then((ids) => Array.isArray(ids) ? new Set(ids) : null).catch(() => null) : Promise.resolve(null);
    // A stuck service must not hang the People page.
    const within = (promise) => Promise.race([promise, new Promise((resolve) => setTimeout(resolve, 3000, null))]);
    return Promise.all([within(faces), within(voices)]).then((r) => ({ faces: r[0], voices: r[1] }));
}

function mapMember (looper, models) {
    const data = looper.data || {};
    const enrolled = data.enrolled || {};
    models = models || {};
    const photo = photoPathFor(looper);
    const id = looper.id || looper._id;
    return {
        id: id,
        firstName: data.firstName || null,
        lastName: data.lastName || null,
        gender: data.gender || null,
        nickName: data.nickName || data.nickname || null,
        phoneticName: data.phoneticName || null,
        birthday: birthdayString(data.birthday),
        writtenName: typeof looper.getWrittenName === 'function' ? looper.getWrittenName() : (data.nickName || data.firstName || 'Unknown'),
        isJibo: isRobotMember(looper),
        type: data.type || null,
        status: data.status || null,
        accountId: data.accountId || null,
        enrolled: {
            face: models.faces ? models.faces.has(id) : !!(enrolled.face),
            voice: models.voices ? models.voices.has(id) : !!(enrolled.voice)
        },
        hasPhoto: !!photo,
        // v changes with the photo, so nobody keeps showing the old one.
        photoUrl: photo ? ('/api/people/photo?id=' + encodeURIComponent(id) + '&v=' + encodeURIComponent(path.basename(photo))) : null,
        canEdit: canEditMember(looper),
        canRemove: canRemoveMember(looper),
        canSetOwner: canSetOwner(looper),
        created: Number(new Date(looper.created || data.created || 0)) || 0
    };
}

/** Jibo says his birthday from his own loop member's created time (jibo.context's jibo.birthdate). */
function setRobotBirthday (value) {
    let created;
    return Promise.resolve().then(() => {
        created = parseBirthday(value);
        if (created === null) throw fail('Birthday must be a past date (YYYY-MM-DD).', 400);
        return ensureRobot().kb.onInit();
    }).then(() => loadRootAndLoop(ensureRobot())).then((results) => {
        const robot = (results[1] || []).filter(isRobotMember)[0];
        if (!robot) throw fail('Jibo is not in the loop yet.', 404);
        robot.created = created;
        return asPromise((cb) => robot.save(cb));
    }).then(() => list());
}

function loadRootAndLoop (jibo) {
    return Promise.all([
        asPromise((cb) => jibo.kb.loop.loadRoot(cb)),
        asPromise((cb) => jibo.kb.loop.loadLoop(cb))
    ]);
}

function list () {
    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => {
        return Promise.all([loadRootAndLoop(jibo), localModels(jibo)]).then((all) => {
            const results = all[0];
            const root = results[0];
            const loop = results[1] || [];
            const rootData = (root && root.data) || {};
            return {
                loopId: rootData.id || rootData.loopId || null,
                owner: rootData.owner || null,
                robot: rootData.robot || null,
                lastFullSyncTimestamp: rootData.lastFullSyncTimestamp || null,
                lastFullSyncCredentialsHash: rootData.lastFullSyncCredentialsHash || null,
                lastSyncAttemptTimestamp: rootData.lastSyncAttemptTimestamp || null,
                lastSyncErrorMessage: rootData.lastSyncErrorMessage || null,
                lastCloudMemberCount: (typeof rootData.lastCloudMemberCount === 'number')
                    ? rootData.lastCloudMemberCount
                    : null,
                members: loop.map((looper) => mapMember(looper, all[1]))
            };
        });
    }).catch((err) => {
        if (err && err.status) throw err;
        throw fail(err && err.message ? err.message : 'Could not load the loop.', 503);
    });
}

function findMember (memberId) {
    return list().then((snapshot) => {
        const member = (snapshot.members || []).find((item) => item.id === memberId);
        if (!member) throw fail('Loop member not found.', 404);
        return { snapshot, member };
    });
}

function getUserNode (jibo, memberId) {
    return asPromise((cb) => jibo.kb.loop.getUserNodeById(memberId, cb)).then((looper) => {
        if (!looper) throw fail('Loop member not found.', 404);
        return looper;
    });
}

function normalizeName (value) {
    if (value == null) return null;
    const trimmed = String(value).trim();
    return trimmed.length ? trimmed : null;
}

function normalizeGender (value) {
    if (value == null || value === '') return 'unknown';
    const gender = String(value).trim().toLowerCase();
    if (gender === 'male' || gender === 'female' || gender === 'unknown' || gender === 'other') {
        return gender;
    }
    return 'unknown';
}

function addMember (fields) {
    return createMember(fields).then(() => list());
}

/** Adds a person and resolves with their id (JiboSync adds people from other robots). */
function createMember (fields) {
    const firstName = normalizeName(fields && fields.firstName);
    if (!firstName) throw fail('firstName is required.', 400);
    const lastName = normalizeName(fields && fields.lastName);
    const gender = normalizeGender(fields && fields.gender);
    const phoneticName = normalizeName(fields && fields.phoneticName);

    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => {
        return asPromise((cb) => jibo.kb.loop.loadRoot(cb)).then((root) => {
            if (!root) throw fail('Loop root is unavailable.', 503);
            // UserNode.createNode('user', data) treats data as nodeType; create then assign.
            const node = jibo.kb.loop.createNode('user');
            node.type = 'user';
            node.data = {
                firstName: firstName,
                lastName: lastName,
                gender: gender,
                type: 'member',
                status: 'accepted',
                enrolled: { face: false, voice: false }
            };
            if (phoneticName) {
                node.data.phoneticName = phoneticName;
            }
            root.addEdges(node, 'user');
            return asPromise((cb) => node.save(cb)).then(() => {
                return asPromise((cb) => root.save(cb));
            }).then(() => node.id || node._id);
        });
    });
}

// The loop's data.birthday is epoch ms (what jibo.context sends as birthdate and the stock skills read).
// It is saved at noon UTC so the day is the same in every time zone.
function birthdayString (ms) {
    if (typeof ms !== 'number' || !isFinite(ms)) return null;
    return new Date(ms).toISOString().slice(0, 10);
}

function parseBirthday (value) {
    if (value == null || String(value).trim() === '') return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
    const ms = m ? Date.UTC(+m[1], +m[2] - 1, +m[3], 12) : NaN;
    if (!m || birthdayString(ms) !== m[0] || ms > Date.now()) throw fail('Birthday must be a past date (YYYY-MM-DD).', 400);
    return ms;
}

// setPhoneticName goes through the loop service, which rewrites the member node from its own (older)
// copy: it drops data.birthday and puts back the old name and gender. Put the saved values back afterwards.
const KEPT_FIELDS = ['firstName', 'lastName', 'gender', 'birthday'];
function keepFields (jibo, memberId, saved) {
    return getUserNode(jibo, memberId).then((looper) => {
        const data = looper.data || (looper.data = {});
        const changed = KEPT_FIELDS.filter((key) => data[key] !== saved[key]);
        if (!changed.length) return null;
        changed.forEach((key) => {
            if (saved[key] === undefined) delete data[key];
            else data[key] = saved[key];
        });
        return asPromise((cb) => looper.save(cb));
    }).catch(() => null);
}

function updateMember (memberId, fields) {
    if (!memberId) throw fail('memberId is required.', 400);
    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => {
        return getUserNode(jibo, memberId).then((looper) => {
            if (!canEditMember(looper)) {
                throw fail('The robot member cannot be edited here.', 400);
            }
            const data = looper.data || (looper.data = {});
            if (fields && Object.prototype.hasOwnProperty.call(fields, 'firstName')) {
                const firstName = normalizeName(fields.firstName);
                if (!firstName) throw fail('firstName cannot be blank.', 400);
                data.firstName = firstName;
            }
            if (fields && Object.prototype.hasOwnProperty.call(fields, 'lastName')) {
                data.lastName = normalizeName(fields.lastName);
            }
            if (fields && Object.prototype.hasOwnProperty.call(fields, 'gender')) {
                data.gender = normalizeGender(fields.gender);
            }
            if (fields && Object.prototype.hasOwnProperty.call(fields, 'phoneticName')) {
                data.phoneticName = normalizeName(fields.phoneticName) || '';
            }
            if (fields && Object.prototype.hasOwnProperty.call(fields, 'birthday')) {
                const birthday = parseBirthday(fields.birthday);
                if (birthday === null) delete data.birthday;
                else data.birthday = birthday;
            }
            return asPromise((cb) => looper.save(cb)).then(() => {
                // Mirror phonetic edits through SSM so cloud enrollment stays aligned.
                if (fields && Object.prototype.hasOwnProperty.call(fields, 'phoneticName')) {
                    return asPromise((cb) => {
                        jibo.kb.loop.setPhoneticName(memberId, data.phoneticName || '', cb);
                    }).catch(() => null).then(() => keepFields(jibo, memberId, data));
                }
                return null;
            }).then(() => list());
        });
    });
}

function removePhotoAssets (looper) {
    const assets = (looper.getAssets && looper.getAssets('photo')) || [];
    if (!assets.length) {
        return Promise.resolve();
    }
    let chain = Promise.resolve();
    assets.forEach((asset) => {
        // removeAsset drops the record before deleting the file, so an already-missing file is fine to skip.
        chain = chain.then(() => asPromise((cb) => looper.removeAsset(asset, cb)).catch((err) => {
            if (!err || err.code !== 'ENOENT') throw err;
        }));
    });
    return chain;
}

// Someone removed is forgotten by face too, else Jibo keeps recognising them. The identity service drops them from
// the identifier it runs; jibo-sync-helper (root) drops the DeepID copy a robot keeps after switching to ResNet.
// Best effort: a person never enrolled, or an older BEnch without the helper, must not block the removal.
function forgetFace (jibo, memberId) {
    const live = jibo.ics ? asPromise((cb) => jibo.ics.removeIdentity({ name: memberId, kind: 'face' }, cb)).catch(() => null) : Promise.resolve();
    return live.then(() => new Promise((resolve) => {
        const req = require('http').request({ host: '127.0.0.1', port: 8494, method: 'POST', path: '/face-gone?id=' + encodeURIComponent(memberId) }, (res) => {
            res.resume();
            res.on('end', resolve);
        });
        req.setTimeout(10000, () => req.abort());
        req.on('error', () => resolve());
        req.end();
    }));
}

function removeMember (memberId) {
    if (!memberId) throw fail('memberId is required.', 400);
    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => {
        return Promise.all([
            asPromise((cb) => jibo.kb.loop.loadRoot(cb)),
            getUserNode(jibo, memberId)
        ]).then((results) => {
            const root = results[0];
            const looper = results[1];
            if (!root) throw fail('Loop root is unavailable.', 503);
            if (!canRemoveMember(looper)) {
                throw fail('Owner and robot members cannot be removed.', 400);
            }
            looper.data = looper.data || {};
            looper.data.status = 'removed';
            return removePhotoAssets(looper).then(() => {
                return asPromise((cb) => looper.save(cb));
            }).then(() => {
                root.removeEdges(looper, 'user');
                return asPromise((cb) => root.save(cb));
            }).then(() => forgetFace(jibo, memberId)).then(() => list());
        });
    });
}

function setOwner (memberId) {
    if (!memberId) throw fail('memberId is required.', 400);
    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => {
        return Promise.all([
            asPromise((cb) => jibo.kb.loop.loadRoot(cb)),
            asPromise((cb) => jibo.kb.loop.loadLoop(cb)),
            getUserNode(jibo, memberId)
        ]).then((results) => {
            const root = results[0];
            const loop = results[1] || [];
            const target = results[2];
            if (!root) throw fail('Loop root is unavailable.', 503);
            if (isRobotMember(target)) {
                throw fail('The robot cannot be the loop owner.', 400);
            }
            const status = (target.data && target.data.status) || '';
            if (status === 'removed' || status === 'declined') {
                throw fail('That member is not an active loop member.', 400);
            }
            if (isOwnerMember(target)) {
                return list();
            }

            const ownerEdgeIds = root.getEdges('owner') || [];
            const demote = [];
            loop.forEach((looper) => {
                if (isOwnerMember(looper) || ownerEdgeIds.indexOf(looper.id || looper._id) !== -1) {
                    if ((looper.id || looper._id) !== (target.id || target._id)) {
                        demote.push(looper);
                    }
                }
            });

            demote.forEach((looper) => {
                looper.data = looper.data || {};
                looper.data.type = 'member';
            });
            target.data = target.data || {};
            target.data.type = 'owner';

            root.clearEdges('owner');
            root.addEdges(target, 'owner');
            if (target.data.accountId) {
                root.data = root.data || {};
                root.data.owner = target.data.accountId;
            }

            let chain = Promise.resolve();
            demote.forEach((looper) => {
                chain = chain.then(() => asPromise((cb) => looper.save(cb)));
            });
            return chain
                .then(() => asPromise((cb) => target.save(cb)))
                .then(() => asPromise((cb) => root.save(cb)))
                .then(() => list());
        });
    });
}

// An OOBE/new robot has no people yet; give it a placeholder owner so loop-dependent features work.
// The owner renames it in BEacon › People. Runs at BEacon start; a loop with any person is left alone.
const PLACEHOLDER_OWNER = { firstName: 'FirstName', lastName: 'LastName' };

function ensureOwner () {
    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => loadRootAndLoop(jibo)).then((results) => {
        const root = results[0];
        const people = (results[1] || []).filter((looper) => {
            const status = (looper.data && looper.data.status) || '';
            return !isRobotMember(looper) && status !== 'removed' && status !== 'declined';
        });
        if (!root || people.length) return false;
        const node = jibo.kb.loop.createNode('user');
        node.type = 'user';
        node.data = {
            firstName: PLACEHOLDER_OWNER.firstName,
            lastName: PLACEHOLDER_OWNER.lastName,
            gender: 'unknown',
            type: 'owner',
            status: 'accepted',
            enrolled: { face: false, voice: false }
        };
        root.addEdges(node, 'user');
        root.clearEdges('owner');
        root.addEdges(node, 'owner');
        return asPromise((cb) => node.save(cb))
            .then(() => asPromise((cb) => root.save(cb)))
            .then(() => true);
    });
}

/** Members still marked invited/pending (e.g. from the old Jibo app) are accepted: there is no app left to accept them in. */
function acceptInvites () {
    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => loadRootAndLoop(jibo)).then((results) => {
        if (!results[0]) return null; // the KB hasn't loaded the loop yet (early boot)
        const pending = (results[1] || []).filter((looper) => !isRobotMember(looper) && looper.data &&
            ['accepted', 'removed', 'declined'].indexOf(looper.data.status || 'accepted') < 0);
        return pending.reduce((chain, looper) => chain.then(() => {
            looper.data.status = 'accepted';
            return asPromise((cb) => looper.save(cb));
        }), Promise.resolve()).then(() => pending.length);
    });
}

/**
 * The cloud learns which robot a voice turn is from by the one loop member with an accountId: the robot
 * member (type robot, accountId = robot id). Loops made on the robot (OOBE PM) have none, so commute,
 * calendar etc. never find the robot's settings. Add it, or give an existing robot member the id.
 */
function ensureRobotMember (robotId) {
    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => loadRootAndLoop(jibo)).then((results) => {
        const root = results[0];
        const robots = (results[1] || []).filter(isRobotMember);
        if (!root) return null; // the KB hasn't loaded the loop yet (early boot)
        if (!robotId || robots.some((looper) => looper.data && looper.data.accountId)) return false;
        if (robots.length) {
            robots[0].data.accountId = robotId;
            return asPromise((cb) => robots[0].save(cb)).then(() => true);
        }
        const node = jibo.kb.loop.createNode('user');
        node.type = 'user';
        node.data = { firstName: 'Jibo', type: 'robot', status: 'accepted', accountId: robotId };
        root.addEdges(node, 'user');
        root.addEdges(node, 'robot');
        return asPromise((cb) => node.save(cb))
            .then(() => asPromise((cb) => root.save(cb)))
            .then(() => true);
    });
}

/**
 * Marks face/voice enrollment on the person's own node. The KB's setEnrollmentFace/Voice only tell the
 * cloud, and 5x1's cloud never writes the flag back, so JiboSync sets it here like BEacon's other edits.
 */
function setEnrolled (memberId, flags) {
    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => getUserNode(jibo, memberId)).then((looper) => {
        const data = looper.data || (looper.data = {});
        data.enrolled = Object.assign({ face: false, voice: false }, data.enrolled, flags);
        return asPromise((cb) => looper.save(cb));
    });
}

function setPhoneticName (memberId, phoneticName) {
    if (!memberId) throw fail('memberId is required.', 400);
    const value = phoneticName == null ? '' : String(phoneticName);
    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => {
        return asPromise((cb) => jibo.kb.loop.setPhoneticName(memberId, value, cb));
    }).then(() => list());
}

// In Be the loop KB is served by the robot's KB service, so a photo is an http://127.0.0.1 URL, not a file.
function fetchLocal (address) {
    return new Promise((resolve, reject) => {
        require('http').get(address, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => (res.statusCode === 200 ? resolve(Buffer.concat(chunks)) : reject(fail('Photo file is missing.', 404))));
        }).on('error', () => reject(fail('Photo file is missing.', 404)));
    });
}

/** Resolves with the member's photo (JPEG bytes). */
function readPhoto (memberId) {
    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => {
        return getUserNode(jibo, memberId).then((looper) => {
            const location = photoPathFor(looper);
            if (!location) throw fail('No photo for this member.', 404);
            if (location.indexOf('http') === 0) return fetchLocal(location);
            if (!paths.isFile(location)) throw fail('Photo file is missing.', 404);
            return fs.readFileSync(location);
        });
    });
}

function setPhoto (memberId, buffer) {
    if (!memberId) throw fail('memberId is required.', 400);
    if (!buffer || !buffer.length) throw fail('Photo body is required.', 400);
    if (buffer.length > PHOTO_MAX_BYTES) {
        throw fail('Photo is larger than the 2 MB limit.', 413);
    }
    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => {
        return getUserNode(jibo, memberId).then((looper) => {
            if (!canEditMember(looper)) {
                throw fail('The robot member cannot have a photo set here.', 400);
            }
            return removePhotoAssets(looper).then(() => {
                // Local file only — do not set data.photoUrl (LoopManager would HTTP-fetch it).
                if (looper.data && looper.data.photoUrl) {
                    delete looper.data.photoUrl;
                }
                const asset = looper.createAsset('photo', 'jpg');
                return asPromise((cb) => asset.save(buffer, cb)).then(() => {
                    return asPromise((cb) => looper.save(cb));
                });
            }).then(() => list());
        });
    });
}

function clearPhoto (memberId) {
    if (!memberId) throw fail('memberId is required.', 400);
    const jibo = ensureRobot();
    return jibo.kb.onInit().then(() => {
        return getUserNode(jibo, memberId).then((looper) => {
            if (!canEditMember(looper)) {
                throw fail('The robot member photo cannot be cleared here.', 400);
            }
            return removePhotoAssets(looper).then(() => {
                if (looper.data && looper.data.photoUrl) {
                    delete looper.data.photoUrl;
                }
                return asPromise((cb) => looper.save(cb));
            }).then(() => list());
        });
    });
}

module.exports = {
    acceptInvites,
    ensureOwner,
    ensureRobotMember,
    PLACEHOLDER_OWNER,
    list,
    findMember,
    addMember,
    createMember,
    updateMember,
    setRobotBirthday,
    removeMember,
    setOwner,
    setPhoneticName,
    setEnrolled,
    readPhoto,
    setPhoto,
    clearPhoto,
    PHOTO_MAX_BYTES
};
