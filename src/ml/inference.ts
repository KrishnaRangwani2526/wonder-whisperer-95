import type { Destination } from "@/data/destinations";
import { budgetFeatures, destFeatures, paceFeatures, STYLE_MULT, type DreamPrefs, type Pace, type Style } from "./features";
import { budgetOptimizerModel, destinationFinderModel, itineraryMakerModel } from "./models.generated";
import { predict } from "./core";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function scoreDestinationPreference(preferences: DreamPrefs, destination: Destination): number {
  return clamp(predict(destinationFinderModel, destFeatures(preferences, destination)), 0, 1);
}

export function predictActivitiesPerDay(
  pace: Pace,
  travelers: number,
  days: number,
  destination: Destination,
  hasKidsOrSeniors = false,
): number {
  const estimate = predict(
    itineraryMakerModel,
    paceFeatures(pace, hasKidsOrSeniors, travelers, days, destination),
  );
  return Math.round(clamp(estimate, 1, 4) * 10) / 10;
}

export function predictDailySpend(
  destination: Destination,
  style: Style,
  travelers: number,
  month?: number,
): number {
  const baseline = destination.cost_per_day_inr * STYLE_MULT[style];
  const baseFeatures = budgetFeatures(destination, style, travelers, month);
  const estimate = predict(budgetOptimizerModel, [...baseFeatures, baseFeatures[0] * baseFeatures[1]]);
  if (!Number.isFinite(estimate) || estimate <= 0) return Math.round(baseline);
  return Math.round(clamp(estimate, baseline * 0.75, baseline * 1.35));
}