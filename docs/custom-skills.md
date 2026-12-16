# Custom skills and main menu

Open **Store → Skills** in BEacon to install a skill. It becomes the first
button in Jibo's main menu. An installed card offers **Remove**, or **Update**
when a new published release or manifest version is available. Skills launch from the robot menu;
they have no theme Apply step. An open skill must be closed before removal.
Updates take effect on the next launch after leaving that skill.

Store's three-dot menu includes **Upload ZIP** (it installs a skill or theme based on the manifest's `type`) for local testing and
**Edit Main Menu**. The editor is also available under **More → Main Menu**.
Drag buttons to reorder; surrounding buttons slide into their new slots as you
move, and the dragged button settles into place when released. Escape cancels a
drag, and reduced-motion preferences disable sliding. Hover a skill over another for one second to create
a folder. Double-click a folder to widen its button to the right and show its
contents inside the same rounded container on a dark gray background. Neighboring
buttons make room, and folder contents wrap onto additional rows when they do
not fit across the editor.
Drop on a folder's center to move inside; its left and
right edges insert beside the folder. Empty folders are deleted. The Material
folder icon in the top-right corner opens settings for its name, highlight/shadow colors, and
stock icon or uploaded PNG (maximum 2 MB). Uploaded folder icons are scaled down
to fit within 330 × 330 pixels, preserving aspect ratio and transparency. Smaller
icons keep their size. Changes automatically save after five seconds without
another edit, once any active drag or folder dialog finishes. **Save** writes
immediately; failures keep edits available for retry. Jibo uses
it the next time the main menu opens. **Discard changes** reloads the saved
layout. Alt + arrow keys reorder a focused button within its current container;
Enter or Space toggles a focused folder.

## Package format

The store accepts `type: "skill"` alongside themes in both existing storefront
formats and single-repository sources. Bad Apple is the reference package:

```json
{
  "name": "Bad Apple",
  "version": "1.0.0",
  "supported": "3.2.0",
  "type": "skill",
  "themes": false,
  "buttonColor": "#58586D #282735"
}
```

`buttonColor` is a string containing one or two `#RRGGBB` colors, or an array
with the same values. The first is the highlight, the second the shadow. One
color applies to both; omission uses the default blue pair.

`permissions` lists what the skill needs beyond its own screen and files. Anything not
declared is blocked:

- `"microphone"`: listening (`jibo.jetstream.startLocalTurn` and similar), transcripts
  (`globalTurnResult`, `localTurnResult`, `skillRelaunch`), speaker IDs, `getUserMedia({ audio })`.
- `"camera"`: `jibo.media.takePhoto`, camera streams, stored photos, `getUserMedia({ video })`.
- `"background"`: run the package.json `jibo.background` script from boot.
- `"local-network"`: connect to other devices on the home network (private IP ranges, `.local`).
- `"jibo-apis"`: connect to Jibo's own services on the robot (`127.0.0.1`, `localhost`, the
  robot's own addresses, local sockets), including BEacon and helpers the skill starts.
- `"read-jibo-files"` / `"edit-jibo-files"`: files outside `/opt/jibo/Knowledge`.
- `"read-kb"` / `"edit-kb"`: the Knowledge base outside the skill's own section, on disk
  or through `jibo.kb`. Its own section is `/opt/jibo/Knowledge/<skill-name>` and KB slice
  `/<skill-name>` (`@be/pizza` -> `pizza`); it can always read its own installed files.
- `"run-programs"`: start programs (`child_process`). A program can do anything, so this
  is full access; BEacon says so when asking.

The internet needs no permission. The owner is asked before a skill with permissions
installs (BEacon shows what each one allows); updates keep what was agreed, and new
permissions are asked again. Microphone and camera work only while the skill's own screen
is open, for as long as it stays open; a background script never gets them while the
screen is closed (it can call `api.open()` first). A blocked call throws an error naming
the missing permission, and transcript events are not delivered.

This stops skills from reaching these by accident or casually. Skills still run inside
Jibo's own program, so a deliberately malicious skill can get around it (for example
through native code); only install skills from people you trust.

`menuButton` is an optional boolean. Omission or `true` gives the skill a main-menu
button. Set `"menuButton": false` for skills launched only by voice (or by another
skill): no button appears and the menu editor does not offer one.

`phrases` is an optional list of 1 to 20 launch phrases, for example
`"phrases": ["buy a pizza", "order a pizza"]`. Saying "Hey Jibo, buy a pizza"
opens the skill. Matching happens on the robot as soon as the ZIP is uploaded;
nothing is sent to or installed on the cloud. The whole phrase must match, ignoring
case, punctuation, a leading "Jibo", "please" and "can you". If two skills share a
phrase, the one installed first wins.

A phrase can have `{slots}` that match any words: with `"phrases": ["call {name}"]`,
"Hey Jibo, call Jackson" opens the skill, and its `open(result)` gets
`result.nlu.entities.name === "jackson"` (lower case, no punctuation; `result.asr.text`
has what was said). Slots need a word between them (`"text {name} saying {message}"`).

A phrase must start with words specific to the skill: everyday opening words such as
"what", "can", "is", "tell me about", "play" or "set" do not count, and a phrase cannot
start with a slot. So `"call {name}"` and `"play pac man"` work, but `"can {request}"`,
`"what is {thing}"` and `"play {game}"` are rejected, because they would take requests
meant for Jibo or other skills.

`themes` is an optional boolean. Omission or `true` allows the active custom
theme as usual. Set `"themes": false` to use stock buttons, menu layouts,
backgrounds, animation artwork, and animation sounds while the skill runs.
The custom eye remains active, including its size, closed/blinking artwork,
and listening variant. A skill's own colors and assets are preserved.
The selected theme resumes when the skill closes, including forced closes
and failed launches. This is temporary runtime behavior; it does not change
the user's saved theme selection. The policy begins before preload so the
first view loads with the correct styling. Updating a skill's manifest takes
effect when the new installed revision is launched.

The ZIP contains `manifest.json`, a required `icon.png`, optional `banner.png`
and `README.md`, and the built skill. Its `package.json` may sit beside the
manifest or inside one immediate skill folder, such as `bad-apple/`. A GitHub
ZIP may wrap everything in one enclosing directory. Exactly one package root
is required; dependency packages deeper inside `node_modules/` are supported.

The package must have a unique name `@be/<skill-name>`, `jibo.type` of
`asset-pack`, and a relative JavaScript `main` (default `index.js`) present in
the ZIP. It cannot overwrite built-in skill packages. Ship compiled output,
resources, videos, and any dependencies not supplied by BEam. The installer
never runs npm, build commands, or package lifecycle scripts. Skill JavaScript
runs in the robot process when loaded; this is intentionally executable content.
Theme ZIPs retain their prohibition on executable files.

A skill must set `supported` to **3.2.0 or newer**. Skills with an older or missing `supported` are turned off
(no menu button, no launch phrases, no background script, can't be opened or installed) and BEacon says their
developer needs to update them. Themes and voices are not affected.
`supported` remains the minimum installed **jibo-tbd package version**. Equal
and newer versions are accepted; known older versions block installation and
launch. Missing version metadata is shown as unverified. User-facing messages
say "Needs version …" without exposing the internal package name.

GitHub downloads use the latest published stable release. The Store prefers
an attached ZIP (name it `<repository>.zip` when attaching several ZIPs), or
uses the release tag's source ZIP if there is no attached ZIP. The manifest,
README, and banner are read from that release tag, and the package manifest
must match. Repositories without a published release report an error.
Drafts, prereleases, and unreleased branch changes are excluded. GitHub sign-in is required to access the Store, and API errors are
reported without falling back to anonymous Git requests. Repository metadata/stars are
cached for an hour and release metadata for ten minutes; Store automatically refreshes
hourly. Unavailable stars display `—`. GitHub owners are shown beneath
theme and skill titles. The Skills page displays the requested malware and
official-store review notice; custom sources/uploads are not claimed to be
reviewed by the official store.

## Settings

A skill can list settings in `manifest.json`. BEacon then shows a **Settings** button on the skill's Store card
(next to Remove) that opens a popup with one field per setting:

```json
"settings": [
  { "id": "background", "type": "image", "label": "Background picture", "description": "Shown behind the clock." },
  { "id": "alarm", "type": "music", "label": "Alarm sound" },
  { "id": "petName", "type": "text", "label": "Pet name", "default": "Blob", "maxLength": 20 },
  { "id": "loud", "type": "boolean", "label": "Loud mode", "default": false },
  { "id": "speed", "type": "slider", "label": "Speed", "min": 1, "max": 10, "step": 1, "default": 5 }
]
```

- Up to 20 settings. `id`: letters, numbers, `_` and `-`, unique. `label`: up to 60 characters. `description` is optional.
- `image`: png, jpg, gif or webp, up to 10 MB. `music`: mp3, m4a, aac, wav or ogg, up to 30 MB. Files upload as soon as
  they are chosen.
- `text` (`maxLength` 1–1000, default 200), `boolean`, `slider` (`min`, `max`, `step`; `default` between them) are
  saved with the popup's Save button.

The skill reads its values from its own Knowledge folder, which needs no permission:
`/opt/jibo/Knowledge/<skill>/settings.json` (`<skill>` is the package name without `@be/`). It holds
`{ "<id>": value }`; image and music values are the absolute path of the chosen file (in `settings/` beside it), or
`null`. Settings never set are missing from the file, so use your manifest's defaults. Read it when the skill opens,
so changes apply the next time it starts. Settings stay when the skill is updated or removed.

## Proactive offers

A skill can ask Jibo to suggest it. Right after Jibo greets someone he sees, he may say one of the skill's
lines as a yes/no question; "yes" (or the Yes button) opens the skill, "no" or silence does nothing. List the
lines in `manifest.json`:

```json
{
  "name": "Daily Wordle",
  "version": "1.0.0",
  "supported": "3.2.0",
  "type": "skill",
  "proactive": [
    { "say": "Hey! Want to play your daily Wordle?", "hours": [8, 21], "entities": { "mode": "daily" } },
    { "say": "Zane, ready to beat yesterday's Wordle?", "person": "Zane" }
  ]
}
```

- `say` (required): up to 100 characters of plain words and `. , ! ? ' -`. Jibo says it as written and shows it
  above Yes/No buttons. Markup, `$`, `{`, `<`, `&` and quotes are rejected at install.
- `hours` (optional): `[from, to]` in whole hours of Jibo's local time, `to` not included. `[21, 2]` wraps past
  midnight.
- `person` (optional): only for that loop member (the first name Jibo says for them).
- `entities` (optional): up to 10 short text values handed to the skill.
- 1 to 3 lines per skill.

On yes the skill's `open(result)` gets `result.nlu.intent === 'proactive'` and `result.nlu.entities` = the
line's `entities` (`{}` without them):

```js
open(result) {
    const daily = result && result.nlu && result.nlu.intent === 'proactive' && result.nlu.entities.mode === 'daily';
    this.startGame(daily ? todaysPuzzle() : null);
}
```

To stop asking, for example once today's puzzle is solved, the skill writes
`/opt/jibo/Knowledge/<skill>/proactive.json` (its own folder, no permission needed):

```js
const fs = require('fs'), dir = '/opt/jibo/Knowledge/daily-wordle';
const midnight = new Date(); midnight.setHours(24, 0, 0, 0);
try { fs.mkdirSync(dir); } catch (e) { /* already there */ }
fs.writeFileSync(dir + '/proactive.json', JSON.stringify({ quietUntil: midnight.getTime() }));
```

When Jibo asks, so skills can't nag:

- Only right after he greets someone he sees, and only when no built-in offer (word of the day, personal report,
  date facts, update notes) wants that moment: skill offers rank below all of them.
- Never during Do Not Disturb, while people are talking nearby, or while AirPlay or Home Assistant audio plays.
- At most one skill offer per person every 4 hours (across all skills), and each line at most once a day per person.
  When several skills qualify, the one asked longest ago goes first.
- Only installed, compatible skills. The owner can turn one skill's offers off in its **Settings** popup (BEam adds
  "Jibo may suggest this skill" to every skill with `proactive`), or all of them under **Etc › Skill suggestions**.

Store reviewers check the wording (it names the skill or its game, doesn't pretend to be Jibo's own feature or
another skill, no ads, links or pressure, fine for kids), that `hours` and `person` make sense, and that `open`
works both for `intent === 'proactive'` and a normal launch.

## Background scripts

A skill can keep a small script running while it is closed, for example to wait
for an incoming call and then show its own screen. Name it in the skill's
`package.json`:

```json
"jibo": { "type": "asset-pack", "main": "index.html", "background": "background.js" }
```

BEam starts the script when Jibo boots, or right away when the skill is
installed or updated. It has no screen. It exports `start(api)` and may export
`stop()`, which runs when the skill is removed or updated:

```js
exports.start = function (api) {
    // ...when a call comes in:
    api.open({ caller: 'Zoe' });
};
exports.stop = function () { /* close sockets, clear timers */ };
```

- `api.open(data)` opens the skill over whatever is on screen. The skill's
  `open(result)` gets `result.nlu.intent === 'background'` and
  `result.nlu.entities === data`. Returns `false` if the skill is already open.
- `api.isOpen()` tells whether the skill's screen is showing; `api.isIdle()`
  whether nothing else is open, for skills that should wait their turn.
- `api.skillId`, `api.rootPath` and `api.log.info/warn/error` (tagged with the skill id).

The path must stay inside the skill. A script that throws on start is logged
and skipped; it does not affect Jibo or other skills. Incompatible skills do
not start.

## On-screen keyboard

`be.keyboard.open(options)` shows Jibo's keyboard (the one in Settings › Wi-Fi)
full screen on black, with a text field and an optional white prompt above it.
It returns a promise of the typed text, or `null` if the user swipes down or the
skill is closed meanwhile. Your own view is current again when it resolves.

```js
if (global.be && be.keyboard) {   // older BEam has no keyboard
    be.keyboard.open({ prompt: 'Search', placeholder: 'Song or artist', text: lastSearch })
        .then((text) => { if (text !== null) search(text); });
}
```

Options, all optional: `prompt` (text above the field), `placeholder` (grey, shown
while the field is empty), `text` (already typed), `min`/`max` (length limits;
Done is disabled below `min`, `max` defaults to 63).

## Persistence and failures

Robot data lives outside the BEam distribution:

```
/opt/jibo/Knowledge/beacon/skills/state.json
/opt/jibo/Knowledge/beacon/skills/packages/<revision>/
/opt/jibo/Knowledge/beacon/menu/layout.json
/opt/jibo/Knowledge/beacon/menu/icons/
```

Development checkouts use `/tmp/beam-beacon/` as the base. Sources and cached
catalogs remain in the existing `themes/state.json` so both categories share
storefront management. Removing a source preserves installed packages. Skills
and layouts survive robot restarts and BEam updates and work offline.
Old skill revisions are retained for running instances and cleaned on restart.
Failed ZIP validation/downloads preserve the previous installation, report the
error and release the operation queue for retry. ZIP limits are 32 MB compressed,
64 MB expanded, and 1,024 entries; unsafe paths, duplicate names, links, special
files, checksum errors, and malformed icons/banners are rejected.

Menu layouts store references to installed/built-in buttons, not executable
actions. Folder names, colors, icons, duplicate IDs, nesting and counts are
validated on save. Existing Fun stuff and Personal Report folders seed the
first editor view. New installations are inserted ahead of existing root
items; updates preserve placement, and removal prunes empty folders. Native
MenuView renders all folders, keeping theme styles and either native or smooth
scrolling. Each saved layout/folder has its own view ID to prevent the SDK from
reusing stale menu buttons.

## APIs and validation

- `GET /api/skills` includes built-in and custom inventory.
- `GET /api/skills/custom` returns installed custom packages.
- `POST /api/skills/install` accepts `entryId` and optional `requestId`.
- `GET /api/skills/progress?id=…` returns download progress/errors.
- `PUT /api/skills/upload?name=…` accepts raw ZIP bytes.
- `PUT /api/store/upload?name=…` accepts raw ZIP bytes and installs a skill or theme according to `manifest.json` `type`; the response adds `type`.
- `DELETE /api/skills?id=…` removes a custom skill.
- `GET/POST /api/skill-offers` reads/sets `{ "enabled": true|false }`, the global switch for proactive offers.
- `GET /api/skills/asset?id=…&name=icon.png` serves icons/banners.
- `GET /api/menu` returns layout, available buttons and stock icons.
- `POST /api/menu` accepts `{ "tree": […] }` and returns the saved layout.
- `GET /api/menu/icon?name=…` serves a validated stock/custom folder icon.
- `PUT /api/menu/icon` accepts raw PNG bytes with both dimensions at most 330 pixels
  and returns an icon identifier. The editor resizes larger images before upload.

Run `node tests/custom-skills.test.js`, `node tests/custom-skills-http.test.js`,
`node tests/custom-skills-node6.test.js`,
`node tests/menu-runtime.test.js`, and `node tests/menu-editor-browser.test.js`
(the browser test requires Playwright/Chromium). Also run the theme regression
tests; the existing theme installer, shared MenuView styling, and store APIs
are reused. Physical robot playback and touch testing remain necessary before
release.
