# WanderCompanion — Local Engine

Pure-Python, offline backend. No Supabase, no cloud, no accounts.

## Run
```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

Keep this running while the frontend runs in a second terminal.

## Environment
Create `backend/.env` and add only the keys you personally own. The chat endpoint
uses `GEMINI_API_KEY` when present and returns a safe local message when it is not.

```bash
GEMINI_API_KEY=your_key_here
```

The frontend talks to `http://localhost:8000` (override with
`VITE_API_BASE` in `.env` if needed).

## Endpoints
| Method | Path                | Purpose                                    |
| ------ | ------------------- | ------------------------------------------ |
| GET    | `/health`           | sanity check + learned counters            |
| GET    | `/destinations`     | list of seeded destinations w/ photos      |
| POST   | `/dream`            | recommend ranked destinations by interest  |
| POST   | `/cost`             | itemized cost for a destination/style      |
| POST   | `/rank`             | rank arbitrary options (multi-criteria)    |
| POST   | `/analyze`          | analyze free-form itinerary text/URL       |
| POST   | `/plan`             | 3 day-by-day itinerary variants            |
| POST   | `/optimize`         | plan + budget/must-include filter          |
| GET    | `/sightsee/{id}`    | curated gallery for a destination          |
| POST   | `/book/search`      | flights + trains + hotels + best combo     |
| POST   | `/travel/route`     | TSP-ordered stops + nearby pings           |
| POST   | `/feedback`         | persist 👍 / 👎 for learning               |
| GET    | `/learned`          | dump of learning store                     |

## Learning store
JSON files live in `backend/data_store/`. Every `/analyze`, `/plan`,
`/dream` call appends to `learned_itineraries.json`. `/feedback` writes
to `feedback.json`. Future engine iterations re-weight on these signals.
