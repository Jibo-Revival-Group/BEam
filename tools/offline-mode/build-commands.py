#!/usr/bin/env python3
"""build-commands.py <phrases.json> <labels.json> <beefy.json> <oov.json> <out commands.json>
Builds local mode's sentence list (@be/be/offline-mode/commands.json): what Jibo can hear, and which sentence BEefy's language
engine (@be/be/offline-mode/nlu) is asked instead of it. labels.json is the engine's answer to each sentence (label.js).
(<out> is read first: its harvested sentences stay; oov.json: words the recognizer's model doesn't know, vosk-oov.py;
sentences with them are left out.)

Rows: [sentence, command, tag, slot, meaning or -1]; meanings: sentences. Curated rows (commands.py) keep their tag; harvested
sentences (beefy-phrases.py, native-phrases.py) become rows only when BEefy answers them on the robot (tag local) or with
its own lines (tag persona); those it answers from live data become tag internet, anything else (not understood, Home
Assistant, lookups) is left out. -1 = looked up on the web, or dispatch.js says why Jibo can't.
A meaning is mostly the sentence itself. It differs for polite and addressed forms (they mean their plain sentence) and
where BEefy understands another phrasing of the same command better ("wake me at one a m")."""
import collections, json, re, sys

ROUTED = 'globals/global_commands_launch'
LOOKUPS = {'knowledge_search', 'knowledge_search_not_found', 'chat', 'not_understood', 'requestCountToNumber',
           'ha_conversation', 'generalQuestions', 'idle', 'server_info', 'cloud_version', 'template_skill', 'personal_report_cancelled'}
# BEefy intents (harvested sentences) answered from live data -> dispatch.js's offline line for that category.
LIVE = [('weather', 'weather'), ('forecast', 'weather'), ('news', 'news'), ('headline', 'news'), ('sport', 'sports'),
        ('score', 'sports'), ('calendar', 'calendar'), ('commute', 'commute'), ('traffic', 'commute'),
        ('report', 'personal_report'), ('radio', 'radio'), ('music', 'music_stream'), ('song', 'music_stream'),
        ('wiki', 'knowledge'), ('knowledge', 'knowledge'), ('define', 'knowledge'), ('spell', 'knowledge'),
        ('math', 'knowledge'), ('convert', 'knowledge'), ('update', 'updates'), ('homeassistant', 'lan'), ('ha_', 'lan')]
# Spoken replies BEefy makes from live data (its "service is offline" lines here are not Jibo's answer).
LIVE_SPEECH = {'weather': 'weather', 'sports_score': 'sports', 'personal_report_opt_in': 'personal_report', 'image_search': 'knowledge',
               'calendar': 'calendar', 'news': 'news', 'define_word': 'knowledge', 'commute': 'commute', 'commute_setup': 'commute'}
# Commands whose sentences are different questions: one's answer is wrong for another ("are you married", "what do you eat").
MIXED = {'robot_feelings', 'robot_dream'}
# Chance: BEefy's intent -> our command.
COMPUTED = {'random_number': 'random_number', 'roll_dice': 'roll_dice', 'requestRollOneDie': 'roll_dice', 'requestRollTwoDice': 'roll_dice', 'requestFlipCoin': 'flip_coin'}


def sound(sentence):
    return ' '.join({'for': 'four', 'to': 'two', 'too': 'two'}.get(w, w) for w in sentence.split())   # matcher.js SAME


def play(reply):
    try: jcp = reply['action']['action']['config']['jcp']
    except (KeyError, TypeError): return None
    return (jcp.get('children') or [jcp])[0]['config'].get('play')   # a song is a SEQUENCE of lines


def classify(rec):
    """-> ('robot', reply) | ('speech', reply, key) | ('computed', command) | ('live', intent) | (None,)"""
    listen, action = (rec or {}).get('listen'), (rec or {}).get('action')
    if not listen: return (None,)
    nlu, match = listen.get('nlu') or {}, listen.get('match') or {}
    intent = nlu.get('intent')
    if not intent: return (None,)   # no input ("bye"): BEefy only closes the turn
    if rec.get('wanted') == 'sports' and intent in LOOKUPS: return ('live', 'sports_score')
    if intent in COMPUTED:
        return ('computed', COMPUTED[intent])
    p = play({'action': action})
    if match.get('skillID') == 'chitchat-skill' and p:   # songs, twerk: the robot plays them through Nimbus like every line
        match = {'intent': intent, 'rule': 'launch', 'score': 0.95, 'skillID': '@be/nimbus', 'onRobot': False, 'launch': True,
                 'cloudSkill': 'chitchat-skill', 'skipSurprises': True}
    reply = {'nlu': {k: nlu[k] for k in ('confidence', 'intent', 'rules', 'entities') if k in nlu}, 'match': match or None}
    if match.get('onRobot') is True or (not match.get('skillID') and ROUTED in (nlu.get('rules') or [])):
        return ('robot', reply)
    if match.get('skillID') == '@be/nimbus' and p and intent not in LOOKUPS and intent not in LIVE_SPEECH:
        # The first line at noon and what BEefy picked from tell apart replies that share an intent.
        return ('speech', reply, json.dumps([intent, nlu.get('entities') or {}, rec.get('choices') or [], p['esml']], sort_keys=True))
    return ('live', intent)


def live_category(intent):
    low = intent.lower()
    return LIVE_SPEECH.get(intent) or next((c for k, c in LIVE if k in low), None)


def load_rows(phrases, labels):
    """Curated rows + harvested sentences (label keys that aren't curated)."""
    rows = [tuple(r) for r in json.load(open(phrases))]
    cur = {r[0] for r in rows}
    harvested = [k for k in labels if k not in cur and not k.startswith('__')]
    return rows, harvested


def build(phrases, labels_path, beefy_phrases, oov_path, out):
    labels, oov = json.load(open(labels_path)), set(json.load(open(oov_path)))
    rows, harvested = load_rows(phrases, labels)
    said = lambda s: not any(w in oov for w in s.split())
    rows, harvested = [r for r in rows if said(r[0])], [s for s in harvested if said(s)]
    kinds = {s: classify(labels.get(s)) for s in [r[0] for r in rows] + harvested}
    # A polite or addressed form does what its plain sentence does ("hey jibo can you ..." can sound like a greeting to BEefy).
    import importlib.util
    spec = importlib.util.spec_from_file_location('commands', __file__.replace('build-commands.py', 'commands.py'))
    commands = importlib.util.module_from_spec(spec); spec.loader.exec_module(commands)
    polite, commands.variants = commands.variants, lambda s: []
    plain = {r[0] for r in commands.expand()}
    means = {}   # polite form -> its plain sentence
    for s in plain:
        for form in polite(s):
            if form not in plain and form not in means:
                means[form] = s
                kinds[form] = kinds.get(s) or (None,)

    def key(k):
        """What BEefy does with a sentence, to compare."""
        return json.dumps(k[1], sort_keys=True) if k[0] == 'robot' else k[2]

    meanings, index, example = [], {}, {}
    for s in [r[0] for r in rows] + harvested:
        if s not in means and kinds[s][0] in ('robot', 'speech'): example.setdefault(key(kinds[s]), s)
    def add(sentence):
        if sentence not in index:
            index[sentence] = len(meanings); meanings.append(sentence)
        return index[sentence]
    like = lambda what: add(example[what])   # the sentence that stands for all that BEefy answers alike

    skill_id = lambda reply: (reply.get('match') or {}).get('skillID')
    skill = lambda k: skill_id(k[1])
    GREETINGS = {'hello', 'good_morning', 'good_afternoon', 'good_evening', 'good_night', 'goodbye', 'welcome_back', 'whats_up', 'wake_up'}
    group, rolls = collections.defaultdict(collections.Counter), {}
    for s, command, tag, slot in rows:
        k = kinds[s]
        if s in means: continue
        if k[0] == 'robot' and (command in GREETINGS or skill(k) != '@be/greetings'): group[(command, slot, 'robot')][key(k)] += 1
        if k[0] == 'speech': group[(command, slot, 'speech')][key(k)] += 1
        if k[0] == 'computed' and k[1] == command: rolls.setdefault((command, slot), s)
    def richness(key):
        """How many slot values the cloud understood ("set an alarm for 7:30" beats the same words it read as just "set")."""
        return sum(1 for k, v in (json.loads(key)['nlu'].get('entities') or {}).items() if k not in ('domain', 'skill') and v not in (None, '', 'null'))

    def as_said(key, slot):
        """BEefy hears "two forty five in the morning" as p m: an alarm must be at the time the sentence says."""
        e = json.loads(key)['nlu'].get('entities') or {}
        return f"{e.get('time')}{e.get('ampm')}".startswith(slot)

    opens = collections.defaultdict(collections.Counter)   # skill id -> how BEefy opens it
    for (command, _, kind), replies_ in group.items():
        if command == 'open_skill' and kind == 'robot':
            for x, n in replies_.items(): opens[skill_id(json.loads(x))][x] += n
    out_rows, counts = [], collections.Counter()
    heard = {}   # as matcher.js hears it -> row: two sentences that sound the same would stop local speech
    for s, command, tag, slot in rows:
        idx = -1
        if tag in ('local', 'persona'):
            k = kinds[s]
            # "wake me at two ten at night" sounds like a greeting to BEefy.
            if k[0] == 'robot' and skill(k) == '@be/greetings' and command not in GREETINGS: k = (None,)
            robot, speech = group.get((command, slot, 'robot')), group.get((command, slot, 'speech'))
            # A command BEefy mostly runs on the robot runs there for every phrasing ("hey buddy what's the date" is the
            # date, though BEefy hears a greeting in it); one it mostly answers aloud keeps each phrasing's own answer.
            if command in COMPUTED.values():
                idx = add(rolls.get((command, slot)) or means.get(s, s))
            elif command == 'open_skill':
                if opens.get(slot): idx = like(opens[slot].most_common(1)[0][0])
                else: idx = add(next(r[0] for r in rows if r[1] == command and r[3] == slot))   # "open doom": BEefy doesn't know it and says so
            elif tag == 'local' and robot and sum(robot.values()) >= sum((speech or {}).values()):
                best = max(robot, key=lambda x: (as_said(x, slot), richness(x), robot[x]) if slot else (robot[x], richness(x)))
                # Its own answer unless that is a rare reading of this command ("i don't need the timer" starting one).
                own = not slot and k[0] == 'robot' and skill(k) == skill_id(json.loads(best)) and \
                    4 * sum(n for x, n in robot.items() if json.loads(x)['nlu']['intent'] == k[1]['nlu']['intent']) >= sum(robot.values())
                idx = like(key(k) if own else best)
            elif k[0] == 'speech':
                idx = like(key(k))
            elif k[0] == 'robot' and (tag == 'local' or not speech):   # "teach me something new" opening the gallery
                idx = like(key(k))
            elif speech and command not in MIXED:
                idx = like(speech.most_common(1)[0][0])
            elif robot:
                idx = like(max(robot, key=lambda x: (richness(x), robot[x])))
            if idx < 0: idx = add(means.get(s, s))
        row = [s, command, tag, slot, idx]
        twin = heard.setdefault(sound(s), row)
        if twin is not row:
            if twin[1:] != row[1:]: print('sounds the same, left out:', row, twin, file=sys.stderr)
            continue
        counts[tag] += 1
        out_rows.append(row)
    # The original grammars give dozens of odd phrasings of one question, and every sentence costs Jibo start-up time and
    # memory: of those only what the last table knew stays, new sentences come from BEefy's own phrasings (beefy.json).
    ours = {s.replace('jibo', 'gee bo') for s in json.load(open(beefy_phrases))}
    try: ours |= {r[0] for r in json.load(open(out))['rows']}
    except (OSError, ValueError): ours = set(harvested)   # no last table: all of them
    for s in sorted(harvested):
        if s not in ours: continue
        k = kinds[s]
        if sound(s) in heard or len(s.split()) < 2: continue
        if k[0] in ('robot', 'speech'):
            intent = k[1]['nlu'].get('intent', '')
            out_rows.append([s, 'beefy:' + intent, 'local' if k[0] == 'robot' else 'persona', '', like(key(k))])
        elif k[0] == 'computed':
            out_rows.append([s, k[1], 'local', '', add(s)])
        elif k[0] == 'live' and live_category(k[1]):
            cat = live_category(k[1])
            out_rows.append([s, cat, 'lan' if cat == 'lan' else 'internet', '', -1])
        else:
            continue
        heard[sound(s)] = out_rows[-1]
        counts[('harvested', out_rows[-1][2])] += 1

    strip = {'prefixes': sorted(set(commands.ADDRESS + commands.POLITE + commands.LETS), key=lambda p: -len(p.split())),
             'suffixes': sorted(set(commands.SUFFIXES), key=lambda p: -len(p.split()))}
    json.dump({'rows': out_rows, 'meanings': [m.replace('gee bo', 'jibo') for m in meanings], 'strip': strip}, open(out, 'w'), separators=(',', ':'))
    print(len(out_rows), 'sentences,', len(meanings), 'meanings;', dict(counts), file=sys.stderr)


if __name__ == '__main__': build(*sys.argv[1:])
