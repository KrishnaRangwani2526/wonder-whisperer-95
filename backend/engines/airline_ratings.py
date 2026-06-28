"""Airline ratings + ranking formula."""
from typing import Dict, List, Any

# Static ratings (1-5) based on widely cited Skytrax-style scoring.
AIRLINE_RATINGS: Dict[str, float] = {
    "IndiGo": 3.8, "6E": 3.8,
    "Air India": 3.5, "AI": 3.5,
    "Vistara": 4.4, "UK": 4.4,
    "SpiceJet": 3.2, "SG": 3.2,
    "Akasa Air": 3.9, "QP": 3.9,
    "British Airways": 4.0, "BA": 4.0,
    "Emirates": 4.7, "EK": 4.7,
    "Qatar Airways": 4.8, "QR": 4.8,
    "Singapore Airlines": 4.9, "SQ": 4.9,
    "Lufthansa": 4.2, "LH": 4.2,
    "American Airlines": 3.4, "AA": 3.4,
    "Air France": 4.1, "AF": 4.1,
    "Etihad Airways": 4.5, "EY": 4.5,
}


def rating_for(flight: Dict[str, Any]) -> float:
    """Look up airline rating by name or IATA code; default 3.5."""
    name = (flight.get("airline") or flight.get("carrier") or "").strip()
    code = (flight.get("code") or "").strip()
    return AIRLINE_RATINGS.get(name) or AIRLINE_RATINGS.get(code) or 3.5


def rank_flights(flights: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Apply the 50/20/20/10 ranking formula. Returns flights sorted best-first
    with `rank_score` and `rank` fields populated."""
    if not flights:
        return flights
    prices = [f.get("price_inr", 0) or 0 for f in flights]
    durations = [f.get("duration_min", 0) or 0 for f in flights]
    stops = [f.get("stops", 0) or 0 for f in flights]
    p_min, p_max = min(prices) or 1, max(prices) or 1
    d_min, d_max = min(durations) or 1, max(durations) or 1
    s_min, s_max = min(stops), max(stops)

    def norm(v, lo, hi):
        if hi == lo:
            return 1.0
        return 1.0 - (v - lo) / (hi - lo)  # lower is better

    for f in flights:
        cheap = norm(f.get("price_inr", 0) or 0, p_min, p_max)
        short = norm(f.get("duration_min", 0) or 0, d_min, d_max)
        few = norm(f.get("stops", 0) or 0, s_min, s_max)
        airline = rating_for(f) / 5.0
        score = 0.5 * cheap + 0.2 * short + 0.2 * few + 0.1 * airline
        f["airline_rating"] = round(rating_for(f), 1)
        f["rank_score"] = round(score, 4)
    ranked = sorted(flights, key=lambda x: x.get("rank_score", 0), reverse=True)
    for i, f in enumerate(ranked):
        f["rank"] = i + 1
    return ranked
