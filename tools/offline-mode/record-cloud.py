#!/usr/bin/env python3
"""record-cloud.py <jobs.json> <out.json> [workers]
record-cloud.py merge <out.json> <part.json>...   (parts recorded by separate BEefys; an answer beats a gap)
Sends text turns (CLIENT_ASR, like mimicGlobalTurn) to a BEefy on $BEEFY_URL (ws://127.0.0.1:5099) and saves each reply:
{key: {"listen": LISTEN.data, "action": SKILL_ACTION.data, "types": [...]}}.
jobs.json: [[key, text, iso local time or null], ...] (label-jobs.py); BEefy answers for that local
time (greetings, part of day).
Where BEefy picks one of several lines at random, a job with a 4th item (true) asks for every one of them (keys "<key>|0-3");
the reply carries "choices" (the sizes of the lists BEefy picked from) and "weight" (a line it picks more or less often).
That needs BEefy built with beefy-lines.patch (git apply; it only replaces the random pick for these robot ids) and the
same OPENJIBO_CHOICES=<file> (an existing one) for BEefy and this script. HTTPS_PROXY=http://127.0.0.1:9 keeps BEefy's lookups
off the internet and is faster, but then whatever it asks ESPN first gets no reply: ask those again without it. Run BEefy at the prod commit from its checkout (so the state paths resolve), e.g.
  OpenJibo__State__PersistencePath=$PWD/state/cloud.json OpenJibo__PersonalMemory__PersistencePath=$PWD/state/pm.json \\
  OpenJibo__Deployment__Mode=self-hosted-isolated OPENJIBO_ALLOW_TOKENLESS_SINGLE_ROBOT_HUB=true \\
  OpenJibo__Stt__EnableLocalWhisperCpp=false OpenJibo__Stt__EnableWhisperServer=false ASPNETCORE_URLS=http://127.0.0.1:5099 \\
  OpenJibo__FunFacts__UselessFacts__BaseUrl=http://127.0.0.1:9 OPENJIBO_CHOICES=$PWD/state/choices.tsv \\
  dotnet out/Jibo.Cloud.Api.dll
One fresh robot id per turn, so no follow-up state leaks between turns. Resumable (re-run to fill gaps). BEefy answers
one turn at a time (~3/s), so for big job lists run several BEefys on other ports and split the jobs. The fun fact URL
is off so that BEefy tells its own facts, not today's from the internet."""
import asyncio, json, os, sys, urllib.request, uuid
import websockets

answered = lambda r: bool(r and (r.get('listen') or r.get('action')))
if sys.argv[1] == 'merge':
    merged = {}
    for part in sys.argv[3:]:
        for key, rec in json.load(open(part)).items():
            if not answered(merged.get(key)): merged[key] = rec
    json.dump(merged, open(sys.argv[2], 'w'))
    sys.exit(print(len(merged), 'merged,', sum(not answered(r) for r in merged.values()), 'without an answer'))

JOBS = json.load(open(sys.argv[1]))
OUT = sys.argv[2]
MAX_LINES = 400   # per job; BEefy's longest list has far fewer
try:
    done = json.load(open(OUT))
except Exception:
    done = {}

CHOICES = open(os.environ['OPENJIBO_CHOICES']) if os.environ.get('OPENJIBO_CHOICES') else None
sizes, weights, partial = {}, {}, ''
def picked(robot):
    """What BEefy wrote about this turn's random picks -> (list sizes, weight)."""
    global partial
    *lines, partial = (partial + (CHOICES.read() if CHOICES else '')).split('\n')
    for line in lines:
        who, *what = line.split('\t')
        if what[0] == 'weight': weights[who] = weights.get(who, 1) * float(what[1])
        else: sizes.setdefault(who, []).append(int(what[0]))
    return sizes.pop(robot, []), weights.pop(robot, 1)

def unpaired(url, action):
    """Answers BEefy's Home Assistant question as a robot without one does, so that BEefy goes on by itself."""
    body = json.dumps({'callbackToken': action['callbackToken'], 'success': False, 'message': 'pairing_required'}).encode()
    urllib.request.urlopen(urllib.request.Request(url.replace('ws', 'http', 1) + action['callbackPath'], body, {'Content-Type': 'application/json'})).read()

async def turn(text, iso=None, robot=None, path=''):
    robot = robot or 'Offline-Sim-' + uuid.uuid4().hex[:8] + '-p' + path
    tid = 'tid-offline-' + uuid.uuid4().hex[:12]
    url = os.environ.get('BEEFY_URL', 'ws://127.0.0.1:5099')
    async with websockets.connect(url + '/v1/listen', open_timeout=10, max_size=None,
                                  additional_headers={'x-jibo-transid': tid}) as w:
        context = {'general': {'robotID': robot}}
        if iso: context['runtime'] = {'location': {'iso': iso}, 'beta': True}   # beta: its clock knows the holidays, as this build's does
        await w.send(json.dumps({'type': 'CONTEXT', 'transID': tid, 'data': context}))
        await w.send(json.dumps({'type': 'LISTEN', 'transID': tid, 'data': {'hotphrase': True, 'rules': ['launch', 'globals/global_commands_launch']}}))
        await w.send(json.dumps({'type': 'CLIENT_ASR', 'transID': tid, 'data': {'text': text}}))
        res = {'listen': None, 'action': None, 'types': []}
        try:
            while True:
                m = json.loads(await asyncio.wait_for(w.recv(), 20))   # BEefy queues turns; a busy one takes seconds
                res['types'].append(m.get('type'))
                if m.get('type') == 'LISTEN': res['listen'] = m.get('data')
                if ((m.get('data') or {}).get('skill') or {}).get('id') == '@be/homeassistant':
                    await asyncio.get_running_loop().run_in_executor(None, unpaired, url, m['data']['action']); continue
                if m.get('type') in ('SKILL_ACTION', 'SKILL_REDIRECT'): res['action'] = m.get('data'); break
                lm = (res['listen'] or {}).get('match') or {}
                if m.get('type') == 'EOS' and res['listen'] is not None and lm.get('onRobot') is not False: break
        except (asyncio.TimeoutError, websockets.ConnectionClosed):
            pass
        choices, weight = picked(robot)
        if choices: res['choices'] = choices
        if weight != 1: res['weight'] = weight
        return res

async def worker(q):
    while True:
        try: key, text, iso, *every = q.get_nowait()
        except asyncio.QueueEmpty: return
        if not every or not every[0]: await ask(key, text, iso); continue
        # Every combination of picks once: [] is all first lines, then each later list's other lines.
        paths = [[]]
        for n, path in enumerate(paths):
            k = key + '|' + '-'.join(map(str, path))
            if missing(k): await ask(k, text, iso, '-'.join(map(str, path)))
            c = done[k].get('choices') or []
            paths += [path + [0] * (i - len(path)) + [v] for i in range(len(path), len(c)) for v in range(1, c[i])]
            if n + 1 >= MAX_LINES: print('more than', MAX_LINES, 'lines:', key, flush=True); break

def missing(key):
    # re-ask what got no answer at all (a timeout), once: "goodbye" really gets none
    old = done.get(key)
    return old is None or 'error' in old or (not answered(old) and not old.get('retried'))

async def ask(key, text, iso, path=''):
    for attempt in range(3):
        try:
            retried = key in done
            done[key] = await turn(text, iso, path=path)
            if retried: done[key]['retried'] = True
            return
        except Exception as e:
            done[key] = {'error': repr(e)}
            await asyncio.sleep(1)

async def main():
    # The cloud's answer to words it can't place.
    for attempt in range(3):   # a just-started BEefy can miss the first turn's timeout
        done['__not_understood__'] = await turn('purple monkey dishwasher', robot='Offline-Probe-Sim')
        if done['__not_understood__']['listen']: break
    assert done['__not_understood__']['listen']['nlu']['intent'] == 'not_understood', done['__not_understood__']
    q = asyncio.Queue()
    for job in JOBS:
        if len(job) > 3 and job[3] or missing(job[0]): q.put_nowait(job)
    print('todo', q.qsize(), flush=True)
    async def saver():
        while True:
            await asyncio.sleep(60); json.dump(done, open(OUT, 'w')); print('saved', len(done), flush=True)
    sv = asyncio.ensure_future(saver())
    await asyncio.gather(*[worker(q) for _ in range(int(sys.argv[3]) if len(sys.argv) > 3 else 4)])
    sv.cancel(); json.dump(done, open(OUT, 'w')); print('done', len(done))

asyncio.run(main())
