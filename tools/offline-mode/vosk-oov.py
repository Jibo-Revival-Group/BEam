#!/usr/bin/env python3
"""vosk-oov.py <words.json> <out oov.json> <vosk-model-small-en-us-0.15 dir>
The words the recognizer's model can't say (Vosk logs them while compiling a grammar). Run it with a Python that has
vosk (python3 -m venv v && v/bin/pip install vosk)."""
import json, subprocess, sys
code = '''
import vosk, json, sys
vosk.SetLogLevel(0)
vosk.KaldiRecognizer(vosk.Model(sys.argv[2]), 16000, json.dumps(json.load(open(sys.argv[1]))))
'''
words = json.load(open(sys.argv[1]))
r = subprocess.run([sys.executable, "-c", code, sys.argv[1], sys.argv[3]], capture_output=True, text=True)
if r.returncode: sys.exit(r.stderr)
oov = sorted({l.split("vocabulary:")[1].strip()[1:-1] for l in r.stderr.splitlines() if "missing in vocabulary" in l})
json.dump(oov, open(sys.argv[2], "w")); print(len(words), "words,", len(oov), "oov")
