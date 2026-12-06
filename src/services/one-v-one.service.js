import { supabase } from "../lib/supabase.js";
import { state } from "../app/state.js";

function requireSession() {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (!state.session?.id) throw new Error("Please sign in first.");
}

export async function listOneVOneMatches() {
  requireSession();

  const { data, error } = await supabase
    .from("one_v_one_matches")
    .select("*, games(name,image_url)")
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data || [];
}

export async function createOneVOneChallenge(gameId, opponentId, stake) {
  requireSession();

  const amount = Number(stake);
  if (!gameId || !opponentId) throw new Error("Choose a game and opponent.");
  if (opponentId === state.session.id) throw new Error("You cannot challenge yourself.");
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter a valid stake.");

  const { data, error } = await supabase.rpc("pfc_create_one_v_one_challenge", {
    target_game_id: gameId,
    target_opponent_id: opponentId,
    target_stake: amount
  });

  if (error) throw error;
  return data;
}

export async function acceptOneVOneChallenge(matchId) {
  requireSession();
  const { error } = await supabase.rpc("pfc_accept_one_v_one_challenge", {
    target_match_id: matchId
  });
  if (error) throw error;
}

export async function declineOneVOneChallenge(matchId) {
  requireSession();
  const { error } = await supabase.rpc("pfc_decline_one_v_one_challenge", {
    target_match_id: matchId
  });
  if (error) throw error;
}

export async function cancelOneVOneChallenge(matchId) {
  requireSession();
  const { error } = await supabase.rpc("pfc_cancel_one_v_one_challenge", {
    target_match_id: matchId
  });
  if (error) throw error;
}


export async function listOneVOneReports(matchIds) {
  requireSession();
  if (!matchIds?.length) return [];

  const { data, error } = await supabase
    .from("one_v_one_result_reports")
    .select("*")
    .in("match_id", matchIds);

  if (error) throw error;
  return data || [];
}

export async function submitOneVOneResult(matchId, winnerId, note) {
  requireSession();
  const { error } = await supabase.rpc("pfc_submit_one_v_one_result", {
    target_match_id: matchId,
    target_winner_id: winnerId,
    target_result_note: note || null
  });
  if (error) throw error;
}

export async function respondOneVOneResult(matchId, response, note) {
  requireSession();
  const { error } = await supabase.rpc("pfc_respond_one_v_one_result", {
    target_match_id: matchId,
    target_response: response,
    target_response_note: note || null
  });
  if (error) throw error;
}

export async function uploadOneVOneEvidence(matchId, file) {
  requireSession();

  if (!file) throw new Error("Choose a screenshot first.");
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Upload a JPG, PNG or WebP screenshot.");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("Screenshot must be 10 MB or smaller.");
  }

  const ext = file.type === "image/jpeg" ? "jpg" :
    file.type === "image/png" ? "png" : "webp";
  const path = `${matchId}/${state.session.id}/${Date.now()}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from("one-v-one-evidence")
    .upload(path, file, { contentType: file.type, upsert: false });

  if (uploadError) throw uploadError;

  const { error } = await supabase.rpc("pfc_submit_one_v_one_evidence", {
    target_match_id: matchId,
    target_evidence_path: path
  });

  if (error) throw error;
}

export async function forfeitOneVOneMatch(matchId) {
  requireSession();
  const { error } = await supabase.rpc("pfc_forfeit_one_v_one_match", {
    target_match_id: matchId
  });
  if (error) throw error;
}


export async function listOneVOneEscrows(matchIds) {
  requireSession();
  if (!matchIds?.length) return [];

  const { data, error } = await supabase
    .from("one_v_one_escrows")
    .select("*")
    .in("match_id", matchIds);

  if (error) throw error;
  return data || [];
}

export async function getOneVOneEvidenceUrl(path) {
  requireSession();
  if (!path) throw new Error("Evidence file is missing.");

  const { data, error } = await supabase.storage
    .from("one-v-one-evidence")
    .createSignedUrl(path, 300);

  if (error) throw error;
  return data.signedUrl;
}

export async function reviewOneVOneDispute(matchId, winnerId, note) {
  requireSession();

  const { error } = await supabase.rpc("pfc_review_one_v_one_dispute", {
    target_match_id: matchId,
    target_winner_id: winnerId,
    target_operator_note: note || null
  });

  if (error) throw error;
}
