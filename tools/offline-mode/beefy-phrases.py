#!/usr/bin/env python3
"""beefy-phrases.py <BEefy checkout> <out.json>
Every utterance-like string literal in BEefy's NLU (IntentRouting/IntentParsing/AsrCommandCatalog/NluIntentCatalog and
the other routing services) and in its tests (InlineData transcripts, test turns). BEefy then labels each one
(record-cloud.py); strings it doesn't understand are dropped there, so over-collecting here is harmless."""
import glob, json, re, sys

root = sys.argv[1]
paths = glob.glob(root + '/tests/**/*.cs', recursive=True) + glob.glob(root + '/src/Jibo.Cloud/dotnet/src/Jibo.Cloud.Application/Services/*.cs')
LIT = re.compile(r'"((?:[^"\\\n]|\\.){3,90})"')
WORDISH = re.compile(r"^[a-z][a-z' ,.?!-]*$")
out = set()
for p in paths:
    for m in LIT.finditer(open(p, encoding='utf-8', errors='replace').read()):
        s = m.group(1).replace("\\'", "'").replace('\u2019', "'").lower().strip()
        if not WORDISH.match(s): continue
        s = ' '.join(re.sub(r"[,.?!-]+", ' ', s).split())
        words = s.split()
        if 1 <= len(words) <= 14 and not any(len(w) > 18 for w in words):
            out.add(s)
json.dump(sorted(out), open(sys.argv[2], 'w'), indent=0)
print(len(out), 'strings from', len(paths), 'files', file=sys.stderr)
