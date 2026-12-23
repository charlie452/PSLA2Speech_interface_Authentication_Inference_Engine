"""Python bridge to the Prolog KRR engine (persistent worker, validated input, cached, restart-on-failure).
  interpret(words)            -> sentence for a word sequence
  best_sentence(candidates)   -> re-rank recognizer top-k guesses with KRR, then build the sentence"""
import atexit, functools, itertools, logging, math, os, queue, re, shutil, subprocess, threading
from pathlib import Path
from config import IDS

log = logging.getLogger("krr")
KB = Path(__file__).parent / "krr" / "psl_kb.pl"
KNOWN = set(IDS)
MAX_WORDS, MAX_COMBOS, TIMEOUT = 8, 800, 10.0
W_KRR, VALID_BONUS, INVALID_PENALTY, UNUSED_PENALTY = 1.0, 2.0, 1.0, 0.7
MIN_REL = 0.15     # KRR may only swap in a word whose probability is at least MIN_REL x the best guess's (see best_sentence)
_ID = re.compile(r"^[a-z_]+$")

class KRRError(RuntimeError): pass

def _swipl():
    p = shutil.which("swipl")
    if p: return p
    for c in (r"C:\Program Files\swipl\bin\swipl.exe", r"C:\Program Files (x86)\swipl\bin\swipl.exe", "/usr/bin/swipl"):
        if os.path.exists(c): return c
    raise KRRError("SWI-Prolog not found. Install it from swi-prolog.org and tick 'add to PATH'.")

class _Worker:
    """One long-lived `swipl` process. Protocol: send a Prolog list of word lists, read result lines until END."""
    def __init__(self):
        self.p, self.q, self.lock = None, queue.Queue(), threading.Lock()
    def _start(self):
        self.q = queue.Queue()
        self.p = subprocess.Popen([_swipl(), "-q", "-g", "serve", "-t", "halt", str(KB)],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=0)
        def reader(pipe, q):
            for line in iter(pipe.readline, b""): q.put(line.decode("utf8", "replace").rstrip("\r\n"))
            q.put(None)
        threading.Thread(target=reader, args=(self.p.stdout, self.q), daemon=True).start()
    def _alive(self): return self.p is not None and self.p.poll() is None
    def stop(self):
        if self.p is not None:
            try: self.p.stdin.close(); self.p.wait(timeout=2)
            except Exception: self.p.kill()
            self.p = None
    def _ask(self, term):
        self.p.stdin.write(term.encode("utf8")); self.p.stdin.flush()
        lines = []
        while True:
            try: line = self.q.get(timeout=TIMEOUT)
            except queue.Empty: raise KRRError("Prolog timed out")
            if line is None: raise KRRError("Prolog process died")
            if line == "END": return lines
            lines.append(line)
    def query(self, seqs):
        term = "[" + ",".join("[" + ",".join(s) + "]" for s in seqs) + "].\n"
        with self.lock:
            for attempt in (1, 2):
                try:
                    if not self._alive(): self._start()
                    return self._ask(term)
                except (KRRError, OSError) as e:
                    log.warning("KRR worker problem (%s), restarting", e)
                    self.stop()
                    if attempt == 2: raise KRRError(str(e))

_worker = _Worker()
atexit.register(_worker.stop)

def _parse(line):
    p = line.split("\t")
    if len(p) != 7 or p[3] == "error":
        return dict(valid=False, coh=0.0, frame="error", en="", ur="", unused=[])
    return dict(valid=p[1] == "1", coh=float(p[2]), frame=p[3], en=p[4], ur=p[5], unused=[u for u in p[6].split(",") if u])

def run_prolog(seqs):
    for s in seqs:
        for w in s:
            if w not in KNOWN or not _ID.match(w): raise KRRError(f"unknown word id: {w!r}")
    res = [_parse(l) for l in _worker.query(seqs)]
    if len(res) != len(seqs): raise KRRError("Prolog returned an incomplete answer")
    return res

def clean(words):
    """normalise ids, drop unknown words (returned separately), cap length"""
    ok, ignored = [], []
    for w in words:
        w = str(w).strip().lower()
        (ok if w in KNOWN else ignored).append(w)
    warn = []
    if len(ok) > MAX_WORDS: warn.append(f"only the first {MAX_WORDS} words were used"); ok = ok[:MAX_WORDS]
    return ok, ignored, warn

@functools.lru_cache(maxsize=4096)
def _interpret_cached(words):
    return run_prolog([list(words)])[0]

def interpret(words):
    ok, ignored, warn = clean(words)
    r = dict(_interpret_cached(tuple(ok))) if ok else dict(valid=False, coh=0.0, frame="empty", en="", ur="", unused=[])
    r.update(words=ok, ignored=ignored, warnings=warn)
    return r

def _norm_cands(cands):
    out, ignored = [], []
    for pos in cands:
        row = []
        for item in pos:
            w, p = (item["word"], item["prob"]) if isinstance(item, dict) else item
            w = str(w).strip().lower()
            if w in KNOWN: row.append((w, min(max(float(p), 1e-6), 1.0)))
            else: ignored.append(w)
        row = sorted(dict(row).items(), key=lambda t: -t[1])      # unique words, best first
        if row: out.append(row)
    return out, ignored

def best_sentence(cands, use_krr=True):
    """cands: one list per signed word: [(word_id, prob), ...]  (top-k from the classifier)."""
    top, ignored = _norm_cands(cands)
    warn = []
    if len(top) > MAX_WORDS: warn.append(f"only the first {MAX_WORDS} words were used"); top = top[:MAX_WORDS]
    if not top:
        return dict(valid=False, coh=0.0, frame="empty", en="", ur="", unused=[], words=[], ignored=ignored,
                    warnings=warn, reranked=False, alternatives=[])
    top1 = [c[0][0] for c in top]
    if len(top) == 1: use_krr = False                      # one word has no context: KRR must never replace what the classifier heard
    top = [[(w, p) for w, p in c if p >= MIN_REL * c[0][1]] for c in top]      # KRR only chooses between plausible words
    if not use_krr:
        r = interpret(top1); r.update(reranked=False, ignored=ignored, alternatives=[]); r["warnings"] += warn; return r
    n = len(top)
    k = next(k for k in (3, 2, 1) if k ** n <= MAX_COMBOS)           # full enumeration, no truncation bias
    combos = list(itertools.product(*[c[:k] for c in top]))
    res = run_prolog([[w for w, _ in c] for c in combos])
    scored = []
    for c, r in zip(combos, res):
        logp = sum(math.log(p) for _, p in c)
        coh = r["coh"] + (VALID_BONUS if r["valid"] else -INVALID_PENALTY) - UNUSED_PENALTY * len(r["unused"])
        scored.append((logp + W_KRR * coh, logp, [w for w, _ in c], r))
    scored.sort(key=lambda t: -t[0])
    score, logp, words, r = scored[0]
    r = dict(r); alts, seen = [], {r["en"]}
    for s, _, ws, rr in scored[1:]:
        if rr["en"] and rr["en"] not in seen:
            seen.add(rr["en"]); alts.append(dict(words=ws, en=rr["en"], ur=rr["ur"], score=round(s, 2)))
        if len(alts) == 2: break
    r.update(words=words, score=round(score, 2), logp=round(logp, 2), reranked=words != top1,
             ignored=ignored, warnings=warn, alternatives=alts)
    return r

def vocab(): return list(IDS)

def healthy():
    try: return interpret(["i", "sick"])["en"] == "I am sick."
    except Exception: return False
