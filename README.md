# KajCall (কাজ কল) — Dhaka informal-labour skill matching

Voice-first hotline (**12724**) that turns a caller's Bangla / Banglish / English request into a
matched, SMS-dispatched worker within 5 km. AOOP course project, three-service monorepo:

```text
kajcall-design-explorations (4)/
├── frontend/        React 19 + Vite 8 + Tailwind v4 UI ............ :5173
├── backend-spring/  Java 21 + Spring Boot 3.3.5 + PostgreSQL ....... :8080
│                    REST API, matching engine, SMS, WebRTC signaling
└── ml-service/      Python FastAPI, all 7 trained checkpoints ...... :8001
    └── models/      whisper · banglishbert · tfidf_nb · gbdt ranker · hmm · skill-gap · lgbm guardrail
```

## Quick start (Windows)

Once the one-time setup below is done, start all three services from the repo root. Each opens in its own window;
the script waits for the health checks and opens <http://localhost:5173>.

```powershell
powershell -ExecutionPolicy Bypass -File .\start-kajcall.ps1
```

This uses the embedded H2 database. To use PostgreSQL `kajcall_db` instead, add `-Db postgres`.

Windows' NAT service (used by Hyper-V/WSL/Docker) reserves port ranges that move between reboots and can cover
8001, 8080 or 5173 (`EACCES` / "address in use" on start). The script detects this per service and falls back
(ML → 9001, backend → 9080, UI → 5500, …), wires the services to each other's actual ports, and prints the URLs.
The UI status bar keeps its `:8080` / `:8001` labels either way. To check reservations:
`netsh interface ipv4 show excludedportrange protocol=tcp`. To start Vite by hand on another port:
`$env:KAJCALL_FRONTEND_PORT = "5500"; npm run dev`.

To stop everything:

```powershell
powershell -ExecutionPolicy Bypass -File .\stop-kajcall.ps1
```

## Architecture

```text
Browser (5173) ──/api/workers,calls,jobs,match,sms,webrtc,health──▶ Spring Boot (8080) ──▶ PostgreSQL kajcall_db
      │                                                                   │
      └──/api/asr,nlp,rank,guardrail,recommend,ml──▶ FastAPI ML (8001) ◀───┘ MlHttpClientAdapter (WebClient)
Browser A ◀════════ WebRTC audio, peer-to-peer (STUN stun.l.google.com:19302) ════════▶ Browser B
```

**OOP patterns in `backend-spring`**

| Pattern | Where |
|---|---|
| Strategy | `matching/MatchingStrategy` → `BalancedMatchingStrategy`, `FastestMatchingStrategy`, picked by `MatchingStrategyRegistry` |
| Adapter / Port | `ml/MlInferencePort` ← `MlHttpClientAdapter` (FastAPI); `service/sms/SmsGateway` ← `SimulatedSmsGateway` |
| Repository | `repository/*Repository` (Spring Data JPA) |
| Service layer | `WorkerService`, `MatchingService`, `CallService`, `SmsService`, `SignalingService` |
| Resilience (backend only) | `KeywordTradeClassifier` + heuristic scoring let Spring Boot keep classifying when :8001 is down; the UI still shows ML as OFFLINE |

**Entities:** `Worker`, `CallSession`, `SmsDispatchLog`, `VoiceCallRoom` (WebRTC call history). `DataSeeder` fills
25 Dhaka workers (all 6 trades, 9 areas) and 5 hotline calls when the tables are empty.

## Model Weights

The trained checkpoints (about 1.4 GB) are **not in this repository**. They are hosted on Google Drive:

<https://drive.google.com/drive/folders/1hf0jAxRsr2JDW-1XxtsTCmHINZLyTpAt?usp=sharing>

Download them into `ml-service/models/` before running `ml-service`. That is where `app.py` loads them from; to keep
them somewhere else, set `KAJCALL_MODELS_DIR` to that folder. The folder is git-ignored, along with `*.joblib`,
`*.pt`, `*.pth`, `*.safetensors`, `*.bin`, `*.gguf` and `*.onnx`, so weights are never committed by accident.

**Option A: gdown** (from the repo root):

```powershell
pip install gdown
```

```powershell
gdown --folder "https://drive.google.com/drive/folders/1hf0jAxRsr2JDW-1XxtsTCmHINZLyTpAt" -O ml-service/models
```

Leave off a trailing `/` after `ml-service/models`. With one, gdown creates an extra subfolder named after the Drive
folder.

**Option B: browser.** Open the link, choose **Download**, and extract the zip into `ml-service/models/`.

Either way, the layout must be:

```text
ml-service/models/
├── banglishbert_trade/                    config.json, model.safetensors, tokenizer*.json
├── tfidf_nb_trade/                        labels.json, multinomial_nb.joblib, tfidf_vectorizer.joblib
├── whisper-banspeech-dhaka-slang-final/   config.json, generation_config.json, model.safetensors,
│                                          processor_config.json, tokenizer*.json
├── gbdt_dual_objective_ranker.joblib
├── hmm_worker_reliability.joblib
├── lgbm_fraud_guardrail.joblib
└── skill_gap_recommender.joblib
```

If files end up one level too deep (e.g. `ml-service/models/<drive-folder-name>/banglishbert_trade`), move them up.
Check with `GET http://localhost:8001/health`: every checkpoint should be listed as loaded. A missing one is
reported by name and its endpoint returns 503.

## ML checkpoints → endpoints

| Checkpoint | Endpoint | Notes |
|---|---|---|
| `whisper-banspeech-dhaka-slang-final` | `POST /api/asr/transcribe` | wav/webm/ogg/mp3 via ffmpeg; fp16 on CUDA; auto-switches to English if Whisper detects it |
| `banglishbert_trade` + `tfidf_nb_trade` | `POST /api/nlp/classify-trade` | 0.65·BERT + 0.35·NB ensemble; cues from NB log-likelihood |
| `lgbm_fraud_guardrail.joblib` | `POST /api/guardrail/score` (also inside classify-trade) | 14 features |
| `gbdt_dual_objective_ranker.joblib` | `POST /api/rank/workers` | 13 features; score = 0.55·fit + 0.45·accept |
| `hmm_worker_reliability.joblib` | `POST /api/rank/reliability` (also inside rank/workers) | forward filter → P(next job on time) |
| `skill_gap_recommender.joblib` | `POST /api/recommend/skill-gap` | TF-IDF cosine kNN over 40,514 Dhaka job posts |

`GET /health` (alias `/api/ml/health`) lists every checkpoint, the device (`cuda`/`cpu`) and the GPU.

**Model-schema notes (from inspecting the artifacts):**

- The joblibs were pickled with **scikit-learn 1.9.1 + pandas 3.x**. Other versions fail to unpickle (pandas
  `StringDtype`), so `requirements.txt` pins them.
- Feature frames are built in each artifact's own `feature_cols` order and passed with column names, so LightGBM
  checks names and shape on every call. There can be no silent feature mismatch.
- **The fraud model's positive class is "legitimate".** Probing shows scam keywords, out-of-band wages and
  out-of-Dhaka locations all push `P(class=1)` to 0. The service reports `fraud_probability = 1 − P(1)` and
  flags a job when `legitimacy < 0.35`. This matches the ranker's `legitimacy_score` feature.
- Derived features were rebuilt from the training ranges: `est_commute_min ≈ 4.29 × km`,
  `wage_per_km = wage / (km + 0.5)`, `trade_code` = alphabetical label index, and fraud `distance_km` measured to
  the artifact's Dhaka anchor (23.7805, 90.3667).

---

## Windows setup and run

Prerequisites: JDK 21+ (IntelliJ's bundled JBR works), Maven (IntelliJ bundles one), Python 3.12, Node 20+, ffmpeg.

### 1. PostgreSQL: create `kajcall_db`

Install PostgreSQL 16, if you don't have it (set the `postgres` password to `postgres`, or change it below):

```powershell
winget install -e --id PostgreSQL.PostgreSQL.16
```

```powershell
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U postgres -h localhost -c "CREATE DATABASE kajcall_db;"
```

If your password is not `postgres`, set it before starting the backend:

```powershell
$env:KAJCALL_DB_PASSWORD = "your-password"
```

No PostgreSQL? Use the H2 profile in step 3. It's file-based and needs no install.

### 2. ML service (:8001)

First-time setup. Install the requirements first, then the CUDA build of torch. The CUDA build goes last because
other packages can pull in a CPU-only torch.

```powershell
cd ml-service
```

```powershell
py -3.12 -m venv .venv
```

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

```powershell
.\.venv\Scripts\python.exe -m pip install --force-reinstall --no-deps "torch==2.11.0+cu128" --index-url https://download.pytorch.org/whl/cu128
```

Download the checkpoints into `ml-service/models/` first (see [Model Weights](#model-weights)).
Then run it (loads all 7 checkpoints in ~15 s):

```powershell
.\.venv\Scripts\python.exe -X utf8 app.py
```

### 3. Spring Boot backend (:8080)

Build and test (`mvn` from IntelliJ's bundled Maven; any Maven 3.9+ works):

```powershell
$env:JAVA_HOME = "C:\Program Files\JetBrains\IntelliJ IDEA 2026.2.4\jbr"; $mvn = "C:\Program Files\JetBrains\IntelliJ IDEA 2026.2.4\plugins\maven-plugin\lib\maven3\bin\mvn.cmd"; cd backend-spring; & $mvn test-compile
```

Run against PostgreSQL:

```powershell
& $mvn spring-boot:run
```

Or run against embedded H2 (no PostgreSQL needed):

```powershell
$env:SPRING_PROFILES_ACTIVE = "h2"; & $mvn spring-boot:run
```

### 4. Frontend (:5173)

```powershell
cd frontend; npm install; npm run dev
```

Open <http://localhost:5173>. The status bar should read **Spring Boot (:8080) LIVE** and **FastAPI ML (:8001) LIVE**.
If a service is down its badge shows `OFFLINE`, and screens show a disconnected/empty state. There is no demo or mock data.

---

## Testing the live APIs

All of these go through the Vite proxy on :5173, so they test exactly what the UI calls.

```powershell
Invoke-RestMethod http://localhost:5173/api/health | ConvertTo-Json -Depth 5
```

```powershell
Invoke-RestMethod http://localhost:5173/api/ml/health | ConvertTo-Json -Depth 5
```

```powershell
Invoke-RestMethod "http://localhost:5173/api/workers?trade=Electrician&area=Banani" | Format-Table id,name,trade,area,dailyWageBdt,reliabilityScore
```

```powershell
Invoke-RestMethod -Method Post -ContentType "application/json; charset=utf-8" -Uri http://localhost:5173/api/nlp/classify-trade -Body '{"transcript":"Bhai basar main breaker bar bar trip kortese, electrician pathan"}'
```

```powershell
Invoke-RestMethod -Method Post -ContentType "application/json" -Uri http://localhost:5173/api/match -Body '{"callerPhone":"01712-900412","area":"Mirpur","trade":"Electrician","transcript":"fan er line short hoye geche wiring check korte hobe","urgency":"ASAP","maxDailyWageBdt":1500,"qty":1,"strategy":"balanced"}' | ConvertTo-Json -Depth 4
```

```powershell
Invoke-RestMethod -Method Post -ContentType "application/json" -Uri http://localhost:5173/api/calls/simulate -Body '{"transcript":"almari er dorja bhenge geche thik korte hobe","area":"Badda"}' | ConvertTo-Json -Depth 4
```

Worker accepts by SMS (replace the job code with one returned above):

```powershell
Invoke-RestMethod -Method Post -ContentType "application/json" -Uri http://localhost:5173/api/sms/reply -Body '{"from":"01712-845530","body":"YES J-1026"}' | ConvertTo-Json -Depth 4
```

Whisper ASR on any audio file:

```powershell
curl.exe -s -F "file=@C:\path\to\call.webm" -F "hint_language=bn" http://localhost:5173/api/asr/transcribe
```

Guardrail, reliability and skill-gap:

```powershell
Invoke-RestMethod -Method Post -ContentType "application/json" -Uri http://localhost:5173/api/guardrail/score -Body '{"transcript":"bidesh e kaj, registration fee 5000 bkash first","offered_wage":4000}'
```

```powershell
Invoke-RestMethod -Method Post -ContentType "application/json" -Uri http://localhost:5173/api/rank/reliability -Body '{"history":["completed_on_time","no_show","late_cancel"]}'
```

```powershell
Invoke-RestMethod http://localhost:5173/api/workers/W-603/skill-gap | ConvertTo-Json -Depth 4
```

### Backend REST reference (:8080)

`GET /api/health` · `GET|POST /api/workers` · `GET /api/workers/{id}` · `PATCH /api/workers/{id}/availability` ·
`GET /api/workers/{id}/skill-gap` · `GET /api/calls` · `POST /api/calls/simulate` · `POST /api/calls/{id}/override` ·
`POST /api/match` (aliases `/api/matching/dispatch`, `/api/jobs/dispatch`) · `POST /api/sms/dispatch` ·
`POST /api/sms/reply` · `GET /api/sms/logs` · `POST /api/webrtc/rooms` · `GET /api/webrtc/rooms` ·
`GET /api/webrtc/rooms/{roomId}?role=caller|callee&candidateOffset=0` · `POST /api/webrtc/rooms/{roomId}/offer|answer|candidate|hangup` ·
`GET /api/events?limit=30` (operator event stream) · `GET /api/stats` (KPI counters) ·
`POST /api/admin/reset-calls` (delete all calls/SMS/events/voice rooms, restore the seeded workers and seed the 6 initial
calls from C-4021; also available from the Admin **Reset → Reset Calls** menu)

**Status rules:** `NEEDS_REVIEW` halts at stage 03 (38%, never "Verified"/"Awaiting YES"). `SMS_DISPATCHED` shows
"Awaiting YES" at 80%. 100% and the connected state appear only for `COMPLETED`, which only a worker's YES
(`POST /api/sms/reply`) can set; operator overrides can't mark a call completed or change a completed one.

**Call lifecycle:** `LIVE` (classified) → `MATCHED` (workers ranked) → `SMS_DISPATCHED` → `COMPLETED` (worker YES).
Low ML confidence or a guardrail flag puts the call in `NEEDS_REVIEW`. Operators resolve it with
`POST /api/calls/{id}/override`, using `{"action":"ASSIGN","trade":"Painter"}`, `{"action":"REPEAT"}` (then
`{"action":"REPEAT","transcript":"…"}` to re-classify the same call), or `{"action":"DISPATCH","workerId":"W-101"}`.

**Live UI:** the Admin Monitor and Mobile dialer poll Spring Boot every 2 s. Each call animates through stages 01–06
only as far as its real status allows (LIVE→04, MATCHED→05, SMS_DISPATCHED→06 "Awaiting YES", COMPLETED→done).
KPIs come from `/api/stats` and the Event Stream from `/api/events`. When `:8080` is unreachable the status bar shows
`OFFLINE` and the screens show a disconnected state (no fallback data).

**Dispatch radar map:** the Admin radar card is a real Leaflet / OpenStreetMap map. It flies to fit the selected
call's 5 km ring and shows the client pin, ranked workers 1–3 (accepted ✓, selected ring, SMS ping) and other
available workers at their real coordinates. Overlapping badges are nudged apart on screen and labels pick a free side.
Tiles are OpenStreetMap's no-key tiles, darkened with CSS. CARTO's `basemaps.cartocdn.com` now returns
"API KEY REQUIRED" tiles without a key. For heavy or production traffic, use your own or a keyed tile provider
(`VITE_MAP_TILE_URL`, see `frontend/.env.example`) per the OSM tile usage policy.

**User-facing call states** (filter tabs, call pills, row badges, KPIs; the tabs default to **Live**):

| State | Backend status | Meaning |
|---|---|---|
| **LIVE** | `LIVE`, `MATCHED` (and newer calls still animating 01–05) | Moving through the pipeline (01 Gateway → 05 SMS) |
| **HALT** | `NEEDS_REVIEW` | Held at stage 03 in the Operator Queue (assign trade or ask to repeat) |
| **WAITING** | `SMS_DISPATCHED` | SMS sent, waiting for a worker's YES (80%, "Awaiting YES") |
| **DONE** | `COMPLETED` | Worker YES confirmed (100%, connected) |

A new call usually finishes matching and SMS within one request, so it is already `SMS_DISPATCHED` on its first poll.
The monitor still shows it under **Live** while its pipeline plays stages 01–05, and moves it to **Waiting** when it
reaches 06 "Awaiting YES". The 6 initial calls include one active `MATCHED` call, so **Live** isn't empty on startup.

---

## Live AI call (automated, nobody has to answer)

The caller just says what they need. The AI answers at once, records, and dispatches on its own. There is no room
code and no second person accepting the call.

1. Open <http://localhost:5173>, go to **Mobile & SMS**, and turn on **Live AI Call**.
2. Click **Auto-dial 12724** (or dial 12724 and press the green call button). Allow the microphone.
3. When the phone shows "কাজ কল AI: আপনার কী সমস্যা, কোথায়? বলুন…", say your request, e.g.
   "Dhanmondi te amar basar breaker noshto, electrician lagbe". Then simply stop talking.
4. The AI detects the pause (about 1.6 s of silence after at least 0.7 s of speech; 30 s maximum) and sends the clip to
   Whisper (`/api/asr/transcribe`), then `POST /api/calls/simulate` with the transcript, ASR confidence and language
   (BanglishBERT + guardrail + GBDT ranker + SMS). Pipeline nodes 01–04 and the Admin Monitor show the real words,
   and the phone moves on to the matched worker and SMS.
5. If Whisper hears no words, the AI asks again and keeps listening (2 retries). If nobody speaks for 15 s, the call
   shows "Did not hear anything" with a **Listen again** button.
6. **Mute** really disables the mic track (`track.enabled = false`; the meter reads "MIC MUTED"). **Hang up** ends the
   call and releases the mic at any time.

**Recording without a call.** Mobile → **Custom Voice / ML Call** → **Record Voice** (live meter, **Stop & Send** or
20 s auto-stop) runs the same Whisper → simulate pipeline. Admin → **Test Live Call (ML)** / **Ask to repeat** → **Record
Voice** fills the transcript box (30 s auto-stop). Recordings use `audio/webm;codecs=opus` where supported (Safari:
`audio/mp4`).

**ASR errors are explicit, never a substitute transcript.** `POST /api/asr/transcribe` takes `multipart/form-data`
with `file` and `hint_language` (`bn` default, `en`, `auto`; the legacy field `language` is also accepted). It decodes
WebM/Opus, Ogg, MP4/AAC, MP3, WAV and FLAC with ffmpeg (system ffmpeg on PATH, else the `imageio-ffmpeg` bundled
binary) to 16 kHz mono float32, runs a small energy check, then Whisper. Success includes `engine`, `transcript`,
`language` and `confidence`. Failures return
`{engine: "error", transcript: "", code, message, detail: {code, message}}`:

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `empty_upload` | 0-byte upload |
| 415 | `decode_failed` | Corrupt or unsupported audio (or ffmpeg missing for WebM/MP4) |
| 422 | `too_short` / `no_speech` / `no_transcript` | Under 0.4 s, silence/muted mic, or no words recognised |
| 500 | `asr_failed` | Whisper raised an error |
| 503 | `not_loaded` | Whisper checkpoint not loaded |

The UI shows these messages, plus browser mic errors (permission denied, no device, device busy) in plain language.
On the backend, `POST /api/calls/simulate` rejects an empty transcript (400) instead of inventing a call. Voice calls
store the transcript, `asrConfidence`, language and probabilities, and log an `ASR` event
("Speech → text · Whisper (84%) · …") between `INBOUND` and `CLASSIFIED`.

**Test audio-to-text from the command line** (PowerShell, services running; use any recording, e.g. a voice memo):

```powershell
curl.exe -s -F "file=@C:\path\to\clip.webm;type=audio/webm" -F "hint_language=bn" http://localhost:8001/api/asr/transcribe
```

Feed the returned `transcript`, `confidence` and `language` into a call, then check the stored call and events:

```powershell
$asr = curl.exe -s -F "file=@C:\path\to\clip.webm;type=audio/webm" -F "hint_language=bn" http://localhost:8001/api/asr/transcribe | ConvertFrom-Json
```

```powershell
$body = @{ transcript = $asr.transcript; area = "Dhanmondi"; language = $asr.language; asrConfidence = $asr.confidence } | ConvertTo-Json; $call = Invoke-RestMethod -Method Post -ContentType "application/json; charset=utf-8" -Uri http://localhost:8080/api/calls/simulate -Body ([Text.Encoding]::UTF8.GetBytes($body)); $call.call | Format-List id, jobId, status, lang, asrAccuracy, trade, transcript
```

```powershell
Invoke-RestMethod "http://localhost:8080/api/events?limit=20" | Where-Object callId -eq $call.call.id | Format-Table type, msg
```

Expected events: `INBOUND`, `ASR`, `CLASSIFIED`, `MATCHED`, `SMS`. A silent or corrupt file returns 422 `no_speech` or 415
`decode_failed`, with `engine: "error"` and an empty transcript.

**Phones on your LAN.** Browsers only allow the microphone on `https://` or `localhost`. On plain
`http://<your-PC-IP>:5173` the UI says so ("Mic requires https:// or localhost…") instead of failing silently. Options:
- Android over USB: `adb reverse tcp:5173 tcp:5173`, then open `http://localhost:5173` on the phone.
- Open `chrome://flags/#unsafely-treat-insecure-origin-as-secure` on the phone and add the origin.
- Serve the UI over https.
 Media is peer-to-peer over STUN only (no TURN), so both devices should be on the same network.

## Verified in this build

- `mvn test-compile` and `mvn test`: 10/10 tests pass (API + WebRTC signaling + matching, H2, ML offline).
- `npm run build` and `tsc --noEmit`: zero errors.
- Live run: all 7 checkpoints load on CUDA (RTX 3060). Classification takes ~55–70 ms; Whisper takes ~0.5–0.9 s for an
  8 s clip. Dispatch is ranked by the GBDT + HMM ranker. A scam call is held for review with no SMS sent. The
  YES-reply handshake works end to end.
- Live AI call: dialing opens the mic, the pause detector ends the caller's turn on its own, and the clip runs
  MediaRecorder → ASR → NLP → dispatch with no second party. This was tested with a synthetic audio track,
  because the embedded test browser blocks microphones.
