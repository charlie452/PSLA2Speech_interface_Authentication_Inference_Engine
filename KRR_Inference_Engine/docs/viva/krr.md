# Knowledge Representation & Reasoning — Viva Preparation Notes (PSL2Speech / PSL KRR Engine)

> Focus: the **corrected Prolog knowledge base (`psl_prototype_final/psl_prototype/krr/psl_kb.pl`)**, the Python bridge (`krr_engine.py`) and the 25-word vocabulary in `config.py`. These notes match the new engine that is now wired into PSL2Speech.

---

## 1. Project in one minute

PSL2Speech's camera pipeline goes:
`camera → MediaPipe hand landmarks → trained word classifier (top-3 guesses per sign) → Prolog KRR engine (re-ranks and builds a sentence) → Urdu speech`.

The **KRR engine** is a hand-written knowledge base in SWI-Prolog that:
1. **Scores semantic coherence** of candidate word sequences using domain membership and relatedness (medical/school/general).
2. **Re-ranks** the classifier's top-k candidates by combining classifier probability (`logp`) with KRR coherence/validity/unused-word score.
3. **Parses** the chosen word set into **frames** using order-free patterns with priorities and word classes (e.g. `status_sick`, `emergency_need`, `identity`, `location`, `exam_has`, `need`). It can solve **multiple sentences** from one sequence (e.g. `sick medicine` → "I am sick. I need medicine.") and infer an **implicit "I"** when the signer dropped the subject.
4. **Generates** English and Urdu sentences (SOV order and Urdu postpositions) and adds social wrappers (`salam`, `thanks`, `ok`, `goodbye`), time (`today`) and address terms (`doctor`, `teacher`).

**One-line viva answer:** *"The classifier handles noisy perception (landmarks → word probabilities); the KRR engine handles symbolic meaning — it represents word domains, relations, roles and grammar as Prolog facts and rules, uses logic/pattern matching to re-rank and interpret candidate words, and generates English and Urdu sentences from semantic frames."*

---

## 2. KRR fundamentals (definitions examiners expect)

### 2.1 Knowledge representation vs reasoning

- **Knowledge Representation (KR):** encoding facts, objects, relations, rules and constraints in a machine-processable form. Trade-off between **expressive power** and **computational tractability**.
- **Reasoning:** deriving conclusions from what is represented (inference). Example: `domain(doctor, medical)` and `rel(doctor, hospital)` let KRR judge `[doctor, hospital]` as coherent and choose frame `location(doctor, hospital)` → "The doctor is at the hospital."
- **Declarative vs procedural knowledge:** *what is true* (facts/rules) vs *how to solve a problem* (algorithm). Prolog lets us write declarative clauses; the engine handles unification and backtracking. In this project, facts/rules like `domain/2`, `rel/2`, `cls/2`, `pat/3`, `gen/4` are declarative; Python `best_sentence` controls candidate enumeration/re-ranking outside Prolog.

### 2.2 Knowledge base components (new engine)

| Component | Prolog predicate | Meaning |
| --- | --- | --- |
| **Domains** | `domain(W, medical \| school \| general)` | medical: doctor, hospital, patient, medicine, pain, sick, emergency; school: school, teacher, student, book, pen, exam, result, classroom; general: i, you, today, what, help, water, salam, thanks, ok, goodbye |
| **Relations** | `rel(A, B)` facts + `related(A,B) :- (rel(A,B) ; rel(B,A)), !.` | Associative common-sense links (symmetric closure): `rel(doctor, hospital)`, `rel(sick, medicine)`, `rel(student, book)`, `rel(exam, result)`, `rel(emergency, help)`, … |
| **Pair score** | `pair_score(A,B,S)` | Related words: `+1.0`; same non-general domain: `+0.5`; different non-general domains: `-0.7`; otherwise `0.0` |
| **Coherence** | `coherence(Ws, C)` | Sums `pair_score` over all unordered word pairs `A @< B` (`select(A, Ws, R), member(B, R)`), using `findall` + `sum_list` |
| **Word classes** | `cls(Class, W)` | `subj`: i, you, doctor, patient, teacher, student; `pron`: i, you; `role`: patient, teacher, student; `needable`: medicine, doctor, water, book, pen, help, result; `place`: hospital, school, classroom; `examplace`: school, classroom; `event`: exam, result; `haver`: i, you, student; `addr`: doctor, teacher; `needer`: patient, student |
| **Wrappers** | `wrapper(W)`, `post_word(W)` | `salam` goes before the core sentence; `thanks`, `ok`, `goodbye` go after it |
| **Lexicon / grammar helpers** | `nom_en/2`, `nom_ur/2`, `dat_ur/2`, `gen_ur/2`, `be_en/2`, `be_ur/2`, `have_en/2`, `need_en/2`, `obj_en/2`, `obj_ur/2`, `place_en/2`, `place_ur/2`, `role_en/2`, `addr_en/2`, `event_en/2`, `event_ur/2`, `wrap_en/2`, `wrap_ur/2`, `word_en/2`, `word_ur/2`, `ex_ur/2` | Fact predicates for English/Urdu word choice, agreement and postpositions (there is no single `w/4` lexicon predicate in the new KB; IDs/Urdu labels are also in `config.py`) |
| **Patterns / frames** | `pat(Name, Priority, Slots)` | 27 sentence patterns; each slot is a literal word (e.g. `emergency`, `today`) or a class (e.g. `subj`, `needable`). Slots match **in any order** |
| **Frame generation** | `gen(Name, MatchedWords, English, Urdu)` | Produces the English and Urdu sentence for each pattern |

**Vocabulary (25 IDs, order matches classifier output):**
`doctor, hospital, patient, medicine, pain, sick, emergency, help, school, teacher, student, book, pen, exam, result, classroom, i, you, today, what, salam, thanks, water, ok, goodbye`.
The shipped camera model recognises 21 (`CAMERA_ONLY`); `salam`, `thanks`, `water`, `goodbye` are provided as typed buttons in the app because the model has no training data for them.

### 2.3 Patterns in the new KB (`pat/3`)

| Pattern | Priority | Slots |
| --- | ---: | --- |
| `emergency_need` | 90 | `[emergency, needable]` |
| `emergency_place` | 85 | `[emergency, place]` |
| `emergency_alone` | 50 | `[emergency]` |
| `result_q_exam` | 95 | `[exam, result, what]` |
| `result_q` | 90 | `[result, what]` |
| `help_you` | 80 | `[you, help]` |
| `help_addr` | 75 | `[addr, help]` |
| `help_alone` | 50 | `[help]` |
| `status_sick` | 72 | `[subj, sick]` |
| `status_pain` | 72 | `[subj, pain]` |
| `ask_you` | 70 | `[you, what]` |
| `ask_i` | 70 | `[i, what]` |
| `ask_say` | 70 | `[addr, what]` |
| `ask_need` | 70 | `[needer, what]` |
| `ask_med` | 70 | `[medicine, what]` |
| `ask_emergency` | 70 | `[emergency, what]` |
| `ask_alone` | 30 | `[what]` |
| `identity` | 60 | `[pron, role]` |
| `location` | 60 | `[subj, place]` |
| `exam_has` | 60 | `[haver, exam]` |
| `exam_give` | 60 | `[teacher, exam]` |
| `exam_place` | 55 | `[exam, examplace]` |
| `schedule` | 55 | `[event, today]` |
| `doctor_patient` | 45 | `[doctor, patient]` |
| `teach` | 45 | `[teacher, student]` |
| `need` | 40 | `[subj, needable]` |
| `exam_alone` | 30 | `[exam]` |

### 2.4 Logic and inference theory mapped to the project

| Concept | Explanation | In our Prolog |
| --- | --- | --- |
| **Horn clause** | Rule `Head :- Body1, Body2.` with at most one positive literal; a fact is a clause with empty body | `pair_score(A,B,1.0) :- related(A,B), !.` |
| **First-order logic (FOL)** | Predicates, variables, constants, quantifiers; more expressive than propositional logic | `domain(W, medical)` binds variable `W` to each medical word |
| **Unification** | Matching terms by finding variable substitutions | Query `cls(subj, W)` yields `i`, `you`, `doctor`, `patient`, `teacher`, `student` on backtracking |
| **Modus ponens** | From `P` and `P → Q`, infer `Q` | If `related(A,B)` holds then `pair_score(A,B,1.0)` |
| **Resolution / SLD resolution** | Prove a goal by refuting its negation using clauses; Prolog uses backward-chaining SLD resolution with depth-first search | `best/7` proves pattern selection/goal clauses one by one |
| **Backward chaining** | Start from query/goal, work backwards to supporting facts | `interpret(Ws, r(...))` → `solve` → `best` → `take`/`slot_ok`/`gen` |
| **Forward chaining** | Start from facts, apply rules to derive new facts | Conceptually `related/2` derives symmetric links from `rel/2`; main execution is backward |
| **Backtracking** | Undo choices on failure and try next clause/binding | `take`/`select` tries every matching word for each slot; `gen` alternatives |
| **Cut (`!`)** | Commit to a choice and prune alternatives; makes predicates deterministic | `related(A,B) :- (rel(A,B);rel(B,A)), !.` cuts after first proof |
| **Negation as failure (`\+`)** | `\+ G` succeeds when `G` cannot be proved (closed-world assumption) | `\+ memberchk(Carry, Pool)`, `\+ memberchk(i, Cont)`, `D \== C` |
| **Closed-world assumption (CWA)** | Anything not provable is assumed false | Words not in `IDS`/classes/patterns are ignored/fallback; relations not listed are unrelated |
| **Open-world assumption** | Absence means unknown, not false | Contrast; real sign language variety would need an extensible ontology |
| **Built-ins** | `findall/3`, `member/2`, `memberchk/2`, `select/3`, `include/3`, `exclude/3`, `list_to_set/2`, `sum_list/2`, `sort/4`, `append/3`, `atomic_list_concat/3`, `format/2`, `delete/3` | Used throughout coherence, pattern matching, sentence assembly |
| **List/DCG** | Grammar rules for generation | No DCG; generation uses explicit `format/2` templates in `gen/4` and helper facts (`nom_en`, `place_ur`, …) |
| **Determinism / search control** | Bound search; avoid infinite loops | Max 8 words, max 800 candidate combos, `MAX_DEPTH = 3` solve recursion (`D < 3`), persistent worker timeout 10 s |

### 2.5 Why Prolog for KRR?

- Declarative rules, built-in **unification + backtracking + search**, good for symbolic reasoning and grammar.
- Knowledge is transparent/editable, unlike opaque ML weights; can explain the frame and sentence.
- Works with tiny data (25 words; hand-built KB) and integrates with Python classifier over a subprocess/HTTP bridge.
- **Limitations:** closed-world KB, handcrafted rules/priorities, simplified language coverage, no probabilistic reasoning inside Prolog, search can blow up with vocabulary size.

---

## 3. Coherence and re-ranking (new engine)

### 3.1 Pairwise coherence in Prolog

`coherence/2`:
1. For every unordered pair `(A, B)` from the word list (`A @< B`), compute `pair_score`:
   - **`+1.0`** if `rel/2` relates them (e.g. `doctor–hospital`, `sick–medicine`, `student–book`, `emergency–help`);
   - **`+0.5`** if both are in the **same non-general domain** (both medical or both school) even without an explicit `rel/2`;
   - **`-0.7`** if they are in **different non-general domains** (mixing medical and school vocabulary, e.g. `pain` + `exam`);
   - **`0.0`** otherwise (general word with anything, or unrelated general words).
2. Sum all pair scores → `C`.

**Examples:**

- `[doctor, hospital]`: `rel` → `+1.0`.
- `[sick, medicine]`: `rel(sick, medicine)` → `+1.0`.
- `[pain, exam]`: different non-general domains, no related link → `-0.7` (penalty for mixing domains).
- `[i, sick]`: `i` general, `sick` medical, no `rel` → `0.0`.

### 3.2 Re-ranking in `krr_engine.py`

- Input: one list per signed word, each with top-k `(word, probability)` candidates from the classifier.
- Normalise/cap (`MAX_WORDS = 8`, `MAX_COMBOS = 800`), drop unknown words (report `ignored`).
- **NEW safeguard:** KRR may only substitute a word whose probability is at least `MIN_REL = 0.15 ×` the top guess's probability for that position. This stops KRR replacing what the classifier clearly heard.
- **Single-word sequences are never re-ranked** (`if len(top) == 1: use_krr=False`) — with no context, don't let KRR overwrite the classifier.
- Enumerate top-k combinations (largest `k ∈ {3,2,1}` with `k^n ≤ 800`), call Prolog batch `best` once per sequence.
- Score each candidate:
  `score = logp + W_KRR × (coh + VALID_BONUS·valid − INVALID_PENALTY·invalid − UNUSED_PENALTY·|unused|)`
  where `logp = Σ log(prob)`, `W_KRR = 1.0`, `VALID_BONUS = 2.0`, `INVALID_PENALTY = 1.0`, `UNUSED_PENALTY = 0.7`.
- Highest score wins; up to two distinct alternative sentences returned.
- **Test example:** candidates `[[pen 0.5, doctor 0.45], [hospital 0.9]]` — with KRR the sentence becomes "The doctor is at the hospital." (coherent and valid beats the higher-probability but incoherent "pen hospital"); `use_krr=False` returns the classifier top-1 interpretation.

**Why combine ML + KRR?** Classifier probabilities capture perception; KRR captures meaning/coherence. Pure classifier top-1 can be acoustically likely but nonsensical; pure KRR cannot read landmarks and depends on classifier candidates. Hybrid neuro-symbolic scoring balances both.

---

## 4. Parsing words into frames (new KB)

### 4.1 Pattern matching (`take/4`, `slot_ok/2`, `best/7`, `solve/5`)

- A pattern is `pat(Name, Priority, Slots)`. Each slot matches either a **literal word** (`emergency`, `today`, `what`) or a **class** (`subj`, `needable`, …) via `slot_ok(Slot, W)`.
- `take(Slots, Pool, Matched, Rest)` uses `select/3` to consume a matching word from the pool, so **word order doesn't matter** (e.g. `sick i` and `i sick` both work).
- `best/7`:
  1. Optionally adds the carried subject `Carry` (implicit/previous subject) to the pool if it is not already there.
  2. Tries every `pat/3` whose slots can be matched (`take`), ensures the match uses at least one **real** word (not only the carried subject: `uses_real(Strip, W0)`), and calls `gen/4`.
  3. Computes `Score is length(W0) * 100 + Priority` — **longer/more-specific matches beat shorter ones; priority breaks ties**. Picks highest (`sort(1, @>=, Cands, ...)`).
- `solve/5` recursively picks the best pattern, removes its consumed words from the pool, carries the subject forward if the frame `carries(F)` (`status_sick`, `status_pain`, `identity`, `location`, `exam_has`, `need`, `ask_i`, `ask_you`), and repeats up to depth 3. This is how one gloss sequence can yield multiple sentences:
  - `sick medicine` → first `status_sick` with implicit `i` → then `need(i, medicine)` → **"I am sick. I need medicine."**
  - `i sick doctor` → `status_sick(i)` + `need(i, doctor)` → **"I am sick. I need a doctor."**
- **Reusable subject (`Carry`):** if a previous frame carries a subject and the next sentence drops it, Prolog reuses it. `sick medicine` also demonstrates this with the next frame.
- **Implicit "I" fallback:** if no sentence pattern matched but content words exist and `i` is absent, Prolog retries with `i` added. If that succeeds and uses the words (leaving only optionally `today`), it marks the frame with prefix `implicit_i_` and applies a small coherence penalty (`Coh is Coh0 - 0.5`, `Imp = 0.5`). Example: `sick medicine` → frame `implicit_i_status_sick`; `i medicine` → "I need medicine."
- **Unused words:** words left after solving (excluding `today`) are reported; they incur the `UNUSED_PENALTY` during re-ranking and show in UI (`teacher what school` → "What does the teacher say?" with `unused: ["school"]`).
- **Fallback:** if still no pattern matches and content is non-empty, `fallback/3` joins English/Urdu glosses with commas, `frame = fallback`, `valid = false` (`V=0`). Example: `pen book hospital school classroom` → *"Pen, book, ..."* invalid.

### 4.2 Sentence examples (from `tests/test_krr.py`)

| Gloss | English | Urdu | Frame |
| --- | --- | --- | --- |
| `i sick` | I am sick. | میں بیمار ہوں۔ | `status_sick` |
| `i medicine` | I need medicine. | مجھے دوا چاہیے۔ | `need` |
| `i doctor` | I need a doctor. | مجھے ڈاکٹر چاہیے۔ | `need` |
| `i pain` | I am in pain. | مجھے درد ہے۔ | `status_pain` |
| `patient sick` | The patient is sick. | مریض بیمار ہے۔ | `status_sick` |
| `teacher school` | The teacher is at school. | استاد اسکول میں ہے۔ | `location` |
| `student classroom` | The student is in the classroom. | طالب علم کلاس روم میں ہے۔ | `location` |
| `i student` | I am a student. | میں طالب علم ہوں۔ | `identity` |
| `student book` | The student needs a book. | طالب علم کو کتاب چاہیے۔ | `need` |
| `exam today` | The exam is today. | آج امتحان ہے۔ | `schedule` |
| `exam result what` | What is the exam result? | امتحان کا نتیجہ کیا ہے؟ | `result_q_exam` |
| `emergency help` | This is an emergency! I need help. | یہ ایمرجنسی ہے! مجھے مدد چاہیے۔ | `emergency_need` |
| `you help` | Can you help me? | کیا آپ میری مدد کر سکتے ہیں؟ | `help_you` |
| `doctor hospital` | The doctor is at the hospital. | ڈاکٹر ہسپتال میں ہے۔ | `location` |
| `sick medicine` | I am sick. I need medicine. | میں بیمار ہوں۔ مجھے دوا چاہیے۔ | `implicit_i_status_sick` |
| `salam i sick thanks` | Hello. I am sick. Thank you. | السلام علیکم۔ میں بیمار ہوں۔ شکریہ۔ | wrappers + `status_sick` |
| `i exam today` | Today, I have an exam. | آج میرا امتحان ہے۔ | `exam_has` + today |
| `i sick doctor` | I am sick. I need a doctor. | میں بیمار ہوں۔ مجھے ڈاکٹر چاہیے۔ | two sentences |
| `teacher what school` | What does the teacher say? | استاد کیا کہتے ہیں؟ | `ask_say`, unused `school` |
| `pen book hospital school classroom` | Pen, book, hospital, school, classroom. | قلم، کتاب، … | `fallback` (invalid) |

### 4.3 Wrappers and `today`

- `salam` is pulled into `Pre = [salam]` and its wrapper sentence is placed **before** the core sentence(s); `post_word` (`thanks`, `ok`, `goodbye`) go **after**.
- If only wrappers are present (e.g. `goodbye`), `Frame = greeting`, and English/Urdu contain the wrapper sentence(s). If the list is empty, `valid=False`, frame `greeting`, empty output.
- If `today` is left in `Rest` after solving, it is not treated as unused; instead the first sentence is prefixed with `"Today, "` and Urdu with `"آج "` (e.g. `i exam today` → "Today, I have an exam."). Otherwise `today` appears in `unused`.

---

## 5. Sentence generation (English + Urdu)

Each `gen(Name, MatchedWords, EN, UR)` clause builds output with `format/2` into atoms/strings:

- **Frame-specific templates:** 27 patterns including emergency, result questions, help requests, symptoms/pain, "what" questions, identity, location, exam, schedule, doctor–patient, teaching, needs, and exam-alone.
- **English agreement:** `be_en(i, am)`, `be_en(you, are)`, else `is`; `have_en` (`have`/`has`); `need_en` (`need`/`needs`); articles/objects via `obj_en` (`a doctor`, `a book`, `a pen`, `medicine`, `water`, `help`, `the result`); places `place_en(hospital, 'at the hospital')`, `place_en(school, 'at school')`, `place_en(classroom, 'in the classroom')`.
- **Urdu grammar:** explicit lexicons and postpositions — `nom_ur`, `dat_ur` (`مجھے`, `آپ کو`, noun + `کو`), `gen_ur` (`میرا`, `آپ کا`, noun + `کا`), `place_ur` (place + `میں`), `be_ur` (`ہوں`, `ہیں`, `ہے`), `obj_ur` (دوا، ڈاکٹر، پانی، کتاب، قلم، مدد، نتیجہ), `event_ur` (امتحان، نتیجہ). Urdu is **SOV** and sentence ends with `۔`; lists use `،`/`اور`.
- **Wrappers:** `wrap_en`/`wrap_ur` for Hello/Thank you/OK/Goodbye in both languages.
- **Casing/joining:** `up_first/2` capitalises the first letter; `low_first/2` lowers first letter except `I...` when prefixing "Today, "; `atomic_list_concat/3` joins sentence/wrapper atoms with spaces.
- **Why separate frame and realisation?** Separates *what the sentence means* (semantic frame) from *how it is worded* (English/Urdu grammar), making the KB modular and multilingual.

---

## 6. Python bridge engineering details

- **Persistent SWI-Prolog worker:** `krr_engine.py` starts `swipl -q -g serve -t halt psl_kb.pl`; sends a Prolog list of word lists; Prolog `serve` loop calls `answer/2` per sequence and prints TSV lines `index valid coherence frame english urdu unused`, ending with `END`.
- **Robustness:** thread lock serialises queries; 10 s timeout; on timeout/crash kills and restarts worker, retries once; raises `KRRError` on failure.
- **Input safety:** word IDs must be in `KNOWN` (from `config.IDS`) and match `^[a-z_]+$` before being sent to Prolog; max 8 words; combos capped at 800.
- **Caching:** `@functools.lru_cache(maxsize=4096)` for repeated `interpret` sequences.
- **API wrapper:** `psl_prototype_final/psl_prototype/api/server.py` exposes `/health` (calls `healthy()` → interprets `i sick` = "I am sick."), `/vocab`, `/vocabulary` (word + Urdu + domain for UI engine panel), `/interpret`, `/sentence`; optional `PSL_API_KEY` → required `X-API-Key`.
- **Web backend integration:** FastAPI service `backend/app/services/psl_engine.py` calls `http://127.0.0.1:8100` (configured by `PSL_ENGINE_URL`), toggle `PSL_ENGINE_ENABLED`, optional `PSL_ENGINE_API_KEY`. The live Vercel deployment has `PSL_ENGINE_ENABLED=false` because Vercel serverless doesn't provide SWI-Prolog; locally `run_engine.ps1` starts the new engine and the Live page shows **Online**.
- **Model side:** new zip ships `models/psl_model.joblib` and `metrics.json` (scikit-learn classifier pipeline) rather than old `.pt`; 21 camera-recognised signs in `CAMERA_ONLY`.

---

## 7. Evaluation and limitations

**Strengths:**

- Transparent, explainable symbolic reasoning: frame, coherence, unused words shown to user.
- Tiny-data friendly (handcrafted KB, 25 words) — no huge sentence corpus needed.
- Bilingual generation from same frames.
- Handles ambiguity/noisy classifier via candidate re-ranking + `MIN_REL` guard + single-word protection.
- Handles dropped subject (`implicit_i`), multi-sentence glosses, word-order variation, social wrappers and `today`.

**Limitations / future work:**

1. **Small vocabulary/closed world** (25 words; 21 recognised) — real PSL is far larger, has regional/dialect variation and non-manual features (facial expressions, mouthing) not modelled.
2. **Handcrafted patterns/priorities** — coverage limited to listed 27 patterns; scoring/priority weights (`+1.0`, `+0.5`, `-0.7`, coverage ×100 + priority, re-rank weights) manually tuned, not learned.
3. **No probabilistic reasoning in Prolog** — uncertainty handled outside by classifier log-probs; probabilistic logic programming (ProbLog/Markov Logic) could unify them.
4. **Simplified Urdu morphology** — gender/number agreement approximated (e.g. static `ہے/ہیں/ہوں`, limited `کا/کے` handling); needs richer morphological features/generator and native-speaker validation.
5. **Isolated signs only** — assumes pause between signs; continuous sign-language recognition is future work.
6. **Knowledge acquisition bottleneck** — adding words requires extending `IDS`, `URDU`, classes, patterns, `gen/4`, relations, tests; could use ontologies (WordNet/Urdu WordNet) and data-driven acquisition.
7. **No feedback learning** — corrections are not learned; could log validated sentences to tune weights/rules.
8. **Search/complexity** — `k^n` candidate enumeration bounded by 800 combos, max 8 words, solve depth 3; larger inputs need beam search/pruning.
9. **Model accuracy on real webcam** — trained on dictionary re-recordings; expect lower live accuracy; recording own clips improves it.
10. **Robustness/security** — validate IDs/length, keep engine on loopback, escape output/length-bound storage (web app handles).

---

## 8. Likely viva questions & model answers

1. **What is knowledge representation? Give examples from your project.**
   Encoding facts/rules about a domain so a machine can reason. In the new `psl_kb.pl`: `domain(doctor, medical)` (domain fact), `rel(doctor, hospital)` (relation), `cls(subj, doctor)` (class membership), `pat(status_sick, 72, [subj, sick])` (pattern), and rules like `pair_score(A,B,1.0) :- related(A,B), !.` (inference).

2. **What is the difference between a fact and a rule?**
   A fact is unconditionally true (`rel(sick, medicine).`). A rule derives a head from body goals (`related(A,B) :- (rel(A,B) ; rel(B,A)), !.`) — true only if body succeeds.

3. **Why is Prolog called a declarative/logic programming language?**
   You state *what* is true as logical clauses instead of coding control flow; Prolog's engine performs unification, backward chaining (SLD resolution) and backtracking to answer queries.

4. **Explain unification and backtracking with an example.**
   `cls(subj, W)` unifies `W` with each subject word (`i`, `you`, `doctor`, …). `take/4` uses `select/3` to try each matching word for a pattern slot; if a later slot fails, Prolog backtracks and tries another word. Cut `!` in `related/2` keeps symmetric closure deterministic.

5. **What is Horn-clause logic / SLD resolution?**
   A Horn clause has at most one positive literal: `H :- B1, …, Bn.` SLD resolution is Prolog's backward-chaining resolution strategy: to prove goal `H`, select a clause whose head unifies with `H` and prove body goals depth-first with backtracking.

6. **Forward vs backward chaining — which does Prolog use?**
   Prolog uses backward chaining (goal-driven): `interpret(Ws, ...)` → `solve` → `best` → `take`/`gen`. Forward chaining is data-driven (derive all consequences from facts); useful for monitoring/eligibility, not needed here.

7. **What is the closed-world assumption? How does it affect your system?**
   Anything not provable from the KB is assumed false. Words outside `IDS` are ignored; relations not in `rel/2` are treated as unrelated; frames not listed in `pat/3` are unavailable and fall back. Real open-world knowledge needs an extensible ontology.

8. **What is negation as failure? Give an example.**
   `\+ Goal` succeeds if Goal cannot be proved. E.g. `\+ memberchk(Carry, Pool)` adds carried subject only if absent; `\+ memberchk(i, Cont)` triggers implicit-I retry only when `i` isn't present; `\+ memberchk(i, R9)` ensures the implicit-I retry doesn't leave `i` unconsumed.

9. **What is a cut and why is it used? What's the risk?**
   `!` commits to current clause choices and prunes choice points. Used in `related/2` to stop after the symmetric proof and in `slot_ok`/`best` control. Risk: over-cutting valid alternatives and making predicates non-logical/harder to debug.

10. **How does `findall` differ from `bagof`/`setof`?**
    `findall/3` collects all solutions in order and returns `[]` if none; no grouping by free variables. `bagof`/`setof` group by remaining free variables and fail on no solutions; `setof` sorts/dedupes. We use `findall` in `coherence/2` and `interpret` for wrappers/fallback.

11. **What is `memberchk` vs `member`?**
    `member/2` can enumerate/backtrack through elements; `memberchk/2` succeeds deterministically on first match. Used where existence is enough (`memberchk(salam, Ws)`, `memberchk(today, Rest)`).

12. **How does your engine handle ambiguity from the ML classifier?**
    Classifier gives top-k candidate words with probabilities per position. Python filters candidates below `MIN_REL=0.15 × best`, disables re-ranking for single-word inputs, enumerates bounded combos (`k^n ≤ 800`), sends all to Prolog for coherence/frame/validity/unused, and ranks by `logp + W_KRR × coh_adjusted`. Best sentence chosen; alternatives shown.

13. **Why combine ML with KRR instead of using one alone?**
    ML excels at noisy perception (landmarks → word probabilities) but ignores grammar/meaning; KRR encodes meaning/relations/grammar but can't perceive raw landmarks and relies on candidates. Together: robust neuro-symbolic pipeline with interpretability.

14. **How is coherence calculated in the new engine? Give an example.**
    `coherence/2` sums `pair_score` over unordered pairs: related +1.0, same non-general domain +0.5, different non-general domains -0.7, else 0.0. So `[doctor, hospital]` = +1.0, `[pain, exam]` = -0.7, `[i, sick]` = 0.0.

15. **What is a semantic frame/pattern? Give examples.**
    A structured representation of sentence meaning independent of exact wording. `pat(status_sick, 72, [subj, sick])` with slots matched any order produces `status_sick` → "I am sick."/"میں بیمار ہوں۔" `emergency_need` with `[emergency, needable]` → "This is an emergency! I need help." Frames/patterns are mapped to English+Urdu by `gen/4`.

16. **How does `best/7` choose between overlapping patterns and why?**
    It tries all patterns, matches slots order-free with `take/4`, calls `gen/4`, and scores `length(Matched) * 100 + Priority`. Longer matches (more words explained) win; priority breaks ties (e.g. `result_q_exam` priority 95 beats `result_q` if `exam` also present; `emergency_need` 90 beats `emergency_place` 85 when both applicable?—pattern selection depends on matched slots). This reduces unexplained/unused words and prefers specific frames.

17. **How does `sick medicine` become "I am sick. I need medicine."?**
    No subject `i`; `solve` finds `status_sick` using `sick`? Actually `status_sick` has `[subj, sick]`, so first pass fails for missing subject unless implicit-I retry adds `i`; implicit-I adds `i`, recurses depth up to 3: `status_sick` consumes `i,sick` carrying subject `i`, then `need(i, medicine)` consumes medicine → two sentences, frame prefixed `implicit_i_status_sick`, coherence penalised −0.5. `Carry` reuses subject across frames, so the second sentence uses `i`.

18. **How do you prevent KRR replacing a clearly recognised word?**
    (a) `MIN_REL = 0.15`: candidates whose probability is below 15% of the best guess at that position are dropped before re-ranking; (b) single-word inputs skip re-ranking entirely (`len(top)==1 → use_krr=False`); (c) classifier probability is part of score (`logp`); (d) only known IDs are sent.

19. **Generate Urdu: how do you handle word order/postpositions?**
    Explicit `gen/4` templates: Urdu SOV order, postpositions via `dat_ur` (`مجھے`, `آپ کو`, noun + `کو`), `gen_ur` (`میرا`, `آپ کا`, noun + `کا`), `place_ur` (place + `میں`), `be_ur` (`ہوں/ہیں/ہے`), end punctuation `۔`, list comma `،`, `اور`. It is rule-based generation, not full morphological analysis.

20. **What happens if Prolog crashes/hangs, or an unknown word arrives?**
    `krr_engine` timeout 10 s, restarts worker and retries once, then raises `KRRError`; FastAPI returns 503/"Offline" without affecting auth/DB. Unknown words are removed by `clean` and listed in `ignored`; no known words → `valid=False`, `frame="empty"`. Outputs length-bounded/escaped in the web app.

21. **What are the main limitations and how would you extend it?**
    Small closed-world 25-word vocab; handcrafted 27 patterns/priorities; simplified Urdu morphology; no non-manual/spatial grammar; no probabilistic reasoning; manual ontology acquisition; bounded search. Extend with larger ontology, feature structures for morphology, probabilistic logic/neural-symbolic integration, beam search, feedback learning, own webcam clips retraining, native-speaker review.

22. **Difference between KR and ML?**
    KR stores explicit symbolic facts/rules and reasons logically (interpretable, data-efficient, brittle to unseen inputs); ML learns statistical patterns from data (handles noisy perception, less interpretable, data-hungry). PSL2Speech uses ML for recognition and KRR for sentence reasoning — they complement each other.

---

## 9. Last-minute flashcards

- **New engine path:** `psl_prototype_final/psl_prototype` (connected via `run_engine.ps1` on port 8100).
- **Vocabulary:** 25 IDs; 21 camera-recognised (`CAMERA_ONLY`); social/typed: `salam`, `thanks`, `water`, `goodbye`.
- **KB predicates:** `domain/2` (medical/school/general), `rel/2`, `related/2`, `pair_score/3`, `coherence/2`, `cls/2`, `wrapper/1`, `post_word/1`, lexicon helpers, `pat/3` (27 patterns), `gen/4` (27 generation rules), `take/4`, `slot_ok/2`, `best/7`, `solve/5`, `interpret/2`.
- **Coherence:** sum over unordered pairs: related `+1.0`; same non-general domain `+0.5`; different non-general domains `−0.7`; else `0.0`.
- **Pattern score:** `100 × matched_words + priority`; slots match in any order.
- **Implicit I:** retries with `i` when content has no `i` and no full parse; frame prefix `implicit_i_`, coherence penalty 0.5.
- **Re-rank:** `score = logp + coh + 2·valid − 1·invalid − 0.7·unused`; `MIN_REL=0.15`; single word never re-ranked; max 8 words / 800 combos.
- **Tests:** `psl_prototype_final/psl_prototype/tests/test_krr.py` — 14 tests pass (`python tests/test_krr.py`).
- **Viva line:** *"ML recognises noisy words; the Prolog KRR engine represents meanings, domains, relations and sentence patterns, re-ranks candidates logically, resolves dropped subjects across frames, and generates English and Urdu sentences."*
