
import { state } from "./state.js";
import { renderApp } from "./shell.js";

const allowed = {
  player: [
    "home",
    "games",
    "one-v-one",
    "competitions",
    "leaderboard",
    "wallet",
    "profile",
    "support"
  ],

  owner: [
    "overview",
    "one-v-one",
    "players",
    "games",
    "tournaments",
    "wallet-requests",
    "support",
    "activity",
    "settings"
  ],

  operator: [
    "overview",
    "one-v-one",
    "players",
    "games",
    "tournaments",
    "wallet-requests",
    "support",
    "activity"
  ],

  moderator: [
    "support"
  ]
};

function isPrivilegedRole(role) {
  return ["owner", "operator", "moderator"].includes(role);
}

function getAllowedPages(role) {
  return allowed[role] || allowed.player;
}

function defaultPage(role) {
  if (role === "moderator") return "support";
  if (isPrivilegedRole(role)) return "overview";
  return "home";
}

export function navigate(page, mode = state.mode) {
  if (!state.session) {
    state.mode = "player";
    state.page = "home";
    renderApp();
    return;
  }

  const role = state.session.role || "player";

  if (state.session.needsOnboarding) {
    mode = "player";
    page = "home";
  } else if (mode === "operator" && !isPrivilegedRole(role)) {
    mode = "player";
    page = "home";
  } else if (mode === "player" && isPrivilegedRole(role)) {
    mode = "operator";
    page = defaultPage(role);
  }

  const pages = mode === "operator"
    ? getAllowedPages(role)
    : allowed.player;

  state.mode = mode;
  state.page = pages.includes(page)
    ? page
    : defaultPage(role);

  location.hash = `#/${state.mode}/${state.page}`;
  renderApp();
}

export function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, "").split("/");

  let mode = parts[0] === "operator" ? "operator" : "player";
  let page = parts[1] || "home";

  if (!state.session) {
    state.mode = "player";
    state.page = "home";
    return;
  }

  const role = state.session.role || "player";

  if (state.session.needsOnboarding) {
    state.mode = "player";
    state.page = "home";
    return;
  }

  if (mode === "operator" && !isPrivilegedRole(role)) {
    mode = "player";
    page = "home";
  }

  if (mode === "player" && isPrivilegedRole(role)) {
    mode = "operator";
    page = defaultPage(role);
  }

  const pages = mode === "operator"
    ? getAllowedPages(role)
    : allowed.player;

  state.mode = mode;
  state.page = pages.includes(page)
    ? page
    : defaultPage(role);
}

window.addEventListener("hashchange", () => {
  parseRoute();
  renderApp();
});
