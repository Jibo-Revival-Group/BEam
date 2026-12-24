# Local mode (BEacon's 5x1 / local switch)

Jibo can understand a fixed set of commands and questions (~100k sentences: 94 hand-kept commands with their polite
forms, every MLB/NFL/NBA/NHL team, cities, genres, plus BEefy's own NLU phrasings) on the robot after "Hey Jibo", with
no turn sent to the 5x1 servers, and look things up on the web himself. Robot code: `@be/be/offline-mode/` (started from
`index.html`), setting in `/opt/jibo/Knowledge/beacon/offline-mode.json` (`{speech: 'cloud'|'jibo'}`; the first test
version's `{enabled: true}` reads as local).

- **For the UI** (`require('offline-mode')`): `mode()` -> `'5x1' | 'local'`; `setMode(mode)` -> Promise of `status()`,
  rejects with `err.status` 409 when the recognizer files aren't installed; `status()` -> Promise of
  `{mode, installed, running, outage, recent}`, outage `null | 'internet' | 'servers'` (always null in local mode).
- **local**: every turn stays on the robot, and nothing asks 5x1 anything (not even `/health`).
- **5x1 (default), automatic fallback**: local speech turns itself on while a background check (`https://<hub>/health`
  every 60 s, every 10 s during an outage; when it fails, `connectivitycheck.gstatic.com/generate_204` tells "no
  internet" from "5x1 down") says 5x1 is unreachable, or when a cloud turn fails or hasn't connected within 3 s / answered
  within 15 s of "Hey Jibo". That turn is heard again from the recognizer's recording (it marks the mic position at
  "Hey Jibo" and keeps 20 s), the cloud turn is cancelled and its late answer dropped, so a turn is never answered twice.
  Back to the cloud as soon as `/health` answers. The first reply heard locally in each outage ends with a notice ("By the
  way, I switched to local mode, because I can't reach the five ex one servers"; after the skill, for launches like the
  clock), but not on lines that already say why.
- **What Jibo can't do** ("play the radio", "check your calendar"): `generate_204` is asked at that moment. No internet: "I'm
  offline, so I can't ...". Internet works: "I'm in local mode, so I can't ...". Several lines each.
- Every list of lines (BEefy's, web answers, these) is picked from at random, never the same line twice in a row.
- Airplane mode is gone: a robot that still had it on gets Wi-Fi and Bluetooth back as they were, once.

## Answers from the web (`web.js`)

Only services that need no key, with BEefy's wording, order and cards; at most 6.5 s in all, since Nimbus gives up after 8.
Weather and news are BEefy's own report code: the engine is asked once to learn what it would look up (`requests`), `web.js`
fetches that, and the engine is asked again with it (`answer(text, context, look)`), so the random intros, remarks, changes since
yesterday, newsreader voice, sign-off and "service is down" lines are the server's. The engine gets a plain sentence ("what's the
weather in ohio tomorrow", "tell me the tech news") made from what was heard, because the sentence list has forms BEefy can't read.
A failed lookup says a friendly line. Requests carry the question (or the home's coordinates, rounded to about a
kilometre) and `User-Agent: 5x1-Jibo/1.0`, never the robot's id, name or serial.

| What | Service | Terms to know |
| --- | --- | --- |
| Weather, time elsewhere | Open-Meteo forecast (yesterday included) + geocoding (states and countries: Wikidata) | Free for non-commercial use without ads or subscriptions, under 10,000 calls a day per IP; data CC BY 4.0, credit wanted (on the card). If 5x1 ever charges, buy their plan or move to api.met.no (commercial use allowed, but no geocoding, daily highs or time zones). |
| Sports | ESPN's public site API | Undocumented; refuses agents with a URL in them. |
| News | Google News RSS | Headlines only: the photos BEefy shows need a 4 MB page per topic, too much for Jibo. |
| Facts | Wikidata, Wikipedia, MusicBrainz | MusicBrainz: one request a second, often "busy". |
| Definitions, fun facts | freedictionaryapi.com, uselessfacts.jsph.pl | Without an answer a recorded fact is told. |

Left out: Home Assistant, calendar, commute, personal report, radio, music, pictures. (Sums, unit conversions, spelling, dates and
questions about Jibo or his household need no web: BEefy's engine works them out on the robot, see below.)

## How a local turn goes

1. While it's on, `offline-mode/index.js` holds jetstream's hotword mode at `HJ_Only`: jetstream still hears
   "Hey Jibo" but opens no cloud listen. (Idle resets hotword modes whenever it comes back; the module takes it again.)
2. On `hjHeard` it asks the recognizer (`offline-asr`, Vosk small-en-us 0.15 with this grammar) to listen
   on the mic (`MediaIn`, after echo cancellation; it keeps 0.15 s from before the request).
3. `matcher.js` picks the nearest command sentence (word edits, for/four and to/two/too alike, score >= 0.75, no
   tie between different outcomes, nothing with `[unk]`). Polite and addressed forms ("hey jibo can you please ...
   thanks") are stripped and matched again (>= 0.8), so they work for every slot value.
   A question that is no command ("what is the capital of friends": the grammar bends the words but keeps how it
   starts) is decoded once more from the same recording with the model's whole vocabulary (`listen open again`). Those
   words are only looked up, never run as a command. If that takes over 1.5 s Jibo says he is looking, and a new
   "Hey Jibo" cancels it. An older `offline-asr` answers FAILED to it, and then the first words are looked up.
4. `dispatch.js` gives the sentence's meaning (`commands.json`) to BEefy's own language engine (`nlu/`), or marks it as something
   to look up (`live`), and `index.js` emits what jetstream + SSM would: `globalTurnResult`, then `skill-launch` /
   `skill-relaunch` / `global` on `jibo.globalEvents`; spoken replies are handed to Nimbus through `getCloudSkillResponse`.
   The engine gets the robot's CONTEXT like the cloud does (who is there, names, birthdays, home, local time), and picks its
   lines at random with BEefy's weights. Words that are no recognizer's guess (menu tiles, the second listen) go to it as they are.
   Skills' yes/no questions (`startLocalTurn` with a `yes_no` rule) are answered on the robot too; other skill
   follow-ups hear the command list: the skill gets no-input and a command said there runs. Main-menu text turns
   (`mimicGlobalTurn`) are matched the same way.

## Files on the robot

`@be/be/offline-mode/asr/` (79 MB, part of BEam, so it comes with installs and updates): `bin/offline-asr` (build.sh), `lib/` (Ubuntu's armhf
`ld-linux-armhf.so.3 libc.so.6 libm.so.6 libstdc++.so.6 libgcc_s.so.1 libatomic.so.1` from
`/usr/arm-linux-gnueabihf/lib`, plus `libvosk.so` from the Vosk 0.3.45 armv7l release: Vosk needs a newer glibc than
Jibo's 2.20, so it runs under that loader), `model/` (vosk-model-small-en-us-0.15 unpacked). The recognizer
is only in memory in local mode, or while 5x1 fails two checks or the Wi-Fi is off for a minute (gone again after 30 s of 5x1 answering); without `bin/` and `model/` local mode can't be chosen and turns go to
the cloud (if they vanish while it is chosen, Jibo says so instead).

Second listen, measured on this project's x86 host (84 spoken questions, 2.9 s each): about 0.6 s for the first question,
0.1-0.25 s on average, against 0.07-0.1 s for the command grammar; 68 of 84 word for word. Memory 152 MB at rest as before, +60 MB after 20
questions, when it starts afresh, and about +80 MB after 200. On Jibo it is not measured yet; expect several seconds (a full-vocabulary benchmark on
him took 7 s per command, process start included).

`warm.raw` is a few spoken questions (16 kHz mono S16) that the second listen's recognizer hears in the background at
start-up: without it the first question takes 11 s on Jibo, with a warm one about 2 s. Any speech will do, e.g.
`espeak-ng -v en-us -w a.wav "..." && ffmpeg -i a.wav -ar 16000 -ac 1 -f s16le warm.raw`.

In `model/conf/model.conf`, the pauses that end a turn are longer than the model's own (0.5 / 0.75 / 1.0), which cut people
off mid-sentence: `rule2` 0.8, `rule3` 1.0, `rule4` 1.2 (`--endpoint.ruleN.min-trailing-silence`).

## BEefy's language engine on the robot (`@be/be/offline-mode/nlu/`)

`port-nlu` (C#, uses the compiler inside the .NET 10 SDK, downloads nothing) translates what a "Hey Jibo" turn reaches in BEefy to
JavaScript for Node 6, rule for rule in the same order, and takes the data from a published BEefy. Never edit these by hand:

| File | |
| --- | --- |
| `engine.js` | BEefy's C# (understanding, replies, wire shapes) |
| `data.json`, `mims.txt` | replies, holidays, units, manifests, word lists; `mims.txt` stays on disk, a line is read when it is needed |
| `grammar.json`, `eq_words.txt` | the original launch grammars and sound-alikes |

By hand: `runtime.js` (the .NET library as far as the engine uses it), `grammar.js` (a fast matcher for the grammars; BEefy's own takes
seconds to minutes on long sentences), `index.js` (stands in for the server: session, lookups, random picks, warm-up).
`Replacements.cs` lists what is not translated. A new .NET call in BEefy fails with "$B.X is not a function": add it to `runtime.js`.

Words he can't place get no match, as from the cloud: `@be/idle` shows them and looks confused (it says so only a few times a day).
Only after a question's second listen, when Nimbus is already open, he says BEefy's "I don't understand."; a turn without words
settles like the cloud's.

Not ported: the AI classifiers and AI answers, Home Assistant, verification codes, "repeat that", and what people told BEefy to remember.
Different on purpose: how long until a holiday or birthday is always the clock skill's (`UNTIL` in `index.js`); BEefy gives up on a
grammar after 250,000 steps, so on sentences of 14 words and more Jibo may understand something BEefy doesn't; "this weekend" is
Saturday's weather (BEefy: the day after tomorrow); places outside the US are named without their country code;
"what is the loop" doesn't list the names, which BEefy takes from its account.

After a BEefy change (a new .NET call that `runtime.js` lacks only fails when it runs, so try the sentences that reach it):

    dotnet publish <BEefy>/src/Jibo.Cloud/dotnet/src/Jibo.Cloud.Api -c Release -o <published>
    dotnet run -c Release --project port-nlu -- <BEefy> <published> ../../@be/be/offline-mode/nlu
    node ../../tests/local-mode-nlu.test.js                  # against recorded BEefy replies

To compare with a real BEefy again: `record-cloud.py` (see its header; `beefy-lines.patch`, applied to a throwaway copy, makes BEefy
take the first line of each list) records replies to any list of sentences; set `nlu.choose = items => items[0]` and compare `nlu.answer(text, context)`.

## Rebuilding the sentence list

What Jibo can hear, and which sentence the engine is asked for it. Needs the Vosk model for the vocabulary check.

    G=<BEefy>/src/Jibo.Cloud/dotnet/src/Jibo.Cloud.Application/Data/native-conversation.json.gz
    python3 commands.py phrases.json                        # hand-kept sentences + command/tag/slot
    python3 beefy-phrases.py <BEefy> beefy.json             # utterance strings in BEefy's NLU code and tests
    python3 native-phrases.py $G native.json 40             # samples of the original Jibo launch grammars
    python3 vosk-oov.py words.json oov.json                 # words the small model can't say (all words of the above)
    python3 label-jobs.py phrases.json native.json beefy.json oov.json jobs.json
    node label.js jobs.json labels.json                     # what the engine makes of each (about 5 minutes)
    python3 build-commands.py phrases.json labels.json beefy.json oov.json ../../@be/be/offline-mode/commands.json

Tags: `local` = done on the robot as the cloud would; `persona` = BEefy's fixed answer lines (Jibo questions,
chit-chat, jokes, fun facts, stories); `internet` (weather, news, sports, calendar, commute, personal report,
radio, music, knowledge lookups, updates) and `lan` (Home Assistant, which the cloud understands before Jibo sends the
command) are looked up by `web.js` or answered with why Jibo can't. Tests: `node tests/offline-mode.test.js`,
`node tests/local-mode-web.test.js`, `node tests/local-mode-nlu.test.js`
(the first one's fixture is the benchmark clips decoded with this grammar: re-decode when the sentence list changes).
