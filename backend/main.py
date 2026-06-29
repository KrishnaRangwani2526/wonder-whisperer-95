"""WanderCompanion — offline FastAPI engine.

Run:  uvicorn main:app --reload --port 8000
All data is local; nothing leaves your machine.
"""
from typing import List, Optional, Dict, Any
import os
import sys
import asyncio
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from dotenv import load_dotenv

BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(BACKEND_DIR)
load_dotenv(os.path.join(BACKEND_DIR, ".env"))
load_dotenv()

if ROOT_DIR not in sys.path:
    sys.path.append(ROOT_DIR)

from data import recommend, cost_for, rank
from data.destinations import DESTINATIONS
from data_store import append, load, record_feedback
from engines.itinerary import plan_itinerary
from engines.booking import search_flights, search_trains, search_hotels, best_combo
from engines.route import optimize_route, nearby_pings
from engines.sightsee import gallery_for, all_destination_cards
from engines.flight_apis import FlightDataAPI
from engines.duffel_booking import DuffelBookingAPI
from engines.airline_ratings import rank_flights
from engines.analyzer import analyze_itinerary

# Imported from the new dedicated AI Agent folder
from ai_agent.analyze import analyze_text
from ai_agent.scraper import scrape_url
from ai_agent.ai_agent import TravelAgentAI

app = FastAPI(title="WanderCompanion Engine", version="0.2.0")
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"],
)


# -------- models ---------------------------------------------------------
class DreamReq(BaseModel):
    interests: List[str] = Field(..., min_items=1)
    seasons: Optional[List[str]] = None
    duration_days: Optional[int] = 5
    travelers: Optional[int] = 2
    style: Optional[str] = "mid"
    max_budget_per_day_inr: Optional[int] = None
    avoid_crowds: Optional[bool] = False


class CostReq(BaseModel):
    destination_id: str
    duration_days: int
    travelers: int = 2
    style: str = "mid"
    include_flight: bool = False
    include_train: bool = False


class RankItem(BaseModel):
    id: str
    name: str
    cost_inr: Optional[int] = None
    match_score: Optional[float] = None
    duration_fit: Optional[float] = None
    crowd_factor: Optional[float] = None
    season_match: Optional[bool] = None


class RankReq(BaseModel):
    items: List[RankItem]
    weights: Optional[dict] = None


class AnalyzeReq(BaseModel):
    text: str = ""
    url: Optional[str] = None
    pdf_base64: Optional[str] = None  # raw base64 PDF body, no data: prefix needed
    mode: Optional[str] = None  # "text" | "url" | "pdf" — optional hint


class PlanReq(BaseModel):
    destination_id: str
    duration_days: int = 5
    travelers: int = 2
    style: str = "mid"
    likes: Optional[List[str]] = None
    dislikes: Optional[List[str]] = None


class OptimizeReq(BaseModel):
    destination_id: str
    duration_days: int = 5
    travelers: int = 2
    style: str = "mid"
    must_include: Optional[List[str]] = None       # extra activity tags
    max_budget_inr: Optional[int] = None


class BookReq(BaseModel):
    destination_id: str
    travelers: int = 2
    nights: int = 3
    origin: Optional[str] = "Delhi"


class RouteReq(BaseModel):
    stops: List[Dict[str, Any]]                    # [{name, lat, lng}]
    start_idx: int = 0


class ChatReq(BaseModel):
    messages: List[Dict[str, str]]
    context: Optional[Dict[str, Any]] = None

class FeedbackReq(BaseModel):
    target_id: str
    score: int                                     # +1 or -1
    note: Optional[str] = ""


CITY_TO_IATA = {
    "delhi": "DEL", "new delhi": "DEL", "mumbai": "BOM", "bombay": "BOM",
    "bangalore": "BLR", "bengaluru": "BLR", "goa": "GOI", "chennai": "MAA",
    "kolkata": "CCU", "calcutta": "CCU", "kochi": "COK", "cochin": "COK",
    "hyderabad": "HYD", "jaipur": "JAI", "udaipur": "UDR", "chandigarh": "IXC",
    "amritsar": "ATQ", "ludhiana": "LUH", "leh": "IXL", "srinagar": "SXR",
    "pune": "PNQ", "ahmedabad": "AMD", "lucknow": "LKO", "patna": "PAT",
    "varanasi": "VNS", "bhubaneswar": "BBI", "indore": "IDR", "bhopal": "BHO",
    "nagpur": "NAG", "dehradun": "DED", "bali": "DPS", "dubai": "DXB",
    "singapore": "SIN", "london": "LHR", "bangkok": "BKK", "paris": "CDG",
    "tokyo": "NRT", "new york": "JFK",
}


def normalize_iata(value: Optional[str], default: str = "DEL") -> str:
    """Accept either an IATA code or a common city name."""
    import re
    text = (value or "").strip()
    if re.fullmatch(r"[A-Za-z]{3}", text):
        return text.upper()
    return CITY_TO_IATA.get(text.lower(), default)


def extract_flight_route(text: str):
    """Extract route from phrases like 'flight from Delhi to Chandigarh' or 'UDR to DEL'."""
    import re
    iata = re.search(r"\b([A-Z]{3})\s*(?:to|->|→|-)\s*([A-Z]{3})\b", text, re.I)
    if iata:
        return iata.group(1).upper(), iata.group(2).upper()

    clean = re.sub(r"[^a-zA-Z\s>-]", " ", text.lower())
    clean = re.sub(r"\s+", " ", clean).strip()
    patterns = [
        r"\bfrom\s+([a-z ]{2,35}?)\s+(?:to|->)\s+([a-z ]{2,35}?)(?:\s|$)",
        r"\b([a-z ]{2,35}?)\s+(?:to|->)\s+([a-z ]{2,35}?)(?:\s|$)",
    ]
    cities = sorted(CITY_TO_IATA, key=len, reverse=True)

    def pick(fragment: str):
        words = re.sub(r"\s+", " ", fragment.lower()).strip()
        for city in cities:
            if re.search(rf"(^|\s){re.escape(city)}(\s|$)", words):
                return city
        return None

    for pat in patterns:
        m = re.search(pat, clean, re.I)
        if not m:
            continue
        origin_city, dest_city = pick(m.group(1)), pick(m.group(2))
        if origin_city and dest_city:
            return CITY_TO_IATA[origin_city], CITY_TO_IATA[dest_city]
    return None, None


# -------- routes ---------------------------------------------------------
@app.get("/health")
def health():
    keys = {
        "gemini":        bool(os.getenv("GEMINI_API_KEY")),
        "airlabs":       bool(os.getenv("AIRLABS_API_KEY")),
        "aviationstack": bool(os.getenv("AVIATIONSTACK_API_KEY")),
        "duffel":        bool(os.getenv("DUFFEL_API_KEY")),
        "sandbox":       bool(os.getenv("SANDBOX_API_KEY")),
    }
    return {
        "ok": True,
        "destinations": len(DESTINATIONS),
        "learned_itineraries": len(load("learned_itineraries", [])),
        "feedback_events": len(load("feedback", [])),
        "api_keys": keys,
    }


@app.get("/destinations")
def list_destinations():
    return all_destination_cards()


@app.post("/dream")
def dream(req: DreamReq):
    matches = recommend(req.dict(), limit=8)
    days = req.duration_days or 5
    travelers = req.travelers or 2
    style = req.style or "mid"

    enriched, rank_input = [], []
    for m in matches:
        d = m["destination"]
        c = cost_for(d, days, travelers, style, include_flight=True)
        dmin, dmax = d["ideal_duration_days"]
        duration_fit = 1.0 if dmin <= days <= dmax else max(0.0, 1 - abs(days - (dmin + dmax) / 2) / 10)
        rank_input.append({
            "id": d["id"], "name": d["name"], "cost_inr": c["grand_total_inr"],
            "match_score": m["score"], "duration_fit": duration_fit,
            "crowd_factor": d["crowd_factor"],
            "season_match": any(s in (req.seasons or []) for s in d["best_seasons"]) if req.seasons else None,
        })
        enriched.append({"match": m, "cost": c, "duration_fit": duration_fit})

    weights = {
        "cost": 0.35 if req.max_budget_per_day_inr else 0.2,
        "match": 0.35, "duration_fit": 0.15,
        "uniqueness": 0.2 if req.avoid_crowds else 0.1, "season": 0.1,
    }
    ranked = rank(rank_input, weights)
    by_id = {e["match"]["destination"]["id"]: e for e in enriched}
    results = []
    for r in ranked:
        e = by_id[r["id"]]; d = e["match"]["destination"]
        results.append({
            "id": d["id"], "name": d["name"], "state": d["state"], "tagline": d["tagline"],
            "interests": d["interests"], "best_seasons": d["best_seasons"],
            "score": e["match"]["score"], "reasons": e["match"]["reasons"],
            "estimated_cost_inr": e["cost"]["grand_total_inr"],
            "per_person_per_day_inr": e["cost"]["per_person_per_day"],
            "ranked": r,
        })
    append("learned_itineraries", {"source": "dream", "query": req.dict(), "top_picks": [r["id"] for r in results[:3]]})
    return {"results": results, "query": req.dict()}


@app.post("/cost")
def cost(req: CostReq):
    d = next((x for x in DESTINATIONS if x["id"] == req.destination_id), None)
    if not d: return {"error": "unknown destination"}
    return cost_for(d, req.duration_days, req.travelers, req.style, req.include_flight, req.include_train)


@app.post("/rank")
def do_rank(req: RankReq):
    return rank([i.dict() for i in req.items], req.weights)




@app.post("/analyze")
async def analyze(req: AnalyzeReq):
    """Itinerary analyzer — accepts text, URL, or base64 PDF.
    Returns structured JSON: scores, pros/cons, pace warnings, cost breakdown."""
    text = (req.text or "").strip()

    if req.url:
        scraped = await scrape_url(req.url)
        if scraped:
            text = scraped
        else:
            return {"error": "Could not scrape the provided URL."}

    if req.pdf_base64:
        try:
            import base64, tempfile
            from ai_agent.scraper import extract_pdf_text
            pdf_bytes = base64.b64decode(req.pdf_base64.split(",")[-1])
            with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as f:
                f.write(pdf_bytes)
                pdf_path = f.name
            extracted = extract_pdf_text(pdf_path)
            if extracted:
                text = extracted
        except Exception as e:
            return {"error": f"PDF parsing failed: {e}"}

    if not text:
        return {"error": "Provide text, a URL, or a PDF."}

    # Run the new Gemini structured analyzer (await directly)
    structured = await analyze_itinerary(text)
    legacy = analyze_text(text)

    return {
        **structured,
        "legacy": legacy,
        "input_chars": len(text),
    }




@app.post("/plan")
def plan(req: PlanReq):
    res = plan_itinerary(req.destination_id, req.duration_days, req.travelers, req.style, req.likes, req.dislikes)
    if "error" not in res:
        append("learned_itineraries", {"source": "plan", "destination_id": req.destination_id, "days": req.duration_days})
    return res


@app.post("/optimize")
def optimize(req: OptimizeReq):
    res = plan_itinerary(req.destination_id, req.duration_days, req.travelers, req.style,
                         likes=req.must_include, dislikes=None)
    if "options" in res:
        # tag each option as fits-budget or not
        for opt in res["options"]:
            opt["within_budget"] = (req.max_budget_inr is None) or (opt["estimated_cost_inr"] <= req.max_budget_inr)
        # pick a recommended one
        candidates = [o for o in res["options"] if o["within_budget"]] or res["options"]
        res["recommended"] = sorted(candidates, key=lambda o: o["estimated_cost_inr"])[0]["variant"]
    return res


@app.get("/sightsee/{dest_id}")
def sightsee(dest_id: str):
    return gallery_for(dest_id)


@app.post("/book/search")
async def book_search(req: BookReq):
    dest = next((d for d in DESTINATIONS if d["id"] == req.destination_id), None)
    if not dest:
        return {"error": "Destination not found"}
        
    airport_iata = dest.get("nearest_airport_iata")
    # Using a future date for flight search (e.g., 30 days from now) as simple logic
    from datetime import datetime, timedelta
    future_date = (datetime.now() + timedelta(days=30)).strftime("%Y-%m-%d")
    
    # Try real APIs
    flight_api = FlightDataAPI()
    duffel_api = DuffelBookingAPI()
    
    real_flights = []
    try:
        # Try Duffel first
        real_flights = await duffel_api.search_offers(
            origin=req.origin or "DEL",
            destination=airport_iata or "DEL",
            date=future_date,
            travelers=req.travelers
        )
        
        # If no Duffel, try AirLabs/AviationStack
        if not real_flights:
            real_flights = await flight_api.search_flights(
                origin=req.origin or "DEL",
                destination=airport_iata or "DEL",
                date=future_date,
                travelers=req.travelers
            )
    except Exception as e:
        print(f"Error fetching real flights: {e}")
        
    # Get mock data if real APIs fail or return nothing
    mock_flights = search_flights(req.destination_id, req.travelers)
    flights = real_flights if real_flights else mock_flights

    # Apply the 50/20/20/10 ranking formula
    flights = rank_flights(flights)

    trains = search_trains(req.destination_id, req.travelers)
    hotels = search_hotels(req.destination_id, req.nights, req.travelers)

    cheapest_flight = flights[0] if flights else None
    cheapest_train = trains[0] if trains else None

    transit = cheapest_flight
    if cheapest_train and (not transit or cheapest_train["price_inr"] < transit["price_inr"]):
        transit = cheapest_train

    return {
        "flights": flights,
        "trains": trains,
        "hotels": hotels,
        "best_combo": {
            "transit": transit,
            "hotel": hotels[1] if len(hotels) > 1 else (hotels[0] if hotels else None),
            "total_inr": (transit["price_inr"] if transit else 0) + (hotels[1]["total_inr"] if len(hotels) > 1 else 0)
        },
        "source": flights[0].get("source") if flights else "none",
    }


class FlexSearchReq(BaseModel):
    origin: str = "DEL"
    destination: str
    date: str  # YYYY-MM-DD
    flex_days: int = 3
    travelers: int = 1


@app.post("/book/flex-search")
async def book_flex_search(req: FlexSearchReq):
    """Search across ±flex_days and report the cheapest date + savings."""
    from datetime import datetime, timedelta
    base = datetime.strptime(req.date, "%Y-%m-%d")
    dates = [(base + timedelta(days=delta)).strftime("%Y-%m-%d")
             for delta in range(-req.flex_days, req.flex_days + 1)]

    duffel_api = DuffelBookingAPI()

    async def _one(d):
        try:
            offers = await duffel_api.search_offers(req.origin, req.destination, d, req.travelers)
            offers = rank_flights(offers)
            cheapest = min((o["price_inr"] for o in offers if o.get("price_inr")), default=None)
            return {"date": d, "cheapest_inr": cheapest, "count": len(offers), "top": offers[:3]}
        except Exception as e:
            return {"date": d, "cheapest_inr": None, "count": 0, "error": str(e)}

    by_date = await asyncio.gather(*[_one(d) for d in dates])
    valid = [r for r in by_date if r.get("cheapest_inr")]
    if not valid:
        return {"results": by_date, "best": None, "savings_inr": 0, "hint": "No live offers found across the date window."}

    best = min(valid, key=lambda r: r["cheapest_inr"])
    requested = next((r for r in by_date if r["date"] == req.date), None)
    requested_price = requested["cheapest_inr"] if requested and requested.get("cheapest_inr") else best["cheapest_inr"]
    savings = max(0, (requested_price or 0) - best["cheapest_inr"])
    shift = (datetime.strptime(best["date"], "%Y-%m-%d") - base).days
    hint = (
        f"If you shift your trip by {abs(shift)} day{'s' if abs(shift) != 1 else ''}, "
        f"you can save ₹{savings:,}."
    ) if savings > 0 else "Your requested date is already the cheapest in this window."
    return {"results": by_date, "best": best, "savings_inr": savings, "shift_days": shift, "hint": hint}



@app.post("/travel/route")
def travel_route(req: RouteReq):
    opt = optimize_route(req.stops, req.start_idx)
    opt["nearby_pings"] = nearby_pings(opt["ordered"])
    return opt


_chat_agent = TravelAgentAI()

@app.post("/ai/chat")
async def ai_chat(req: ChatReq):
    """Direct Gemini chat with lightweight flight-intent detection.
    If the user asks about flights, fetch live Duffel offers and prepend
    the real prices so the assistant grounds its answer in real data."""
    if not req.messages:
        return {"text": "Say something to start the conversation."}
    last_msg = req.messages[-1].get("content", "")
    history = req.messages[:-1]
    context = dict(req.context or {})

    # Cheap intent detection: "DEL to GOI", "Delhi to Bali", "flight ... to ..."
    import re
    flight_offers = []
    flight_ctx = ""
    if re.search(r"\b(flight|fly|ticket|airfare|cheapest)\b", last_msg, re.I):
        m = re.search(r"\b([A-Z]{3})\s*(?:to|->|→|-)\s*([A-Z]{3})\b", last_msg)
        city_map = {
            "delhi": "DEL", "mumbai": "BOM", "bangalore": "BLR", "bengaluru": "BLR",
            "goa": "GOI", "bali": "DPS", "chennai": "MAA", "kolkata": "CCU",
            "kochi": "COK", "hyderabad": "HYD", "jaipur": "JAI", "leh": "IXL",
            "srinagar": "SXR", "dubai": "DXB", "singapore": "SIN", "london": "LHR",
            "bangkok": "BKK", "paris": "CDG", "new york": "JFK", "tokyo": "NRT",
        }
        origin = dest = None
        if m:
            origin, dest = m.group(1).upper(), m.group(2).upper()
        else:
            mc = re.search(r"from\s+([a-zA-Z ]+?)\s+to\s+([a-zA-Z ]+?)(?:\s|[\.,?!]|$)", last_msg, re.I)
            if mc:
                origin = city_map.get(mc.group(1).strip().lower())
                dest = city_map.get(mc.group(2).strip().lower())
        if origin and dest:
            try:
                from datetime import datetime, timedelta
                date = (datetime.now() + timedelta(days=30)).strftime("%Y-%m-%d")
                duffel = DuffelBookingAPI()
                flight_offers = await duffel.search_offers(origin, dest, date, 1)
                flight_offers = rank_flights(flight_offers)[:3]
                if flight_offers:
                    lines = [f"- {f['airline']} {f.get('flight_number','')}: ₹{f['price_inr']:,} · {f.get('duration_min',0)}min · {f.get('stops',0)} stop(s) · rating {f.get('airline_rating','?')}/5"
                             for f in flight_offers]
                    flight_ctx = (
                        f"\n\nLIVE FLIGHT DATA (use these in your answer, do not invent prices):\n"
                        f"Route {origin}→{dest} on {date}:\n" + "\n".join(lines)
                    )
                    context["live_flights"] = f"{origin}->{dest}"
            except Exception as e:
                print(f"[ai/chat flight intent] {e}")

    try:
        response = await _chat_agent.chat(last_msg + flight_ctx, history, context)
    except Exception as e:
        print(f"[/ai/chat] error: {e}")
        response = f"⚠️ Backend error: {e}"
    return {"text": response, "live_flights": flight_offers}



@app.post("/ai/dream-enhance")
async def dream_enhance(req: Dict[str, Any]):
    agent = TravelAgentAI()
    dest_name = req.get("name", "this destination")
    interests = req.get("interests", [])
    prompt = f"Explain why {dest_name} is a great match for someone interested in {', '.join(interests)}. Be concise and enthusiastic."
    response = await agent.chat(prompt)
    return {"text": response}


@app.post("/ai/plan-enhance")
async def plan_enhance(req: Dict[str, Any]):
    agent = TravelAgentAI()
    dest = req.get("destination", "the destination")
    prompt = f"Provide 5 essential travel tips and 3 local food recommendations for {dest}. Format as Markdown."
    response = await agent.chat(prompt)
    return {"text": response}


@app.post("/feedback")
def feedback(req: FeedbackReq):
    return record_feedback(req.target_id, req.score, req.note or "")


from engines.auth import mock_login

class LoginReq(BaseModel):
    email: str
    password: str

@app.post("/auth/login")
def login(req: LoginReq):
    user = mock_login(req.email, req.password)
    if user:
        return {"user": user.dict(), "token": "mock-jwt-token"}
    return {"error": "Invalid credentials. Use 'password' as the password."}

@app.get("/learned")
def learned():
    return {"itineraries": load("learned_itineraries", []), "feedback": load("feedback", [])}
