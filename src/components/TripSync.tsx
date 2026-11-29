/**
 * Keeps the session-scoped trip store in sync with the signed-in user's
 * cloud trips: pulls on sign-in, pushes on change. Signed-out visitors keep
 * working purely from sessionStorage.
 */
import { useEffect, useRef } from "react";
import { useAuth } from "@/hooks/useAuth";
import { getTrip, patchTrip, switchTripUser, useTrip } from "@/lib/tripStore";
import { listCloudTrips, upsertCloudTrip, deleteCloudTrip } from "@/lib/cloudTrips";

export function TripSync() {
  const { user, loading } = useAuth();
  const [trip] = useTrip();
  const hydrated = useRef(false);
  const lastPush = useRef<string>("");
  const activeUserId = useRef<string | null>(null);

  // Keep the entire browser trip workspace separate for each account.
  useEffect(() => {
    if (loading) return;
    const userId = user?.id ?? null;
    if (activeUserId.current !== userId) {
      activeUserId.current = userId;
      hydrated.current = false;
      lastPush.current = "";
      switchTripUser(userId);
    }
    if (!userId) return;

    let cancelled = false;
    (async () => {
      const cloud = await listCloudTrips();
      const local = getTrip().savedTrips ?? [];
      const cloudIds = new Set(cloud.map((c) => c.id));
      const merged = [
        ...cloud.map((c) => ({
          id: c.id,
          name: c.name,
          saved_at: new Date(c.updated_at).getTime(),
          itinerary: c.data,
        })),
        ...local.filter((l) => !cloudIds.has(l.id)),
      ];
      if (cancelled) return;
      hydrated.current = true;
      lastPush.current = JSON.stringify(merged);
      patchTrip({ savedTrips: merged });
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, loading]);

  // Push local changes up.
  useEffect(() => {
    if (loading || !user || !hydrated.current) return;
    const saved = getTrip().savedTrips ?? trip.savedTrips ?? [];
    const snapshot = JSON.stringify(saved);
    if (snapshot === lastPush.current) return;
    const prev: any[] = JSON.parse(lastPush.current || "[]");
    lastPush.current = snapshot;
    (async () => {
      for (const s of saved) {
        const before = prev.find((p) => p.id === s.id);
        if (!before || JSON.stringify(before) !== JSON.stringify(s)) {
          try {
            await upsertCloudTrip(user.id, s.name, s.itinerary, s.id);
          } catch {
            /* ignore */
          }
        }
      }
      for (const p of prev) {
        if (!saved.find((s) => s.id === p.id)) await deleteCloudTrip(p.id);
      }
    })();
  }, [trip.savedTrips, user?.id, loading]);

  return null;
}
