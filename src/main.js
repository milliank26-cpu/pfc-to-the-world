
import {
  state,
  restoreSession,
  clearSession
} from "./app/state.js";

import { parseRoute } from "./app/router.js";
import { renderApp } from "./app/shell.js";
import { supabase } from "./lib/supabase.js";

function isPrivilegedRole(role) {
  return ["owner", "operator", "moderator"].includes(role);
}

// Register password recovery before restoring the session.
if (supabase) {
  supabase.auth.onAuthStateChange(event => {
    if (event === "PASSWORD_RECOVERY") {
      state.recoveryMode = true;
      state.session = null;
      sessionStorage.removeItem("pfc-session");

      queueMicrotask(() => renderApp());
    }
  });
}

try {
  await restoreSession();
} catch (error) {
  console.error("PFC session restoration failed:", error);
  clearSession();
}

parseRoute();

if (state.session && !state.recoveryMode) {
  const role = state.session.role || "player";

  state.mode = isPrivilegedRole(role)
    ? "operator"
    : "player";

  if (!location.hash) {
    state.page = role === "moderator"
      ? "support"
      : isPrivilegedRole(role)
        ? "overview"
        : "home";
  }
}

renderApp();
