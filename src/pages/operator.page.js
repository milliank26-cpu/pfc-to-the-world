
import { state, persist } from "../app/state.js";
import {
  pageHeader, statCard, badge, button, avatar, emptyState,
  field, selectField, modal
} from "../components/ui.js";
import { miniBars, donut } from "../components/charts.js";
import { money, shortDate, dateTime, escapeHtml } from "../lib/format.js";
import { saveGame } from "../services/games.service.js";
import { saveTournament, updateTournamentStatus, getTournamentDashboard, generateTournamentFixtures, publishTournamentBracket, updateTournamentPairings, reviewMatchResult } from "../services/tournaments.service.js";
import { listPlayers, setPlayerStatus } from "../services/players.service.js";
import { listGames } from "../services/games.service.js";
import { listTournaments } from "../services/tournaments.service.js";
import { listSupport, updateTicket } from "../services/support.service.js";
import { listActivity } from "../services/activity.service.js";
import { listOperatorWalletRequests, reviewWalletRequest } from "../services/wallets.service.js";
import { listOneVOneMatches, listOneVOneReports, listOneVOneEscrows, getOneVOneEvidenceUrl, reviewOneVOneDispute } from "../services/one-v-one.service.js";

const tone = s => ({
  active: "success",
  open: "warning",
  pending: "warning",
  verified: "success",
  rejected: "danger",
  suspended: "danger",
  banned: "danger",
  restricted: "warning",
  live: "info",
  completed: "neutral",
  draft: "neutral"
}[s] || "neutral");

const gameName = id =>
  state.store.games.find(g => g.id === id)?.name || "Unknown game";

const permissions = {
  owner: [
    "overview", "players", "games", "tournaments", "one-v-one",
    "wallet-requests", "support", "activity", "settings"
  ],
  operator: [
    "overview", "players", "games", "tournaments", "one-v-one",
    "wallet-requests", "support", "activity"
  ],
  moderator: ["support"]
};

const actionPermissions = {
  "add-game": ["owner", "operator"],
  "edit-game": ["owner", "operator"],
  "toggle-game": ["owner", "operator"],
  "create-tournament": ["owner", "operator"],
  "edit-tournament": ["owner", "operator"],
  "tournament-status": ["owner", "operator"],
  "generate-fixtures": ["owner", "operator"],
  "publish-bracket": ["owner", "operator"],
  "save-pairings": ["owner", "operator"],
  "verify-match-result": ["owner", "operator"],
  "verify-one-v-one-dispute": ["owner", "operator"],
  "view-one-v-one-evidence": ["owner", "operator"],
  "reject-match-result": ["owner", "operator"],
  "manage-player": ["owner", "operator"],
  "review-wallet-request": ["owner", "operator"],
  "ticket-status": ["owner", "operator", "moderator"],
  "save-settings": ["owner"],
  "reset-demo": ["owner"],
  "export-players": ["owner", "operator"]
};

function currentRole() {
  return state.session?.role || "player";
}

function canAccessAction(action) {
  return actionPermissions[action]?.includes(currentRole()) || false;
}

export async function operatorPage(page) {
  const role = currentRole();

  if (!permissions[role]?.includes(page)) {
    throw new Error("You do not have permission to access this section.");
  }

  if (page === "support") {
    const support = await listSupport();
    return supportPage(support);
  }

  if (page === "one-v-one") {
    const [matches, players] = await Promise.all([
      listOneVOneMatches(), listPlayers()
    ]);
    const ids = matches.map(m => m.id);
    const [reports, escrows] = await Promise.all([
      listOneVOneReports(ids), listOneVOneEscrows(ids)
    ]);
    return oneVOneOperatorPage(matches, reports, players, escrows);
  }

  if (page === "settings") {
    if (role !== "owner") {
      throw new Error("Only the platform owner can access settings.");
    }
    return settingsPage();
  }

  if (page === "games") {
    await listGames();
    return gamesPage();
  }

  if (page === "tournaments") {
    await Promise.all([listGames(), listTournaments()]);

    if (state.selectedTournamentId) {
      const dashboard = await getTournamentDashboard(
        state.selectedTournamentId
      );
      return tournamentDashboardPage(dashboard);
    }

    return tournamentsPage();
  }

  if (page === "players") {
    const players = await listPlayers();
    return playersPage(players);
  }

  if (page === "wallet-requests") {
    const requests = await listOperatorWalletRequests();
    return walletRequestsPage(requests);
  }

  if (page === "activity") {
    const activity = await listActivity();
    return activityPage(activity);
  }

  if (page === "overview") {
    const [
      players, support, activity
    ] = await Promise.all([
      listPlayers(),
      listSupport(),
      listActivity(),
      listGames(),
      listTournaments()
    ]);

    return overview(players, support, activity);
  }

  throw new Error("Page not found.");
}

function overview(players, support, activity) {
  const active = players.filter(p => p.status === "active").length;
  const total = state.store.tournaments.length;

  return `
    ${pageHeader(
      "Operator overview",
      "Your command centre for everything happening across PFC.",
      button("Create tournament", {
        action: "create-tournament",
        iconName: "plus"
      })
    )}

    <div class="stat-grid">
      ${statCard("Total players", players.length, `${active} active accounts`, "users")}
      ${statCard("Competitions", total, "Across all game formats", "trophy")}
    </div>

    <div class="dashboard-grid">
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>Platform activity</h2>
            <p>Sample event activity by day.</p>
          </div>
          ${badge("Demo analytics", "warning")}
        </div>
        ${miniBars([4,7,5,10,8,13,9], ["M","T","W","T","F","S","S"])}
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>Player account health</h2>
            <p>Current player status distribution.</p>
          </div>
        </div>
        ${donut(active, Math.max(1, players.length), "active")}
        <div class="legend-list">
          <span><i class="dot dot-green"></i> Active ${active}</span>
          <span><i class="dot dot-orange"></i> Other ${players.length-active}</span>
        </div>
      </section>
    </div>

    <div class="dashboard-grid">
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>Recent platform activity</h2>
            <p>Latest recorded actions.</p>
          </div>
          <a href="#/operator/activity" class="text-link">View all →</a>
        </div>
        ${activity.slice(0,5).map(a => `
          <div class="activity-row">
            <div>
              <strong>${escapeHtml(a.message || a.action || a.event_type)}</strong>
              <small>${dateTime(a.created_at)}</small>
            </div>
            ${badge(a.type || "event", "neutral")}
          </div>
        `).join("")}
      </section>
    </div>
  `;
}


function oneVOneOperatorPage(matches, reports, players, escrows) {
  const playerName = id => {
    const p = players.find(x => x.id === id);
    return p?.name || p?.display_name || "Player";
  };
  const reportMap = new Map(reports.map(r => [r.match_id, r]));
  const escrowMap = new Map(escrows.map(e => [e.match_id, e]));
  const count = status => matches.filter(m => m.status === status).length;
  const amount = n => Number(n || 0).toLocaleString();

  return `
    ${pageHeader("1v1 Arena review",
      "Review matches, inspect evidence and verify disputed results.")}

    <div class="stats-grid">
      ${statCard("Total matches", matches.length)}
      ${statCard("Pending", count("pending"))}
      ${statCard("In progress", count("accepted") + count("in_progress"))}
      ${statCard("Awaiting opponent", count("awaiting_opponent"))}
      ${statCard("Disputed", count("disputed"))}
      ${statCard("Completed", count("completed"))}
    </div>

    <div class="panel">
      <h3>Match and dispute queue</h3>
      ${matches.length ? matches.map(m => {
        const r = reportMap.get(m.id);
        const escrow = escrowMap.get(m.id);
        const challenger = playerName(m.challenger_id);
        const opponent = playerName(m.opponent_id);
        const currency = escapeHtml(m.currency || "UGX");
        const pot = escrow?.total_pot ?? Number(m.stake || 0) * 2;
        const bothEvidence = Boolean(
          r?.challenger_evidence_path && r?.opponent_evidence_path
        );
        const canVerify = m.status === "disputed" && bothEvidence;

        return `
          <article class="panel" style="padding:16px;margin:12px 0">
            <div class="toolbar">
              <strong>${escapeHtml(m.games?.name || "Game")}</strong>
              ${badge(m.status, tone(m.status))}
            </div>

            <div class="stats-grid">
              <div>Challenger<br><strong>${escapeHtml(challenger)}</strong></div>
              <div>Opponent<br><strong>${escapeHtml(opponent)}</strong></div>
              <div>Stake each<br><strong>${currency} ${amount(m.stake)}</strong></div>
              <div>Total pot<br><strong>${currency} ${amount(pot)}</strong></div>
            </div>

            ${r ? `
              <div class="panel" style="padding:12px;margin-top:12px">
                <strong>Reported result</strong>
                <p>Proposed winner: ${escapeHtml(r.winner_id ? playerName(r.winner_id) : "Not reported")}</p>
                <p>Result note: ${escapeHtml(r.result_note || "—")}</p>
                <p>Opponent response: ${escapeHtml(r.response_note || "—")}</p>
              </div>

              <div class="toolbar">
                <div>
                  <strong>Challenger evidence</strong><br>
                  ${r.challenger_evidence_path
                    ? `<button class="btn btn-sm btn-secondary" data-action="view-one-v-one-evidence" data-path="${escapeHtml(r.challenger_evidence_path)}">View screenshot</button>`
                    : "Not submitted"}
                </div>
                <div>
                  <strong>Opponent evidence</strong><br>
                  ${r.opponent_evidence_path
                    ? `<button class="btn btn-sm btn-secondary" data-action="view-one-v-one-evidence" data-path="${escapeHtml(r.opponent_evidence_path)}">View screenshot</button>`
                    : "Not submitted"}
                </div>
              </div>
            ` : `<p class="muted">No result report submitted.</p>`}

            ${canVerify ? `
              <div class="panel" style="padding:12px;margin-top:12px">
                <strong>Operator decision</strong>
                <label class="field">
                  <span>Verified winner</span>
                  <select data-one-v-one-winner="${escapeHtml(m.id)}">
                    <option value="${escapeHtml(m.challenger_id)}">${escapeHtml(challenger)}</option>
                    <option value="${escapeHtml(m.opponent_id)}">${escapeHtml(opponent)}</option>
                  </select>
                </label>
                <label class="field">
                  <span>Operator review note</span>
                  <textarea rows="2" data-one-v-one-note="${escapeHtml(m.id)}" placeholder="Reason for decision"></textarea>
                </label>
                <button class="btn btn-primary"
                  data-action="verify-one-v-one-dispute"
                  data-id="${escapeHtml(m.id)}">
                  Verify result and settle prize
                </button>
              </div>
            ` : m.status === "disputed" ? `
              <p class="field-hint">Waiting for both players' evidence. Verification is locked.</p>
            ` : ""}

            <p class="muted">Escrow: ${escapeHtml(escrow?.status || "not found")}</p>
          </article>
        `;
      }).join("") : emptyState("No 1v1 matches", "Matches will appear here when players create challenges.")}
    </div>
  `;
}

function playersPage(players) {
  return `
    ${pageHeader(
      "Players",
      "View accounts, monitor participation and apply fair account controls.",
      `<div class="header-actions">${button("Export list", {
        action: "export-players",
        variant: "secondary"
      })}</div>`
    )}

    <div class="toolbar">
      <div class="search-box">
        ⌕ <input id="player-search" placeholder="Search name or phone number">
      </div>
      <span class="muted">${players.length} player accounts</span>
    </div>

    <div class="panel">
      <div class="table-wrap">
        <table id="players-table">
          <thead>
            <tr>
              <th>Player</th><th>Phone</th><th>Joined</th>
              <th>Status</th><th>Activity</th><th>Control</th>
            </tr>
          </thead>
          <tbody>
            ${players.map(p => `
              <tr data-search="${escapeHtml(
                ((p.name || p.display_name || "") + " " + (p.phone || "")).toLowerCase()
              )}">
                <td>
                  <div class="person-cell">
                    ${avatar(p.name || p.display_name)}
                    <strong>${escapeHtml(p.name || p.display_name || "Player")}</strong>
                  </div>
                </td>
                <td>${escapeHtml(p.phone || "—")}</td>
                <td>${shortDate(p.joined_at || p.created_at)}</td>
                <td>${badge(p.status || "active", tone(p.status || "active"))}</td>
                <td>${p.competitions || 0} events · ${p.wins || 0} wins</td>
                <td>
                  <button class="btn btn-sm btn-secondary"
                    data-action="manage-player" data-id="${p.id}">
                    Manage
                  </button>
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    </div>

    <p class="field-hint">
      Account restrictions must have a documented reason.
      Provide players with an appropriate review or appeal route.
    </p>
  `;
}

function gamesPage() {
  return `
    ${pageHeader(
      "Game library",
      "Add games and configure competition rules.",
      button("Add game", { action: "add-game", iconName: "plus" })
    )}

    <div class="game-admin-grid">
      ${state.store.games.map(g => `
        <article class="game-admin-card">
          <div class="game-admin-cover"
            style="background-image:linear-gradient(180deg,transparent,#151827),url('${escapeHtml(
              g.image_url || "./assets/images/game-image-placeholder.svg"
            )}')">
          </div>

          <div class="game-admin-body">
            <div class="row-between">
              ${badge(g.active ? "Active" : "Inactive", g.active ? "success" : "neutral")}
              <span class="muted">${escapeHtml(g.category || "Game")}</span>
            </div>

            <h3>${escapeHtml(g.name)}</h3>
            <p>${escapeHtml(g.description || "")}</p>

            <div class="game-rule-summary">
              <span>Format</span>
              <strong>${escapeHtml((g.format || "").replaceAll("_", " "))}</strong>
              <span>Winner</span>
              <strong>${escapeHtml(g.winner_method || "Not configured")}</strong>
              <span>Time limit</span>
              <strong>${g.time_limit_minutes || "—"} min</strong>
              <span>Players</span>
              <strong>${g.min_players || "—"}–${g.max_players || "—"}</strong>
            </div>

            <div class="card-foot">
              <button class="btn btn-secondary btn-sm"
                data-action="edit-game" data-id="${g.id}">
                Edit game & rules
              </button>
              <button class="btn btn-ghost btn-sm"
                data-action="toggle-game" data-id="${g.id}">
                ${g.active ? "Deactivate" : "Activate"}
              </button>
            </div>
          </div>
        </article>
      `).join("")}
    </div>
  `;
}

function tournamentsPage() {
  return `
    ${pageHeader(
      "Tournaments",
      "Create, publish, edit and control every PFC competition.",
      button("Create tournament", {
        action: "create-tournament",
        iconName: "plus"
      })
    )}

    <div class="panel">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Competition</th><th>Game</th><th>Entry / Prize</th>
              <th>Players</th><th>Start</th><th>Status</th><th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${state.store.tournaments.map(t => `
              <tr>
                <td>
                  <strong>${escapeHtml(t.title)}</strong>
                  <small class="table-sub">${escapeHtml(t.access || "public")}</small>
                </td>
                <td>${escapeHtml(gameName(t.game_id))}</td>
                <td>${money(t.entry_fee, t.currency)} / ${money(t.prize_pool, t.currency)}</td>
                <td>${t.registered || 0} / ${t.max_players || "—"}</td>
                <td>${shortDate(t.starts_at)}</td>
                <td>${badge(t.status, tone(t.status))}</td>
                <td>
                  <div class="table-actions">
                    <button class="btn btn-sm btn-primary"
                      data-action="open-tournament" data-id="${t.id}">
                      Open
                    </button>
                    <button class="btn btn-sm btn-secondary"
                      data-action="edit-tournament" data-id="${t.id}">
                      Edit
                    </button>
                    <button class="btn btn-sm btn-ghost"
                      data-action="tournament-status" data-id="${t.id}">
                      Status
                    </button>
                  </div>
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;
}


function tournamentDashboardPage(data) {
  const t = data.tournament;
  const participants = data.participants || [];
  const rankings = data.rankings || [];
  const matches = data.matches || [];

  const confirmed = participants.filter(
    p => p.status === "confirmed"
  ).length;

  const game = t.games?.name || "Game";
  const playerName = profile =>
    profile?.display_name || profile?.username || "PFC Player";

  const firstRoundNumber = matches.length
    ? Math.min(...matches.map(m => Number(m.round_number)).filter(Number.isFinite))
    : null;
  const firstRoundMatches = matches
    .filter(m => Number(m.round_number) === firstRoundNumber)
    .sort((a, b) => (a.match_number || 0) - (b.match_number || 0));
  const confirmedPlayers = participants.filter(p => p.status === "confirmed");

  const playerOptions = (selected, allowBye = false) => `
    ${allowBye ? `<option value="">Bye / no opponent</option>` : `<option value="">Select player</option>`}
    ${confirmedPlayers.map(player => {
      const id = player.user_id;
      const label = player.player_name || player.player?.display_name ||
        player.player?.username || "PFC Player";
      return `<option value="${escapeHtml(id)}"
        ${String(selected || "") === String(id) ? "selected" : ""}>
        ${escapeHtml(label)}
      </option>`;
    }).join("")}
  `;

  const pairingEditor = matches.length &&
    matches.every(match => !match.bracket_locked) ? `
    <section class="panel">
      <div class="panel-header">
        <div>
          <h3>Adjust first-round pairings</h3>
          <p>Rearrange confirmed players before publishing. Leave Player two blank for a bye.</p>
        </div>
        <button class="btn btn-primary" data-action="save-pairings"
          data-id="${escapeHtml(t.id)}">
          Save pairings
        </button>
      </div>
      <div class="panel-body">
        ${firstRoundMatches.map(match => `
          <div class="detail-grid pairing-edit-row"
            data-pairing-row="${escapeHtml(match.id)}">
            <div>
              <small>Match ${match.match_number ?? "—"} · Player one</small>
              <select class="form-control" data-player-one>
                ${playerOptions(match.player_one)}
              </select>
            </div>
            <div>
              <small>Player two</small>
              <select class="form-control" data-player-two>
                ${playerOptions(match.player_two, true)}
              </select>
            </div>
          </div>
        `).join("")}
      </div>
    </section>
  ` : "";

  return `
    ${pageHeader(
      escapeHtml(t.title),
      `${escapeHtml(game)} · Tournament dashboard`,
      button("Back to tournaments", {
        action: "back-tournaments",
        iconName: "arrow-left"
      })
    )}

    <div class="stat-grid">
      ${statCard(
        "Confirmed participants",
        confirmed,
        `${participants.length} total registrations`,
        "users"
      )}
      ${statCard(
        "Prize pool",
        money(t.prize_pool, t.currency),
        "Tournament prize",
        "trophy"
      )}
      ${statCard(
        "Entry fee",
        money(t.entry_fee, t.currency),
        "Per participant",
        "wallet"
      )}
      ${statCard(
        "Capacity",
        `${confirmed} / ${t.max_players || "—"}`,
        "Confirmed participants",
        "users"
      )}
    </div>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h3>Tournament information</h3>
          <p>${escapeHtml(t.description || "No tournament description provided.")}</p>
        </div>
        ${badge(t.status, tone(t.status))}
      </div>
      <div class="panel-body">
        <div class="detail-grid">
          <div>
            <small>Game</small>
            <strong>${escapeHtml(game)}</strong>
          </div>
          <div>
            <small>Start date</small>
            <strong>${t.starts_at ? dateTime(t.starts_at) : "Not scheduled"}</strong>
          </div>
          <div>
            <small>Minimum players</small>
            <strong>${t.min_players || "—"}</strong>
          </div>
          <div>
            <small>Access</small>
            <strong>${escapeHtml(t.access || "public")}</strong>
          </div>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h3>Tournament rankings</h3>
          <p>Based on verified scores only.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Rank</th>
              <th>Player</th>
              <th>Verified scores</th>
              <th>Points</th>
            </tr>
          </thead>
          <tbody>
            ${rankings.length ? rankings.map(player => `
              <tr>
                <td><strong>#${player.rank}</strong></td>
                <td>${escapeHtml(player.player_name)}</td>
                <td>${player.verified_scores}</td>
                <td><strong>${player.points}</strong></td>
              </tr>
            `).join("") : `
              <tr><td colspan="4">Rankings will appear after results are verified.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h3>Participants</h3>
          <p>Players registered for this tournament.</p>
        </div>
        ${badge(`${participants.length} registrations`, "neutral")}
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Player</th>
              <th>Registration date</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${participants.length ? participants.map(player => `
              <tr>
                <td>
                  <strong>${escapeHtml(player.player_name)}</strong>
                  <small class="table-sub">${escapeHtml(player.player?.username || "")}</small>
                </td>
                <td>${player.created_at ? dateTime(player.created_at) : "—"}</td>
                <td>${badge(player.status || "pending", tone(player.status || "pending"))}</td>
              </tr>
            `).join("") : `
              <tr><td colspan="3">No participants have registered yet.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </section>

    ${pairingEditor}

    <section class="panel">
      <div class="panel-header">
        <div>
          <h3>Match result review</h3>
          <p>Review player submissions and disputes before results affect the bracket.</p>
        </div>
      </div>
      <div class="panel-body">
        ${(data.reports || []).filter(report =>
          ["awaiting_operator", "disputed"].includes(report.status)
        ).map(report => {
          const match = matches.find(item => item.id === report.match_id);
          const playerNameById = id => {
            const profile = id === match?.player_one
              ? match?.player_one_profile
              : match?.player_two_profile;
            return profile?.display_name || profile?.username || "PFC Player";
          };
          return `
            <article class="activity-row">
              <div>
                <strong>${escapeHtml(playerNameById(match?.player_one))} vs ${escapeHtml(playerNameById(match?.player_two))}</strong>
                <small>Round ${match?.round_number ?? "—"} · ${escapeHtml(report.status.replaceAll("_", " "))}</small>
                <p>Reported winner: ${escapeHtml(playerNameById(report.winner_id))}</p>
                <p>Scores: ${escapeHtml(report.player_one_score)} – ${escapeHtml(report.player_two_score)}</p>
                <p>Opponent response: ${escapeHtml(report.opponent_response || "No response")}</p>
                ${report.opponent_note ? `<p>Opponent note: ${escapeHtml(report.opponent_note)}</p>` : ""}
                ${report.evidence_path ? `<p>Evidence: ${escapeHtml(report.evidence_path)}</p>` : ""}
                ${report.opponent_evidence_path ? `<p>Opponent evidence: ${escapeHtml(report.opponent_evidence_path)}</p>` : ""}
                <label class="field">
                  <span>Operator review note</span>
                  <input data-review-note="${report.id}" maxlength="500" placeholder="Optional decision note">
                </label>
              </div>
              <div class="button-row">
                <button class="btn btn-primary btn-sm" data-action="verify-match-result" data-id="${report.id}">Verify</button>
                <button class="btn btn-danger btn-sm" data-action="reject-match-result" data-id="${report.id}">Reject</button>
              </div>
            </article>
          `;
        }).join("") || `<p class="muted">No match results are awaiting review.</p>`}
      </div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h3>Matches and results</h3>
          <p>Review generated fixtures before they are published.</p>
        </div>
        ${matches.length
          ? (matches.some(match => !match.bracket_locked) ? `
            <button class="btn btn-primary" data-action="publish-bracket"
              data-id="${escapeHtml(t.id)}">
              Publish bracket
            </button>
          ` : "")
          : `
            <button class="btn btn-primary" data-action="generate-fixtures"
              data-id="${escapeHtml(t.id)}">
              Generate fixtures
            </button>
          `
        }
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Match #</th>
              <th>Round</th>
              <th>Player one</th>
              <th>Player two</th>
              <th>Winner</th>
              <th>Deadline</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${matches.length ? matches.map(match => `
              <tr>
                <td>${match.match_number ?? "—"}</td>
                <td>${match.round_number || "—"}</td>
                <td>${escapeHtml(playerName(match.player_one_profile))}</td>
                <td>${escapeHtml(playerName(match.player_two_profile))}</td>
                <td>${match.winner_profile ? escapeHtml(playerName(match.winner_profile)) : "Pending"}</td>
                <td>${match.deadline_at ? dateTime(match.deadline_at) : "Not set"}</td>
                <td>${badge(match.status || "scheduled", tone(match.status || "scheduled"))}</td>
              </tr>
            `).join("") : `
              <tr><td colspan="7">No matches have been scheduled yet.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function walletRequestsPage(requests) {
  const pending = requests.filter(r => r.status === "pending");

  return `
    ${pageHeader("Wallet requests", "Review player deposits and withdrawals.")}
    <div class="stat-grid">
      ${statCard("Pending requests", pending.length, "Awaiting operator review", "wallet")}
    </div>

    <div class="notice notice-warning">
      Confirm deposits against actual received funds. Confirm withdrawals
      against completed payouts before approving them.
    </div>

    <div class="panel">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Player</th>
              <th>Type</th>
              <th>Method / Reference</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${requests.length ? requests.map(r => `
              <tr>
                <td>${dateTime(r.created_at)}</td>
                <td>
                  <strong>${escapeHtml(r.player_name)}</strong>
                  <small>${escapeHtml(r.player_phone || "")}</small>
                </td>
                <td>${r.request_type === "deposit" ? "Deposit" : "Withdrawal"}</td>
                <td>
                  ${escapeHtml(r.payment_method || r.payout_method || "—")}
                  <small>${escapeHtml(r.payment_reference || r.payout_account || "—")}</small>
                </td>
                <td><strong>${money(r.amount, r.currency)}</strong></td>
                <td>${badge(r.status, tone(r.status))}</td>
                <td>
                  ${r.status === "pending"
                    ? `<button class="btn btn-sm btn-primary" data-action="review-wallet-request" data-id="${r.id}">Review</button>`
                    : escapeHtml(r.review_note || "Reviewed")}
                </td>
              </tr>
            `).join("") : '<tr><td colspan="7">No wallet requests yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function supportPage(tickets) {
  return `
    ${pageHeader(
      "Support inbox",
      "Read player messages and track issues reported from the player portal."
    )}

    <div class="support-admin-list">
      ${tickets.map(t => `
        <article class="panel ticket-card">
          <div class="panel-head">
            <div>
              <h3>${escapeHtml(t.subject)}</h3>
              <p>
                ${escapeHtml(t.player_name || t.profiles?.display_name || "Player")}
                · ${escapeHtml(t.phone || t.profiles?.phone || "")}
                · ${dateTime(t.created_at)}
              </p>
            </div>
            ${badge(t.status, tone(t.status))}
          </div>

          <p>${escapeHtml(t.message)}</p>

          <div class="card-foot">
            <span class="muted">Ticket ${escapeHtml(t.id)}</span>
            <button class="btn btn-sm btn-secondary"
              data-action="ticket-status" data-id="${t.id}">
              ${t.status === "open" ? "Mark resolved" : "Reopen ticket"}
            </button>
          </div>
        </article>
      `).join("") || emptyState("No support tickets", "Player messages will appear here.")}
    </div>
  `;
}

function activityPage(activity) {
  return `
    ${pageHeader(
      "Platform activity",
      "A chronological view of recorded actions and system events."
    )}

    <div class="panel">
      <div class="activity-feed">
        ${activity.map(a => `
          <div class="activity-row">
            <span class="activity-dot"></span>
            <div class="activity-copy">
              <strong>${escapeHtml(a.message || a.action || a.event_type || "Platform event")}</strong>
              <small>${dateTime(a.created_at)} · ${escapeHtml(a.type || a.actor_role || "system")}</small>
            </div>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function settingsPage() {
  return `
    ${pageHeader(
      "Platform settings",
      "Manage global platform controls and review the current build environment."
    )}

    <div class="settings-grid">
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>Platform controls</h2>
            <p>These controls affect the whole player experience.</p>
          </div>
        </div>

        <label class="setting-row">
          <span>
            <strong>New player registration</strong>
            <small>Allow new accounts to be created.</small>
          </span>
          <input type="checkbox" id="registration-toggle"
            ${state.store.settings.registration_enabled ? "checked" : ""}>
        </label>

        <label class="setting-row">
          <span>
            <strong>Maintenance mode</strong>
            <small>Show a maintenance notice to players.</small>
          </span>
          <input type="checkbox" id="maintenance-toggle"
            ${state.store.settings.maintenance_mode ? "checked" : ""}>
        </label>

        <button class="btn btn-primary" data-action="save-settings">
          Save platform settings
        </button>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>Demo environment</h2>
            <p>Current build review tools.</p>
          </div>
          ${badge("Local demo", "warning")}
        </div>

        <p class="muted">
          The sample data is stored in this browser only.
          It is not a live PFC database.
        </p>

        <button class="btn btn-danger" data-action="reset-demo">
          Reset demo data
        </button>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>Operator permissions</h2>
            <p>Production role boundaries.</p>
          </div>
        </div>

        <div class="permission-row">
          <strong>Owner</strong>
          <span>Full platform control and high-impact approvals.</span>
        </div>
        <div class="permission-row">
          <strong>Operator</strong>
          <span>Games, competitions, players and payment review.</span>
        </div>
        <div class="permission-row">
          <strong>Moderator</strong>
          <span>Support inbox and ticket management.</span>
        </div>
      </section>
    </div>
  `;
}

export function bindOperator(root, toast, refresh) {
  root.querySelector("#player-search")?.addEventListener("input", e => {
    const q = e.target.value.toLowerCase();

    root.querySelectorAll("#players-table tbody tr").forEach(tr => {
      tr.hidden = !tr.dataset.search.includes(q);
    });
  });

  root.addEventListener("click", async e => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
e.preventDefault();
    const id = btn.dataset.id;
    const action = btn.dataset.action;

    if (
      !canAccessAction(action) &&
      !["open-tournament", "back-tournaments"].includes(action)
    ) {
      toast("You do not have permission to perform this action.", "danger");
      return;
    }

    try {
      if (action === "open-tournament") {
        state.selectedTournamentId = id;
        refresh();
        return;
      }

      if (action === "back-tournaments") {
        state.selectedTournamentId = null;
        refresh();
        return;
      }

      if (action === "view-one-v-one-evidence") {
        const url = await getOneVOneEvidenceUrl(btn.dataset.path);
        window.open(url, "_blank", "noopener,noreferrer");
        return;
      }

      if (action === "verify-one-v-one-dispute") {
        const winnerId = root.querySelector(
          `[data-one-v-one-winner="${id}"]`
        )?.value;
        const note = root.querySelector(
          `[data-one-v-one-note="${id}"]`
        )?.value || "";

        if (!winnerId) throw new Error("Choose the verified winner.");
        if (!confirm("Verify this disputed match and settle its escrow?")) return;

        await reviewOneVOneDispute(id, winnerId, note);
        toast("1v1 result verified and settlement completed.", "success");
        refresh();
        return;
      }

      if (action === "generate-fixtures") {
        if (!confirm(
          "Generate an editable knockout bracket using confirmed tournament participants?"
        )) {
          return;
        }

        const count = await generateTournamentFixtures(id);

        toast(
          `Generated ${count} fixture records. Review the bracket before publishing.`,
          "success"
        );

        refresh();
        return;
      }

      if (action === "publish-bracket") {
        if (!confirm("Publish and lock this bracket? Pairings will no longer be editable through the normal workflow.")) return;

        const count = await publishTournamentBracket(id);
        toast(`Bracket published. ${count} match records locked.`, "success");
        refresh();
        return;
      }

      if (action === "verify-match-result" || action === "reject-match-result") {
        const decision = action === "verify-match-result" ? "verify" : "reject";
        const message = decision === "verify"
          ? "Verify this result? The winner will advance to the next bracket match."
          : "Reject this result? Players can submit a new report.";
        if (!confirm(message)) return;

        const note = root.querySelector(`[data-review-note="${id}"]`)?.value || "";
        await reviewMatchResult(id, decision, note);
        toast(
          decision === "verify"
            ? "Result verified. Winner advanced where applicable."
            : "Result rejected. Players may submit a new report.",
          "success"
        );
        refresh();
        return;
      }

      if (action === "save-pairings") {
        const rows = [...root.querySelectorAll("[data-pairing-row]")];
        const pairings = rows.map(row => ({
          match_id: row.dataset.pairingRow,
          player_one: row.querySelector("[data-player-one]").value || null,
          player_two: row.querySelector("[data-player-two]").value || null
        }));

        if (!confirm("Save these first-round pairings? Every confirmed player must appear exactly once.")) return;

        const count = await updateTournamentPairings(id, pairings);
        toast(`${count} first-round pairings saved successfully.`, "success");
        refresh();
        return;
      }

      if (action === "add-game" || action === "edit-game") {
        showGameModal(
          root,
          action === "edit-game"
            ? state.store.games.find(g => g.id === id)
            : null,
          refresh
        );
      }

      if (action === "create-tournament" || action === "edit-tournament") {
        showTournamentModal(
          root,
          action === "edit-tournament"
            ? state.store.tournaments.find(t => t.id === id)
            : null,
          refresh
        );
      }

      if (action === "manage-player") {
        showPlayerModal(root, state.store.players.find(p => p.id === id), refresh);
      }

      if (action === "review-wallet-request") {
        await showWalletRequestModal(root, id, refresh, toast);
      }

      if (action === "ticket-status") {
        const ticket = state.store.support.find(x => x.id === id);

        if (!ticket) {
          throw new Error("Support ticket was not found.");
        }

        await updateTicket(
          id,
          ticket.status === "open" ? "resolved" : "open"
        );

        toast("Support ticket updated.", "success");
        refresh();
      }

      if (action === "toggle-game") {
        const game = state.store.games.find(x => x.id === id);

        if (!game) throw new Error("Game was not found.");

        await saveGame({ ...game, active: !game.active });
        toast("Game status updated.", "success");
        refresh();
      }

      if (action === "tournament-status") {
        showTournamentStatusModal(
          root,
          state.store.tournaments.find(t => t.id === id),
          refresh
        );
      }

      if (action === "save-settings") {
        saveSettings(root, toast);
      }

      if (action === "reset-demo") {
        if (confirm("Reset all local demo data?")) {
          localStorage.removeItem("pfc-demo-store-v1");
          location.reload();
        }
      }

      if (action === "export-players") {
        exportPlayers();
      }
    } catch (err) {
      toast(err.message || "Action failed.", "danger");
    }
  });
}

function showGameModal(root, g, refresh) {
  root.insertAdjacentHTML("beforeend", modal(
    g ? "Edit game and rules" : "Add a game",
    `
      ${field("Game name", "name", g?.name || "", "text", true, "e.g. Subway Surfers")}
      ${field("Category", "category", g?.category || "Mobile", "text", true, "Mobile, Sports, Arcade")}
      ${field("Image URL", "image_url", g?.image_url || "", "url", false, "https://...")}

      <label class="field">
        <span>Description</span>
        <textarea name="description" rows="2">${escapeHtml(g?.description || "")}</textarea>
      </label>

      ${selectField("Competition format", "format", [
        { value: "score_challenge", label: "Individual score challenge" },
        { value: "head_to_head", label: "Head-to-head" },
        { value: "bracket", label: "Knockout bracket" },
        { value: "league", label: "League / round robin" },
        { value: "team", label: "Team competition" }
      ], g?.format || "score_challenge")}

      ${field("How is the winner determined?", "winner_method", g?.winner_method || "Highest verified score", "text", true, "Describe the exact winner rule")}
      ${field("Normal match / round duration (minutes)", "duration_minutes", g?.duration_minutes || 10, "number", true)}
      ${field("Maximum time limit (minutes)", "time_limit_minutes", g?.time_limit_minutes || 10, "number", true)}
      ${field("Minimum players", "min_players", g?.min_players || 2, "number", true)}
      ${field("Maximum players", "max_players", g?.max_players || 16, "number", true)}

      <label class="field">
        <span>Game rules and player conduct</span>
        <textarea name="rules" rows="5" required>${escapeHtml(g?.rules || "")}</textarea>
      </label>

      ${field("Tie-breaker method", "tie_breaker", g?.tie_breaker || "", "text", false, "How are tied results decided?")}

      <label class="check-line">
        <input type="checkbox" name="active" ${g?.active === false ? "" : "checked"}>
        Game is available to players
      </label>

      <p class="field-hint">
        Rules are configuration, not executable code. Winner-scoring automation
        must be implemented and tested securely for each game format.
      </p>
    `,
    "Save game"
  ));

  root.querySelector("#modal-form").addEventListener("submit", async e => {
    e.preventDefault();

    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd.entries());

    payload.id = g?.id;
    payload.active = fd.get("active") === "on";

    ["duration_minutes", "time_limit_minutes", "min_players", "max_players"]
      .forEach(k => payload[k] = Number(payload[k]));

    try {
      await saveGame(payload);
      closeModal();
      toast("Game and rules saved.", "success");
      refresh();
    } catch (err) {
      toast(err.message, "danger");
    }
  }, { once: true });
}

function showTournamentModal(root, t, refresh) {
  const gameOptions = state.store.games.map(g => ({
    value: g.id,
    label: g.name
  }));

  if (!gameOptions.length) {
    toast("Add a game before creating a tournament.", "warning");
    return;
  }

  root.insertAdjacentHTML("beforeend", modal(
    t ? "Edit tournament" : "Create tournament",
    `
      ${field("Competition title", "title", t?.title || "", "text", true, "e.g. Weekend Championship")}
      ${selectField("Game", "game_id", gameOptions, t?.game_id || gameOptions[0].value)}
      ${field("Entry fee (UGX)", "entry_fee", t?.entry_fee ?? 0, "number", true)}
      ${field("Prize pool (UGX)", "prize_pool", t?.prize_pool ?? 0, "number", true)}
      ${field("Minimum participants", "min_players", t?.min_players || 2, "number", true)}
      ${field("Maximum participants", "max_players", t?.max_players || 16, "number", true)}
      ${field("Start date and time", "starts_at", t?.starts_at ? new Date(t.starts_at).toISOString().slice(0, 16) : "", "datetime-local", true)}

      ${selectField("Who can enter?", "access", [
        { value: "public", label: "Anyone (public)" },
        { value: "invite_only", label: "Restricted / invite only" }
      ], t?.access || "public")}

      ${selectField("Initial status", "status", [
        { value: "draft", label: "Draft (not visible)" },
        { value: "open", label: "Open for registration" },
        { value: "paused", label: "Paused" }
      ], t?.status || "draft")}

      <label class="field">
        <span>Description</span>
        <textarea name="description" rows="3">${escapeHtml(t?.description || "")}</textarea>
      </label>

      <p class="field-hint">
        The game rules are inherited from the selected game.
        Review the game rule configuration before publishing.
      </p>
    `,
    "Save tournament"
  ));

  root.querySelector("#modal-form").addEventListener("submit", async e => {
    e.preventDefault();

    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd.entries());

    payload.id = t?.id;
    payload.entry_fee = Number(payload.entry_fee);
    payload.prize_pool = Number(payload.prize_pool);
    payload.min_players = Number(payload.min_players);
    payload.max_players = Number(payload.max_players);
    payload.registered = t?.registered || 0;
    payload.currency = "UGX";

    const startDate = new Date(payload.starts_at);

    if (Number.isNaN(startDate.getTime())) {
      toast("Enter a valid competition start date.", "warning");
      return;
    }

    payload.starts_at = startDate.toISOString();

    try {
      await saveTournament(payload);
      closeModal();
      toast("Tournament saved.", "success");
      refresh();
    } catch (err) {
      toast(err.message, "danger");
    }
  }, { once: true });
}

function showPlayerModal(root, p, refresh) {
  if (!p) return;

  root.insertAdjacentHTML("beforeend", modal(
    "Manage player",
    `
      <div class="person-cell">
        ${avatar(p.name)}
        <div>
          <strong>${escapeHtml(p.name)}</strong>
          <small>${escapeHtml(p.phone)}</small>
        </div>
      </div>

      <p class="muted">Current status: ${escapeHtml(p.status)}</p>

      ${selectField("New account status", "status", [
        { value: "active", label: "Active" },
        { value: "restricted", label: "Restricted" },
        { value: "suspended", label: "Suspended" },
        { value: "banned", label: "Banned" }
      ], p.status)}

      <label class="field">
        <span>Reason (required)</span>
        <textarea name="reason" rows="3" required
          placeholder="Record the specific rule or policy concern."></textarea>
      </label>

      <div class="notice notice-warning">
        High-impact restrictions should follow PFC's moderation policy.
        Notify the player and provide an appeal/review path.
      </div>
    `,
    "Apply account status"
  ));

  root.querySelector("#modal-form").addEventListener("submit", async e => {
    e.preventDefault();

    const fd = new FormData(e.target);

    try {
      await setPlayerStatus(p.id, fd.get("status"), fd.get("reason"));
      closeModal();
      toast("Player account status updated and action recorded.", "success");
      refresh();
    } catch (err) {
      toast(err.message, "danger");
    }
  }, { once: true });
}

async function showWalletRequestModal(root, id, refresh, toast) {
  const requests = await listOperatorWalletRequests();
  const r = requests.find(item => item.id === id);

  if (!r || r.status !== "pending") {
    throw new Error("Pending wallet request not found.");
  }

  const deposit = r.request_type === "deposit";

  root.insertAdjacentHTML("beforeend", modal(
    deposit ? "Verify wallet deposit" : "Review wallet withdrawal",
    `
      <div class="detail-grid">
        <div><small>Player</small><strong>${escapeHtml(r.player_name)}</strong></div>
        <div><small>Phone</small><strong>${escapeHtml(r.player_phone || "—")}</strong></div>
        <div><small>Amount</small><strong>${money(r.amount, r.currency)}</strong></div>
        <div><small>Method</small><strong>${escapeHtml(r.payment_method || r.payout_method || "—")}</strong></div>
        <div><small>Reference / account</small><strong>${escapeHtml(r.payment_reference || r.payout_account || "—")}</strong></div>
      </div>

      <div class="notice notice-warning">
        ${deposit
          ? "Only approve after confirming that the money was received. Approval credits the player's wallet."
          : "Only approve after confirming that the payout was sent. Approval deducts reserved funds. Rejection releases the reservation."}
      </div>

      <label class="field">
        <span>Decision</span>
        <select name="decision" required>
          <option value="">Choose decision</option>
          <option value="approved">Approve</option>
          <option value="rejected">Reject</option>
        </select>
      </label>

      <label class="field">
        <span>Review note (required)</span>
        <textarea name="note" rows="3" minlength="5" required
          placeholder="Explain how you verified this request."></textarea>
      </label>
    `,
    "Save wallet review"
  ));

  const form = root.querySelector("#modal-form");

  if (!form) {
    throw new Error("Wallet review form could not be loaded.");
  }

  form.addEventListener("submit", async e => {
    e.preventDefault();

    if (form.dataset.saving === "true") return;

    const fd = new FormData(form);
    const decision = String(fd.get("decision") || "");
    const note = String(fd.get("note") || "").trim();
    const submitButton = form.querySelector('button[type="submit"]');

    if (!["approved", "rejected"].includes(decision)) {
      toast("Please choose Approve or Reject.", "warning");
      return;
    }

    if (note.length < 5) {
      toast("Please enter a review note of at least 5 characters.", "warning");
      return;
    }

    form.dataset.saving = "true";

    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Saving...";
    }

    try {
      const saved = await reviewWalletRequest(r.id, decision, note);

      if (!saved || saved.status !== decision) {
        throw new Error(
          "The server did not confirm the expected review status. Please refresh and check the request before trying again."
        );
      }

      closeModal();
      toast(
        `Wallet request successfully ${decision}.`,
        "success"
      );

      await refresh();

    } catch (err) {
      console.error("PFC wallet review failed:", err);

      toast(
        err.message || "Wallet review failed. Please try again.",
        "danger"
      );

      form.dataset.saving = "false";

      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "Save wallet review";
      }
    }
  });
}

function showTournamentStatusModal(root, t, refresh) {
  if (!t) return;

  root.insertAdjacentHTML("beforeend", modal(
    "Change competition status",
    `
      ${selectField("Status", "status", [
        { value: "draft", label: "Draft" },
        { value: "open", label: "Open" },
        { value: "paused", label: "Paused" },
        { value: "live", label: "Live" },
        { value: "completed", label: "Completed" },
        { value: "cancelled", label: "Cancelled" }
      ], t.status)}

      <p class="field-hint">
        Pausing or cancelling an event should trigger the applicable
        player communication and refund workflow.
      </p>
    `,
    "Update status"
  ));

  root.querySelector("#modal-form").addEventListener("submit", async e => {
    e.preventDefault();

    const fd = new FormData(e.target);

    try {
      await updateTournamentStatus(t.id, fd.get("status"));
      closeModal();
      toast("Competition status updated.", "success");
      refresh();
    } catch (err) {
      toast(err.message, "danger");
    }
  }, { once: true });
}

function saveSettings(root, toast) {
  state.store.settings.registration_enabled =
    root.querySelector("#registration-toggle").checked;

  state.store.settings.maintenance_mode =
    root.querySelector("#maintenance-toggle").checked;

  persist();
  toast("Demo settings saved.", "success");
}

function exportPlayers() {
  const rows = [
    ["Name", "Phone", "Status", "Competitions", "Wins"],
    ...state.store.players.map(p => [
      p.name, p.phone, p.status, p.competitions || 0, p.wins || 0
    ])
  ];

  const csv = rows.map(r =>
    r.map(v => `"${String(v ?? "").replaceAll('"', '""')}"`).join(",")
  ).join("\n");

  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([csv], { type: "text/csv" })
  );
  a.download = "pfc-players.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

function closeModal() {
  document.querySelector("#modal-backdrop")?.remove();
}
