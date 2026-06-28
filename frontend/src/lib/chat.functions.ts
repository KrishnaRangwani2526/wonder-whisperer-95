/**
 * Travel chat client.
 *
 * Local machine: uses the Python backend at API_BASE when it is reachable.
 * Preview / backend offline: falls back to the in-app deterministic travel engine,
 * so the drawer never hangs on an endless loading state.
 */
import { API_BASE, SHOULD_TRY_BACKEND } from "./api";
import { DESTINATIONS, type Interest, type Season } from "@/data/destinations";
import { analyzeText } from "@/lib/engines/analyze";
import { estimateCostForDestination } from "@/lib/engines/cost";
import { generateItineraryOptions } from "@/lib/engines/itinerary";
import { recommendDestinations } from "@/lib/engines/recommendation";

type ChatMsg = { role: "user" | "assistant" | "system"; content: string };

const SYSTEM_PROMPT = `You are WanderCompanion's onboard travel concierge for India.

You help travelers DREAM, ANALYZE, PLAN, OPTIMIZE, SIGHTSEE, BOOK and TRAVEL.
The user can later push the conversation into our Dream / Plan / Optimize tools.

Style:
- Friendly but tight. Short sentences. Markdown lists when useful.
- Prices in ₹ INR. Use tables for comparisons.
- Always end with one clarifying question OR a clear next step.
- When the user mentions a destination, mood, season or budget, surface
  matching ideas and tell them which tool to open (e.g. "Open Dream to see ranked picks").
- Never invent flight numbers / hotel names. For real booking always tell
  the user to open the Book tool which deep-links to Skyscanner / IRCTC / Booking.com.
`;

const CHAT_TIMEOUT_MS = 12_000;

function withTimeout(ms: number) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => clearTimeout(id) };
}

function money(n: number) {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

function inferInterests(text: string, detected: Interest[]): Interest[] {
  if (detected.length) return detected;
  const lower = text.toLowerCase();
  const pairs: [Interest, string[]][] = [
    ["mountains", ["mountain", "snow", "himalaya", "hill", "trek"]],
    ["beach", ["beach", "sea", "coast", "island"]],
    ["heritage", ["fort", "palace", "history", "heritage", "monument"]],
    ["food", ["food", "cafe", "street", "cuisine"]],
    ["wildlife", ["wildlife", "safari", "tiger", "forest"]],
    ["spiritual", ["temple", "spiritual", "yoga", "ashram"]],
    ["backwaters", ["backwater", "houseboat", "kerala"]],
    ["desert", ["desert", "dune", "camel", "rajasthan"]],
    ["adventure", ["adventure", "raft", "paraglide", "scuba"]],
  ];
  const hits = pairs.filter(([, words]) => words.some((word) => lower.includes(word))).map(([interest]) => interest);
  return hits.length ? hits : ["mountains"];
}

function inferSeasons(detected: Season[]): Season[] | undefined {
  return detected.length ? detected : undefined;
}

function offlineChatReply(messages: ChatMsg[]): string {
  const latest = messages[messages.length - 1]?.content ?? "";
  const analysis = analyzeText({ text: latest, source_label: "chat" });
  const lower = latest.toLowerCase();
  const days = analysis.detected_days ?? 5;
  const travelers = analysis.detected_travelers ?? 2;
  const budget = analysis.detected_budget_inr;
  const interests = inferInterests(latest, analysis.detected_interests);
  const seasons = inferSeasons(analysis.detected_seasons);
  const namedDestinations = analysis.matched_destinations.map((m) => m.destination);

  if (namedDestinations.length && /(plan|itinerary|trip|days?|route)/i.test(latest)) {
    const dest = namedDestinations[0];
    const options = generateItineraryOptions({
      destination_id: dest.id,
      duration_days: days,
      travelers,
      style: budget && budget < 45_000 ? "budget" : "mid",
      include_flight: true,
    });
    const best = options[1] ?? options[0];
    return [
      `### ${days}-day ${dest.name} plan`,
      dest.tagline,
      "",
      `**Best fit:** ${best.label} · ${best.pace} pace`,
      `**Estimated total:** ${money(best.cost_inr)} for ${travelers} traveler${travelers > 1 ? "s" : ""}`,
      "",
      "| Day | Focus | Food pick |",
      "| --- | --- | --- |",
      ...best.days.slice(0, Math.min(days, 6)).map((day) => `| ${day.day} | ${day.title} | ${day.food_pick} |`),
      "",
      `Open **Plan** for three ranked itinerary options, or **Travel** to see the route map for ${dest.name}.`,
    ].join("\n");
  }

  if (namedDestinations.length >= 2 || /compare| vs |versus|better/i.test(lower)) {
    const picks = (namedDestinations.length ? namedDestinations : DESTINATIONS.slice(0, 3)).slice(0, 4);
    return [
      "### Quick comparison",
      "| Destination | Best for | Best season | Est. cost |",
      "| --- | --- | --- | ---: |",
      ...picks.map((dest) => {
        const cost = estimateCostForDestination(dest, {
          destination_id: dest.id,
          duration_days: days,
          travelers,
          style: "mid",
          include_flight: true,
        });
        return `| ${dest.name} | ${dest.interests.slice(0, 3).join(", ")} | ${dest.best_seasons.join(", ")} | ${money(cost.grand_total_inr)} |`;
      }),
      "",
      `My pick: **${picks[0]?.name}** if your priority is ${interests[0]}. Open **Dream** to rank this fairly against budget and season.`,
    ].join("\n");
  }

  if (namedDestinations.length && /season|month|when|weather/i.test(lower)) {
    const dest = namedDestinations[0];
    return [
      `### Best time for ${dest.name}`,
      `Go in **${dest.best_seasons.join(" / ")}** for the smoothest experience.`,
      `Budget around **${money(dest.cost_per_day_inr)} per person/day** for a mid-range trip, before long-distance transport.`,
      "",
      `Don't miss: ${dest.highlights.slice(0, 4).join(", ")}.`,
      "Next step: open **Plan** and set your dates to build the day-by-day route.",
    ].join("\n");
  }

  const recs = recommendDestinations({ interests, seasons, duration_days: days, max_budget_per_day_inr: budget }, 4);
  return [
    "### Here are strong India picks for you",
    "| Rank | Destination | Why it fits | Est. trip cost |",
    "| ---: | --- | --- | ---: |",
    ...recs.map((rec, index) => {
      const dest = rec.destination;
      const cost = estimateCostForDestination(dest, {
        destination_id: dest.id,
        duration_days: days,
        travelers,
        style: budget && budget < 45_000 ? "budget" : "mid",
        include_flight: true,
      });
      return `| ${index + 1} | ${dest.name}, ${dest.state} | ${rec.reasons.slice(0, 2).join("; ") || dest.tagline} | ${money(cost.grand_total_inr)} |`;
    }),
    "",
    "Use **Dream** to refine interests, or **Plan** to generate three ranked itineraries for the top destination.",
  ].join("\n");
}

export async function chat(messages: ChatMsg[]) {
  if (SHOULD_TRY_BACKEND) {
    const timeout = withTimeout(CHAT_TIMEOUT_MS);
    try {
      const res = await fetch(`${API_BASE}/ai/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages, system: SYSTEM_PROMPT }),
        signal: timeout.signal,
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.text) return { text: json.text as string, error: false };
      }
    } catch {
      // Fall through to the offline engine. This keeps preview and local dev responsive.
    } finally {
      timeout.done();
    }
  }

  return { text: offlineChatReply(messages), error: false };
}