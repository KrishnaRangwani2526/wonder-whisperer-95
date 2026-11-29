// Training pipeline: `bun run ml:train`
// Builds labelled data from the destination database + simulated user sessions,
// trains 3 models, evaluates on a 20% hold-out and writes src/ml/models/*.json.
import { writeFileSync, mkdirSync } from "node:fs";
import { DESTINATIONS, type Interest } from "@/data/destinations";
import { rng, train, predict, auc, r2mae, split, type LinearModel } from "./core";
import { DEST_FEATURES, destFeatures, BUDGET_FEATURES, budgetFeatures, PACE_FEATURES, paceFeatures, STYLES, STYLE_MULT, type DreamPrefs, type Pace } from "./features";

const r = rng(42);
const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
const ALL_INTERESTS: Interest[] = ["mountains", "beach", "heritage", "spiritual", "wildlife", "adventure", "desert", "food", "nightlife", "backwaters"];
const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r());
const OUT = "src/ml/models";
mkdirSync(OUT, { recursive: true });
const trained: Record<string, LinearModel> = {};

// ---------- 1. Destination finder (logistic, implicit "liked" label) ----------
{
  const X: number[][] = [], y: number[] = [];
  // hidden preference function of simulated users (what the model must recover)
  const hidden = [3.2, 1.5, 1.4, 1.6, -2.2, 0.9, -1.3, 0.8, 1.0];
  for (let u = 0; u < 1500; u++) {
    const p: DreamPrefs = {
      interests: Array.from(new Set([pick(ALL_INTERESTS), pick(ALL_INTERESTS)])),
      budget_inr: 1500 + Math.floor(r() * 30000),
      days: 2 + Math.floor(r() * 10),
      month: 1 + Math.floor(r() * 12),
      style: pick(STYLES),
      avoid_crowds: r() < 0.4,
      region: r() < 0.3 ? pick(["north", "south", "east", "west", "northeast"] as const) : "any",
      international: r() < 0.2 ? true : r() < 0.5 ? false : undefined,
    };
    for (let k = 0; k < 8; k++) {
      const d = pick(DESTINATIONS);
      const x = destFeatures(p, d);
      const util = hidden.reduce((s, w, i) => s + w * x[i], -4.2) + gauss() * 0.8;
      X.push(x); y.push(util > 0 ? 1 : 0);
    }
  }
  const idx = X.map((_, i) => i);
  const [tr, te] = split(idx, r);
  const m = train("logistic", DEST_FEATURES, tr.map((i) => X[i]), tr.map((i) => y[i]), 400, 0.3);
  m.metrics = { test_auc: +auc(te.map((i) => predict(m, X[i])), te.map((i) => y[i])).toFixed(4), positive_rate: +(y.reduce((a, b) => a + b, 0) / y.length).toFixed(3) };
  m.training_source = "Synthetic preference labels over the curated destination catalog; not observed traveler behavior.";
  trained.destinationFinderModel = m;
  writeFileSync(`${OUT}/destination_finder.json`, JSON.stringify(m, null, 2));
  console.log("destination_finder", m.metrics);
}

// ---------- 2. Itinerary maker (regression: activities per day) ----------
{
  const X: number[][] = [], y: number[] = [];
  const paces: Pace[] = ["relaxed", "balanced", "packed"];
  for (let i = 0; i < 4000; i++) {
    const d = pick(DESTINATIONS), pace = pick(paces), kids = r() < 0.3, t = 1 + Math.floor(r() * 6), days = 2 + Math.floor(r() * 10);
    const x = paceFeatures(pace, kids, t, days, d);
    const label = Math.min(5, Math.max(1, 2 + x[0] * 0.9 - (kids ? 0.8 : 0) - (t - 1) * 0.08 - (days > 6 ? 0.4 : 0) + x[5] * 0.3 + gauss() * 0.35));
    X.push(x); y.push(label);
  }
  const idx = X.map((_, i) => i);
  const [tr, te] = split(idx, r);
  const m = train("linear", PACE_FEATURES, tr.map((i) => X[i]), tr.map((i) => y[i]), 400, 0.1);
  const met = r2mae(te.map((i) => predict(m, X[i])), te.map((i) => y[i]));
  m.metrics = { test_r2: +met.r2.toFixed(4), test_mae_activities: +met.mae.toFixed(3) };
  m.training_source = "Synthetic activity-density labels generated from pace, party size, duration, and destination attributes.";
  trained.itineraryMakerModel = m;
  writeFileSync(`${OUT}/itinerary_maker.json`, JSON.stringify(m, null, 2));
  console.log("itinerary_maker", m.metrics);
}

// ---------- 3. Budget optimizer (regression: real spend / person / day) ----------
{
  const X: number[][] = [], y: number[] = [];
  for (let i = 0; i < 5000; i++) {
    const d = pick(DESTINATIONS), s = pick(STYLES), t = 1 + Math.floor(r() * 6), month = 1 + Math.floor(r() * 12);
    const x = budgetFeatures(d, s, t, month);
    const shared = 1 - Math.min(0.25, (t - 1) * 0.06); // rooms/cabs shared
    const spend = d.cost_per_day_inr * STYLE_MULT[s] * shared * (x[3] ? 1.15 : 0.92) * (1 + gauss() * 0.08);
    X.push(x); y.push(spend);
  }
  const idx = X.map((_, i) => i);
  const [tr, te] = split(idx, r);
  // log-ish interaction captured by adding the product feature
  const aug = (x: number[]) => [...x, x[0] * x[1]];
  const m = train("linear", [...BUDGET_FEATURES, "base_x_style"], tr.map((i) => aug(X[i])), tr.map((i) => y[i]), 600, 0.1);
  const met = r2mae(te.map((i) => predict(m, aug(X[i]))), te.map((i) => y[i]));
  m.metrics = { test_r2: +met.r2.toFixed(4), test_mae_inr: Math.round(met.mae) };
  m.training_source = "Synthetic daily-spend labels derived from curated destination cost baselines; not live prices or receipts.";
  trained.budgetOptimizerModel = m;
  writeFileSync(`${OUT}/budget_optimizer.json`, JSON.stringify(m, null, 2));
  console.log("budget_optimizer", m.metrics);
}

const exports = Object.entries(trained).map(([name, model]) =>
  `export const ${name}: LinearModel = ${JSON.stringify(model, null, 2)};`,
);
writeFileSync(
  "src/ml/models.generated.ts",
  `// Generated by \\`bun run ml:train\\`. Do not edit by hand.\nimport type { LinearModel } from "./core";\n\n${exports.join("\n\n")}\n`,
);
