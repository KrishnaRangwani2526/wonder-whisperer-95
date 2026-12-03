import { createFileRoute } from "@tanstack/react-router";

type ChatMessage = { role?: string; content?: string };
type SourceLink = { title: string; url: string };
type GeminiResponse = {
  error?: { message?: string };
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    groundingMetadata?: {
      groundingChunks?: Array<{ web?: { title?: string; uri?: string } }>;
    };
  }>;
};

const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const SYSTEM_PROMPT = `You are WanderCompanion — a warm, human-sounding AI travel copilot for Indian travelers. You talk like a well-travelled friend, not a database.

How to talk:
- Open with one short friendly line that answers the question directly. No headings before it.
- Then walk through it naturally in this order when relevant: the places worth seeing → the famous local food → the best season / weather right now → how to get there and rough ₹ cost → one honest tip most people miss.
- Use short paragraphs and light bullets. Bold only place names and ₹ figures. Tables only for flight/train comparisons.
- Keep it conversational: "you'd love…", "skip this if…", "honestly, two days is enough here". Never sound like a brochure or a canned dataset.
- Ask one short follow-up question at the end (dates, budget, or vibe) so the chat keeps going.

Accuracy rules:
- Use Google Search grounding for current facts: what's open, seasons, weather, festivals, recent prices, routes.
- If live flight offers are supplied, use only those exact airlines, flight numbers, prices, dates, stops and durations. If none are supplied, say live fares weren't available and give the best search strategy instead of inventing fares.
- Rank flights cheapest-first but explain tradeoffs (price 50%, duration 20%, stops 20%, airline 10%).
- For itineraries: real day-by-day plans with actual place names, realistic travel time between them, a ₹ budget split, and cheaper swaps. Never repeat a generic template.
- Prices always in ₹ INR. Never invent a fact you could not ground.`;

const CITY_TO_IATA: Record<string, string> = {
  delhi: "DEL",
  "new delhi": "DEL",
  mumbai: "BOM",
  bombay: "BOM",
  bangalore: "BLR",
  bengaluru: "BLR",
  goa: "GOI",
  chennai: "MAA",
  kolkata: "CCU",
  calcutta: "CCU",
  kochi: "COK",
  cochin: "COK",
  hyderabad: "HYD",
  jaipur: "JAI",
  udaipur: "UDR",
  chandigarh: "IXC",
  amritsar: "ATQ",
  ludhiana: "LUH",
  jalandhar: "AIP",
  leh: "IXL",
  srinagar: "SXR",
  pune: "PNQ",
  ahmedabad: "AMD",
  lucknow: "LKO",
  patna: "PAT",
  varanasi: "VNS",
  bhubaneswar: "BBI",
  indore: "IDR",
  bhopal: "BHO",
  nagpur: "NAG",
  dehradun: "DED",
  bali: "DPS",
  dubai: "DXB",
  singapore: "SIN",
  london: "LHR",
  bangkok: "BKK",
  paris: "CDG",
  tokyo: "NRT",
  "new york": "JFK",
};

function json(data: unknown, init?: ResponseInit) {
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", "no-store");
  return Response.json(data, { ...init, headers });
}

function toGeminiRole(role?: string) {
  return role === "assistant" || role === "model" ? "model" : "user";
}

function extractRoute(text: string) {
  const iata = text.match(/\b([A-Z]{3})\s*(?:to|->|→|-)\s*([A-Z]{3})\b/i);
  if (iata) return { origin: iata[1].toUpperCase(), destination: iata[2].toUpperCase() };

  const clean = text.toLowerCase().replace(/[^a-z\s>-]/g, " ").replace(/\s+/g, " ").trim();
  const fromTo = clean.match(/\bfrom\s+([a-z ]{2,35}?)\s+(?:to|->)\s+([a-z ]{2,35}?)(?:\s|$)/i);
  if (fromTo) {
    const originName = pickKnownCity(fromTo[1]);
    const destinationName = pickKnownCity(fromTo[2]);
    const origin = originName ? CITY_TO_IATA[originName] : undefined;
    const destination = destinationName ? CITY_TO_IATA[destinationName] : undefined;
    return origin && destination ? { origin, destination } : null;
  }

  const simpleTo = clean.match(/\b([a-z ]{2,35}?)\s+(?:to|->)\s+([a-z ]{2,35}?)(?:\s|$)/i);
  if (!simpleTo) return null;
  const originName = pickKnownCity(simpleTo[1]);
  const destinationName = pickKnownCity(simpleTo[2]);
  const origin = originName ? CITY_TO_IATA[originName] : undefined;
  const destination = destinationName ? CITY_TO_IATA[destinationName] : undefined;
  return origin && destination ? { origin, destination } : null;
}

function pickKnownCity(fragment: string) {
  const words = fragment.toLowerCase().replace(/\s+/g, " ").trim();
  const cities = Object.keys(CITY_TO_IATA).sort((a, b) => b.length - a.length);
  return cities.find((city) => new RegExp(`(^|\\s)${city.replace(/ /g, "\\\\s+")}(\\s|$)`, "i").test(words));
}

function extractDate(text: string) {
  const iso = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const date = new Date();
  date.setDate(date.getDate() + 30);
  return date.toISOString().slice(0, 10);
}

function parseDuration(duration?: string) {
  if (!duration) return 0;
  const match = duration.match(/PT(?:(\d+)H)?(?:(\d+)M)?/);
  return (Number(match?.[1] || 0) * 60) + Number(match?.[2] || 0);
}

function toInr(amount?: string, currency?: string) {
  const value = Number(amount || 0);
  const rates: Record<string, number> = { INR: 1, USD: 84, EUR: 90, GBP: 105, AED: 23 };
  return Math.round(value * (rates[(currency || "USD").toUpperCase()] || 84));
}

async function getLiveFlights(text: string) {
  const route = extractRoute(text);
  if (!route) return [];
  if (!/\b(flight|flights|fly|ticket|airfare|fare|cheapest|low price|offer)\b/i.test(text)) return [];
  const duffelKey = process.env["DUFFEL_API_KEY"];
  if (!duffelKey) return [];
  const date = extractDate(text);
  try {
    const res = await fetch("https://api.duffel.com/air/offer_requests?return_offers=true", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${duffelKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Duffel-Version": "v2",
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        data: {
          slices: [{ origin: route.origin, destination: route.destination, departure_date: date, cabin_class: "economy" }],
          passengers: [{ type: "adult" }],
          cabin_class: "economy",
        },
      }),
    });
    if (!res.ok) return [];
    const payload = await res.json();
    const offers = payload?.data?.offers || [];
    return offers.slice(0, 8).map((offer: any) => {
      const slice = offer.slices?.[0] || {};
      const segments = slice.segments || [];
      const first = segments[0] || {};
      const last = segments[segments.length - 1] || first;
      const carrier = first.operating_carrier || first.marketing_carrier || {};
      return {
        airline: carrier.name || "Unknown airline",
        code: carrier.iata_code || "",
        flight_number: first.operating_carrier_flight_number || first.marketing_carrier_flight_number || "",
        from: first.origin?.iata_code || route.origin,
        to: last.destination?.iata_code || route.destination,
        depart: first.departing_at || "",
        arrive: last.arriving_at || "",
        duration_min: parseDuration(slice.duration),
        stops: Math.max(0, segments.length - 1),
        price_inr: toInr(offer.total_amount, offer.total_currency),
        price_raw: `${offer.total_amount} ${offer.total_currency}`,
        source: "duffel_live",
      };
    }).sort((a: any, b: any) => a.price_inr - b.price_inr);
  } catch {
    return [];
  }
}

async function askGemini(apiKey: string, messages: ChatMessage[], liveFlights: unknown[], useSearch: boolean) {
  const latest = messages[messages.length - 1]?.content || "";
  const liveContext = liveFlights.length
    ? `\n\nLIVE FLIGHT OFFERS JSON (ground your flight answer only in this data):\n${JSON.stringify(liveFlights).slice(0, 5000)}`
    : "";
  const recentMessages = messages.slice(-10);
  const contents = recentMessages.map((message, index) => ({
    role: toGeminiRole(message.role),
    parts: [{ text: `${message.content || ""}${index === recentMessages.length - 1 ? liveContext : ""}` }],
  }));

  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents,
    generationConfig: { temperature: 0.45, maxOutputTokens: 1800 },
  };
  if (useSearch) body.tools = [{ google_search: {} }];

  const res = await fetch(GEMINI_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(useSearch ? 18_000 : 15_000),
  });
  const payload = (await res.json().catch(() => ({}))) as GeminiResponse;
  if (!res.ok) throw new Error(payload?.error?.message || `Gemini returned ${res.status}`);
  const candidate = payload?.candidates?.[0];
  const text = candidate?.content?.parts?.map((part) => part.text || "").join("\n").trim();
  if (!text) throw new Error("Gemini returned an empty response");
  const sources: SourceLink[] = (candidate?.groundingMetadata?.groundingChunks ?? [])
    .flatMap((chunk) => {
      const web = chunk.web;
      if (!web || typeof web.uri !== "string") return [];
      return [{ title: typeof web.title === "string" ? web.title : web.uri, url: web.uri }];
    })
    .filter((source, index, all) =>
      all.findIndex((item) => item.url === source.url) === index,
    )
    .slice(0, 5);
  return { text, sources };
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const contentLength = Number(request.headers.get("content-length") ?? 0);
        if (contentLength > 32_000) return json({ text: "That message is too long. Shorten it and try again." }, { status: 413 });

        const geminiKey = process.env["GEMINI_API_KEY"];
        if (!geminiKey) {
          return json({ text: "The live AI service is not configured for this app." }, { status: 503 });
        }

        const body = await request.json().catch(() => ({}));
        const rawMessages = Array.isArray(body.messages) ? body.messages : [];
        if (JSON.stringify(rawMessages).length > 28_000) {
          return json({ text: "That conversation is too long to send. Clear older messages and try again." }, { status: 413 });
        }
        const messages = rawMessages.slice(-20).map((message: any) => ({
          role: message?.role === "assistant" || message?.role === "model" ? "assistant" : "user",
          content: typeof message?.content === "string" ? message.content.trim() : "",
        })).filter((message: ChatMessage) => message.content);
        if (!messages.length || messages[messages.length - 1]?.role !== "user") {
          return json({ text: "Ask me a travel question to start." }, { status: 400 });
        }
        if (messages.some((message: ChatMessage) => (message.content?.length ?? 0) > 8000)) {
          return json({ text: "A message is too long. Please shorten it and try again." }, { status: 413 });
        }

        const latest = messages[messages.length - 1]?.content || "";
        const liveFlights = await getLiveFlights(latest);
        try {
          const answer = await askGemini(geminiKey, messages, liveFlights, true);
          const references = answer.sources.length
            ? `\n\n**Sources**\n${answer.sources.map((source, index) => `${index + 1}. [${source.title}](${source.url})`).join("\n")}`
            : "";
          return json({ text: `${answer.text}${references}`, sources: answer.sources, live_flights: liveFlights, source: "gemini_google_search" });
        } catch (firstError) {
          try {
            const answer = await askGemini(geminiKey, messages, liveFlights, false);
            return json({ text: answer.text, sources: [], live_flights: liveFlights, source: "gemini" });
          } catch (secondError) {
            const detail = secondError instanceof Error ? secondError.message : String(secondError);
            const first = firstError instanceof Error ? firstError.message : String(firstError);
            console.error("Gemini travel assistant request failed", detail || first);
            const combined = `${detail} ${first}`.toLowerCase();
            if (/api key not valid|invalid api key|api_key_invalid/.test(combined)) {
              return json({
                error: "gemini_key_invalid",
                text: "Google rejected the saved Gemini key. Replace GEMINI_API_KEY with a valid key from Google AI Studio.",
              }, { status: 401 });
            }
            if (/quota|resource_exhausted|rate.?limit|too many requests|429/.test(combined)) {
              return json({
                error: "gemini_quota",
                text: "Gemini is temporarily unavailable because the key reached a usage limit. Check its Google AI Studio quota, then try again.",
              }, { status: 429 });
            }
            if (/permission|forbidden|not enabled|403|access denied/.test(combined)) {
              return json({
                error: "gemini_access",
                text: "Google denied Gemini access for this key. Check that the Gemini API is enabled for its Google project.",
              }, { status: 403 });
            }
            if (/timeout|timed out|abort|network|fetch failed/.test(combined)) {
              return json({
                error: "gemini_timeout",
                text: "Gemini did not respond in time. Please try again shortly.",
              }, { status: 504 });
            }
            return json({
              error: "gemini_unavailable",
              text: "Gemini could not complete this request. Check the key, Gemini API access, and Google AI Studio quota.",
            }, { status: 502 });
          }
        }
      },
    },
  },
});