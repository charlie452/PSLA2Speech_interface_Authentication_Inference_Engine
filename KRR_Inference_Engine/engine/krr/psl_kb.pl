:- encoding(utf8).
% PSL KRR engine. Knowledge base (domains, relatedness, word classes) + frames + English/Urdu grammar.
% Protocol (see krr_engine.py): read a list of word lists, answer one TAB line per list, then END.
%   index  valid  coherence  frame  english  urdu  unused,words

% ---------------- knowledge base ----------------
domain(W, medical) :- member(W, [doctor, hospital, patient, medicine, pain, sick, emergency]).
domain(W, school)  :- member(W, [school, teacher, student, book, pen, exam, result, classroom]).
domain(W, general) :- member(W, [i, you, today, what, help, water, salam, thanks, ok, goodbye]).
rel(doctor, hospital). rel(doctor, patient). rel(doctor, medicine). rel(doctor, sick). rel(doctor, pain).
rel(patient, hospital). rel(patient, medicine). rel(patient, sick). rel(patient, pain). rel(hospital, emergency).
rel(sick, medicine). rel(pain, medicine). rel(emergency, help). rel(emergency, doctor). rel(sick, hospital).
rel(teacher, school). rel(teacher, student). rel(teacher, classroom). rel(teacher, exam). rel(student, school).
rel(student, book). rel(student, pen). rel(student, exam). rel(student, classroom). rel(exam, result).
rel(exam, classroom). rel(exam, pen). rel(school, classroom). rel(book, school). rel(book, classroom).
related(A, B) :- ( rel(A, B) ; rel(B, A) ), !.
pair_score(A, B, 1.0)  :- related(A, B), !.
pair_score(A, B, 0.5)  :- domain(A, D), domain(B, D), D \== general, !.
pair_score(A, B, -0.7) :- domain(A, D1), domain(B, D2), D1 \== general, D2 \== general, D1 \== D2, !.
pair_score(_, _, 0.0).
coherence(Ws, C) :- findall(S, (select(A, Ws, R), member(B, R), A @< B, pair_score(A, B, S)), L), sum_list(L, C).

% word classes used by the frames
cls(subj, W)      :- member(W, [i, you, doctor, patient, teacher, student]).
cls(pron, W)      :- member(W, [i, you]).
cls(role, W)      :- member(W, [patient, teacher, student]).
cls(needable, W)  :- member(W, [medicine, doctor, water, book, pen, help, result]).
cls(place, W)     :- member(W, [hospital, school, classroom]).
cls(examplace, W) :- member(W, [school, classroom]).
cls(event, W)     :- member(W, [exam, result]).
cls(haver, W)     :- member(W, [i, you, student]).
cls(addr, W)      :- member(W, [doctor, teacher]).
cls(needer, W)    :- member(W, [patient, student]).

wrapper(W) :- member(W, [salam, thanks, ok, goodbye]).
post_word(W) :- member(W, [thanks, ok, goodbye]).

% ---------------- lexicon ----------------
nom_en(i, 'I'). nom_en(you, 'You'). nom_en(doctor, 'The doctor'). nom_en(patient, 'The patient').
nom_en(teacher, 'The teacher'). nom_en(student, 'The student').
nom_ur(i, 'میں'). nom_ur(you, 'آپ'). nom_ur(doctor, 'ڈاکٹر'). nom_ur(patient, 'مریض').
nom_ur(teacher, 'استاد'). nom_ur(student, 'طالب علم').
dat_ur(i, 'مجھے') :- !.
dat_ur(you, 'آپ کو') :- !.
dat_ur(W, X) :- nom_ur(W, N), atomic_list_concat([N, ' کو'], X).
gen_ur(i, 'میرا') :- !.
gen_ur(you, 'آپ کا') :- !.
gen_ur(W, X) :- nom_ur(W, N), atomic_list_concat([N, ' کا'], X).
be_en(i, am) :- !.
be_en(you, are) :- !.
be_en(_, is).
be_ur(i, 'ہوں') :- !.
be_ur(you, 'ہیں') :- !.
be_ur(_, 'ہے').
have_en(i, have) :- !.
have_en(you, have) :- !.
have_en(_, has).
need_en(i, need) :- !.
need_en(you, need) :- !.
need_en(_, needs).
obj_en(medicine, medicine). obj_en(doctor, 'a doctor'). obj_en(water, water). obj_en(book, 'a book').
obj_en(pen, 'a pen'). obj_en(help, help). obj_en(result, 'the result').
obj_ur(medicine, 'دوا'). obj_ur(doctor, 'ڈاکٹر'). obj_ur(water, 'پانی'). obj_ur(book, 'کتاب').
obj_ur(pen, 'قلم'). obj_ur(help, 'مدد'). obj_ur(result, 'نتیجہ').
place_en(hospital, 'at the hospital'). place_en(school, 'at school'). place_en(classroom, 'in the classroom').
place_ur(hospital, 'ہسپتال میں'). place_ur(school, 'اسکول میں'). place_ur(classroom, 'کلاس روم میں').
role_en(patient, patient). role_en(teacher, teacher). role_en(student, student).
addr_en(doctor, 'Doctor'). addr_en(teacher, 'Teacher').
event_en(exam, exam). event_en(result, result).
event_ur(exam, 'امتحان'). event_ur(result, 'نتیجہ').
wrap_en(salam, 'Hello.'). wrap_en(thanks, 'Thank you.'). wrap_en(ok, 'OK.'). wrap_en(goodbye, 'Goodbye.').
wrap_ur(salam, 'السلام علیکم۔'). wrap_ur(thanks, 'شکریہ۔'). wrap_ur(ok, 'ٹھیک ہے۔'). wrap_ur(goodbye, 'خدا حافظ۔').
word_en(i, 'I') :- !.
word_en(W, W).
word_ur(W, U) :- ( nom_ur(W, U) ; obj_ur(W, U) ; ex_ur(W, U) ), !.
ex_ur(pain, 'درد'). ex_ur(sick, 'بیمار'). ex_ur(emergency, 'ایمرجنسی'). ex_ur(exam, 'امتحان'). ex_ur(today, 'آج').
ex_ur(what, 'کیا'). ex_ur(hospital, 'ہسپتال'). ex_ur(school, 'اسکول'). ex_ur(classroom, 'کلاس روم').

% ---------------- frames: pat(Name, Priority, Slots). A slot is a word or a class; slots match in any order ----------------
pat(emergency_need,  90, [emergency, needable]).
pat(emergency_place, 85, [emergency, place]).
pat(emergency_alone, 50, [emergency]).
pat(result_q_exam,   95, [exam, result, what]).
pat(result_q,        90, [result, what]).
pat(help_you,        80, [you, help]).
pat(help_addr,       75, [addr, help]).
pat(help_alone,      50, [help]).
pat(status_sick,     72, [subj, sick]).
pat(status_pain,     72, [subj, pain]).
pat(ask_you,         70, [you, what]).
pat(ask_i,           70, [i, what]).
pat(ask_say,         70, [addr, what]).
pat(ask_need,        70, [needer, what]).
pat(ask_med,         70, [medicine, what]).
pat(ask_emergency,   70, [emergency, what]).
pat(ask_alone,       30, [what]).
pat(identity,        60, [pron, role]).
pat(location,        60, [subj, place]).
pat(exam_has,        60, [haver, exam]).
pat(exam_give,       60, [teacher, exam]).
pat(exam_place,      55, [exam, examplace]).
pat(schedule,        55, [event, today]).
pat(doctor_patient,  45, [doctor, patient]).
pat(teach,           45, [teacher, student]).
pat(need,            40, [subj, needable]).
pat(exam_alone,      30, [exam]).
carries(F) :- member(F, [status_sick, status_pain, identity, location, exam_has, need, ask_i, ask_you]).

% ---------------- grammar: gen(Frame, MatchedWordsInSlotOrder, English, Urdu) ----------------
f(Fmt, Args, A) :- format(atom(A), Fmt, Args).
gen(emergency_need, [_, N], EN, UR) :- obj_en(N, O), obj_ur(N, U), f('This is an emergency! I need ~w.', [O], EN), f('یہ ایمرجنسی ہے! مجھے ~w چاہیے۔', [U], UR).
gen(emergency_place, [_, P], EN, UR) :- place_en(P, E), place_ur(P, U), f('There is an emergency ~w.', [E], EN), f('~w ایمرجنسی ہے۔', [U], UR).
gen(emergency_alone, _, 'This is an emergency!', 'یہ ایمرجنسی ہے!').
gen(result_q_exam, _, 'What is the exam result?', 'امتحان کا نتیجہ کیا ہے؟').
gen(result_q, _, 'What is the result?', 'نتیجہ کیا ہے؟').
gen(help_you, _, 'Can you help me?', 'کیا آپ میری مدد کر سکتے ہیں؟').
gen(help_addr, [A, _], EN, UR) :- addr_en(A, E), nom_ur(A, U), f('~w, please help me.', [E], EN), f('~w صاحب، براہ کرم میری مدد کیجیے۔', [U], UR).
gen(help_alone, _, 'Help!', 'مدد!').
gen(status_sick, [S, _], EN, UR) :- nom_en(S, N), be_en(S, B), nom_ur(S, U), be_ur(S, BU), f('~w ~w sick.', [N, B], EN), f('~w بیمار ~w۔', [U, BU], UR).
gen(status_pain, [S, _], EN, UR) :- nom_en(S, N), be_en(S, B), dat_ur(S, D), f('~w ~w in pain.', [N, B], EN), f('~w درد ہے۔', [D], UR).
gen(ask_you, _, 'What do you need?', 'آپ کو کیا چاہیے؟').
gen(ask_i, _, 'What should I do?', 'میں کیا کروں؟').
gen(ask_say, [A, _], EN, UR) :- nom_ur(A, U), atom_concat('the ', A, T), f('What does ~w say?', [T], EN), f('~w کیا کہتے ہیں؟', [U], UR).
gen(ask_need, [N, _], EN, UR) :- dat_ur(N, D), f('What does the ~w need?', [N], EN), f('~w کیا چاہیے؟', [D], UR).
gen(ask_med, _, 'What medicine is this?', 'یہ کون سی دوا ہے؟').
gen(ask_emergency, _, 'What is the emergency?', 'ایمرجنسی کیا ہے؟').
gen(ask_alone, _, 'What?', 'کیا؟').
gen(identity, [P, R], EN, UR) :- nom_en(P, N), be_en(P, B), role_en(R, RE), nom_ur(P, U), nom_ur(R, RU), be_ur(P, BU),
    f('~w ~w a ~w.', [N, B, RE], EN), f('~w ~w ~w۔', [U, RU, BU], UR).
gen(location, [S, P], EN, UR) :- S \== P, nom_en(S, N), be_en(S, B), place_en(P, PE), nom_ur(S, U), place_ur(P, PU), be_ur(S, BU),
    f('~w ~w ~w.', [N, B, PE], EN), f('~w ~w ~w۔', [U, PU, BU], UR).
gen(exam_has, [S, _], EN, UR) :- nom_en(S, N), have_en(S, H), gen_ur(S, G), f('~w ~w an exam.', [N, H], EN), f('~w امتحان ہے۔', [G], UR).
gen(exam_give, _, 'The teacher is giving an exam.', 'استاد امتحان لے رہے ہیں۔').
gen(exam_place, [_, P], EN, UR) :- place_en(P, E), place_ur(P, U), f('There is an exam ~w.', [E], EN), f('~w امتحان ہے۔', [U], UR).
gen(schedule, [E, _], EN, UR) :- event_en(E, X), event_ur(E, U), f('The ~w is today.', [X], EN), f('آج ~w ہے۔', [U], UR).
gen(doctor_patient, _, 'The doctor is with the patient.', 'ڈاکٹر مریض کے ساتھ ہے۔').
gen(teach, _, 'The teacher is teaching the student.', 'استاد طالب علم کو پڑھا رہے ہیں۔').
gen(need, [S, N], EN, UR) :- S \== N, nom_en(S, SN), need_en(S, V), obj_en(N, O), dat_ur(S, D), obj_ur(N, U),
    f('~w ~w ~w.', [SN, V, O], EN), f('~w ~w چاہیے۔', [D, U], UR).
gen(exam_alone, _, 'There is an exam.', 'امتحان ہے۔').

% ---------------- interpretation ----------------
slot_ok(Slot, W) :- ( cls(Slot, _) -> cls(Slot, W) ; Slot == W ).
take([], Pool, [], Pool).
take([Sl|Ss], Pool, [W|Ws], Rest) :- select(W, Pool, P1), slot_ok(Sl, W), take(Ss, P1, Ws, Rest).
uses_real(none, _) :- !.
uses_real(C, Ws) :- member(W, Ws), W \== C, !.

best(Pool, Carry, Name, Ws, Rest, EN, UR) :-
    ( Carry \== none, \+ memberchk(Carry, Pool) -> P1 = [Carry|Pool], Strip = Carry ; P1 = Pool, Strip = none ),
    findall(sc(Score, N0, W0, R0, E0, U0),
            ( pat(N0, Prio, Pat), take(Pat, P1, W0, R0), uses_real(Strip, W0), gen(N0, W0, E0, U0),
              length(W0, L), Score is L * 100 + Prio ), Cands),
    Cands \== [],
    sort(1, @>=, Cands, [sc(_, Name, Ws, R1, EN, UR)|_]),
    ( Strip \== none -> delete(R1, Strip, Rest) ; Rest = R1 ).

solve(Pool, Carry, D, [s(F, EN, UR)|Ss], Rest) :-
    D < 3, best(Pool, Carry, F, Ws, R0, EN, UR), !,
    ( carries(F), Ws = [S|_], cls(subj, S) -> C1 = S ; C1 = Carry ),
    D1 is D + 1, solve(R0, C1, D1, Ss, Rest).
solve(Pool, _, _, [], Pool).

up_first(A, B) :- atom_chars(A, [H|T]), upcase_atom(H, U), atom_chars(U, [UC]), atom_chars(B, [UC|T]).
low_first(A, A) :- ( sub_atom(A, 0, 2, _, 'I ') ; sub_atom(A, 0, 2, _, 'I''') ), !.
low_first(A, B) :- atom_chars(A, [H|T]), downcase_atom(H, L), atom_chars(L, [LC]), atom_chars(B, [LC|T]).

fallback(Cont, EN, UR) :-
    findall(E, (member(W, Cont), word_en(W, E)), Es), findall(U, (member(W, Cont), word_ur(W, U)), Us),
    atomic_list_concat(Es, ', ', E0), up_first(E0, E1), atom_concat(E1, '.', EN),
    atomic_list_concat(Us, '، ', U0), atom_concat(U0, '۔', UR).

interpret(Ws0, r(V, Coh, Frame, EN, UR, Un)) :-
    list_to_set(Ws0, Ws), exclude(wrapper, Ws, Cont),
    ( memberchk(salam, Ws) -> Pre = [salam] ; Pre = [] ), include(post_word, Ws, Post),
    solve(Cont, none, 0, Sents0, Rest0),
    ( Sents0 == [], Cont \== [], \+ memberchk(i, Cont), solve([i|Cont], none, 0, [s(F9, E9, U9)|T9], R9), exclude(==(today), R9, []), \+ memberchk(i, R9)
    -> atom_concat(implicit_i_, F9, F9i), Sents = [s(F9i, E9, U9)|T9], Rest = R9, Imp = 0.5 ; Sents = Sents0, Rest = Rest0, Imp = 0.0 ),
    exclude(==(today), Rest, Unused),
    findall(W, (member(W, Cont), W \== today, W \== what), CW), coherence(CW, Coh0), Coh is Coh0 - Imp,
    ( Sents = [s(F0, E1, U1)|T]
    -> ( memberchk(today, Rest) -> low_first(E1, E1l), atom_concat('Today, ', E1l, E1t), atom_concat('آج ', U1, U1t), Core = [s(F0, E1t, U1t)|T] ; Core = Sents ),
       Frame = F0, V = 1, Fb = false
    ;  Cont == [] -> Core = [], Frame = greeting, ( Ws == [] -> V = 0 ; V = 1 ), Fb = false
    ;  fallback(Cont, FE, FU), Core = [s(fallback, FE, FU)], Frame = fallback, V = 0, Fb = true ),
    ( Fb == true -> Un = [] ; Un = Unused ),
    findall(E, (member(P, Pre), wrap_en(P, E)), PE), findall(E, member(s(_, E, _), Core), CE), findall(E, (member(P, Post), wrap_en(P, E)), TE),
    findall(U, (member(P, Pre), wrap_ur(P, U)), PU), findall(U, member(s(_, _, U), Core), CU), findall(U, (member(P, Post), wrap_ur(P, U)), TU),
    append([PE, CE, TE], AE), append([PU, CU, TU], AU),
    atomic_list_concat(AE, ' ', EN), atomic_list_concat(AU, ' ', UR).

answer(I, Ws) :-
    catch(( interpret(Ws, r(V, C, F, EN, UR, Un)), atomic_list_concat(Un, ',', US) ), _, fail), !,
    format('~w\t~w\t~4f\t~w\t~w\t~w\t~w~n', [I, V, C, F, EN, UR, US]).
answer(I, _) :- format('~w\t0\t0.0\terror\t\t\t~n', [I]).

serve :-
    set_stream(user_input, encoding(utf8)), set_stream(user_output, encoding(utf8)), prompt(_, ''),
    repeat,
      read(T),
      ( T == end_of_file -> !
      ; ( is_list(T) -> forall(nth1(I, T, Ws), answer(I, Ws)) ; true ), write('END'), nl, flush_output, fail ).
