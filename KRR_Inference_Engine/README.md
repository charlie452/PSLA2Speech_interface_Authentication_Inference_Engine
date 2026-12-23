# KRR Inference Engine — Semester Project Showcase

This folder collects every code, knowledge-base, model, test and documentation file for the **PSL inference engine and KRR (Knowledge Representation & Reasoning) pipeline** in one place.

It is a clean, non-destructive copy: the working application still runs from the canonical files in the project root (`backend/`, `frontend/`) and the sibling engine folder (`..\psl_prototype_final\psl_prototype\`). Nothing was moved, so imports, Vercel and the local run scripts keep working.

## What the engine does

```
webcam frame
  -> MediaPipe Holistic landmarks (6 pose + 21 left hand + 21 right hand points x 3 = 144 values)
  -> normalisation (shoulder midpoint, shoulder width, aspect correction)
  -> segmentation into a sign (Segmenter on desktop; TimedSegmenter on the web)
  -> resample to 30 frames
  -> feature vector (hand shape, wrist position, palm size, presence, pose; 10 snapshots + mean/std + motion)
  -> 300-tree ExtraTrees classifier -> squared probabilities -> top-3 candidate words
  -> KRR: Python bridge + SWI-Prolog knowledge base (psl_kb.pl)
       coherence + grammar frames + subject carry-over + implicit "I" + unused-word penalty
  -> best English + Urdu sentence
  -> speech
```

## Folder layout

```
KRR_Inference_Engine/
├── README.md                              <- this file
├── docs/
│   ├── PSL_Inference_Engine_Viva_Notes.pdf  <- full 25-page viva booklet (line-by-line walkthrough)
│   └── viva/
│       └── krr.md                         <- KRR-specific viva questions and theory notes
├── engine/                                <- the standalone engine project (can run on its own)
│   ├── README.md                          <- original engine usage notes
│   ├── config.py                          <- word order (IDS), T = 30, paths, Urdu labels, CAMERA_ONLY
│   ├── features.py                        <- Extractor (MediaPipe -> 144-D) + desktop Segmenter
│   ├── model.py                           <- clip features, mirror/jitter augmentation, ExtraTrees, predict()
│   ├── live_recognizer.py                 <- TimedSegmenter + LiveRecognizer for the HTTP engine
│   ├── api/
│   │   ├── __init__.py
│   │   └── server.py                      <- FastAPI service on :8100 (/health, /sentence, /realtime/frame, ...)
│   ├── krr/
│   │   └── psl_kb.pl                      <- Prolog knowledge base: domains, coherence, 27 grammar frames
│   ├── krr_engine.py                      <- persistent SWI-Prolog bridge, candidate combination, re-ranking
│   ├── realtime_app.py                    <- desktop OpenCV camera application
│   ├── train.py                           <- training entry point
│   ├── record_data.py                     <- landmark clip recorder (no video stored)
│   ├── eval_pipeline.py                   <- evaluation with/without KRR
│   ├── speech.py                          <- Urdu TTS (edge-tts -> gTTS -> Windows SAPI)
│   ├── urdu_render.py                     <- Urdu Nastaliq rendering for the desktop UI
│   ├── fonts/                             <- Amiri + Noto Nastaliq Urdu fonts
│   ├── models/
│   │   ├── psl_model.joblib               <- trained ExtraTrees model (~70 MB)
│   │   ├── metrics.json                   <- training metrics
│   │   └── confusion.png                  <- confusion matrix
│   ├── tests/
│   │   ├── test_krr.py                    <- 14 KRR gold cases
│   │   └── test_realtime.py               <- TimedSegmenter unit tests
│   ├── requirements.txt
│   ├── setup.bat / run.bat / record.bat   <- Windows one-click setup / run / recording
├── web_integration/                       <- copies of the web-app bridge files (original paths mirrored)
│   ├── backend/app/services/psl_engine.py <- HTTP client used by the FastAPI backend
│   ├── backend/app/routers/inference.py   <- /api/inference/* preview endpoints
│   ├── backend/app/routers/live.py        <- /api/live-sessions/{id}/realtime/frame|reset + /recognize (shared with InfoSec)
│   ├── backend/app/routers/meta.py        <- engine status in /api/meta
│   ├── backend/tests/test_inference.py
│   ├── backend/tests/test_live.py
│   ├── frontend/src/pages/LiveSessionPage.jsx  <- browser camera loop, previews, FR-08 finalize
│   └── run_engine.ps1 / run_engine.cmd    <- project-root engine launchers
```

## Best files to open during the KRR viva

| Topic | File | Why it matters |
| --- | --- | --- |
| Knowledge representation | `engine/krr/psl_kb.pl` | Domains, `rel/2`, 27 `pat/3` grammar frames, slot classes, lexicon, English/Urdu generators |
| Reasoning / re-ranking | `engine/krr_engine.py` | Combines top-3 candidates (max 800), scores with classifier log-prob + KRR coherence + validity - unused penalty |
| Order-free matching & carry-over | `engine/krr/psl_kb.pl` | `take/4`, `slot_ok/2`, `best/7`, `solve/5`, `carries/1`, implicit-"I" rule |
| Landmarks & segmentation | `engine/features.py` | 144-D normalised vector; desktop frame-count Segmenter |
| Web real-time segmentation | `engine/live_recognizer.py` | Seconds-based TimedSegmenter + per-stream LiveRecognizer |
| Classifier | `engine/model.py` | Hand-shape/motion features, mirror + jitter augmentation, ExtraTrees, squared probabilities |
| HTTP API | `engine/api/server.py` | Public and auth-protected engine routes, Pydantic bounds, 503/422 mapping |
| Desktop app | `engine/realtime_app.py` | OpenCV live app using the same core modules without HTTP |

The full line-by-line explanation is in `docs/PSL_Inference_Engine_Viva_Notes.pdf`.

## Running the engine from this folder (optional)

Requirements: Python 3.11 or 3.12 and 64-bit SWI-Prolog on PATH.

- Desktop app: double-click `engine\setup.bat` once, then `engine\run.bat`.
- HTTP engine:
  ```powershell
  cd engine
  .\venv\Scripts\python.exe -m uvicorn api.server:app --host 127.0.0.1 --port 8100
  ```
- KRR tests:
  ```powershell
  cd engine
  .\venv\Scripts\python.exe tests\test_krr.py
  ```
- Web app integration: still runs through the canonical project (`run_engine.ps1` at the project root, then the normal backend and frontend). `web_integration/run_engine.ps1` is a reference copy of the root launcher.

> These copies are snapshots for demonstration and review. Make any real code changes in the original locations (engine project for `engine/`, main project's `backend/` and `frontend/` for `web_integration/`) so the deployed app keeps working.
