import { describe, expect, it } from "bun:test";
import { DESTINATIONS } from "../src/data/destinations";
import { budgetOptimizerModel, destinationFinderModel, itineraryMakerModel } from "../src/ml/models.generated";
import { predictActivitiesPerDay, predictDailySpend, scoreDestinationPreference } from "../src/ml/inference";
import { recommendDestinations } from "../src/lib/engines/recommendation";
import { estimateCostForDestination } from "../src/lib/engines/cost";
import { chatStorageKey } from "../src/lib/chatStorage";
import { tripStorageKey } from "../src/lib/tripStore";

describe("trained travel models", () => {
  it("keeps hard destination interests ahead of learned ranking", () => {
    const beachMatches = recommendDestinations({ interests: ["beach"] }, DESTINATIONS.length);
    expect(beachMatches.length).toBeGreaterThan(0);
    expect(beachMatches.every(({ destination }) => destination.interests.includes("beach"))).toBe(true);
  });

  it("loads all three trained model artifacts with measurable holdout metrics", () => {
    expect(destinationFinderModel.n_samples).toBeGreaterThan(0);
    expect(destinationFinderModel.metrics.test_auc).toBeGreaterThan(0.5);
    expect(itineraryMakerModel.metrics.test_r2).toBeGreaterThan(0);
    expect(budgetOptimizerModel.metrics.test_r2).toBeGreaterThan(0);
  });

  it("produces positive destination, activity, and cost predictions for Goa", () => {
    const goa = DESTINATIONS.find((item) => item.id === "goa");
    if (!goa) throw new Error("Goa must remain in the destination catalog.");
    expect(scoreDestinationPreference({ interests: ["beach"], days: 5, budget_inr: 10000 }, goa)).toBeGreaterThan(0);
    expect(predictActivitiesPerDay("balanced", 2, 5, goa)).toBeGreaterThan(0);
    expect(predictDailySpend(goa, "budget", 2)).toBeGreaterThan(0);
    expect(estimateCostForDestination(goa, { destination_id: goa.id, duration_days: 5, travelers: 2 }).per_person_per_day).toBeGreaterThan(0);
  });
});

describe("per-account browser storage", () => {
  it("uses separate trip and chat storage keys for different accounts", () => {
    expect(tripStorageKey("traveler-a")).not.toBe(tripStorageKey("traveler-b"));
    expect(chatStorageKey("traveler-a")).not.toBe(chatStorageKey("traveler-b"));
    expect(tripStorageKey(null)).not.toBe(tripStorageKey("traveler-a"));
    expect(chatStorageKey(null)).not.toBe(chatStorageKey("traveler-a"));
  });
});