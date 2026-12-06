
import { supabase } from "../lib/supabase.js";
import { state, persist } from "../app/state.js";
import { newId } from "../lib/demo-store.js";

const STAFF_ROLES = ["owner", "operator", "moderator"];
const TICKET_STATUSES = ["open", "resolved"];

function isSupportStaff() {
  return STAFF_ROLES.includes(state.session?.role || "player");
}

function requireSupportStaff() {
  if (!isSupportStaff()) {
    throw new Error("You do not have permission to manage support tickets.");
  }
}


export async function listSupport() {
  const userId = state.session?.id;

  if (!userId) {
    throw new Error("Please sign in to view support tickets.");
  }

  if (supabase) {
    let query = supabase
      .from("support_tickets")
      .select("*")
      .order("created_at", { ascending: false });

    if (!isSupportStaff()) {
      query = query.eq("user_id", userId);
    }

    const { data, error } = await query;

    if (error) throw error;

    const tickets = data || [];
    const userIds = [
      ...new Set(tickets.map(ticket => ticket.user_id).filter(Boolean))
    ];

    const profilesById = new Map();

    if (userIds.length) {
      const { data: profiles, error: profileError } = await supabase
        .from("profiles")
        .select("id,display_name,phone")
        .in("id", userIds);

      if (profileError) throw profileError;

      (profiles || []).forEach(profile => {
        profilesById.set(profile.id, profile);
      });
    }

    state.store.support = tickets.map(ticket => {
      const profile = profilesById.get(ticket.user_id);

      return {
        ...ticket,
        player_name: profile?.display_name || "Player",
        phone: profile?.phone || ""
      };
    });

    return state.store.support;
  }

  const tickets = state.store.support || [];

  return isSupportStaff()
    ? tickets
    : tickets.filter(ticket => ticket.user_id === userId);
}

export async function createTicket({ player, subject, message }) {
  if (!player?.id) {
    throw new Error("Please sign in before submitting a support ticket.");
  }

  if (!subject?.trim() || !message?.trim()) {
    throw new Error("Please provide a subject and message.");
  }

  if (subject.trim().length > 150) {
    throw new Error("The ticket subject cannot exceed 150 characters.");
  }

  if (message.trim().length > 5000) {
    throw new Error("The ticket message cannot exceed 5,000 characters.");
  }

  if (supabase) {
    const userId = state.session?.id;

    if (!userId || userId !== player.id) {
      throw new Error("Your session does not match this player account. Please sign in again.");
    }

    const { data, error } = await supabase
      .from("support_tickets")
      .insert({
        user_id: userId,
        subject: subject.trim(),
        message: message.trim()
      })
      .select("*")
      .single();

    if (error) throw error;

    const ticket = {
      ...data,
      player_name: player.name || player.display_name || "Player",
      phone: player.phone || ""
    };

    state.store.support.unshift(ticket);

    return ticket;
  }

  const ticket = {
    id: newId("s"),
    user_id: player.id,
    player_name: player.name || player.display_name || "Player",
    phone: player.phone || "",
    subject: subject.trim(),
    message: message.trim(),
    status: "open",
    created_at: new Date().toISOString()
  };

  state.store.support.unshift(ticket);
  persist();

  return ticket;
}

export async function updateTicket(id, status) {
  requireSupportStaff();

  if (!id) {
    throw new Error("Support ticket ID is missing.");
  }

  if (!TICKET_STATUSES.includes(status)) {
    throw new Error("Invalid support ticket status.");
  }

  if (supabase) {
    const { data, error } = await supabase
      .from("support_tickets")
      .update({ status })
      .eq("id", id)
      .select("id,status")
      .maybeSingle();

    if (error) throw error;

    if (!data) {
      throw new Error("Ticket was not found or you do not have permission to update it.");
    }

    const ticket = state.store.support.find(t => t.id === id);

    if (ticket) {
      ticket.status = data.status;
    }

    return data;
  }

  const ticket = state.store.support.find(t => t.id === id);

  if (!ticket) {
    throw new Error("Support ticket was not found.");
  }

  ticket.status = status;
  persist();

  return ticket;
}
