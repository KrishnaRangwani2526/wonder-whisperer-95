// Feature engineering shared by training and inference.
import type { Destination, Interest, Season } from "@/data/destinations";

export interface DreamPrefs {
  interests: Interest[];
  budget_inr?: number; // maximum per-person daily spend
  days: number;
  month?: number; // 1-12
  travelers?: number;
  region?: Destination["region"] | "any";
  avoid_crowds?: boolean;
  international?: boolean;
  seasons?: Season[];
  style?: Style;
}

export const monthToSeason = (m: number): Season =>
  m === 12 || m <= 2 ? "winter" : m <= 3 ? "spring" : m <= 6 ? "summer" : m <= 9 ? "monsoon" : "autumn";

export const DEST_FEATURES = ["interest_match", "interest_jaccard", "season_match", "budget_fit", "over_budget", "duration_fit", "crowd_penalty", "region_match", "intl_match"];

export const STYLES = ["shoestring", "budget", "mid", "comfort", "luxury"] as const;
export type Style = (typeof STYLES)[number];
export const STYLE_MULT: Record<Style, number> = { shoestring: 0.45, budget: 0.7, mid: 1, comfort: 1.6, luxury: 2.8 };

export function destFeatures(p: DreamPrefs, d: Destination): number[] {
  const hits = d.interests.filter((i) => p.interests.includes(i)).length;
  const union = new Set([...d.interests, ...p.interests]).size || 1;
  const season = p.seasons?.length
    ? (d.best_seasons.some((s) => p.seasons?.includes(s)) ? 1 : 0)
    : p.month
      ? (d.best_seasons.includes(monthToSeason(p.month)) ? 1 : 0)
      : 0.5;
  const est = d.cost_per_day_inr * STYLE_MULT[p.style ?? "mid"];
  const ratio = p.budget_inr ? est / Math.max(1, p.budget_inr) : 1;
  const [mn, mx] = d.ideal_duration_days;
  const dur = p.days >= mn && p.days <= mx ? 1 : Math.max(0, 1 - Math.min(Math.abs(p.days - mn), Math.abs(p.days - mx)) / 5);
  const intl = d.region === "international";
  return [
    p.interests.length ? hits / p.interests.length : 0.5,
    hits / union,
    season,
    p.budget_inr ? Math.max(0, 1 - Math.abs(1 - ratio)) : 0.5,
    p.budget_inr && ratio > 1 ? Math.min(2, ratio - 1) : 0,
    dur,
    p.avoid_crowds ? d.crowd_factor : 0,
    !p.region || p.region === "any" ? 0.5 : p.region === d.region ? 1 : 0,
    p.international === undefined ? 0.5 : p.international === intl ? 1 : 0,
  ];
}

export const BUDGET_FEATURES = ["base_cost", "style_mult", "travelers", "peak_season", "international", "crowd"];
export function budgetFeatures(d: Destination, style: Style, travelers: number, month?: number): number[] {
  const peak = month ? (d.best_seasons.includes(monthToSeason(month)) ? 1 : 0) : 0.5;
  return [d.cost_per_day_inr, STYLE_MULT[style], travelers, peak, d.region === "international" ? 1 : 0, d.crowd_factor];
}

export type Pace = "relaxed" | "balanced" | "packed";
export const PACE_FEATURES = ["pace", "has_kids_or_seniors", "travelers", "days", "crowd", "adventure"];
export function paceFeatures(pace: Pace, kidsOrSeniors: boolean, travelers: number, days: number, d: Destination): number[] {
  return [pace === "relaxed" ? 0 : pace === "balanced" ? 1 : 2, kidsOrSeniors ? 1 : 0, travelers, days, d.crowd_factor, d.interests.includes("adventure") ? 1 : 0];
}
