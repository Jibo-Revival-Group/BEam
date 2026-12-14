# BEam

> **Part of [5x1](https://www.5x1.com), the free public Jibo server and the easiest and quickest way for beginners to revive Jibo: unlike other services, there is no account to set up, and no self-hosting.** BEam is the on-robot skills and themes, plus BEacon, the control panel in your browser.
> New to Jibo revival? Start with [How do I revive my Jibo?](https://www.5x1.com/revive-jibo.html) and the [setup guide](https://jibo.guide). See also [Is 5x1 safe?](https://www.5x1.com/is-5x1-safe.html) and the [privacy policy](https://www.5x1.com/privacy.html).
> **Free forever:** 5x1's hosted services will stay free, with every feature included: no subscription, no paid tier and no account. The free AI in Agent Mode has a fair-use limit (50 requests per 30 minutes per robot) so the servers can stay free for everyone.

On-robot skills for the BE family. BEefy hands these launches to the robot by skill id. The ids below are the ones BEefy redirects to:

- `@be/be` is the host pack
- `@be/radio`, `@be/gallery`, `@be/bad-apple`, `@be/word-of-the-day`

This is a collection of system-skills. It is intended to work well in 2026, while still staying true to the 2016 design.

These skills are based off Jibo 1.9.2

Here are a few things these skills change:

- Versions are now 3.x.x
- Added a few Be Skills
- Changed 2d eye to 3d eye
- `@be/*` skill packs live under `@be/be/skills/` (not under `node_modules`); Be resolves them via `jibo.skillsRoot`

## Layout

```text
@be/
  be/                # host only (what SSM lists / launches)
  skills/            # idle, main-menu, music, be-framework, …
    idle/
    main-menu/
    …
```

Be resolves `@be/<name>` from `jibo.skillsRoot` → `@be/be/skills/`. Packs live
inside the Be host pack (not as siblings of `be` under `@be/`), so system-manager
only lists `@be/be` as a launchable skill and OTA of `@be/be` ships the packs.

## New Be Skills

- Recipes (aka Cooking): moved to the Store as its own skill ([JiboRecipes](https://github.com/ZaneThePython/JiboRecipes))
- Music: Say “Hey Jibo, play Yes I'm A Mess” to search and play songs online, with video or album layouts. See [built-in music](docs/examples/music.md).
- Bad Apple: Bad Apple!! PV fullscreen on the face; swipe down to exit
- Doom: (paused) Playable shareware DOOM — not currently on the menu

## BEacon

Be starts a web control panel on **port 8123**. Open `http://<jibo-ip>:8123` from
any device on your network to watch and touch Jibo's screen, browse custom theme storefronts, upload theme ZIPs, change Jibo's face
and standard menus, see what skills are loaded, and update BEam.

See [docs/beacon.md](docs/beacon.md).

## Documentation

See [docs/README.md](docs/README.md) for how to create, build, and deploy Be skills.

## Fresh-robot storage

Be prepares missing Knowledge and BEacon directories before loading
skills or cleanup modules, and prepares them again before opening a skill.
BEacon recreates its data directory when accessed. The standalone
`@be/be/runtime-state.js` helper matches BEnch's runtime helper so BEam can prepare
its own storage without depending on an installed BEnch helper.

New preferences use existing defaults (Fahrenheit and camera streaming enabled).
Music libraries start empty, the built-in eye remains available, and integrations
stay unpaired until configured. Existing settings, user media, identity and
calibration are preserved; malformed settings are reported without being reset.
PM selects normal mode; BEnch prepares local service credentials.

Run `node tests/runtime-state.test.js` to exercise standalone initialization and
missing-directory recovery without robot hardware.
