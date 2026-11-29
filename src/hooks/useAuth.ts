import { useEffect, useState } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

export interface AuthState {
  user: User | null;
  session: Session | null;
  loading: boolean;
  displayName: string;
}

export function useAuth(): AuthState {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let receivedAuthEvent = false;
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      receivedAuthEvent = true;
      setSession(s);
      setLoading(false);
    });
    void supabase.auth.getSession().then(({ data }) => {
      if (!active || receivedAuthEvent) return;
      setSession(data.session);
      setLoading(false);
    }).catch(() => {
      if (active && !receivedAuthEvent) setLoading(false);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const user = session?.user ?? null;
  const meta = (user?.user_metadata ?? {}) as Record<string, string>;
  const displayName =
    meta.display_name || meta.full_name || meta.name || user?.email?.split("@")[0] || "Traveler";

  return { user, session, loading, displayName };
}

export async function signOut() {
  return supabase.auth.signOut();
}
