# Run WanderCompanion locally

The web app now lives at the repository root (no more `frontend/` folder).

## First install

```bash
npm install

cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
source .venv/bin/activate
pip install -r requirements.txt
```

Create `backend/.env` with your own keys only:

```bash
GEMINI_API_KEY=your_key_here
AIRLABS_API_KEY=...
AVIATIONSTACK_API_KEY=...
DUFFEL_API_KEY=...
```

## Start

Web app only (chat, flights and planning work through the built-in `/api/*` routes):

```bash
npm run dev -- --host 0.0.0.0 --port 8080
```

Web app + optional Python engine, in one command:

```bash
bash scripts/dev.sh --host 0.0.0.0 --port 8080
```

Open `http://localhost:8080` (and `http://localhost:8000/health` if you started the engine).

To point the app at a different engine URL, create `.env` with:

```bash
VITE_API_BASE=http://localhost:8000
```
