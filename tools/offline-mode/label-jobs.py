#!/usr/bin/env python3
"""label-jobs.py <curated phrases.json> <native.json> <beefy.json> <oov.json> <out jobs.json>
The sentences to ask BEefy's engine about (label.js), at one neutral local time (a Wednesday noon with no holiday):
every curated local/persona sentence without a slot and every way to open a skill, five phrasings per other slot value (build-commands.py uses the reply
the cloud parsed best for that value; polite forms do what their plain sentence does), and every harvested BEefy / original-grammar
sentence of 2+ words that the recognizer can say. internet/lan rows need no reply (they say the offline line)."""
import collections, json, random, sys

ISO = '2027-03-10T12:00:00-05:00'
curated, native, beefy, oov = (json.load(open(p)) for p in sys.argv[1:5])
oov = set(oov)
said = lambda s: not any(w in oov for w in s.split())
rng = random.Random(5)
jobs, seen = [], set()
def job(s):
    s = s.replace('jibo', 'gee bo')
    if s not in seen and said(s):
        seen.add(s); jobs.append([s, s.replace('gee bo', 'jibo'), ISO])

import importlib.util
spec = importlib.util.spec_from_file_location('commands', __file__.replace('label-jobs.py', 'commands.py'))
commands = importlib.util.module_from_spec(spec); spec.loader.exec_module(commands)
commands.variants = lambda s: []
base = {r[0] for r in commands.expand()}
by_slot = collections.defaultdict(list)
for s, command, tag, slot in curated:
    if tag not in ('local', 'persona') or s not in base: continue
    if slot and command != 'open_skill': by_slot[(command, slot)].append(s)
    else: job(s)
for key, ss in by_slot.items():
    for s in ss[:1] + rng.sample(ss[1:], min(4, len(ss) - 1)): job(s)
n_curated = len(jobs)
for s in sorted(beefy) + sorted({s for v in native.values() for s in v}):   # BEefy's own test phrasings first
    if len(s.split()) >= 2: job(s)
json.dump(jobs, open(sys.argv[5], 'w'))
print(len(jobs), 'jobs:', n_curated, 'curated,', len(jobs) - n_curated, 'harvested', file=sys.stderr)
