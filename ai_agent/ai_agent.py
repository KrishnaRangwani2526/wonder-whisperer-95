"""AI Travel Agent using Gemini API (simple, fast, reliable)."""
import os
import asyncio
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

SYSTEM_PROMPT = """You are WanderCompanion's onboard travel concierge for India.
You help travelers DREAM, ANALYZE, PLAN, OPTIMIZE, SIGHTSEE, BOOK and TRAVEL.

Style:
- Friendly but tight. Short sentences. Markdown lists when useful.
- Prices in INR (₹). Use tables for comparisons.
- Always end with one clarifying question OR a clear next step.
- When the user mentions a destination, mood, season or budget, surface
  matching ideas and tell them which tool to open
  (e.g. "Open Dream to see ranked picks").
- Never invent flight numbers or hotel names. For real booking tell the
  user to open the Book tool which deep-links to Skyscanner / IRCTC / Booking.com.
"""


class TravelAgentAI:
    """Thin wrapper around Gemini — one request per chat call."""

    def __init__(self):
        if GEMINI_API_KEY and genai is not None:
            genai.configure(api_key=GEMINI_API_KEY)
            self.model = genai.GenerativeModel(
                "gemini-2.5-flash",
                system_instruction=SYSTEM_PROMPT,
            )
            self.enabled = True
        else:
            self.enabled = False
            if not GEMINI_API_KEY:
                print("[ai_agent] GEMINI_API_KEY not found. AI disabled.")
            else:
                print("[ai_agent] google-generativeai is not installed. AI disabled.")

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
                history.append({"role": role, "parts": [content]})

        ctx_note = ""
        if context:
            bits = [f"{k}: {v}" for k, v in context.items() if v]
            if bits:
                ctx_note = "\n\n(Context: " + "; ".join(bits) + ")"

        def _call() -> str:
            chat_session = self.model.start_chat(history=history)
            resp = chat_session.send_message(message + ctx_note)
            return resp.text or ""

        try:
            # Gemini client is sync — run off the event loop with a timeout.
            return await asyncio.wait_for(asyncio.to_thread(_call), timeout=20)
        except asyncio.TimeoutError:
            return "⚠️ The AI took too long to respond. Please try again."
        except Exception as e:
            print(f"[ai_agent] Gemini error: {e}")
            return f"⚠️ Gemini API error: {e}"
