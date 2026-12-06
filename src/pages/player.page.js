
import { state, persist } from "../app/state.js";
import { pageHeader, statCard, badge, button, avatar, emptyState, field, modal, selectField } from "../components/ui.js";
import { money, shortDate, escapeHtml } from "../lib/format.js";
import {
  listTournaments,
  listMyTournamentRegistrations,
  getTournamentDashboard,
  submitMatchResult,
  respondToMatchResult
} from "../services/tournaments.service.js";
import { listGames } from "../services/games.service.js";
import { listPlayers } from "../services/players.service.js";
import {
  listOneVOneMatches,
  createOneVOneChallenge,
  acceptOneVOneChallenge,
  declineOneVOneChallenge,
  cancelOneVOneChallenge,
  listOneVOneReports,
  submitOneVOneResult,
  respondOneVOneResult,
  uploadOneVOneEvidence,
  forfeitOneVOneMatch
} from "../services/one-v-one.service.js";
import { createTicket, listSupport } from "../services/support.service.js";
import {
  loadPlayerWallet,
  getWallet,
  joinTournamentWithWallet,
  createWalletDeposit,
  requestWalletWithdrawal
} from "../services/wallets.service.js";

const gameById = id => state.store.games.find(g => g.id === id);
const statusTone = s => ({ open:"success", live:"info", completed:"neutral", draft:"warning", full:"warning", pending:"warning", verified:"success", rejected:"danger" }[s] || "neutral");

export async function playerPage(page) {
  if (page === "wallet") return walletPage();

  const tournaments = await listTournaments();
  const games = await listGames();
  await listSupport();

  if (page === "home" || page === "competitions") {
    const registrations = await listMyTournamentRegistrations();

    if (state.selectedPlayerTournamentId) {
      const dashboard = await getTournamentDashboard(
        state.selectedPlayerTournamentId
      );
      return playerTournamentDashboardPage(dashboard);
    }

    return competitionsPage(tournaments, page === "home", registrations);
  }

  if (page === "one-v-one") {
    const [matches, players] = await Promise.all([
      listOneVOneMatches(),
      listPlayers()
    ]);
    const reports = await listOneVOneReports(matches.map(m => m.id));
    return oneVOnePage(games, matches, players, reports);
  }

  if (page === "games") return gamesPage(games);
  if (page === "leaderboard") return leaderboardPage();
  if (page === "profile") return profilePage();
  if (page === "support") return supportPage();

  return competitionsPage(tournaments, true, []);
}

function competitionsPage(tournaments, home, registrations = []) {
  const registrationMap = new Map(
    registrations.map(r => [r.tournament_id, r])
  );

  const registeredIds = new Set(registrations.map(r => r.tournament_id));

  const visible = tournaments.filter(t =>
    t.status !== "draft" &&
    ((t.access || "public") === "public" || registeredIds.has(t.id))
  );

  const featured = visible.filter(t =>
    ["open", "live"].includes(t.status) || registeredIds.has(t.id)
  );

  return `${home ? `<section class="player-hero"><div class="hero-copy"><p class="eyebrow">WELCOME TO YOUR ARENA</p><h1>YOUR GAME.<br><span>YOUR MOMENT.</span></h1><p>Discover competitions, challenge other players and make your mark in the PFC community.</p><div class="hero-actions">${button("Explore competitions",{action:"go-competitions"})}<a class="btn btn-ghost" href="#/player/games">Explore games</a></div></div><div class="hero-art"><div class="hero-orbit orbit-one"></div><div class="hero-orbit orbit-two"></div><div class="hero-plate"><span>PLAY</span><strong>PFC</strong><span>COMPETE · BELONG</span></div></div></section>` : pageHeader("Competitions","Find your next challenge and review the rules before entering.")}
  <section class="content-section"><div class="section-heading"><div><p class="eyebrow">THE ARENA</p><h2>${home ? "Featured competitions" : "Open competitions"}</h2></div><a href="#/player/competitions" class="text-link">View all →</a></div>
  <div class="competition-grid">${featured.length ? featured.map(t => tournamentCard(t, registrationMap.get(t.id))).join("") : emptyState("No open competitions","Check back soon for the next PFC challenge.")}</div></section>
  ${home ? `<section class="content-section"><div class="section-heading"><div><p class="eyebrow">YOUR COMMUNITY</p><h2>More than a game</h2></div></div><div class="feature-grid"><article class="feature-card"><span class="feature-symbol">⚡</span><h3>Compete</h3><p>Take on challenges and test your abilities.</p></article><article class="feature-card"><span class="feature-symbol">✦</span><h3>Belong</h3><p>Build your player identity and connect with the PFC community.</p></article><article class="feature-card"><span class="feature-symbol">🏆</span><h3>Get recognized</h3><p>Track achievements and celebrate verified results.</p></article></div></section>` : ""}`;
}

function tournamentCard(t, registration) {
  const game = t.games || gameById(t.game_id) || {};
  const pct = Math.min(100, Math.round(
    (t.registered || 0) / Math.max(1, t.max_players || 1) * 100
  ));

  let action = "join-tournament";
  let label = "View & Join";
  let disabled = t.status !== "open";

  if (registration?.status === "confirmed") {
    action = "enter-tournament";
    label = t.status === "completed" ? "View Results" : "Enter Tournament";
    disabled = false;
  } else if (registration?.status === "pending") {
    label = "Registration Pending";
    disabled = true;
  } else if (registration?.status === "waitlisted") {
    label = "Waitlisted";
    disabled = true;
  } else if (registration?.status === "cancelled") {
    label = "Registration Cancelled";
    disabled = true;
  } else if (registration?.status === "disqualified") {
    label = "Disqualified";
    disabled = true;
  } else if (t.status !== "open") {
    label = "Unavailable";
  }

  return `<article class="competition-card"><div class="competition-art" style="background-image:linear-gradient(180deg,transparent,#10121c),url('${escapeHtml(game.image_url || "./assets/images/game-image-placeholder.svg")}')"><span class="game-tag">${escapeHtml(game.name || "PFC Game")}</span>${badge(t.status, statusTone(t.status))}</div><div class="competition-body"><h3>${escapeHtml(t.title)}</h3><p>${escapeHtml(t.description || "Join the PFC competition.")}</p><div class="competition-numbers"><div><small>Entry</small><strong>${money(t.entry_fee,t.currency)}</strong></div><div><small>Prize</small><strong class="gold-text">${money(t.prize_pool,t.currency)}</strong></div></div><div class="capacity-line"><span>${t.registered || 0} / ${t.max_players || "—"} players</span><span>${pct}%</span></div><div class="progress"><span style="width:${pct}%"></span></div><div class="card-foot"><small>${shortDate(t.starts_at)}</small><button class="btn btn-primary btn-sm" data-action="${action}" data-id="${t.id}" ${disabled ? "disabled" : ""}>${label}</button></div></div></article>`;
}

function playerTournamentDashboardPage(data) {
  const t = data.tournament;
  const participants = data.participants || [];
  const rankings = data.rankings || [];
  const matches = data.matches || [];
  const reports = data.reports || [];
  const currentUserId = state.session?.id;
  const game = t.games?.name || "Game";
  const myRegistration = participants.find(
    p => p.user_id === state.session?.id
  );

  const playerName = profile =>
    profile?.display_name || profile?.username || "PFC Player";

  const confirmed = participants.filter(
    p => p.status === "confirmed"
  ).length;

  return `
    ${pageHeader(
      escapeHtml(t.title),
      `${escapeHtml(game)} · Your tournament`,
      button("Back to competitions", {
        action: "back-player-tournaments",
        iconName: "arrow-left"
      })
    )}

    <section class="panel">
      <div class="panel-header">
        <div>
          <h3>Your registration</h3>
          <p>${myRegistration?.status === "confirmed"
            ? "Your tournament entry is confirmed. You do not need to pay again."
            : "Your current registration status."}</p>
        </div>
        ${badge(myRegistration?.status || "Not registered",
          statusTone(myRegistration?.status || "pending"))}
      </div>
    </section>

    <div class="stat-grid">
      ${statCard("Participants", confirmed, "Confirmed entries", "users")}
      ${statCard("Prize pool", money(t.prize_pool, t.currency), "Tournament prize", "trophy")}
      ${statCard("Entry fee", money(t.entry_fee, t.currency), "Per participant", "wallet")}
      ${statCard("Capacity", `${confirmed} / ${t.max_players || "—"}`, "Confirmed participants", "users")}
    </div>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h3>Tournament information</h3>
          <p>${escapeHtml(t.description || "No tournament description provided.")}</p>
        </div>
        ${badge(t.status, statusTone(t.status))}
      </div>
      <div class="panel-body">
        <div class="detail-grid">
          <div><small>Game</small><strong>${escapeHtml(game)}</strong></div>
          <div><small>Start date</small><strong>${t.starts_at ? shortDate(t.starts_at) : "Not scheduled"}</strong></div>
          <div><small>Minimum players</small><strong>${t.min_players || "—"}</strong></div>
          <div><small>Access</small><strong>${escapeHtml(t.access || "public")}</strong></div>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div><h3>Tournament rankings</h3><p>Based on verified scores only.</p></div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Rank</th><th>Player</th><th>Verified scores</th><th>Points</th></tr></thead>
          <tbody>
            ${rankings.length ? rankings.map(player => `
              <tr><td><strong>#${player.rank}</strong></td><td>${escapeHtml(player.player_name)}</td><td>${player.verified_scores}</td><td><strong>${player.points}</strong></td></tr>
            `).join("") : `<tr><td colspan="4">Rankings will appear after results are verified.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header"><div><h3>Participants</h3><p>Registered tournament players.</p></div>${badge(`${participants.length} registrations`, "neutral")}</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Player</th><th>Registration date</th><th>Status</th></tr></thead>
          <tbody>
            ${participants.length ? participants.map(p => `
              <tr><td>${escapeHtml(p.player_name || "PFC Player")}</td><td>${p.created_at ? shortDate(p.created_at) : "—"}</td><td>${badge(p.status, statusTone(p.status))}</td></tr>
            `).join("") : `<tr><td colspan="3">No participants yet.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header"><div><h3>Matches and results</h3><p>Tournament fixtures and published outcomes.</p></div></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Round</th><th>Players</th><th>Schedule</th><th>Status</th><th>Winner</th></tr></thead>
          <tbody>
            ${matches.length ? matches.map(m => `
              <tr>
                <td>${m.round_number ?? "—"}</td>
                <td>${escapeHtml(playerName(m.player_one_profile))} vs ${escapeHtml(playerName(m.player_two_profile))}</td>
                <td>${m.scheduled_at ? shortDate(m.scheduled_at) : "—"}</td>
                <td>${badge(m.status || "pending", statusTone(m.status || "pending"))}</td>
                <td>${escapeHtml(m.winner_id ? playerName(m.winner_profile) : "—")}</td>
              </tr>
            `).join("") : `<tr><td colspan="5">No matches have been published yet.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div><h3>Match Centre</h3><p>Submit your result, respond to your opponent, and track operator review.</p></div>
      </div>
      <div class="panel-body stack-form">
        ${matches.filter(m =>
          [m.player_one, m.player_two].includes(currentUserId) &&
          m.bracket_locked === true &&
          ["scheduled", "in_progress"].includes(m.status) &&
          !m.winner_id
        ).map(m => {
          const activeReport = reports.find(r =>
            r.match_id === m.id &&
            ["awaiting_opponent", "awaiting_operator", "disputed"].includes(r.status)
          );
          const myReport = activeReport?.submitted_by === currentUserId;
          const opponentReport = activeReport && !myReport;
          return `
            <article class="activity-row">
              <div>
                <strong>Round ${m.round_number ?? "—"} · ${escapeHtml(playerName(m.player_one_profile))} vs ${escapeHtml(playerName(m.player_two_profile))}</strong>
                <small>${m.deadline_at ? `Deadline: ${shortDate(m.deadline_at)}` : "No match deadline set"}</small>
                ${activeReport ? `<p>${escapeHtml(activeReport.status.replaceAll("_", " "))}</p>` : ""}
              </div>
              ${!activeReport ? `
                <form class="stack-form match-result-form" data-match-result-form="${m.id}">
                  <label class="field"><span>Player 1 score</span><input name="player_one_score" type="number" min="0" step="0.001" required></label>
                  <label class="field"><span>Player 2 score</span><input name="player_two_score" type="number" min="0" step="0.001" required></label>
                  <label class="field"><span>Winner</span><select name="winner_id" required>
                    <option value="">Select winner</option>
                    <option value="${m.player_one}">${escapeHtml(playerName(m.player_one_profile))}</option>
                    <option value="${m.player_two}">${escapeHtml(playerName(m.player_two_profile))}</option>
                  </select></label>
                  <label class="field"><span>Evidence file path (optional)</span><input name="evidence_path" maxlength="500" placeholder="Storage evidence path"></label>
                  <button class="btn btn-primary btn-sm" type="submit">Submit result</button>
                </form>
              ` : opponentReport && activeReport.status === "awaiting_opponent" ? `
                <div class="stack-form">
                  <p>Opponent reports: ${escapeHtml(activeReport.player_one_score)} – ${escapeHtml(activeReport.player_two_score)}. Winner: ${escapeHtml(activeReport.winner_id === m.player_one ? playerName(m.player_one_profile) : playerName(m.player_two_profile))}.</p>
                  <label class="field"><span>Response note (optional)</span><input data-response-note="${activeReport.id}" maxlength="500"></label>
                  <div class="button-row">
                    <button class="btn btn-primary btn-sm" data-action="agree-match-result" data-id="${activeReport.id}">Agree</button>
                    <button class="btn btn-danger btn-sm" data-action="dispute-match-result" data-id="${activeReport.id}">Dispute</button>
                  </div>
                </div>
              ` : `
                <span class="badge badge-neutral">${myReport ? "Awaiting opponent" : activeReport.status.replaceAll("_", " ")}</span>
              `}
            </article>
          `;
        }).join("") || `<p class="muted">Your published matches will appear here when they are ready for play.</p>`}
      </div>
      <div class="panel-body">
        <h4>Result history</h4>
        ${reports.filter(r =>
          matches.some(m => m.id === r.match_id && [m.player_one, m.player_two].includes(currentUserId))
        ).map(r => `
          <div class="activity-row">
            <div><strong>${escapeHtml(r.status.replaceAll("_", " "))}</strong><small>Submitted ${shortDate(r.submitted_at)} · ${escapeHtml(r.opponent_response || "No opponent response")}</small></div>
            ${badge(r.status, r.status === "verified" ? "success" : r.status === "disputed" ? "warning" : "neutral")}
          </div>
        `).join("") || `<p class="muted">No result reports yet.</p>`}
      </div>
    </section>
  `;
}


function oneVOnePage(games, matches, players, reports = []) {
  const me = state.session?.id;
  const activeGames = games.filter(g => g.active);
  const opponents = players.filter(p =>
    p.id !== me && p.status === "active"
  );

  const nameOf = id => {
    const p = players.find(x => x.id === id);
    return p?.display_name || p?.username || "PFC Player";
  };

  const gameOf = m => m.games?.name ||
    games.find(g => g.id === m.game_id)?.name || "Game";

  const incoming = matches.filter(m =>
    m.opponent_id === me && m.status === "pending"
  );
  const outgoing = matches.filter(m =>
    m.challenger_id === me && m.status === "pending"
  );
  const active = matches.filter(m =>
    [m.challenger_id, m.opponent_id].includes(me) &&
    !["pending", "declined", "cancelled", "expired"].includes(m.status)
  );

  const matchCard = (m, actions = "") => `
    <article class="panel" style="padding:16px;margin-bottom:12px">
      <div class="panel-head">
        <div>
          <h3>${escapeHtml(gameOf(m))}</h3>
          <p>${m.challenger_id === me ? "You challenged " + escapeHtml(nameOf(m.opponent_id)) : "Challenge from " + escapeHtml(nameOf(m.challenger_id))}</p>
        </div>
        ${badge(m.status.replaceAll("_", " "), m.status === "accepted" || m.status === "in_progress" ? "success" : "warning")}
      </div>
      <div class="detail-grid">
        <div><small>Stake per player</small><strong>${money(m.stake, m.currency || "UGX")}</strong></div>
        <div><small>Total prize pot</small><strong>${money(Number(m.stake) * 2, m.currency || "UGX")}</strong></div>
      </div>
      <small class="muted">Created ${shortDate(m.created_at)}</small>
      ${actions}
    </article>
  `;

  const reportFor = m => reports.find(r => r.match_id === m.id);

  const resultControls = m => {
    const report = reportFor(m);
    const isChallenger = m.challenger_id === me;
    const myEvidence = report && (isChallenger
      ? report.challenger_evidence_path
      : report.opponent_evidence_path);

    if (["accepted", "in_progress"].includes(m.status) && !report) {
      return `
        <form class="stack-form one-v-one-result-form" data-match-id="${m.id}" style="margin-top:16px">
          <h4>Submit match result</h4>
          <label class="field"><span>Winner</span>
            <select name="winner_id" required>
              <option value="">Select winner</option>
              <option value="${m.challenger_id}">${escapeHtml(nameOf(m.challenger_id))}</option>
              <option value="${m.opponent_id}">${escapeHtml(nameOf(m.opponent_id))}</option>
            </select>
          </label>
          <label class="field"><span>Result note (optional)</span>
            <input name="result_note" maxlength="1000" placeholder="Enter score or result details">
          </label>
          <button class="btn btn-primary" type="submit">Submit result</button>
        </form>
        <button class="btn btn-ghost" style="margin-top:12px" data-one-v-one-forfeit="${m.id}">Quit and forfeit match</button>
      `;
    }

    if (m.status === "awaiting_opponent" && report) {
      if (report.reported_by === me) {
        return `<div class="notice notice-info" style="margin-top:12px">Your result is waiting for your opponent to agree or dispute it.</div>`;
      }
      return `
        <div class="notice notice-warning" style="margin-top:12px">
          <strong>Opponent's submitted result</strong>
          <p>Winner: ${escapeHtml(nameOf(report.winner_id))}</p>
          <p>${escapeHtml(report.result_note || "No additional result details.")}</p>
          <p>Agree to settle the match, or dispute it if the result is incorrect.</p>
        </div>
        <label class="field"><span>Response note (optional)</span>
          <input data-one-v-one-note="${m.id}" maxlength="1000" placeholder="Add a note">
        </label>
        <div class="hero-actions">
          <button class="btn btn-primary" data-one-v-one-response="agreed" data-id="${m.id}">Agree to result</button>
          <button class="btn btn-ghost" data-one-v-one-response="disputed" data-id="${m.id}">Dispute result</button>
        </div>
      `;
    }

    if (m.status === "disputed" && report) {
      return `
        <div class="notice notice-warning" style="margin-top:12px">
          <strong>Result disputed</strong>
          <p>Both players must upload their screenshot evidence for operator review.</p>
          <p>Your evidence: ${myEvidence ? "Submitted" : "Not submitted"}</p>
          <p>Opponent evidence: ${(isChallenger ? report.opponent_evidence_path : report.challenger_evidence_path) ? "Submitted" : "Not submitted"}</p>
        </div>
        ${!myEvidence ? `
          <form class="stack-form one-v-one-evidence-form" data-match-id="${m.id}" style="margin-top:12px">
            <label class="field"><span>Upload your screenshot (JPG, PNG or WebP)</span>
              <input type="file" name="evidence" accept="image/jpeg,image/png,image/webp" required>
            </label>
            <button class="btn btn-primary" type="submit">Submit evidence</button>
          </form>
        ` : `<p class="muted">Your screenshot has been submitted.</p>`}
      `;
    }

    if (["completed", "forfeited"].includes(m.status)) {
      return `<div class="notice notice-success" style="margin-top:12px">Winner: <strong>${escapeHtml(nameOf(m.winner_id))}</strong>. Settlement completed.</div>`;
    }

    return "";
  };

  return `${pageHeader("1v1 Arena", "Challenge another PFC player. Both stakes are secured in escrow when the challenge is accepted.")}
    <section class="content-section">
      <div class="panel">
        <div class="panel-head"><div><h2>Create a challenge</h2><p>Choose an active game, an opponent and your stake.</p></div></div>
        <div class="panel-body">
          ${!activeGames.length ? `<div class="notice notice-warning">There are no active games available for 1v1 challenges.</div>` : ""}
          ${!opponents.length ? `<div class="notice notice-warning">No other active player profiles are currently available.</div>` : ""}
          <form id="one-v-one-create-form" class="stack-form">
            <label class="field"><span>Game</span>
              <select name="game_id" required>
                <option value="">Choose a game</option>
                ${activeGames.map(g => `<option value="${g.id}">${escapeHtml(g.name)}</option>`).join("")}
              </select>
            </label>
            <label class="field"><span>Opponent</span>
              <select name="opponent_id" required>
                <option value="">Choose a player</option>
                ${opponents.map(p => `<option value="${p.id}">${escapeHtml(p.display_name || p.username || "PFC Player")}${p.username ? " (@" + escapeHtml(p.username) + ")" : ""}</option>`).join("")}
              </select>
            </label>
            <label class="field"><span>Stake per player (UGX)</span>
              <input type="number" name="stake" min="1" step="0.01" required placeholder="Enter your stake">
            </label>
            <div class="notice notice-info">Your stake is checked when you send the challenge. Both players' stakes are reserved securely when the opponent accepts.</div>
            <button class="btn btn-primary" type="submit" ${!activeGames.length || !opponents.length ? "disabled" : ""}>Send 1v1 challenge</button>
          </form>
        </div>
      </div>
    </section>

    <section class="content-section">
      <div class="section-heading"><div><p class="eyebrow">CHALLENGES</p><h2>Invitations received</h2></div></div>
      ${incoming.length ? incoming.map(m => matchCard(m, `
        <div class="hero-actions" style="margin-top:14px">
          <button class="btn btn-primary" data-one-v-one-action="accept" data-id="${m.id}">Accept & secure stake</button>
          <button class="btn btn-ghost" data-one-v-one-action="decline" data-id="${m.id}">Decline</button>
        </div>
      `)).join("") : emptyState("No invitations yet", "Challenges sent to you will appear here.")}
    </section>

    <section class="content-section">
      <div class="section-heading"><div><p class="eyebrow">SENT BY YOU</p><h2>Outgoing challenges</h2></div></div>
      ${outgoing.length ? outgoing.map(m => matchCard(m, `
        <button class="btn btn-ghost" style="margin-top:12px" data-one-v-one-action="cancel" data-id="${m.id}">Cancel challenge</button>
      `)).join("") : emptyState("No outgoing challenges", "Challenges you send will appear here.")}
    </section>

    <section class="content-section">
      <div class="section-heading"><div><p class="eyebrow">YOUR MATCHES</p><h2>Accepted and active</h2></div></div>
      ${active.length ? active.map(m => matchCard(m, resultControls(m))).join("") : emptyState("No accepted matches", "Accepted 1v1 matches will appear here.")}
    </section>`;
}

function gamesPage(games) {
  return `${pageHeader("Games","Explore the games currently supported by PFC.")}<section class="game-grid">${games.filter(g=>g.active).map(g=>`<article class="game-card"><div class="game-cover" style="background-image:linear-gradient(180deg,transparent,#10121c),url('${escapeHtml(g.image_url || "./assets/images/game-image-placeholder.svg")}')"></div><div class="game-card-body"><div class="eyebrow">${escapeHtml(g.category || "GAME")}</div><h3>${escapeHtml(g.name)}</h3><p>${escapeHtml(g.description || "")}</p><div class="game-meta"><span>${escapeHtml(g.format?.replaceAll("_"," ") || "Competition")}</span><span>${g.min_players || 2}+ players</span></div></div></article>`).join("")}</section>`;
}

function leaderboardPage() {
  const players = [...state.store.players].sort((a,b)=>(b.wins||0)-(a.wins||0));

  return `${pageHeader("Leaderboard","Celebrate verified achievements across the PFC community.")}<div class="panel"><div class="panel-head"><div><h2>Community leaders</h2><p>Demo rankings until live competition results are connected.</p></div>${badge("Sample data","warning")}</div><div class="table-wrap"><table><thead><tr><th>Rank</th><th>Player</th><th>Competitions</th><th>Wins</th></tr></thead><tbody>${players.map((p,i)=>`<tr><td><strong class="rank-number">${String(i+1).padStart(2,"0")}</strong></td><td><div class="person-cell">${avatar(p.name)}<strong>${escapeHtml(p.name)}</strong></div></td><td>${p.competitions || 0}</td><td><strong>${p.wins || 0}</strong></td></tr>`).join("")}</tbody></table></div></div>`;
}

function profilePage() {
  const player = state.session;
  return `${pageHeader("My PFC","Your gaming identity and competition profile.")}<div class="profile-layout"><section class="profile-card"><div class="profile-banner"></div><div class="profile-info">${avatar(player.name,"xl")}<h2>${escapeHtml(player.name)}</h2><p>${escapeHtml(player.email || "")}</p><p>@${escapeHtml(player.username || "player")} · ${escapeHtml(player.phone || "Phone not set")}</p>${badge("PFC Player","success")}</div><div class="profile-stats"><div><strong>—</strong><small>Entries</small></div><div><strong>—</strong><small>Verified wins</small></div><div><strong>Rookie</strong><small>Level</small></div></div></section></div>`;
}

function supportPage() {
  const tickets = state.store.support.filter(t=>t.phone===state.session.phone);

  return `${pageHeader("Support","Talk to the PFC team. Include a clear description so we can help.")}<div class="support-layout"><section class="panel"><div class="panel-head"><div><h2>Send a message</h2><p>Report a problem, ask a question or suggest an improvement.</p></div></div><form id="support-form" class="stack-form">${field("Subject","subject","","text",true,"What do you need help with?")}<label class="field"><span>Message</span><textarea name="message" rows="5" required placeholder="Describe what happened. Do not include your password or payment PIN."></textarea></label><button class="btn btn-primary" type="submit">Send to PFC support</button></form></section><section class="panel"><div class="panel-head"><div><h2>Your messages</h2><p>Follow up on your support requests.</p></div></div>${tickets.length ? tickets.map(t=>`<div class="activity-row"><div><strong>${escapeHtml(t.subject)}</strong><small>${shortDate(t.created_at)}</small></div>${badge(t.status,t.status==="open"?"warning":"success")}</div>`).join("") : emptyState("No messages yet","Your messages to PFC will appear here.")}</section></div>`;
}


async function walletPage() {
  let data;

  try {
    data = await loadPlayerWallet();
  } catch (err) {
    return `${pageHeader("My Wallet", "Manage your PFC funds securely.")}<div class="notice notice-danger">${escapeHtml(err.message)}</div>`;
  }

  const wallet = data.wallet;
  const requests = data.requests || [];
  const transactions = data.transactions || [];
  const available = Number(wallet.balance) - Number(wallet.reserved_balance);

  const requestRows = requests.length
    ? requests.map(r => `
      <div class="activity-row">
        <div>
          <strong>${r.request_type === "deposit" ? "Deposit" : "Withdrawal"} · ${money(r.amount, r.currency)}</strong>
          <small>${shortDate(r.created_at)} · ${escapeHtml(r.payment_reference || r.payout_account || r.payment_method || r.payout_method || "Request submitted")}</small>
        </div>
        ${badge(r.status, r.status === "approved" ? "success" : r.status === "rejected" ? "danger" : "warning")}
      </div>
    `).join("")
    : emptyState("No wallet requests", "Your deposit and withdrawal requests will appear here.");

  const transactionRows = transactions.length
    ? transactions.slice(0, 10).map(t => `
      <div class="activity-row">
        <div>
          <strong>${escapeHtml((t.transaction_type || "transaction").replaceAll("_", " "))}</strong>
          <small>${shortDate(t.created_at)} · ${escapeHtml(t.description || "")}</small>
        </div>
        <strong>${t.direction === "credit" ? "+" : "−"}${money(t.amount, t.currency)}</strong>
      </div>
    `).join("")
    : emptyState("No transactions yet", "Approved wallet activity will appear here.");

  return `
    ${pageHeader("My Wallet", "Manage deposits, withdrawals and your PFC balance.")}
    <section class="content-section">
      <div class="stats-grid">
        ${statCard("Available balance", money(available, wallet.currency), "Ready to use")}
        ${statCard("Total balance", money(wallet.balance, wallet.currency), "Your wallet funds")}
        ${statCard("Reserved", money(wallet.reserved_balance, wallet.currency), "Pending withdrawals")}
      </div>

      <div class="notice notice-info">
        Wallet currency: UGX. Deposits are credited only after PFC verifies receipt of the actual payment. Pending withdrawals reserve funds until reviewed.
      </div>

      <div class="support-layout">
        <section class="panel">
          <div class="panel-head">
            <div><h2>Add funds</h2><p>Submit a deposit for verification.</p></div>
          </div>
          <form id="wallet-deposit-form" class="stack-form">
            ${field("Amount (UGX)", "amount", "", "number", true, "Enter deposit amount")}
            <label class="field">
              <span>Payment method</span>
              <select name="payment_method" required>
                <option value="mobile_money">Mobile Money</option>
                <option value="bank_transfer">Bank transfer</option>
              </select>
            </label>
            ${field("Payment reference", "payment_reference", "", "text", true, "Enter your payment transaction reference")}
            <p class="field-hint">Submit only after making the payment. Never enter your mobile money PIN.</p>
            <button class="btn btn-primary" type="submit">Submit deposit request</button>
          </form>
        </section>

        <section class="panel">
          <div class="panel-head">
            <div><h2>Withdraw funds</h2><p>Request a payout from your available balance.</p></div>
          </div>
          <form id="wallet-withdraw-form" class="stack-form">
            ${field("Amount (UGX)", "amount", "", "number", true, "Enter withdrawal amount")}
            <label class="field">
              <span>Payout method</span>
              <select name="payout_method" required>
                <option value="mobile_money">Mobile Money</option>
              </select>
            </label>
            ${field("Payout phone number", "payout_account", "", "tel", true, "Enter the receiving phone number")}
            <p class="field-hint">Available balance: ${money(available, wallet.currency)}. Pending withdrawals are reserved.</p>
            <button class="btn btn-primary" type="submit">Request withdrawal</button>
          </form>
        </section>
      </div>

      <section class="panel">
        <div class="panel-head"><div><h2>Wallet requests</h2><p>Track your deposit and withdrawal approvals.</p></div></div>
        ${requestRows}
      </section>

      <section class="panel">
        <div class="panel-head"><div><h2>Transaction history</h2><p>Your latest wallet transactions.</p></div></div>
        ${transactionRows}
      </section>
    </section>
  `;
}

export function bindPlayer(root, toast, refresh) {
  root.querySelectorAll(".one-v-one-result-form").forEach(form => {
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const fd = new FormData(form);
      const btn = form.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;

      try {
        await submitOneVOneResult(
          form.dataset.matchId,
          fd.get("winner_id"),
          fd.get("result_note")
        );
        toast("Result submitted. Your opponent must respond.", "success");
        refresh();
      } catch (err) {
        if (btn) btn.disabled = false;
        toast(err.message, "danger");
      }
    });
  });

  root.querySelectorAll("[data-one-v-one-response]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const response = btn.dataset.oneVOneResponse;
      const note = root.querySelector(`[data-one-v-one-note="${btn.dataset.id}"]`)?.value || "";
      btn.disabled = true;

      try {
        await respondOneVOneResult(btn.dataset.id, response, note);
        toast(response === "agreed"
          ? "Result agreed. Match settlement completed."
          : "Dispute submitted. Both players must now provide screenshot evidence.",
          "success");
        refresh();
      } catch (err) {
        btn.disabled = false;
        toast(err.message, "danger");
      }
    });
  });

  root.querySelectorAll(".one-v-one-evidence-form").forEach(form => {
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const file = new FormData(form).get("evidence");
      const btn = form.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;

      try {
        await uploadOneVOneEvidence(form.dataset.matchId, file);
        toast("Screenshot evidence submitted successfully.", "success");
        refresh();
      } catch (err) {
        if (btn) btn.disabled = false;
        toast(err.message, "danger");
      }
    });
  });

  root.querySelectorAll("[data-one-v-one-forfeit]").forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!confirm("Warning: quitting this accepted match means your opponent wins and receives the prize after PFC's commission. This action cannot be reversed. Do you want to forfeit?")) return;
      btn.disabled = true;

      try {
        await forfeitOneVOneMatch(btn.dataset.oneVOneForfeit);
        toast("Match forfeited. The opponent has been awarded the prize.", "success");
        refresh();
      } catch (err) {
        btn.disabled = false;
        toast(err.message, "danger");
      }
    });
  });


  root.querySelector("#one-v-one-create-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const submit = e.target.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;

    try {
      await createOneVOneChallenge(
        fd.get("game_id"),
        fd.get("opponent_id"),
        fd.get("stake")
      );
      toast("Challenge sent. Your opponent must accept before either stake is reserved.", "success");
      refresh();
    } catch (err) {
      if (submit) submit.disabled = false;
      toast(err.message, "danger");
    }
  });

  root.querySelectorAll("[data-one-v-one-action]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const action = btn.dataset.oneVOneAction;
      const id = btn.dataset.id;
      btn.disabled = true;

      try {
        if (action === "accept") {
          await acceptOneVOneChallenge(id);
          toast("Challenge accepted. Both stakes are now secured in escrow.", "success");
        } else if (action === "decline") {
          await declineOneVOneChallenge(id);
          toast("Challenge declined.", "success");
        } else if (action === "cancel") {
          await cancelOneVOneChallenge(id);
          toast("Challenge cancelled.", "success");
        }
        refresh();
      } catch (err) {
        btn.disabled = false;
        toast(err.message, "danger");
      }
    });
  });


  root.querySelectorAll("[data-action='enter-tournament']").forEach(btn =>
    btn.addEventListener("click", () => {
      state.selectedPlayerTournamentId = btn.dataset.id;
      refresh();
    })
  );

  root.querySelectorAll("[data-action='back-player-tournaments']").forEach(btn =>
    btn.addEventListener("click", () => {
      state.selectedPlayerTournamentId = null;
      refresh();
    })
  );


  root.querySelectorAll("[data-action='join-tournament']").forEach(btn => btn.addEventListener("click", async () => {
    const t = state.store.tournaments.find(x => x.id === btn.dataset.id);
    if (!t) return;
    if (t.access === "invite_only") return toast("This competition is restricted. Contact PFC for access.", "warning");

    const g = gameById(t.game_id);
    const ruleText = g?.rules || "Competition rules will be provided by the operator.";
    let walletMessage = "Your wallet balance will be checked securely when you confirm.";

    try {
      const wallet = await getWallet();
      const available = Number(wallet.balance) - Number(wallet.reserved_balance);
      walletMessage = `Available wallet balance: ${money(available, wallet.currency)}.`;
    } catch (err) {
      walletMessage = "Your wallet balance could not be loaded. It will be checked when you confirm.";
    }

    root.insertAdjacentHTML("beforeend", modal("Competition details",
      `<div class="notice notice-info">PFC Wallet is the only payment method for competition entries.</div>
       <h3>${escapeHtml(t.title)}</h3>
       <p>${escapeHtml(t.description || "")}</p>
       <div class="detail-grid"><div><small>Entry fee</small><strong>${money(t.entry_fee,t.currency)}</strong></div><div><small>Prize</small><strong>${money(t.prize_pool,t.currency)}</strong></div></div>
       <h4>Game rules</h4><p class="rules-copy">${escapeHtml(ruleText)}</p>
       <p class="field-hint">${escapeHtml(walletMessage)} Reserved withdrawal funds cannot be spent.</p>
       <label class="check-line"><input type="checkbox" name="accept" required> I have read and agree to the competition rules.</label>`,
      "Join with PFC Wallet"));

    root.querySelector("#modal-form").addEventListener("submit", async e => {
      e.preventDefault();
      if (!e.target.accept.checked) return;
      const submitButton = e.target.querySelector('button[type="submit"]');
      if (submitButton) submitButton.disabled = true;
      try {
        await joinTournamentWithWallet(t.id);
        closeModal();
        toast("Entry confirmed. Your wallet has been charged successfully.", "success");
        refresh();
      } catch (err) {
        if (submitButton) submitButton.disabled = false;
        toast(err.message, "danger");
      }
    }, { once: true });
  }));

  root.querySelector("#wallet-deposit-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    const fd = new FormData(e.target);

    try {
      await createWalletDeposit({
        amount: fd.get("amount"),
        paymentMethod: fd.get("payment_method"),
        paymentReference: fd.get("payment_reference")
      });
      toast("Deposit request submitted. It will be credited after verification.", "success");
      refresh();
    } catch (err) {
      toast(err.message, "danger");
    }
  });

  root.querySelector("#wallet-withdraw-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    const fd = new FormData(e.target);

    try {
      await requestWalletWithdrawal({
        amount: fd.get("amount"),
        payoutMethod: fd.get("payout_method"),
        payoutAccount: fd.get("payout_account")
      });
      toast("Withdrawal request submitted. Your funds are reserved pending review.", "success");
      refresh();
    } catch (err) {
      toast(err.message, "danger");
    }
  });

  root.querySelectorAll("[data-match-result-form]").forEach(form => {
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const fd = new FormData(form);
      const button = form.querySelector('button[type="submit"]');
      if (button) button.disabled = true;
      try {
        await submitMatchResult({
          matchId: form.dataset.matchResultForm,
          winnerId: fd.get("winner_id"),
          playerOneScore: fd.get("player_one_score"),
          playerTwoScore: fd.get("player_two_score"),
          evidencePath: fd.get("evidence_path")
        });
        toast("Result submitted. Your opponent must respond before operator review.", "success");
        refresh();
      } catch (err) {
        if (button) button.disabled = false;
        toast(err.message, "danger");
      }
    });
  });

  root.querySelectorAll("[data-action='agree-match-result'],[data-action='dispute-match-result']").forEach(btn => {
    btn.addEventListener("click", async () => {
      const response = btn.dataset.action === "agree-match-result" ? "agreed" : "disputed";
      const note = root.querySelector(`[data-response-note="${btn.dataset.id}"]`)?.value || "";
      btn.disabled = true;
      try {
        const { respondToMatchResult } = await import("../services/tournaments.service.js");
        await respondToMatchResult({ reportId: btn.dataset.id, response, note });
        toast(response === "agreed" ? "You agreed. The result is now awaiting operator verification." : "Dispute submitted for operator review.", "success");
        refresh();
      } catch (err) {
        btn.disabled = false;
        toast(err.message, "danger");
      }
    });
  });

  root.querySelector("#support-form")?.addEventListener("submit",async e=>{
    e.preventDefault();

    const fd=new FormData(e.target);

    try {
      await createTicket({player:state.session,subject:fd.get("subject"),message:fd.get("message")});
      toast("Your message has been sent to PFC support.","success");
      refresh();
    } catch(err) {
      toast(err.message,"danger");
    }
  });
}

function closeModal() {
  document.querySelector("#modal-backdrop")?.remove();
}
