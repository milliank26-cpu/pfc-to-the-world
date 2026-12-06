import { supabase } from "../lib/supabase.js";
import { state, persist } from "../app/state.js";
import { newId } from "../lib/demo-store.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOURNAMENT_STATUSES = [
  "draft",
  "open",
  "paused",
  "live",
  "completed",
  "cancelled"
];
function updateLocalTournament(tournament) {
  const index = state.store.tournaments.findIndex(
    item => item.id === tournament.id
  );

  if (index >= 0) {
    state.store.tournaments[index] = tournament;
  } else {
    state.store.tournaments.unshift(tournament);
  }

  return tournament;
}

export async function listTournaments() {
  if (supabase) {
    const { data, error } = await supabase
      .from("tournaments")
      .select("*, games(name), registrations(count)")
      .order("starts_at");

    if (error) throw error;

    state.store.tournaments = (data || []).map(t => ({
      ...t,
      game_id: t.game_id,
      registered: t.registrations?.[0]?.count || 0,
      games: t.games
    }));

    return state.store.tournaments;
  }

  return state.store.tournaments.map(t => ({
    ...t,
    games: state.store.games.find(g => g.id === t.game_id) || null
  }));
}

export async function saveTournament(item) {
  if (supabase) {
    const payload = { ...item };

    delete payload.games;
    delete payload.registrations;
    delete payload.registered;

    if (payload.id && !UUID_RE.test(String(payload.id))) {
      throw new Error(
        "Invalid tournament ID. Refresh the live tournaments list and try again."
      );
    }

    if (!payload.id) {
      delete payload.id;
    }

    const { data, error } = await supabase
      .from("tournaments")
      .upsert(payload)
      .select()
      .single();

    if (error) throw error;

    updateLocalTournament(data);
    return data;
  }

  const payload = {
    ...item,
    id: item.id || newId("t")
  };

  updateLocalTournament(payload);
  persist();

  return payload;
}

export async function updateTournamentStatus(id, status) {
  if (!TOURNAMENT_STATUSES.includes(status)) {
    throw new Error("Invalid tournament status.");
  }

  if (supabase) {
    if (!UUID_RE.test(String(id))) {
      throw new Error("Invalid tournament ID. Refresh and try again.");
    }

    const { error } = await supabase
      .from("tournaments")
      .update({ status })
      .eq("id", id);

    if (error) throw error;

    const tournament = state.store.tournaments.find(t => t.id === id);

    if (tournament) {
      tournament.status = status;
    }

    return;
  }

  const tournament = state.store.tournaments.find(t => t.id === id);

  if (tournament) {
    tournament.status = status;
  }

  persist();
}


export async function generateTournamentFixtures(
  tournamentId,
  deadlineAt = null
) {
  if (!supabase) {
    throw new Error(
      "Fixture generation requires the connected PFC database."
    );
  }

  if (!UUID_RE.test(String(tournamentId))) {
    throw new Error("Invalid tournament ID. Refresh and try again.");
  }

  const { data, error } = await supabase.rpc(
    "pfc_generate_tournament_fixtures",
    {
      target_tournament_id: tournamentId,
      match_deadline: deadlineAt
    }
  );

  if (error) throw error;

  const count = Number(data);
  return Number.isFinite(count) ? count : 0;
}


export async function listMyTournamentRegistrations() {
  const userId = state.session?.id;

  if (!userId) return [];

  if (supabase) {
    const { data, error } = await supabase
      .from("registrations")
      .select("id, tournament_id, status, created_at")
      .eq("user_id", userId);

    if (error) throw error;
    return data || [];
  }

  return (state.store.registrations || [])
    .filter(r => r.user_id === userId);
}


export async function getTournamentDashboard(tournamentId) {
  if (supabase) {
    if (!UUID_RE.test(String(tournamentId))) {
      throw new Error("Invalid tournament ID.");
    }

    const [tournamentResult, registrationsResult, matchesResult, scoresResult] =
      await Promise.all([
        supabase.from("tournaments")
          .select("*, games(name)")
          .eq("id", tournamentId)
          .maybeSingle(),

        supabase.from("registrations")
          .select(`
            id, tournament_id, user_id, status, created_at
          `)
          .eq("tournament_id", tournamentId)
          .order("created_at", { ascending: true }),

        supabase.from("matches")
          .select("*")
          .eq("tournament_id", tournamentId)
          .order("round_number", { ascending: true }),

        supabase.from("scores")
          .select("*")
          .eq("tournament_id", tournamentId)
          .eq("status", "verified")
      ]);

    if (tournamentResult.error) throw tournamentResult.error;
    if (registrationsResult.error) throw registrationsResult.error;
    if (matchesResult.error) throw matchesResult.error;
    if (scoresResult.error) throw scoresResult.error;

    const reportsResult = await supabase
      .from("match_result_reports")
      .select("*")
      .eq("tournament_id", tournamentId)
      .order("submitted_at", { ascending: false });

    if (reportsResult.error) throw reportsResult.error;

    const reports = reportsResult.data || [];
    const tournament = tournamentResult.data;

    if (!tournament) {
      throw new Error("Tournament not found.");
    }

    const registrations = registrationsResult.data || [];
    const matches = matchesResult.data || [];
    const scores = scoresResult.data || [];

    const userIds = [...new Set([
      ...registrations.map(r => r.user_id),
      ...matches.flatMap(m => [
        m.player_one, m.player_two, m.winner_id
      ]),
      ...scores.map(s => s.user_id)
    ].filter(Boolean))];

    let profiles = [];

    if (userIds.length) {
      const { data, error } = await supabase
        .from("tournament_player_profiles")
        .select("id, display_name, username, avatar_url")
        .in("id", userIds);

      if (error) throw error;
      profiles = data || [];
    }

    const profileMap = new Map(profiles.map(p => [p.id, p]));

    const participants = registrations.map(r => ({
      ...r,
      player: profileMap.get(r.user_id) || null,
      player_name:
        profileMap.get(r.user_id)?.display_name ||
        profileMap.get(r.user_id)?.username ||
        "PFC Player"
    }));

    const ranked = new Map();

    for (const r of registrations.filter(
      r => r.status === "confirmed"
    )) {
      ranked.set(r.user_id, {
        user_id: r.user_id,
        player_name:
          profileMap.get(r.user_id)?.display_name ||
          profileMap.get(r.user_id)?.username ||
          "PFC Player",
        points: 0,
        verified_scores: 0
      });
    }

    for (const score of scores) {
      const entry = ranked.get(score.user_id);
      if (!entry) continue;

      entry.points += Number(score.score) || 0;
      entry.verified_scores += 1;
    }

    const rankings = [...ranked.values()]
      .sort((a, b) => b.points - a.points)
      .map((entry, index, all) => ({
        ...entry,
        rank: index > 0 && entry.points === all[index - 1].points
          ? all[index - 1].rank
          : index + 1
      }));

    const namedMatches = matches.map(match => ({
      ...match,
      player_one_profile: profileMap.get(match.player_one) || null,
      player_two_profile: profileMap.get(match.player_two) || null,
      winner_profile: profileMap.get(match.winner_id) || null
    }));

    return {
      tournament,
      participants,
      matches: namedMatches,
      reports,
      rankings
    };
  }

  const tournament = state.store.tournaments.find(
    t => t.id === tournamentId
  );

  if (!tournament) {
    throw new Error("Tournament not found.");
  }

  const players = state.store.players || [];
  const registrations = (state.store.registrations || [])
    .filter(r => r.tournament_id === tournamentId);

  const participants = registrations.map(r => {
    const player = players.find(p => p.id === r.user_id);

    return {
      ...r,
      player,
      player_name: player?.name || "PFC Player"
    };
  });

  const scores = (state.store.scores || []).filter(
    s => s.tournament_id === tournamentId &&
         s.status === "verified"
  );

  const ranked = new Map();

  for (const r of participants.filter(
    r => r.status === "confirmed"
  )) {
    ranked.set(r.user_id, {
      user_id: r.user_id,
      player_name: r.player_name,
      points: 0,
      verified_scores: 0
    });
  }

  for (const score of scores) {
    const entry = ranked.get(score.user_id);
    if (!entry) continue;
    entry.points += Number(score.score) || 0;
    entry.verified_scores += 1;
  }

  const rankings = [...ranked.values()]
    .sort((a, b) => b.points - a.points)
    .map((entry, index, all) => ({
      ...entry,
      rank: index > 0 && entry.points === all[index - 1].points
        ? all[index - 1].rank
        : index + 1
    }));

  return {
    tournament: {
      ...tournament,
      games: state.store.games.find(g => g.id === tournament.game_id)
    },
    participants,
    matches: (state.store.matches || []).filter(
      m => m.tournament_id === tournamentId
    ),
    rankings
  };
}


export async function publishTournamentBracket(tournamentId) {
  if (!supabase) {
    throw new Error("Bracket publishing requires the connected PFC database.");
  }

  if (!UUID_RE.test(String(tournamentId))) {
    throw new Error("Invalid tournament ID. Refresh and try again.");
  }

  const { data, error } = await supabase.rpc(
    "pfc_publish_tournament_bracket",
    { target_tournament_id: tournamentId }
  );

  if (error) throw error;

  const count = Number(data);
  return Number.isFinite(count) ? count : 0;
}


export async function updateTournamentPairings(tournamentId, pairings) {
  if (!supabase) throw new Error("Database is unavailable.");
  if (!UUID_RE.test(String(tournamentId))) {
    throw new Error("Invalid tournament ID.");
  }
  if (!Array.isArray(pairings) || !pairings.length) {
    throw new Error("No pairings were submitted.");
  }

  const { data, error } = await supabase.rpc("pfc_update_tournament_pairings", {
    target_tournament_id: tournamentId,
    pairings
  });

  if (error) throw error;
  return Number(data) || 0;
}


export async function submitMatchResult({
  matchId, winnerId, playerOneScore, playerTwoScore, evidencePath
}) {
  if (!supabase) throw new Error("Match result submission requires a connected database.");
  const { data, error } = await supabase.rpc("pfc_submit_match_result", {
    target_match_id: matchId,
    reported_winner_id: winnerId,
    reported_player_one_score: Number(playerOneScore),
    reported_player_two_score: Number(playerTwoScore),
    reported_evidence_path: evidencePath || null
  });
  if (error) throw error;
  return data;
}

export async function respondToMatchResult({
  reportId, response, note, evidencePath
}) {
  if (!supabase) throw new Error("Opponent responses require a connected database.");
  const { error } = await supabase.rpc("pfc_respond_match_result", {
    target_report_id: reportId,
    response,
    response_note: note || null,
    response_evidence_path: evidencePath || null
  });
  if (error) throw error;
}

export async function reviewMatchResult(reportId, decision, note) {
  if (!supabase) throw new Error("Result review requires a connected database.");
  const { error } = await supabase.rpc("pfc_review_match_result", {
    target_report_id: reportId,
    decision,
    review_note: note || null
  });
  if (error) throw error;
}
