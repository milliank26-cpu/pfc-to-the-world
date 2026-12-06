
import { loadStore } from "../lib/demo-store.js";
import { supabase } from "../lib/supabase.js";
import { config } from "../config/env.js";

export const state = {
  mode: "player",
  page: "home",
  selectedTournamentId: null,
  session: null,
  recoveryMode: false,
  store: loadStore(),
  toastTimer: null
};

export function persist() {
  localStorage.setItem(
    "pfc-demo-store-v1",
    JSON.stringify(state.store)
  );
}

export function setSession(session) {
  state.session = session;

  sessionStorage.setItem(
    "pfc-session",
    JSON.stringify(session)
  );
}

export function clearSession() {
  state.session = null;
  sessionStorage.removeItem("pfc-session");
}

export async function syncSupabaseSession(authSession) {
  const user = authSession?.user;

  if (!user) {
    clearSession();
    return null;
  }

  if (!user.email_confirmed_at) {
    clearSession();
    throw new Error("Please verify your email address.");
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id,display_name,full_name,username,phone,status")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) throw profileError;

  if (profile?.status && profile.status !== "active") {
    clearSession();
    throw new Error("This account is not currently active.");
  }

  const { data: roles, error: rolesError } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id);

  if (rolesError) throw rolesError;

  // Preserve the actual assigned role.
  // Priority: owner > operator > moderator > player.
  const assignedRoles = (roles || []).map(item => item.role);

  const role = ["owner", "operator", "moderator"].find(
    candidate => assignedRoles.includes(candidate)
  ) || "player";

  const session = {
    id: user.id,
    email: user.email,
    phone: profile?.phone || "",
    name: profile?.full_name || profile?.display_name || "PFC Player",
    username: profile?.username || "",
    role,
    needsOnboarding:
      !profile?.full_name ||
      !profile?.username ||
      !profile?.phone
  };

  setSession(session);

  return session;
}

export async function restoreSession() {
  if (config.demoMode || !supabase) {
    try {
      state.session = JSON.parse(
        sessionStorage.getItem("pfc-session") || "null"
      );
    } catch {
      state.session = null;
    }

    return state.session;
  }

  const { data, error } = await supabase.auth.getSession();

  if (error) throw error;

  if (!data.session) {
    clearSession();
    return null;
  }

  return await syncSupabaseSession(data.session);
}
