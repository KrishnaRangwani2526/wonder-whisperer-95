# Run WanderCompanion locally

## First install

```bash
cd frontend
npm install

cd ../backend
python -m venv .venv
# Windows: .venv\Scripts\activate
source .venv/bin/activate
pip install -r requirements.txt
```

Create `backend/.env` with your own keys only:

```bash
GEMINI_API_KEY=your_key_here
```

## Start in two split terminals

Terminal 1 — backend:

```bash
cd backend
source .venv/bin/activate   # Windows: .venv\Scripts\activate
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

Terminal 2 — frontend:

```bash
cd frontend
npm run dev -- --host 0.0.0.0 --port 8080
```

Open `http://localhost:8080` and check `http://localhost:8000/health`.

If you need to override the frontend API URL, create `frontend/.env`:

```bash
VITE_API_BASE=http://localhost:8000
```

The app now falls back to the in-app offline travel engines if the Python backend
is unreachable, so the chat drawer should not stay stuck in a loading loop.