#!/usr/bin/env python3
"""native-phrases.py <native-conversation.json.gz> <out.json> [samples per rule]
Samples sentences from the ORIGINAL Jibo NLU grammars that BEefy ships and parses itself (Data/native-conversation.json.gz,
packages/nlu/resources/grammar|rules|rules-src; reader ported from BEefy NativeGrammar.cs, same precedence: | joins only
its two neighbouring atoms). Wildcards ($*, $w03) become nothing, open slots (+$w, loop names) drop the sample, factory
word lists give a few real values. Output: {grammar name: [sentence, ...]}; BEefy then labels every sentence
(record-cloud.py), so nothing here decides what a sentence means."""
import gzip, itertools, json, random, re, sys

ROOT = 'packages/nlu/resources/'


class Open(Exception):
    """The sample needs a free word (+$w, a loop member): not a fixed sentence."""


def lex(src):
    src = src.replace('\u00a0', ' ').replace('\u2019', "'").replace('\u2018', "'")
    toks, i, n = [], 0, len(src)

    def until(end):
        nonlocal i
        v = []
        while i < n and src[i] != end:
            if src[i] == '\\' and i + 1 < n: i += 1
            v.append(src[i]); i += 1
        i += 1
        return ''.join(v)
    while i < n:
        c = src[i]; i += 1
        if c.isspace(): continue
        if c == '#' or (c == '/' and i < n and src[i] == '/'):
            while i < n and src[i] != '\n': i += 1
            continue
        if c == '!': toks.append(('directive', until(';'))); continue
        if c == "'": toks.append(('string', until("'"))); continue
        if c == '[':
            start, depth = i, 1
            while i < n and depth:
                depth += src[i] == '['; depth -= src[i] == ']'; i += 1
            toks.append(('class', src[start:i - 1])); continue
        if c == '{' and i < n and src[i] == '%':
            end = src.index('%}', i + 1); toks.append(('action', src[i + 1:end])); i = end + 2; continue
        if c == '$':
            if i < n and src[i] == '*': i += 1; toks.append(('star', '')); continue
            start = i
            while i < n and (src[i].isalnum() or src[i] in '_:-'): i += 1
            name = src[start:i]
            toks.append(('star', name[1:]) if len(name) > 1 and name[0] == 'w' and name[1:].isdigit() else ('ref', name)); continue
        if c in '~<':
            start = i
            while i < n and (src[i].isdigit() or src[i] == '.'): i += 1
            toks.append(('cost' if c == '~' else 'weight', src[start:i]))
            if c == '<' and i < n and src[i] == '>': i += 1
            continue
        if c == '+' and i < n and src[i] == '=': i += 1; toks.append(('+=', '')); continue
        if c == '@' and i < n and src[i] == '=': i += 1; toks.append(('=', '')); continue
        if c in '(){}|?=;,+*': toks.append((c, '')); continue
        w = [c]
        while i < n and not src[i].isspace() and src[i] not in '(){}|?=;,+*[]<>~':
            if src[i] == '\\' and i + 1 < n: i += 1
            w.append(src[i]); i += 1
        toks.append(('id', ''.join(w).replace('\\', '')))
    toks.append(('eof', ''))
    return toks


def read(src):
    """-> {rule name: node}; node = (type, value, children)."""
    toks, pos = lex(src), [0]
    peek = lambda: toks[pos[0]][0]

    def eat(kind=None):
        t = toks[pos[0]]; pos[0] += 1
        if kind and t[0] != kind: raise ValueError(f'expected {kind}, got {t}')
        return t

    def expression():
        items = []
        while peek() in ('id', 'string', '(', 'ref', 'star', '+', 'class', '?', '*', 'weight', ','):
            it = item()
            if peek() == '|':
                alts = [it]
                while peek() == '|': eat('|'); alts.append(item())
                it = ('alt', '', alts)
            items.append(it)
        if not items: raise ValueError('empty sequence')
        return items[0] if len(items) == 1 else ('seq', '', items)

    def item():
        if peek() == 'weight': eat(); return ('seq', '', [])
        prefixes = []
        while peek() in ('?', '+', '*'): prefixes.append(eat()[0])
        kind, val = eat()
        if kind == '(': atom = expression(); eat(')')
        elif kind == 'ref': atom = ('ref', val, [])
        elif kind == 'star': atom = ('star', val, [])
        elif kind in ('id', 'string'): atom = ('lit', val, [])
        elif kind == ',': atom = ('seq', '', [])
        elif kind == 'class': atom = read('TopRule = (' + val + ');')['TopRule'] if any(ch in val for ch in '$*+{') else ('class', val, [])
        else: raise ValueError(f'unexpected atom {kind} {val}')
        while peek() in ('{', 'action', 'cost'):
            if peek() in ('cost', 'action'): eat(); continue
            eat('{')
            while peek() != '}': eat()
            eat('}')
        for p in reversed(prefixes):
            atom = ('opt' if p == '?' else 'plus' if p == '+' else 'kleene', '', [atom])
        return atom
    rules = {}
    while peek() != 'eof':
        if peek() == 'directive': eat(); continue
        name = eat('id')[1]
        node = item() if peek() == 'class' else (eat('='), expression())[1]
        eat(';'); rules[name] = node
    return rules


def class_words(body):
    """'[what?(\\'s)]' -> {'what', "what's"} (same reading as BEefy ClassMatches)."""
    i = [0]

    def expr(stop=None):
        atoms, alt = [], False
        while i[0] < len(body) and body[i[0]] != stop:
            c = body[i[0]]; i[0] += 1
            if c.isspace(): continue
            if c == '|': alt = bool(atoms); continue
            opt = c == '?'
            if opt and i[0] < len(body): c = body[i[0]]; i[0] += 1
            if c == '(': a = expr(')'); i[0] += 1
            elif c == '\\' and i[0] < len(body): a = {body[i[0]]}; i[0] += 1
            else: a = {c}
            if opt: a = a | {''}
            if alt: atoms[-1] = atoms[-1] | a
            else: atoms.append(a)
            alt = False
        out = {''}
        for a in atoms: out = {x + y for x in out for y in a}
        return out
    return expr()


class Sampler:
    def __init__(self, files):
        self.files, self.shared, self.factories, self.words = files, {}, {}, {}
        for p, s in files.items():
            if p.startswith(ROOT + 'grammar/shared/') or p.startswith(ROOT + 'grammar/globals/'): self.shared.update(read(s))
            if (p.startswith(ROOT + 'factory/') or p.startswith(ROOT + 'factory-sources/')) and p.endswith('.grm'):
                self.factories[p.rsplit('/', 1)[1][:-4]] = read(s)
            if p.startswith(ROOT + 'factory-words/') and p.endswith('.txt'):
                self.words[p.rsplit('/', 1)[1][:-4]] = [l.strip().lower() for l in s.split('\n') if l.strip()]

    def gen(self, node, g, rng, depth=0):
        if depth > 60: raise Open()
        t, v, ch = node
        if t == 'lit': return [v.lower()]
        if t == 'class':
            opts = sorted(class_words(v)); return [rng.choice(opts)] if opts else []
        if t == 'star': return ['\x00']   # a dropped wildcard; mid-sentence ones make word salad (see sample)
        if t == 'seq': return [w for c in ch for w in self.gen(c, g, rng, depth + 1)]
        if t == 'alt': return self.gen(rng.choice(ch), g, rng, depth + 1)
        if t == 'opt': return self.gen(ch[0], g, rng, depth + 1) if rng.random() < .5 else []
        if t == 'plus': return self.gen(ch[0], g, rng, depth + 1)
        if t == 'kleene': return self.gen(ch[0], g, rng, depth + 1) if rng.random() < .3 else []
        if t == 'ref':
            if v == 'w' or v.lower() in ('loopmember', 'factory:loop_member'): raise Open()
            if v.startswith('factory:'):
                name = v[8:]
                if name in self.words: return [rng.choice(self.words[name][:200])]
                if name in self.factories: return self.gen(self.factories[name]['TopRule'], self.factories[name], rng, depth + 1)
                raise Open()
            name = v[7:] if v.startswith('handle:') else v
            target = g.get(name) or self.shared.get(name)
            if target is None: raise Open()
            return self.gen(target, g, rng, depth + 1)
        raise Open()

    def sample(self, node, g, n, rng):
        out = set()
        for _ in range(n * 4):
            try:
                words = ' '.join(self.gen(node, g, rng)).split()
            except (Open, RecursionError):
                continue
            while words and words[0] == '\x00': words.pop(0)
            while words and words[-1] == '\x00': words.pop()
            if '\x00' in words: continue   # "should i bring $w03 umbrella" without its words is not something people say
            if 0 < len(words) <= 14: out.add(' '.join(words))
            if len(out) >= n: break
        return out


def main():
    files = json.load(gzip.open(sys.argv[1]))['files']
    per_rule = int(sys.argv[3]) if len(sys.argv) > 3 else 30
    rng, s, out = random.Random(7), None, {}
    s = Sampler(files)
    for p, src in sorted(files.items()):
        # launch grammars only: what can be said right after "Hey Jibo" (skills' follow-up rules are their own listens)
        if not (p.endswith('/launch.rule') or p.startswith(ROOT + 'grammar/globals/')) or '/template-skill/' in p:
            continue
        name = p[len(ROOT):-5]
        try: g = read(src)
        except ValueError as e: print('skip', name, e, file=sys.stderr); continue
        got = set()
        if 'TopRule' in g: got |= s.sample(g['TopRule'], g, per_rule * 8, rng)
        for rule, node in g.items():   # every named rule that carries phrasing of its own (RULE_*, D_*)
            if rule != 'TopRule' and re.match(r'(RULE|D)_', rule): got |= s.sample(node, g, per_rule, rng)
        out[name] = sorted(got)
    json.dump(out, open(sys.argv[2], 'w'), indent=0)
    print(sum(len(v) for v in out.values()), 'sentences from', len(out), 'grammars', file=sys.stderr)


assert class_words("what?(\\'s)") == {'what', "what's"} and class_words('c|w|(sh)ould') == {'could', 'would', 'should'}
if __name__ == '__main__':
    main()
