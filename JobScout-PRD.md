# JobScout — PRD v2

**Product:** JobScout — resume-driven job discovery and ranking agent
**Owner:** Fifo (Pushkin Singh Negi)
**Status:** PRD locked — single combined build (full scope, internally sequenced)
**Predecessor:** v1 `job-agent.jsx` (May 2026, client-side React SPA, GPT-4o + Brevo). v2 is a fresh rebuild, not an upgrade.
**Workflow:** Claude Code → GitHub → Vercel

---

## 1. Problem Statement

Job search across portals and company career pages is manual, repetitive, and unranked. Portals surface volume, not fit; company career pages have the best listings but nobody checks 20 of them weekly. v1 proved the concept but had three structural flaws: the resume only scored results instead of driving discovery, the API key lived in the browser, and "scraping 20 sites" was hand-waved to the LLM.

v2 inverts the design: **the resume is the sole input.** The system derives the target profile, decides which 20 sources matter for that specific profile, pulls listings through structured channels wherever they exist, and returns a ranked, reasoned shortlist.

## 2. Core Principles

1. **Resume-first.** No role/location text box. Everything — target roles, seniority band, domains, locations — is derived from the uploaded resume. User can override derived fields before search, never instead of them.
2. **Deterministic where possible, LLM only where necessary.** The LLM parses, decides sources, and scores. Fetching, extraction, deduplication, and retries are plain code. No agent loops where a workflow suffices.
3. **Structured channels before scraping.** Fetch waterfall: ATS public API → Workday JSON → JSON-LD → Playwright (quarantined, scheduled job). Real scraping is a last resort, never in the request path.
4. **Reasoned ranking, zero fabrication.** Every scored job carries a conversion-likelihood % and explicit reasons grounded in resume evidence. No invented matches. Requirements the resume doesn't meet are surfaced, not hidden (gap-transparency, inherited from TailorFit).
5. **Fail soft.** A source that can't be fetched is logged and shown as "unavailable" in the UI — it never blocks the run.

## 3. User Flow

1. User uploads resume (PDF or pasted text).
2. **Profile card** renders: derived roles (max 5), seniority, domains, skills, preferred locations. User can edit any field inline. Confirm to proceed.
3. **Source plan** renders: 20 proposed sources, each with type badge (ATS API / Workday / JSON-LD / Portal-via-search / Deferred-scrape) and a one-line "why this source for you." User can remove/pin sources. Confirm to run.
4. Run executes with live per-source status (queued → fetching → parsed → scored / failed).
5. **Results dashboard:** ranked job cards — title, company, location, source, conversion likelihood %, top 3 match reasons, top gaps, direct apply link. Filters: source type, min score, location.
6. **Export** — download the full ranked results of any run as CSV (one click from the dashboard).

## 4. Pipeline (5 modules)

```
resume ─▶ [M1 Parser] ─▶ profile
profile ─▶ [M2 Source Discovery] ─▶ source plan (20)
source plan ─▶ [M3 Fetch Waterfall] ─▶ raw listings
raw listings ─▶ [M4 Normalise + Dedupe] ─▶ canonical jobs
canonical jobs + profile ─▶ [M5 Score & Rank] ─▶ ranked results ─▶ UI / CSV export
```

### M1 — Resume Parser (LLM)
- Input: extracted resume text (PDF via `pdf-parse` server-side, or pasted text).
- Output (strict JSON): `{ name, seniority_band, years_experience, domains[], skills[], target_roles[] (max 5), locations[], notable_signals[] }`.
- Zero-fabrication rule: every field must be traceable to resume text; unknown fields are `null`, never guessed.
- Reuse prompt-design rules from TailorFit's parser.

### M2 — Source Discovery (LLM + Tavily)
- Input: profile JSON.
- LLM proposes 20 sources as structured JSON: `{ name, kind: "company" | "portal" | "niche_board", why, career_url_guess }`.
- Mix constraint enforced in prompt: ≥12 companies, 2–4 portals (LinkedIn, Naukri, etc. — search-only), 2–4 niche boards relevant to domain/seniority.
- Tavily verifies/repairs each `career_url_guess` (query: `"{company} careers"`), and detects the ATS from the resolved URL pattern.
- Output: source plan with detected adapter per source.

### M3 — Fetch Waterfall (deterministic, no LLM)
Adapter resolution order per company source:

| Tier | Channel | Detection | Method |
|---|---|---|---|
| 1 | Greenhouse | `boards.greenhouse.io/{co}` or `greenhouse.io` in page | GET `boards-api.greenhouse.io/v1/boards/{co}/jobs?content=true` |
| 1 | Lever | `jobs.lever.co/{co}` | GET `api.lever.co/v0/postings/{co}?mode=json` |
| 1 | Ashby | `jobs.ashbyhq.com/{co}` | GET `api.ashbyhq.com/posting-api/job-board/{co}` |
| 1 | SmartRecruiters | `careers.smartrecruiters.com/{co}` | GET `api.smartrecruiters.com/v1/companies/{co}/postings` |
| 1 | Workable | `apply.workable.com/{co}` | GET `apply.workable.com/api/v1/widget/accounts/{co}` |
| 1.5 | Workday | `*.myworkdayjobs.com` | POST `{tenant}.wd*.myworkdayjobs.com/wday/cxs/{tenant}/{site}/jobs` with `{searchText, limit, offset}` |
| 2 | JSON-LD | any other career URL | Plain fetch → parse `<script type="application/ld+json">` JobPosting blocks |
| 3 | Playwright | everything that falls through | Scheduled GitHub Actions job (nightly cron), results written to Vercel KV; app merges KV results into runs. Never runs on Vercel serverless. Until a source's first successful scrape lands in KV, it renders as "pending scrape" with a link to the career page. |

Portal sources (LinkedIn/Naukri): **never crawled.** Tavily search queries scoped per target role (e.g. `"{role}" site:linkedin.com/jobs {location}`), results ingested as lightweight listings (title, snippet, URL) flagged `via_search: true`.

Cross-cutting: per-source timeout 15s, 1 retry, concurrency limit 5, all failures captured in run log.

### M4 — Normalise + Dedupe (deterministic)
- Canonical job schema: `{ id, title, company, location, remote_flag, description_text, apply_url, source, source_tier, posted_at? }`.
- Dedupe key: normalised `company + title + location` (fuzzy title match, threshold 0.9). Keep the higher-tier source; merge apply URLs.
- Pre-filter before scoring: title must fuzzy-match one of the 5 target roles OR description must hit ≥2 profile skills — caps LLM scoring cost.

### M5 — Score & Rank (LLM, batched)
- Batches of 10 jobs per call. Input: profile + canonical jobs. Output per job (strict JSON):
  `{ job_id, score: 0-100, reasons: [max 3, each citing resume evidence], gaps: [JD requirements not evidenced in resume], verdict: "apply" | "stretch" | "skip" }`.
- Prompt rules: reasons must quote or paraphrase actual resume content; gaps are mandatory when present; no score above 85 without ≥3 grounded reasons.
- Final ranking: score desc, tie-break by source tier (structured sources over via-search).

## 5. API Contract (Next.js route handlers)

All routes server-side; OpenAI + Tavily keys in env vars only.

- `POST /api/parse` → `{ profile }`
- `POST /api/discover` body `{ profile }` → `{ sources[] }`
- `POST /api/run` body `{ profile, sources }` → `{ runId }` (kicks off fetch+score; progress via polling)
- `GET /api/run/{runId}` → `{ status, per_source_status[], results[] (when done), run_log[] }`
- `GET /api/export/{runId}` → CSV download (`text/csv`, filename `jobscout-run-{date}.csv`)

CSV columns: `rank, score, verdict, title, company, location, remote_flag, source, source_tier, via_search, reasons (pipe-separated), gaps (pipe-separated), apply_url, posted_at`.

Run state: Vercel KV from day one — long runs outlive a single serverless invocation, and the Playwright job writes to the same KV.

## 6. Tech Stack

- **Framework:** Next.js App Router, TypeScript, Tailwind — same as TailorFit.
- **LLM:** OpenAI SDK, model via `OPENAI_MODEL` env var (default `gpt-4o`). All calls server-side, JSON mode enforced.
- **Search:** Tavily API (free tier) behind a `SearchProvider` interface — swappable to SearXNG/Brave later without touching callers.
- **Resume parsing:** `pdf-parse` server-side.
- **State/store:** Vercel KV (run state + scrape results).
- **Fuzzy matching:** `fastest-levenshtein` or similar, no LLM.
- **CSV export:** generated server-side from run results in KV; no library needed beyond manual escaping (or `csv-stringify`).
- **Scraper:** Playwright in GitHub Actions, nightly cron, writes to Vercel KV.
- **Deploy:** GitHub → Vercel. Env vars: `OPENAI_API_KEY`, `OPENAI_MODEL`, `TAVILY_API_KEY`, `KV_*`.

## 7. UI Spec (lean, 4 views)

1. **Upload** — drag-drop PDF / paste text, single CTA.
2. **Profile card** — derived fields, inline edit, confirm.
3. **Source plan** — 20 source rows with type badges, "why" line, remove/pin, run CTA.
4. **Results** — live per-source status strip during run; then ranked cards with score, reasons, gaps, verdict chip, apply link; filters (source type, min score, location); run-log drawer showing failures/deferred sources.

## 8. Acceptance Criteria

1. A resume PDF upload produces a profile card with zero fabricated fields (spot-check 10 fields against source text).
2. Source plan contains 20 sources meeting the mix constraint, each with a working resolved URL or an explicit "unresolved" flag.
3. ≥10 of 20 sources return live listings via Tier 1/1.5/2 on a realistic run (SVP tech-ops profile, India).
4. Zero direct crawling of LinkedIn/Naukri — portal results only via search API, flagged `via_search`.
5. Every ranked job shows score + ≥1 grounded reason + gaps (or explicit "no gaps found"); no reason references content absent from the resume.
6. A fully failed source never blocks the run; it appears in the run log and UI as failed/deferred.
7. No API keys reachable from client code; all third-party calls originate server-side.
8. End-to-end run (parse → results) completes in under 4 minutes for 20 sources.
9. The GitHub Actions scraper completes a nightly run against ≥3 custom-portal companies (e.g. TCS iBegin, Infosys, Wipro), writes canonical jobs to KV, and those jobs appear in the next app run merged and scored like any other source.
10. A scraper failure on any single company does not fail the Actions job; per-company status is logged.
11. CSV export downloads from any completed run, opens cleanly in Excel, and contains every ranked job with all specified columns; reasons/gaps with commas or quotes are properly escaped.

## 9. Build Plan — single combined build

All scope ships in one build. Internal milestone order (sequencing for development sanity, not release gates):

- **M-A — Core pipeline:** M1–M5 with Tiers 1, 1.5, 2; Tavily portal search; Vercel KV run state. *Gate: one full run on the owner's real resume produces ranked results.*
- **M-B — Dashboard UI + CSV export:** all four views, live per-source status, run log drawer, filters, `GET /api/export/{runId}`.
- **M-C — Tier 3 scraper:** Playwright + GitHub Actions nightly job for custom-portal companies (initial targets: TCS iBegin, Infosys, Wipro, HCL); writes canonical jobs to KV; M4 merges KV jobs into runs.

Rationale for the order: the pipeline must prove itself on structured channels before the fragile scraping layer is attempted; CSV export lands with the dashboard since both only render what the pipeline already produces.

**Explicitly out of scope:** auto-applying to jobs, logged-in portal access, storing resumes server-side beyond the run, multi-user auth.

## 10. Open Items

1. Product name — "JobScout" used throughout; rename is a find-replace.
2. Tavily free-tier limits (~1,000 credits/mo) assumed sufficient for weekly personal runs; revisit if runs become daily.
3. Workday endpoint is undocumented-but-stable; adapter must fail soft if the contract shifts.
