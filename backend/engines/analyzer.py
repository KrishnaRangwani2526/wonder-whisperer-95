"""Itinerary analyzer — Gemini-powered structured analysis.

Returns a stable JSON shape the frontend can render as radar/pros/cons/cost charts.
Falls back to heuristic scoring if Gemini is unavailable.
"""
from __future__ import annotations
import asyncio
import hashlib
import json
import os
import re
from typing import Any, Dict, Optional

try:
    import google.generativeai as genai
except Exception:
    genai = None

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")

_CACHE: Dict[str, Dict[str, Any]] = {}

ANALYZER_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "destinations": {"type": "array", "items": {"type": "string"}},
        "duration_days": {"type": "integer"},
        "travelers": {"type": "integer"},
        "days": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "day": {"type": "integer"},
                    "title": {"type": "string"},
                    "activities": {"type": "array", "items": {"type": "string"}},
                    "pace": {"type": "string"},  # light | moderate | heavy
                },
                "required": ["day", "title", "activities", "pace"],
            },
        },
        "cost_breakdown": {
            "type": "object",
            "properties": {
                "flights_inr": {"type": "integer"},
                "hotels_inr": {"type": "integer"},
                "activities_inr": {"type": "integer"},
                "food_inr": {"type": "integer"},
                "transport_inr": {"type": "integer"},
                "total_inr": {"type": "integer"},
            },
            "required": ["flights_inr", "hotels_inr", "activities_inr", "food_inr", "transport_inr", "total_inr"],
        },
        "experience_score": {
            "type": "object",
            "properties": {
                "budget_efficiency": {"type": "integer"},
                "comfort": {"type": "integer"},
                "exploration": {"type": "integer"},
                "value_for_money": {"type": "integer"},
            },
            "required": ["budget_efficiency", "comfort", "exploration", "value_for_money"],
        },
        "pros": {"type": "array", "items": {"type": "string"}},
        "cons": {"type": "array", "items": {"type": "string"}},
        "pace_warnings": {"type": "array", "items": {"type": "string"}},
        "optimization_tips": {"type": "array", "items": {"type": "string"}},
        "cheaper_alternatives": {"type": "array", "items": {"type": "string"}},
        "vibe_summary": {"type": "string"},
    },
    "required": [
        "destinations", "duration_days", "cost_breakdown", "experience_score",
        "pros", "cons", "pace_warnings", "optimization_tips", "vibe_summary",
    ],
}

PROMPT_TEMPLATE = """You are a senior India-focused travel auditor.
Analyse the itinerary below and return STRICT JSON ONLY matching this EXACT schema
(do not rename, add, or omit fields):

{{
  "title": "<short label>",
  "destinations": ["<city>", "..."],
  "duration_days": <int>,
  "travelers": <int>,
  "days": [
    {{"day": 1, "title": "<focus>", "activities": ["a","b"], "pace": "light|moderate|heavy"}}
  ],
  "cost_breakdown": {{
    "flights_inr": <int>, "hotels_inr": <int>, "activities_inr": <int>,
    "food_inr": <int>, "transport_inr": <int>, "total_inr": <int>
  }},
  "experience_score": {{
    "budget_efficiency": <int 1-10>,
    "comfort": <int 1-10>,
    "exploration": <int 1-10>,
    "value_for_money": <int 1-10>
  }},
  "pros": ["..."],
  "cons": ["..."],
  "pace_warnings": ["Day N: ..."],
  "optimization_tips": ["Day N: ..."],
  "cheaper_alternatives": ["Swap X for Y to save ₹Z"],
  "vibe_summary": "<2 sentence verdict>"
}}

Rules:
- Use realistic 2026 INR for an Indian traveler.
- cost_breakdown.total_inr MUST equal flights+hotels+activities+food+transport.
- experience_score values are integers 1-10.
- cheaper_alternatives is a flat array of strings (not objects).
- 3-5 items in pros, cons, optimization_tips.

ITINERARY:
\"\"\"
{text}
\"\"\"
"""


async def analyze_itinerary(text: str) -> Dict[str, Any]:
    if not text or len(text.strip()) < 10:
        return _fallback(text or "")

    cache_key = hashlib.sha1(text[:4000].encode("utf-8")).hexdigest()
    if cache_key in _CACHE:
        return _CACHE[cache_key]

    if not (GEMINI_API_KEY and genai is not None):
        result = _fallback(text)
        _CACHE[cache_key] = result
        return result

    try:
        genai.configure(api_key=GEMINI_API_KEY)
        model = genai.GenerativeModel(
            "gemini-2.5-flash",
            generation_config={
                "response_mime_type": "application/json",
                "temperature": 0.3,
            },
        )
        prompt = PROMPT_TEMPLATE.format(text=text[:8000])

        def _call() -> str:
            resp = model.generate_content(prompt)
            return resp.text or "{}"

        raw = await asyncio.wait_for(asyncio.to_thread(_call), timeout=25)
        data = _safe_parse(raw)
        if data is None:
            data = _fallback(text)
        else:
            data = _normalize(data, text)
        _CACHE[cache_key] = data
        return data
    except asyncio.TimeoutError:
        return _fallback(text, note="AI analyzer timed out — heuristic fallback used.")
    except Exception as e:
        print(f"[analyzer] Gemini error: {e}")
        return _fallback(text, note=f"AI analyzer error: {e}")


def _safe_parse(raw: str) -> Optional[Dict[str, Any]]:
    raw = raw.strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```(?:json)?", "", raw).rstrip("`").strip()
    try:
        return json.loads(raw)
    except Exception:
        # try to find first {...} block
        m = re.search(r"\{.*\}", raw, re.S)
        if m:
            try:
                return json.loads(m.group(0))
            except Exception:
                return None
    return None


def _normalize(data: Dict[str, Any], text: str) -> Dict[str, Any]:
    # cost_breakdown alt keys → canonical
    cb = data.get("cost_breakdown") or {}
    alt = {"accommodation_inr": "hotels_inr", "hotel_inr": "hotels_inr",
           "flight_inr": "flights_inr", "miscellaneous_inr": "activities_inr",
           "activities_entry_fees_inr": "activities_inr"}
    for k, v in list(cb.items()):
        if k in alt:
            cb[alt[k]] = (cb.get(alt[k]) or 0) + (v or 0)
    for k in ("flights_inr", "hotels_inr", "activities_inr", "food_inr", "transport_inr"):
        cb.setdefault(k, 0)
    cb["total_inr"] = sum(cb.get(k, 0) or 0 for k in
                          ("flights_inr", "hotels_inr", "activities_inr", "food_inr", "transport_inr"))
    data["cost_breakdown"] = cb

    # experience_score may come back as a scalar; coerce to object
    es = data.get("experience_score")
    if not isinstance(es, dict):
        v = int(es) if isinstance(es, (int, float)) else 7
        data["experience_score"] = {
            "budget_efficiency": v, "comfort": v, "exploration": v, "value_for_money": v,
        }
    else:
        for k in ("budget_efficiency", "comfort", "exploration", "value_for_money"):
            try:
                es[k] = int(es.get(k, 7))
            except Exception:
                es[k] = 7

    # cheaper_alternatives sometimes returns list[dict]; flatten to strings
    ca = data.get("cheaper_alternatives") or []
    if ca and isinstance(ca[0], dict):
        flat = []
        for item in ca:
            parts = [str(item.get("item") or item.get("category") or "Swap")]
            if item.get("swap"): parts.append(str(item["swap"]))
            if item.get("savings_inr"): parts.append(f"saves ₹{item['savings_inr']}")
            flat.append(" — ".join(parts))
        data["cheaper_alternatives"] = flat

    # pace_warnings as string → wrap
    pw = data.get("pace_warnings")
    if isinstance(pw, str):
        data["pace_warnings"] = [pw]

    for k in ("pros", "cons", "pace_warnings", "optimization_tips", "cheaper_alternatives",
              "destinations", "days"):
        data.setdefault(k, [])
    data["source"] = "gemini"
    return data



def _fallback(text: str, note: Optional[str] = None) -> Dict[str, Any]:
    days = _guess_days(text) or 5
    travelers = _guess_travelers(text) or 2
    dest_guess = _guess_destinations(text)
    per_day = 5000
    flights = 8000
    hotels = per_day * days * travelers // 2
    activities = per_day * days // 3
    food = per_day * days * travelers // 3
    transport = 1500 * days
    total = flights + hotels + activities + food + transport
    return {
        "title": "Heuristic analysis",
        "destinations": dest_guess,
        "duration_days": days,
        "travelers": travelers,
        "days": [],
        "cost_breakdown": {
            "flights_inr": flights, "hotels_inr": hotels, "activities_inr": activities,
            "food_inr": food, "transport_inr": transport, "total_inr": total,
        },
        "experience_score": {
            "budget_efficiency": 7, "comfort": 7, "exploration": 6, "value_for_money": 7,
        },
        "pros": ["Reasonable duration", "Covers core spots"],
        "cons": ["Pace not validated", "Hotel category unclear"],
        "pace_warnings": [],
        "optimization_tips": ["Compare 2 hotel options per night before booking"],
        "cheaper_alternatives": [],
        "vibe_summary": note or "AI auditor unavailable — quick heuristic estimate shown.",
        "source": "fallback",
    }


def _guess_days(t: str) -> Optional[int]:
    m = re.search(r"(\d{1,2})\s*[- ]?\s*day", t.lower())
    return int(m.group(1)) if m else None


def _guess_travelers(t: str) -> Optional[int]:
    m = re.search(r"(\d{1,2})\s*(traveler|people|pax|adult|person)", t.lower())
    return int(m.group(1)) if m else None


def _guess_destinations(t: str) -> list:
    common = ["Manali", "Spiti", "Goa", "Kerala", "Munnar", "Jaipur", "Udaipur",
              "Jodhpur", "Bali", "Zurich", "Lucerne", "Interlaken", "Ladakh",
              "Kashmir", "Bhutan", "Nepal", "Mumbai", "Delhi"]
    found = [c for c in common if c.lower() in t.lower()]
    return found[:6]
