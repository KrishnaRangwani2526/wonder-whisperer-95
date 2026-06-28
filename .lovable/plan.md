# AI Travel Copilot — Complete End-to-End Wiring

Goal: every persona's flow works on your local PC with the keys already in `backend/.env`, returns Gemini-fine-tuned output (not canned), and renders structured/labeled UI with charts and images. No new keys required (Firecrawl skipped per your choice; httpx+BeautifulSoup scraper stays).

## What I'll build / fix

### 1. Destination Discovery (Persona 1 + 2)
- Backend `/dream` already returns ranked picks. **Add**: per-result "AI reason" pulled from Gemini in one batched call (not per-card, to stay <10s), plus Unsplash source-URL images (no API key — `source.unsplash.com/1200x600/?<destination>,india`).
- Frontend `dream.tsx`: render hero image per card, AI reason as italic blurb, expandable "Why this fits" panel.

### 2. Flight Search (Persona 4)
- `/book/search` already hits Duffel live. **Add**: `/book/flex-search` that runs ±3 day searches in parallel, returns the cheapest date and "shift by N days, save ₹X" hint.
- Apply ranking formula: `0.5*price + 0.2*duration + 0.2*stops + 0.1*airline_rating` (airline_rating from a static lookup table for IndiGo/AI/BA/etc., default 3.5).
- Frontend `book.tsx`: table with rank score, savings banner, Recharts bar chart of price across flex dates.

### 3. Itinerary Analyzer (Persona 3) — **biggest gap**
- New backend route `POST /analyze` accepting `{ mode: "url"|"pdf"|"text", payload }`.
  - URL → existing `scrape_url` helper.
  - PDF → reuse `extract_pdf_text` (pdfplumber already in requirements).
  - Text → pass-through.
- Pipeline: scrape → Gemini structured-output prompt → JSON `{destinations[], days[], hotels[], activities[], pace_warnings[], cost_breakdown, experience_score:{budget,comfort,exploration,value}, pros[], cons[], optimization_tips[], cheaper_alternatives[]}`.
- Frontend `analyze.tsx` (currently coming-soon): tabs for URL/PDF/Text input, results show scorecard (Recharts radar for the 4 scores), pace timeline, pros/cons columns, cost breakdown bar chart.

### 4. AI Trip Generator (Persona 2)
- `/plan` already exists with deterministic engine. **Wrap with** Gemini polish via `/ai/plan-enhance` already wired — confirm prompt asks for day-by-day with flights/hotels/activities/cost and structured JSON, then merge into existing PlanResultCard.
- Frontend `plan.tsx`: show daily timeline + Recharts pie chart of cost split (flights/hotels/activities/food).

### 5. Chatbot polish
- Already pure Gemini. **Add** function-calling style: when user asks "find flights DEL→GOI", chat backend detects intent and calls `/book/search` internally, returns formatted reply with real prices. Currently it just answers conversationally.

## Technical details

- **Charts**: `recharts` (already in frontend deps — verified).
- **Images**: `https://source.unsplash.com/1200x600/?<query>` — no API key, works in `<img>` tag.
- **Airline ratings table**: hardcoded in `backend/engines/flight_apis.py`.
- **PDF upload**: frontend uses `<input type=file>` → base64 → POST to backend (no multipart needed for ≤5MB).
- **Gemini structured output**: use `response_mime_type="application/json"` + JSON schema in prompt.
- **Caching**: in-memory dict in backend for analyzer results (key = URL hash) to keep <10s on re-views.

## File changes

```
backend/main.py               +/analyze, +/book/flex-search, intent detection in /ai/chat
backend/engines/analyzer.py   NEW — orchestrates scrape→Gemini→JSON
backend/engines/flight_apis.py  +airline_ratings, +ranking score, +flex search helper
backend/data/airline_ratings.py NEW
frontend/src/routes/analyze.tsx     REWRITE (replaces coming-soon)
frontend/src/routes/dream.tsx       + images, + AI reason panel
frontend/src/routes/book.tsx        + flex chart, + savings banner, + ranked table
frontend/src/routes/plan.tsx        + cost pie, + day timeline polish
frontend/src/lib/analyze.functions.ts NEW client wrapper
frontend/src/lib/chat.functions.ts   detect flight intent → call /book/search
frontend/src/components/charts/*    NEW small Recharts wrappers
```

## Smoke test I'll run after build

1. `curl /health` → all 4 keys true
2. `/dream` mountains+photography 6d ₹75k → 5 picks with images + reasons
3. `/book/flex-search DEL→GOI 2026-07-15 ±3` → cheapest date + savings hint
4. `/analyze` with `https://www.30sundays.club/...` → JSON with 4 scores + pace warnings
5. `/plan` Delhi 7d ₹1.5L luxury → daily plan + cost split
6. `/ai/chat "cheapest flight DEL to Bali October"` → reply includes real Duffel prices
7. Playwright: visit each route, screenshot, confirm charts render

ETA: 1 long build pass. I'll report each smoke-test result with the actual output at the end.