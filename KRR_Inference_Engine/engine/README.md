# PSL to Speech (KRR final project)

Camera -> MediaPipe landmarks -> word classifier (top 3) -> Prolog KRR engine (re-ranks, builds an English + Urdu sentence) -> Urdu speech.

## Run (Windows)
1. Install **Python 3.11 or 3.12** and **SWI-Prolog 64-bit** (both with "Add to PATH").
2. Unzip this folder anywhere. Double-click **setup.bat** once (creates `venv`, installs packages, runs the KRR tests). It always uses its own `venv`, so no manual activation and no "No module named numpy".
3. Double-click **run.bat** to start the live app.

## Using the app
Face the camera, upper body in view, good light. Sign one word with a hand raised above chest level, lower both hands, sign the next. After a 3 s rest the sentence is built and spoken in Urdu. The window shows the words heard, the English and Urdu sentence, and clickable buttons: SPEAK (also repeats), UNDO, CLEAR, HELP (word list in English and Urdu), QUIT. SALAM / THANKS / WATER / GOODBYE are typed buttons (keys 1-4) because the camera model has no data for them. Options: `run.bat --cam 1`, `--conf 0.3` (lower accepts more words), `--pause 2`, `--speak en`, `--no-tts`, `--no-krr`.

Words the camera knows (21): doctor, hospital, patient, medicine, pain, sick, emergency, help, school, teacher, student, book, pen, exam, result, classroom, i, you, today, what, ok.
Sentence examples: `sick medicine` -> "I am sick. I need medicine." / `emergency hospital` -> "There is an emergency at the hospital." / `teacher school` -> "The teacher is at school." / `exam today` -> "The exam is today." / `result what` -> "What is the result?"

## What was verified (in a Linux test machine, not on your Windows PC)
- Camera pipeline + shipped model on 17 real PSL dictionary videos: 16 of 17 correct top-1 (the miss is the "I" sign).
- Whole chain (video -> segmentation -> classifier -> KRR -> sentence) gave the right English and Urdu sentence for the 8 word sequences tested.
- 14 KRR tests pass (`venv\Scripts\python.exe tests\test_krr.py`).

## Not verified (be ready for this in the demo)
- Accuracy with your own webcam and signing. The model was trained on public dictionary re-recordings; expect lower numbers live. Record your own clips to improve it.
- Urdu audio (needs internet once, then cached) and Windows window behaviour.
- Urdu sentences are rule-generated: have a native speaker review them.
- Isolated signs only (pause between words). Continuous signing is future work.

## Own data / retraining
`record.bat yourname` records landmark clips (no video) for the 4 typed words into `data\clips`. `train.py` needs your **full** `data\clips` folder (all words); it refuses to overwrite the model otherwise. Dataset source: github.com/sign-language-translator/sign-language-datasets (CC BY 4.0), cite it.

## Files
config.py | features.py (landmarks + sign segmentation) | model.py, train.py, eval_pipeline.py | krr/psl_kb.pl (knowledge base, frames, grammar) | krr_engine.py (Prolog bridge, re-ranking) | realtime_app.py | record_data.py | speech.py, urdu_render.py, fonts/ | tests/
