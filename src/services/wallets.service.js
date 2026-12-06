import { supabase } from "../lib/supabase.js";
import { state } from "../app/state.js";

function requireWalletSession() {
  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  if (!state.session?.id) {
    throw new Error("Please sign in to access your wallet.");
  }
}

function normalizeRow(data) {
  return Array.isArray(data) ? data[0] : data;
}

export async function getWallet() {
  requireWalletSession();

  const { data, error } = await supabase.rpc("wallet_get_my_wallet");

  if (error) throw error;
  return normalizeRow(data);
}

export async function joinTournamentWithWallet(tournamentId) {
  requireWalletSession();

  if (!tournamentId) {
    throw new Error("Competition ID is missing.");
  }

  const { data, error } = await supabase.rpc(
    "wallet_join_tournament",
    { target_tournament_id: tournamentId }
  );

  if (error) throw error;
  return normalizeRow(data);
}

export async function listWalletRequests() {
  requireWalletSession();

  const { data, error } = await supabase
    .from("wallet_requests")
    .select("*")
    .eq("user_id", state.session.id)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data || [];
}

export async function listWalletTransactions() {
  requireWalletSession();

  const { data, error } = await supabase
    .from("wallet_transactions")
    .select("*")
    .eq("user_id", state.session.id)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data || [];
}

export async function loadPlayerWallet() {
  requireWalletSession();

  const [wallet, requests, transactions] = await Promise.all([
    getWallet(),
    listWalletRequests(),
    listWalletTransactions()
  ]);

  return { wallet, requests, transactions };
}

export async function createWalletDeposit({
  amount,
  paymentMethod,
  paymentReference = ""
}) {
  requireWalletSession();

  const { data, error } = await supabase.rpc(
    "wallet_create_deposit_request",
    {
      target_amount: Number(amount),
      target_payment_method: paymentMethod,
      target_payment_reference: paymentReference || null
    }
  );

  if (error) throw error;
  return normalizeRow(data);
}

export async function requestWalletWithdrawal({
  amount,
  payoutMethod,
  payoutAccount
}) {
  requireWalletSession();

  const { data, error } = await supabase.rpc(
    "wallet_request_withdrawal",
    {
      target_amount: Number(amount),
      target_payout_method: payoutMethod,
      target_payout_account: payoutAccount
    }
  );

  if (error) throw error;
  return normalizeRow(data);
}

function requireWalletOperator() {
  requireWalletSession();

  if (!["owner", "operator"].includes(state.session?.role)) {
    throw new Error("Only owners and operators can review wallet requests.");
  }
}

export async function listOperatorWalletRequests() {
  requireWalletOperator();

  const { data, error } = await supabase
    .from("wallet_requests")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) throw error;

  const requests = data || [];
  const userIds = [...new Set(requests.map(r => r.user_id).filter(Boolean))];

  let profilesById = new Map();

  if (userIds.length) {
    const { data: profiles, error: profileError } = await supabase
      .from("profiles")
      .select("id,display_name,phone")
      .in("id", userIds);

    if (profileError) throw profileError;

    profilesById = new Map(
      (profiles || []).map(profile => [profile.id, profile])
    );
  }

  return requests.map(request => {
    const profile = profilesById.get(request.user_id);

    return {
      ...request,
      player_name: profile?.display_name || "PFC Player",
      player_phone: profile?.phone || ""
    };
  });
}

export async function reviewWalletRequest(requestId, decision, reviewNote) {
  requireWalletOperator();

  if (!requestId) {
    throw new Error("Wallet request ID is missing.");
  }

  if (!["approved", "rejected"].includes(decision)) {
    throw new Error("Choose approve or reject.");
  }

  if (String(reviewNote || "").trim().length < 5) {
    throw new Error("Please provide a review note of at least 5 characters.");
  }

  const { data, error } = await supabase.rpc(
    "wallet_review_request",
    {
      target_request_id: requestId,
      decision,
      target_review_note: String(reviewNote).trim()
    }
  );

  if (error) throw error;

  return normalizeRow(data);
}
