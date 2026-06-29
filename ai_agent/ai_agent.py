"""AI Travel Agent using Gemini API with Google Search grounding."""
import os
import asyncio
import httpx
from typing import Dict, Any, List, Optional
from dotenv import load_dotenv

try:
    import google.generativeai as genai
except Exception:  # keeps the local backend bootable even before pip install finishes
    genai = None

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
load_dotenv(os.path.join(ROOT_DIR, "backend", ".env"))
load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")

SYSTEM_PROMPT = """You are WanderCompanion, a real-time AI travel copilot for Indian travelers.
You help travelers discover destinations, compare cheapest-first flights, analyze itineraries,
optimize budgets, and generate practical day-by-day plans.

Hard rules:
- Answer the user's exact question first. Never replace Punjab/Madhya Pradesh/flight queries with unrelated prefilled picks.
- Use Google Search grounding when available for current places, routes, season notes, opening/crowd context, and live travel facts.
- If live flight data is supplied in context, use only those exact airlines, prices, stops, durations and dates. Do not invent flight numbers.
- For destination discovery, show famous places plus options matching budget, duration, interests, season, and crowd preference.
- For flights, recommend cheapest-first and explain tradeoffs: 50% price, 20% duration, 20% stops, 10% airline/service.
- For itineraries, give labeled day-by-day plans, budget split, optimizer tips, and cheaper alternatives.
- Format in simple Markdown with concise tables. Prices in INR (₹). End with one clear next step.
"""


class TravelAgentAI:
    """Thin wrapper around Gemini — one request per chat call."""

    def __init__(self):
        if GEMINI_API_KEY:
            if genai is not None:
                genai.configure(api_key=GEMINI_API_KEY)
                self.model = genai.GenerativeModel(
                    "gemini-2.5-flash",
                    system_instruction=SYSTEM_PROMPT,
                )
            else:
                self.model = None
            self.enabled = True
        else:
            self.enabled = False
            if not GEMINI_API_KEY:
                print("[ai_agent] GEMINI_API_KEY not found. AI disabled.")

    async def chat(
        self,
        message: str,
        conversation_history: Optional[List[Dict[str, str]]] = None,
        context: Optional[Dict[str, Any]] = None,
    ) -> str:
        if not self.enabled:
            return ("AI agent is not configured. Add GEMINI_API_KEY to "
                    "backend/.env and restart the backend.")

        # Build Gemini-style history from the last few turns.
        history = []
        for msg in (conversation_history or [])[-6:]:
            role = "user" if msg.get("role") == "user" else "model"
            content = (msg.get("content") or "").strip()
            if content:
                history.append({"role": role, "parts": [{"text": content}]})

        ctx_note = ""
        if context:
            bits = [f"{k}: {v}" for k, v in context.items() if v]
            if bits:
                ctx_note = "\n\n(Context: " + "; ".join(bits) + ")"

        async def _rest_call(use_search: bool = True) -> str:
            body: Dict[str, Any] = {
                "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
                "contents": [
                    *history,
                    {"role": "user", "parts": [{"text": message + ctx_note}]},
                ],
                "generationConfig": {"temperature": 0.45, "maxOutputTokens": 1800},
            }
            if use_search:
                body["tools"] = [{"google_search": {}}]
            url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
            async with httpx.AsyncClient(timeout=25) as client:
                res = await client.post(f"{url}?key={GEMINI_API_KEY}", json=body)
                payload = res.json()
                if res.status_code >= 400:
                    raise RuntimeError(payload.get("error", {}).get("message", f"Gemini returned {res.status_code}"))
                parts = payload.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                text = "\n".join(part.get("text", "") for part in parts).strip()
                if not text:
                    raise RuntimeError("Gemini returned an empty response")
                return text

        def _sdk_call() -> str:
            # Compatibility fallback only; REST call above is preferred because it supports Search grounding.
            sdk_history = [{"role": h["role"], "parts": [h["parts"][0]["text"]]} for h in history]
            chat_session = self.model.start_chat(history=sdk_history)
            resp = chat_session.send_message(message + ctx_note)
            return resp.text or ""

        try:
            try:
                return await asyncio.wait_for(_rest_call(use_search=True), timeout=28)
            except Exception as search_error:
                print(f"[ai_agent] Gemini Search fallback: {search_error}")
                try:
                    return await asyncio.wait_for(_rest_call(use_search=False), timeout=25)
                except Exception:
                    if self.model is not None:
                        return await asyncio.wait_for(asyncio.to_thread(_sdk_call), timeout=20)
                    raise
        except asyncio.TimeoutError:
            return "⚠️ The AI took too long to respond. Please try again."
        except Exception as e:
            print(f"[ai_agent] Gemini error: {e}")
            return f"⚠️ Gemini API error: {e}"
