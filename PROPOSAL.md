# KajCall (কাজ কল) — Project Proposal

**Voice-first hotline that connects Dhaka households with nearby informal workers. Call 12724, say what you need, and a verified worker is matched and sent an SMS automatically.**

## 1. Problem

- Dhaka's informal workers (electricians, plumbers, painters, masons, cleaners) find jobs mostly through word of mouth, middlemen, or by waiting at roadside labour points. Work is irregular and brokers take a cut.
- Households struggle to find a trustworthy worker quickly, especially in an emergency (a broken breaker, a leaking pipe).
- Existing service apps assume a smartphone, reading skills and English or formal Bangla. Many workers, and many clients, only have a basic phone and speak colloquial Bangla or Banglish.
- Fake or exploitative job offers (scams, unrealistic wages, out-of-city traps) go unchecked.

## 2. Solution

A phone hotline (**12724**) run by AI, so nobody has to answer manually:

1. **Speak**: the caller describes the job in Bangla, Banglish or English. A fine-tuned **Whisper** model trained on Dhaka slang turns speech into text.
2. **Understand**: a **BanglishBERT + TF-IDF Naive Bayes** ensemble detects the trade (e.g. Electrician 92%). Low-confidence calls go to a human operator.
3. **Protect**: a **LightGBM fraud guardrail** scores every job and holds suspicious ones before any SMS is sent.
4. **Match**: a **GBDT ranker + HMM reliability model** ranks verified workers within 5 km by skill fit, likelihood of accepting, and on-time history.
5. **Dispatch**: workers get a Bangla SMS and reply `YES <job-id>`. The first YES wins and the client gets a confirmation SMS.
6. **Grow**: a **skill-gap recommender** (trained on 40,514 Dhaka job posts) suggests which skills a worker should learn next.

An **Admin Monitor** shows every live call as a pipeline (Live / Halt / Waiting / Done) with a map of the matched workers.

**Stack:** React 19 + Vite + Tailwind (UI), Java 21 + Spring Boot + PostgreSQL (backend, matching, SMS), Python FastAPI (7 ML models), WebRTC (free browser calling).

## 3. Competitors

| Competitor | What it does | Gap KajCall fills |
|---|---|---|
| **Sheba.xyz** | App/web marketplace for home services | Needs a smartphone and app literacy; workers are mostly a vetted formal pool |
| **HelloTask** | App for domestic help and cleaners | Narrow job categories; app-first |
| **Bdjobs** | Online job portal | White-collar, CV-based; not for daily-wage trades |
| **Bikroy.com (jobs)** | Classified ads | No matching, no verification, no fraud screening |
| **Facebook groups / local brokers** | Informal word of mouth | Slow, unverified, broker commission, no accountability |

## 4. USP (Unique Selling Points)

- **Voice-first, no app needed.** One phone call in everyday Bangla or Banglish works from any basic phone. Workers only need SMS.
- **Fully automated.** The AI listens, understands, screens and dispatches in seconds, without waiting for a call-centre agent.
- **Built for Dhaka.** The speech model is fine-tuned on Dhaka slang, and matching uses real distance (≤ 5 km) and local areas.
- **Safety built in.** A fraud guardrail blocks scam jobs, and a human operator reviews unclear calls.
- **Fair, smart matching.** Ranking balances skill fit, distance and reliability history, and the first worker to reply YES gets the job.
- **Worker growth.** Skill-gap recommendations help workers move into better-paid trades.

