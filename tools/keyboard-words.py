# Builds @be/be/keyboard-words.txt: one word a line, most used first, then up to three words that often follow it.
# python3 tools/keyboard-words.py @be/be/keyboard-words.txt <folder> with these in the folder:
#   w1.txt      https://norvig.com/ngrams/count_1w.txt
#   en50.txt    https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/en/en_50k.txt
#   eng.tsv.bz2 https://downloads.tatoeba.org/exports/per_language/eng/eng_sentences.tsv.bz2
#   bad.txt     https://raw.githubusercontent.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words/master/en
import re, sys
here = sys.argv[2].rstrip('/') + '/'
bad = {w.strip().lower() for w in open(here + 'bad.txt')}
bad = {w for w in bad if ' ' not in w} | set('''damn goddamn hell crap piss pissed bitches fucked fuckin fucker fucks shitty bullshit asshole assholes bastards whores sluts dicks cocks nigga niggas porn sexy nude naked rape raped rapist penis vagina boobs tits'''.split())
rude = re.compile('fuck|shit|nigg|cunt|porn|bitch|whore|faggot|slut')
web = {}
for l in open(here + 'w1.txt'):
    w, n = l.split(); web[w] = int(n)
total = sum(web.values())
subs = {}
for l in open(here + 'en50.txt'):
    w, n = l.split()
    if re.fullmatch('[a-z]+', w) and w in web and (len(w) > 1 or w in 'ai') and w not in bad and not rude.search(w): subs[w] = int(n)
S = sum(subs.values())
fix = "don't can't won't didn't doesn't isn't wasn't aren't weren't couldn't wouldn't shouldn't haven't hasn't hadn't i'm i've you're you've they're they've we've that's what's it's he's she's there's here's let's who's where's how's i'll you'll we'll they'll it'll i'd you'd they'd".split()
stub = {w.replace("'", '') for w in fix} | {w.split("'")[0] for w in fix if w.split("'")[0].endswith('n') and w.split("'")[0] != 'can'} | set('ll ve re im ya th st nd rd gonna'.split()) - {'gonna'}
score = {w: n / S + web[w] / total for w, n in subs.items() if w not in stub}
two = {w for w in score if len(w) == 2} - set('am an as at be by do go he hi if in is it me my no of oh ok on or so to tv up us we pm ex ax'.split())
for w in two: del score[w]
for i, w in enumerate(fix): score[w] = 0.0016 - i * 0.00003
score.update(jibo=.0009, wifi=.00005, youtube=.00005, spotify=.00005, plex=.00002, minecraft=.00002)
words = sorted(score, key=lambda w: -score[w])[:15000]; keep = set(words); NAMES = {'tom', 'mary', 'john', 'layla', 'sami', 'ziri', 'yanni', 'boston', 'tom\'s'}  # Tatoeba's example people
nxt = {}
import bz2, collections
for l in bz2.open(here + 'eng.tsv.bz2', 'rt'):
    for part in re.split(r'[.,!?;:"()]+', l.rstrip('\n').split('\t')[2].replace('\u2019', "'").lower()):
        ws = re.findall(r"[a-z0-9']+", part)
        for x, y in zip(ws, ws[1:]):
            if x in keep and y in keep and y not in NAMES: nxt.setdefault(x, collections.Counter())[y] += 1
pick = lambda a: [w for w, n in nxt.get(a, collections.Counter()).most_common(3) if n > 2]
out = open(sys.argv[1], 'w'); [out.write(' '.join([w] + pick(w)) + '\n') for w in words]; out.close()
