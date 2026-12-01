import { createFileRoute } from "@tanstack/react-router";

type FlightOffer = {
  id: string;
  airline: string;
  from: string;
  to: string;
  depart: string;
  arrive: string;
  duration_min: number;
  stops: number;
  price_inr: number;
  price_raw: string;
  currency: string;
  class: string;
  refundable: boolean;
  baggage: string;
  external_url: string;
  source: "duffel_live";
};

function parseDuration(value?: string): number {
  if (!value) return 0;
  const parts = value.match(/PT(?:(\d+)H)?(?:(\d+)M)?/);
  return Number(parts?.[1] ?? 0) * 60 + Number(parts?.[2] ?? 0);
}

function toInr(amount: string, currency: string): number {
  const value = Number(amount);
  const rates: Record<string, number> = { INR: 1, USD: 84, EUR: 90, GBP: 105, AED: 23 };
  return Number.isFinite(value) ? Math.round(value * (rates[currency.toUpperCase()] ?? 84)) : 0;
}

function formatOffers(payload: any, origin: string, destination: string): FlightOffer[] {
  const offers = Array.isArray(payload?.data?.offers) ? payload.data.offers : [];
  return offers.map((offer: any): FlightOffer | null => {
    const slice = offer?.slices?.[0];
    const segments = Array.isArray(slice?.segments) ? slice.segments : [];
    const first = segments[0];
    const last = segments.at(-1);
    if (!first || !last) return null;

    const carrier = first.operating_carrier || first.marketing_carrier || {};
    const amount = String(offer.total_amount ?? "0");
    const currency = String(offer.total_currency ?? "INR").toUpperCase();
    const rawPrice = Number(amount);
    const refundRule = offer.conditions?.refund_before_departure;
    const priceInr = currency === "INR" ? Math.round(rawPrice) : toInr(amount, currency);

    return {
      id: String(offer.id ?? `${origin}-${destination}-${first.departing_at ?? "offer"}`),
      airline: String(carrier.name ?? "Airline not listed"),
      from: String(first.origin?.iata_code ?? origin),
      to: String(last.destination?.iata_code ?? destination),
      depart: String(first.departing_at ?? ""),
      arrive: String(last.arriving_at ?? ""),
      duration_min: parseDuration(slice.duration),
      stops: Math.max(0, segments.length - 1),
      price_inr: priceInr,
      price_raw: `${amount} ${currency}`,
      currency,
      class: ({ economy: "Economy", premium_economy: "Premium Eco", business: "Business", first: "Business" } as Record<string, string>)[String(slice.cabin_class ?? "economy")] ?? "Economy",
      refundable: refundRule?.allowed === true,
      baggage: "Check fare rules",
      external_url: `https://www.google.com/travel/flights?q=Flights%20from%20${encodeURIComponent(origin)}%20to%20${encodeURIComponent(destination)}`,
      source: "duffel_live",
    };
  }).filter((offer: FlightOffer | null): offer is FlightOffer => offer !== null)
    .sort((a: FlightOffer, b: FlightOffer) => a.price_inr - b.price_inr);
}

async function searchOffers(apiKey: string, origin: string, destination: string, date: string, travelers: number) {
  const response = await fetch("https://api.duffel.com/air/offer_requests?return_offers=true", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "Duffel-Version": "v2",
    },
    body: JSON.stringify({
      data: {
        slices: [{ origin, destination, departure_date: date, cabin_class: "economy" }],
        passengers: Array.from({ length: travelers }, () => ({ type: "adult" })),
        cabin_class: "economy",
        currency: "INR",
      },
    }),
    signal: AbortSignal.timeout(8000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Duffel returned ${response.status}`);
  return formatOffers(payload, origin, destination);
}

function validIata(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z]{3}$/.test(value.toUpperCase());
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export const Route = createFileRoute("/api/flights")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const contentLength = Number(request.headers.get("content-length") ?? 0);
        if (contentLength > 8000) return Response.json({ error: "Flight search request is too large." }, { status: 413 });

        const body = await request.json().catch(() => null);
        if (!body || !validIata(body.origin) || !validIata(body.destination) || !validDate(body.date)) {
          return Response.json({ error: "Use a valid origin, destination, and travel date." }, { status: 400 });
        }

        const apiKey = process.env["DUFFEL_API_KEY"];
        if (!apiKey) return Response.json({ error: "Live flight search is not configured." }, { status: 503 });

        const origin = body.origin.toUpperCase();
        const destination = body.destination.toUpperCase();
        const travelers = Math.max(1, Math.min(9, Math.floor(Number(body.travelers) || 1)));
        const mode = body.mode === "flex" ? "flex" : "search";

        try {
          if (mode === "search") {
            const results = await searchOffers(apiKey, origin, destination, body.date, travelers);
            return Response.json({
              results,
              source: "duffel_live",
              checked_at: new Date().toISOString(),
              note: results.length ? "Live Duffel offers, sorted by displayed INR fare. Confirm final fare rules with the provider." : "No live offers were returned for this route and date.",
            });
          }

          const flexDays = Math.max(0, Math.min(5, Math.floor(Number(body.flex_days) || 0)));
          const baseDate = new Date(`${body.date}T00:00:00Z`);
          const dates = Array.from({ length: flexDays * 2 + 1 }, (_, index) => {
            const shift = index - flexDays;
            const day = new Date(baseDate);
            day.setUTCDate(day.getUTCDate() + shift);
            return day.toISOString().slice(0, 10);
          });
          const results = await Promise.all(dates.map(async (date) => {
            try {
              const offers = await searchOffers(apiKey, origin, destination, date, travelers);
              const cheapest = offers[0];
              return { date, cheapest_inr: cheapest?.price_inr ?? null, count: offers.length, top: offers.slice(0, 3) };
            } catch {
              return { date, cheapest_inr: null, count: 0, top: [] as FlightOffer[] };
            }
          }));
          const best = results.filter((result) => result.cheapest_inr !== null)
            .sort((a, b) => (a.cheapest_inr ?? Number.MAX_SAFE_INTEGER) - (b.cheapest_inr ?? Number.MAX_SAFE_INTEGER))[0];
          const requested = results.find((result) => result.date === body.date);
          const savings = best ? Math.max(0, (requested?.cheapest_inr ?? best.cheapest_inr ?? 0) - (best.cheapest_inr ?? 0)) : 0;
          const shift = best ? Math.round((Date.parse(`${best.date}T00:00:00Z`) - baseDate.getTime()) / 86_400_000) : 0;
          const hint = !best
            ? "No live offers were returned in this flexible-date window."
            : savings > 0
              ? `Moving by ${Math.abs(shift)} day${Math.abs(shift) === 1 ? "" : "s"} could save about ₹${savings.toLocaleString("en-IN")}.`
              : "The requested date is the lowest displayed fare in this search window.";
          return Response.json({ results, best: best ?? null, savings_inr: savings, shift_days: shift, hint, source: "duffel_live", checked_at: new Date().toISOString() });
        } catch (error) {
          console.error("Live flight search failed", error instanceof Error ? error.message : "Unknown provider error");
          return Response.json({ error: "Live flight search failed. Try another date or route." }, { status: 502 });
        }
      },
    },
  },
});