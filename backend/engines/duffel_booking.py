"""Duffel API integration for flight booking."""
import os
import httpx
from typing import List, Dict, Any, Optional
from dotenv import load_dotenv

load_dotenv()

DUFFEL_API_KEY = os.getenv("DUFFEL_API_KEY")
DUFFEL_BASE = "https://api.duffel.com"

class DuffelBookingAPI:
    """Duffel API for flight search and booking."""
    
    def __init__(self):
        self.client = httpx.AsyncClient(
            base_url=DUFFEL_BASE,
            headers={
                "Authorization": f"Bearer {DUFFEL_API_KEY}",
                "Content-Type": "application/json",
                "Accept": "application/json",
                "Duffel-Version": "v2"
            },
            timeout=30.0
        )
    
    async def search_offers(
        self,
        origin: str,
        destination: str,
        date: str,
        travelers: int = 1,
        cabin_class: str = "economy"
    ) -> List[Dict[str, Any]]:
        """Search for flight offers using Duffel API."""
        if not DUFFEL_API_KEY:
            return []
        
        try:
            # Create slice (one-way flight)
            slices = [{
                "origin": origin,
                "destination": destination,
                "departure_date": date,
                "cabin_class": cabin_class
            }]
            
            # Create passengers
            passengers = [{"type": "adult"} for _ in range(travelers)]
            
            # Search for offers (return_offers=true returns offers inline)
            response = await self.client.post(
                "/air/offer_requests?return_offers=true",
                json={
                    "data": {
                        "slices": slices,
                        "passengers": passengers,
                        "cabin_class": cabin_class,
                    }
                }
            )
            response.raise_for_status()
            data = response.json()

            offers = (data.get("data") or {}).get("offers", [])
            return self._format_offers(offers)
            
        except Exception as e:
            print(f"Duffel API error: {e}")
            return []
    
    def _format_offers(self, offers: List[Dict]) -> List[Dict[str, Any]]:
        """Format Duffel offers into standard format."""
        formatted = []
        # Sort by price ascending
        try:
            offers = sorted(offers, key=lambda o: float(o.get("total_amount", "0") or 0))
        except Exception:
            pass

        for offer in offers[:10]:
            try:
                slices = offer.get("slices", []) or []
                if not slices:
                    continue
                first_slice = slices[0]
                segments = first_slice.get("segments", []) or []
                if not segments:
                    continue
                first_segment = segments[0]
                last_segment = segments[-1]

                # duration in Duffel is ISO8601 string (e.g. "PT2H45M") at slice level
                total_duration = _iso_to_minutes(first_slice.get("duration"))

                cabin_class = first_slice.get("cabin_class") or "economy"
                total_amount = offer.get("total_amount") or "0"
                total_currency = offer.get("total_currency") or "USD"
                # rough FX to INR for display when API returns USD
                price_inr = _to_inr(total_amount, total_currency)

                carrier = first_segment.get("operating_carrier") or first_segment.get("marketing_carrier") or {}
                origin = first_segment.get("origin") or {}
                destination = last_segment.get("destination") or {}

                formatted.append({
                    "type": "flight",
                    "id": f"duffel_{offer.get('id', 'unknown')}",
                    "carrier": carrier.get("name", "Unknown"),
                    "code": carrier.get("iata_code", ""),
                    "airline": carrier.get("name", "Unknown"),
                    "flight_number": first_segment.get("operating_carrier_flight_number")
                                     or first_segment.get("marketing_carrier_flight_number", ""),
                    "from": origin.get("iata_code", ""),
                    "to": destination.get("iata_code", ""),
                    "depart": first_segment.get("departing_at", ""),
                    "arrive": last_segment.get("arriving_at", ""),
                    "duration_min": total_duration,
                    "stops": max(0, len(segments) - 1),
                    "price_inr": price_inr,
                    "price_raw": f"{total_amount} {total_currency}",
                    "class": cabin_class_from_duffel(cabin_class),
                    "refundable": offer.get("conditions", {}).get("refund_before_departure", {}).get("allowed", False)
                                  if isinstance(offer.get("conditions"), dict) else False,
                    "deep_link": "https://www.skyscanner.co.in/",
                    "official_link": f"https://www.google.com/travel/flights?q=Flights%20from%20{origin.get('iata_code','')}%20to%20{destination.get('iata_code','')}",
                    "source": "duffel",
                    "offer_id": offer.get("id"),
                })
            except Exception as e:
                print(f"Error formatting offer: {e}")
                continue

        return formatted


def _iso_to_minutes(s):
    """Parse ISO8601 duration like 'PT2H45M' into minutes."""
    if not s or not isinstance(s, str):
        return 0
    import re
    m = re.match(r"PT(?:(\d+)H)?(?:(\d+)M)?", s)
    if not m:
        return 0
    h = int(m.group(1) or 0)
    mi = int(m.group(2) or 0)
    return h * 60 + mi


def _to_inr(amount, currency):
    try:
        v = float(amount)
    except Exception:
        return 0
    rates = {"INR": 1.0, "USD": 84.0, "EUR": 90.0, "GBP": 105.0, "AED": 23.0}
    return int(round(v * rates.get((currency or "USD").upper(), 84.0)))

    
    async def create_booking(self, offer_id: str, passengers: List[Dict]) -> Optional[Dict[str, Any]]:
        """Create a booking using Duffel API."""
        if not DUFFEL_API_KEY:
            return None
        
        try:
            response = await self.client.post(
                "/air/orders",
                json={
                    "offers": [{"id": offer_id}],
                    "passengers": passengers
                }
            )
            response.raise_for_status()
            return response.json()
        except Exception as e:
            print(f"Duffel booking error: {e}")
            return None
    
    async def close(self):
        """Close HTTP client."""
        await self.client.aclose()

def cabin_class_from_duffel(cabin: str) -> str:
    """Convert Duffel cabin class to standard format."""
    mapping = {
        "economy": "Economy",
        "premium_economy": "Premium Eco",
        "business": "Business",
        "first": "First"
    }
    return mapping.get(cabin.lower(), "Economy")
