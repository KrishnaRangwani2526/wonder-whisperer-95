
This is a large, cross-cutting change. I'll do it as one coherent pass so flows stay connected, but I want to confirm scope and a couple of trade-offs before I start writing — once I begin, the diff will be very large and partial backtracking is expensive.

## What I'll fix (per section)

### 1. Dream — filters actually filter + AI fallback
- Rewrite `recommendDestinations` so interest filters are **hard filters** (beaches ⇒ only coastal/beach destinations), with score used only to rank what survives.
- Apply season, budget/day, duration, crowd as additional hard filters; soft-score only when the user leaves a field blank.
- Replace missing hero images with a deterministic Unsplash fallback by destination slug (no broken tiles).
- When the curated dataset has fewer than N matches for the filter combo, call Gemini (`/api/chat` proxy with Google grounding) to return *real-world* destinations matching the filters (beaches under ₹X, August, low crowd, etc.) and render them as cards with an "Ask AI more about this" button that opens the chat drawer pre-seeded with that destination.
- "Send to Plan" passes the chosen destination via URL + sessionStorage so Plan opens pre-filled.

### 2. Plan — works for any destination (incl. AI ones), chat-editable
- Plan accepts a destination id OR a free-text destination name (for AI-suggested places not in the dataset).
- For dataset destinations: keep the deterministic 3-itinerary engine.
- For AI destinations: call Gemini with structured output to return the same 3-itinerary shape (pace: easy/balanced/packed, day-by-day, cost in INR, reasons).
- Add a chat panel on the plan page: user can say "swap day 3 to something quieter" / "cut budget by 20%" and the itinerary mutates in place (stored in zustand + sessionStorage).
- "Send to Optimize" persists the chosen itinerary.

### 3. Optimize — detailed editable itinerary + side AI
- Pull the itinerary persisted from Plan. Render each day as editable rows (add/remove/reorder places, edit time/cost).
- Live budget bar recomputes on every edit.
- Side AI chat ("budget optimizer") grounded with the current itinerary JSON — answers re-cost, re-pace, swap suggestions, and can apply changes via a structured tool call.
- "Save to Sightsee" snapshots the final itinerary.
- "Send to Book" carries dates + city list.

### 4. Book — real flights + trains + multi-leg
- Keep Duffel for flights (already live, ranked 50/20/20/10).
- Add origin/destination inputs (default from Optimize handoff).
- Multi-city support: if itinerary covers 2+ cities, render each leg with its own flight/train results and a "total trip cost" summary.
- Trains: India trains — there is **no truly free real-time IRCTC seat-availability API**. I'll wire RailwayAPI / Indian Rail public endpoints where they work and otherwise display a clear "live seat data unavailable; here are typical options" notice rather than fake data. *I need your call on this — see Question 1.*
- Floating "saved itinerary" mini-card on the side, clickable to expand/edit.

### 5. Travel — city-focused map with categorized POIs
- Switch map to city-focused (auto-fit bounds of selected city, not full-India).
- Top filter chips: Tourist, Food, Stay, Transport, Viewpoint, Saved-from-itinerary.
- POIs from a Places API. **Google Places (New) via the Lovable connector is the best fit** — works without the user supplying a key. *Question 2 below.*
- Multi-select POIs → compute shortest route (TSP nearest-neighbor for ≤8 stops, OSRM for road geometry) and draw connecting polyline.
- Each category gets its own icon + color, toggleable from the side panel.

### 6. Cross-section persistence
- Single zustand store (`useTripStore`) persisted to `sessionStorage`: `dreamFilters`, `dreamResults`, `selectedDestination`, `planOptions`, `chosenItinerary`, `optimizedItinerary`, `bookingLegs`, `savedTrips`.
- Returning to any page restores its last state.

### 7. AI chat — always real, never canned
- `/api/chat` already uses Gemini + Google grounding + Duffel for flight intents. I'll extend it with: itinerary-edit intent, budget-optimize intent, place-detail intent — each returns structured JSON the calling page can apply.
- Remove every remaining offline canned-response path.

## Technical notes (skip if non-technical)
- Stack: TanStack Start server routes for `/api/chat`, `/api/places`, `/api/trains`. Gemini via user's `GEMINI_API_KEY`. Duffel for flights. Google Places via Lovable connector if approved.
- New files: `frontend/src/lib/tripStore.ts`, `frontend/src/components/ItineraryEditor.tsx`, `frontend/src/components/SideChat.tsx`, `frontend/src/routes/api/places.ts`, `frontend/src/routes/api/trains.ts`, `frontend/src/routes/api/itinerary.ts` (AI itinerary generator).
- Rewrites: `dream.tsx`, `plan.tsx`, `optimize.tsx`, `book.tsx`, `travel.tsx`, `recommendation.ts`, `chat.functions.ts`.

## Questions before I start

1. **Indian train seat availability** — there is no free real-time IRCTC API. Options:
   a) Use a paid provider (RapidAPI IRCTC, ~₹500/mo) — you'd add an API key.
   b) Use what's free (train schedule + station info, no live seat status) and label honestly.
   c) Skip trains, flights only.

2. **Places data for the city map** — pick one:
   a) Enable Lovable's Google Maps connector (free for you, no key needed, works on `*.lovable.app` preview; custom domain needs your own key later). Recommended.
   b) Use OpenStreetMap Overpass (free, less complete for restaurants/hotels).
   c) You provide a Google Maps API key.

3. **Scope confirmation** — this is ~15 file rewrites + 5 new files in one pass. OK to proceed once you answer 1 & 2, or do you want me to split it into two deliveries (Dream+Plan+Optimize first, then Book+Travel)?

Answer 1, 2, 3 and I'll execute the whole plan in one go.
