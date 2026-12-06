import { supabase } from "../lib/supabase.js";
import { state, persist } from "../app/state.js";
import { newId } from "../lib/demo-store.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function updateLocalGame(game) {
  const index = state.store.games.findIndex(item => item.id === game.id);

  if (index >= 0) {
    state.store.games[index] = game;
  } else {
    state.store.games.unshift(game);
  }

  return game;
}

export async function listGames() {
  if (supabase) {
    const { data, error } = await supabase
      .from("games")
      .select("*")
      .order("name");

    if (error) throw error;

    state.store.games = data || [];
    return state.store.games;
  }

  return state.store.games;
}

export async function saveGame(game) {
  if (supabase) {
    const payload = { ...game };

    if (payload.id && !UUID_RE.test(String(payload.id))) {
      throw new Error(
        "Invalid game ID. Refresh the live games list and try again."
      );
    }

    if (!payload.id) {
      delete payload.id;
    }

    const { data, error } = await supabase
      .from("games")
      .upsert(payload)
      .select()
      .single();

    if (error) throw error;

    updateLocalGame(data);
    return data;
  }

  const payload = {
    ...game,
    id: game.id || newId("g")
  };

  updateLocalGame(payload);
  persist();

  return payload;
}

export async function deleteGame(id) {
  if (supabase) {
    if (!UUID_RE.test(String(id))) {
      throw new Error("Invalid game ID. Refresh the games list and try again.");
    }

    const { error } = await supabase
      .from("games")
      .update({ active: false })
      .eq("id", id);

    if (error) throw error;

    const game = state.store.games.find(item => item.id === id);
    if (game) game.active = false;

    return;
  }

  const game = state.store.games.find(item => item.id === id);

  if (game) {
    game.active = false;
  }

  persist();
}
