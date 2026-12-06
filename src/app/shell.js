
import { state, clearSession } from "./state.js";
import { icon, avatar, badge } from "../components/ui.js";
import { playerPage, bindPlayer } from "../pages/player.page.js";
import { operatorPage, bindOperator } from "../pages/operator.page.js";
import { signOut } from "../services/auth.service.js";
import {
  authPage,
  bindAuth,
  recoveryPage,
  bindRecovery
} from "../pages/auth.page.js";
import { config } from "../config/env.js";
import { onboardingPage, bindOnboarding } from "../pages/onboarding.page.js";

const playerNav = [
  ["home", "Home", "home"],
  ["games", "Games", "gamepad"],
  ["one-v-one", "1v1 Arena", "swords"],
  ["competitions", "Compete", "trophy"],
  ["wallet", "Wallet", "wallet"],
  ["leaderboard", "Ranks", "chart"],
  ["profile", "My PFC", "user"],
  ["support", "Support", "message"]
];

const ownerNav = [
  ["overview", "Overview", "home"],
  ["players", "Players", "users"],
  ["games", "Games & rules", "gamepad"],
  ["tournaments", "Tournaments", "trophy"],
  ["one-v-one", "1v1 Arena", "swords"],
  ["wallet-requests", "Wallet requests", "wallet"],
  ["support", "Support", "message"],
  ["activity", "Activity", "activity"],
  ["settings", "Settings", "settings"]
];

const operatorNav = ownerNav.filter(
  ([key]) => key !== "settings"
);

const moderatorNav = [
  ["support", "Support", "message"]
];

function isPrivilegedRole(role) {
  return ["owner", "operator", "moderator"].includes(role);
}

function getNavigation(role) {
  if (role === "owner") return ownerNav;
  if (role === "operator") return operatorNav;
  if (role === "moderator") return moderatorNav;
  return playerNav;
}

function getConsoleLabel(role) {
  if (role === "owner") return "OWNER CONSOLE";
  if (role === "operator") return "OPERATOR CONSOLE";
  if (role === "moderator") return "MODERATOR CONSOLE";
  return "PLAYER ARENA";
}

export function toast(message, type = "info") {
  const root = document.querySelector("#toast-root");

  if (!root) return;

  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.setAttribute("role", type === "danger" ? "alert" : "status");
  el.setAttribute("aria-live", type === "danger" ? "assertive" : "polite");

  const text = document.createElement("span");
  text.className = "toast-message";
  text.textContent = String(message ?? "");

  const close = document.createElement("button");
  close.type = "button";
  close.className = "toast-close";
  close.setAttribute("aria-label", "Dismiss notification");
  close.textContent = "×";

  const duration =
    type === "danger" ? 7500 :
    type === "warning" ? 6500 : 5000;

  const dismiss = () => {
    window.clearTimeout(timer);
    el.remove();
  };

  close.addEventListener("click", dismiss);
  el.append(text, close);
  root.append(el);

  const timer = window.setTimeout(() => el.remove(), duration);
}

export async function renderApp() {
  const root = document.querySelector("#app");

  if (!root) return;

  if (state.recoveryMode) {
    root.innerHTML = recoveryPage();

    bindRecovery(root, () => {
      state.recoveryMode = false;
      clearSession();
      state.mode = "player";
      state.page = "home";
      location.hash = "#/player/home";
      renderApp();
      toast("Password updated. Please sign in.", "success");
    }, toast);

    return;
  }

  if (!state.session) {
    root.innerHTML = authPage();

    bindAuth(
      root,
      session => {
        state.session = session;

        const role = session.role || "player";

        state.mode = isPrivilegedRole(role)
          ? "operator"
          : "player";

        state.page = role === "moderator"
          ? "support"
          : isPrivilegedRole(role)
            ? "overview"
            : "home";

        location.hash = `#/${state.mode}/${state.page}`;

        renderApp();
      },
      toast
    );

    return;
  }

  if (state.session.needsOnboarding) {
    root.innerHTML = onboardingPage(state.session);


bindOnboarding(root, state.session, session => {
  state.session = session;

  const role = session.role || "player";

  if (["owner", "operator", "moderator"].includes(role)) {
    state.mode = "operator";
    state.page = role === "moderator" ? "support" : "overview";
  } else {
    state.mode = "player";
    state.page = "home";
  }

  location.hash = `#/${state.mode}/${state.page}`;
  renderApp();
});


    return;
  }

  const role = state.session.role || "player";

  if (isPrivilegedRole(role)) {
    state.mode = "operator";
  } else {
    state.mode = "player";
  }

  const nav = getNavigation(role);

  const permittedPages = nav.map(item => item[0]);

  if (!permittedPages.includes(state.page)) {
    state.page = role === "moderator"
      ? "support"
      : isPrivilegedRole(role)
        ? "overview"
        : "home";
  }

  const activePage = state.page;
  const consoleLabel = getConsoleLabel(role);

  root.innerHTML = `
    <div class="app-shell ${state.mode}-shell">

      <header class="topbar">
        <a class="brand" href="#/${state.mode}/${state.page}">
          <span class="brand-mark">PFC</span>
          <span class="brand-copy">
            <strong>PLAY FOR CASH</strong>
            <small>PLAY. COMPETE. BELONG.</small>
          </span>
        </a>

        <div class="topbar-right">
          ${state.mode === "operator"
            ? badge(consoleLabel, "info")
            : badge("PLAYER ARENA", "success")}

          <button class="icon-btn notification-btn" aria-label="Notifications">
            ${icon("bell")}
          </button>

          <div class="user-chip">
            ${avatar(state.session.name)}
            <span>${state.session.name}</span>
          </div>

          <button class="icon-btn" data-action="logout" aria-label="Sign out">
            ${icon("logout")}
          </button>
        </div>
      </header>

      <div class="app-body">

        <aside class="sidebar">
          <div class="sidebar-label">
            ${state.mode === "operator" ? "PLATFORM CONTROL" : "YOUR PFC"}
          </div>

          <nav>
            ${nav.map(([key, label, ico]) => `
              <a href="#/${state.mode}/${key}"
                class="nav-link ${activePage === key ? "active" : ""}">
                ${icon(ico)}
                <span>${label}</span>
              </a>
            `).join("")}
          </nav>

          <div class="sidebar-bottom">
            <div class="sidebar-promo">
              <span class="promo-mark">✦</span>
              <strong>
                ${state.mode === "operator"
                  ? "One platform. Full control."
                  : "Make your mark."}
              </strong>
              <small>
                ${state.mode === "operator"
                  ? "Monitor, manage and grow PFC."
                  : "Your game. Your community."}
              </small>
            </div>

            <button class="nav-link signout-link" data-action="logout">
              ${icon("logout")}
              <span>Sign out</span>
            </button>
          </div>
        </aside>

        <main class="main-content">
          <div class="mobile-context">${consoleLabel}</div>

          <div id="page-content" class="page-content">
            <div class="loading-state">Loading PFC…</div>
          </div>
        </main>

      </div>

      <nav class="mobile-nav">
        ${nav.map(([key, label, ico]) => `
          <a href="#/${state.mode}/${key}"
            class="${activePage === key ? "active" : ""}">
            ${icon(ico)}
            <span>${label}</span>
          </a>
        `).join("")}
      </nav>

      <footer class="app-footer">
        <span>© ${new Date().getFullYear()} PFC — Play. Compete. Belong.</span>
        <span>${config.demoMode ? "DEMO MODE" : "CONNECTED MODE"}</span>
      </footer>

    </div>
  `;

  root.querySelectorAll("[data-action='logout']").forEach(button => {
    button.addEventListener("click", async () => {
      try {
        await signOut();
        clearSession();
        state.mode = "player";
        state.page = "home";
        renderApp();
      } catch (error) {
        toast(error.message || "Sign out failed.", "danger");
      }
    });
  });

  const content = root.querySelector("#page-content");

  try {
    content.innerHTML = state.mode === "operator"
      ? await operatorPage(state.page)
      : await playerPage(state.page);

    if (state.mode === "operator") {
      bindOperator(content, toast, renderApp);
    } else {
      bindPlayer(content, toast, renderApp);
    }

    content.addEventListener("click", event => {
      if (event.target.closest("[data-action='go-competitions']")) {
        location.hash = "#/player/competitions";
      }
    });

  } catch (error) {
    console.error("PFC page error:", error);

    content.innerHTML = `
      <section class="error-panel">
        <h2>We couldn't load this page</h2>
        <p>
          Something went wrong while loading this section.
          Please try again. If it continues, contact PFC support.
        </p>
        <button class="btn btn-primary" id="retry-page">
          Try again
        </button>
        <small>
          Reference: PFC-${Date.now().toString(36).toUpperCase()}
        </small>
      </section>
    `;

    content.querySelector("#retry-page")
      .addEventListener("click", renderApp);
  }
}
