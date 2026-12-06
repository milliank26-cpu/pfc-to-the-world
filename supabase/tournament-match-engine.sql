
-- PFC Tournament Match Engine
-- Additive migration. Does not replace existing tables or wallet functions.

alter table public.matches
  add column if not exists match_number integer,
  add column if not exists deadline_at timestamptz,
  add column if not exists next_match_id uuid
    references public.matches(id),
  add column if not exists next_slot smallint,
  add column if not exists bracket_locked boolean not null default true;

create index if not exists matches_tournament_round_idx
  on public.matches(tournament_id, round_number, match_number);

create or replace function public.pfc_generate_tournament_fixtures(
  target_tournament_id uuid,
  match_deadline timestamptz default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  participant_ids uuid[];
  player_count integer;
  bracket_size integer := 2;
  total_nodes integer;
  round_count integer := 1;
  node integer;
  parent_node integer;
  leaf integer;
  player_index integer;
  ids uuid[];
  new_match_id uuid;
  advanced_player uuid;
  inserted_count integer := 0;
  first_round_matches integer;
begin
  if auth.uid() is null or not public.is_operator() then
    raise exception 'Only authorized operators can generate fixtures.';
  end if;

  perform 1
  from public.tournaments
  where id = target_tournament_id
  for update;

  if not found then
    raise exception 'Tournament not found.';
  end if;

  if exists (
    select 1 from public.matches
    where tournament_id = target_tournament_id
  ) then
    raise exception 'Fixtures already exist. Existing bracket is protected.';
  end if;

  select array_agg(user_id order by random()), count(*)
  into participant_ids, player_count
  from public.registrations
  where tournament_id = target_tournament_id
    and status = 'confirmed';

  if player_count < 2 then
    raise exception 'At least two confirmed players are required.';
  end if;

  if player_count > (
    select max_players from public.tournaments
    where id = target_tournament_id
  ) then
    raise exception 'Confirmed players exceed tournament capacity.';
  end if;

  while bracket_size < player_count loop
    bracket_size := bracket_size * 2;
    round_count := round_count + 1;
  end loop;

  total_nodes := bracket_size - 1;
  ids := array_fill(null::uuid, array[total_nodes]);

  -- Create every match node in the knockout bracket.
  for node in 1..total_nodes loop
    insert into public.matches (
      tournament_id,
      round_number,
      match_number,
      status,
      deadline_at,
      bracket_locked
    )
    values (
      target_tournament_id,
      round_count - floor(ln(node::numeric) / ln(2::numeric))::integer,
      node,
      'waiting',
      match_deadline,
      false
    )
    returning id into new_match_id;

    ids[node] := new_match_id;
    inserted_count := inserted_count + 1;
  end loop;

  -- Connect each match to its next-round match.
  for node in 2..total_nodes loop
    parent_node := floor(node / 2.0)::integer;

    update public.matches
    set next_match_id = ids[parent_node],
        next_slot = case when node % 2 = 0 then 1 else 2 end
    where id = ids[node];
  end loop;


  -- Ensure every first-round slot has at least one player.
  first_round_matches := player_count - (bracket_size / 2);

  for leaf in 0..(bracket_size / 2 - 1) loop
    if leaf < first_round_matches then
      update public.matches
      set player_one = participant_ids[(leaf * 2) + 1],
          player_two = participant_ids[(leaf * 2) + 2],
          status = 'scheduled',
          winner_id = null
      where id = ids[(bracket_size / 2) + leaf];
    else
      advanced_player := participant_ids[
        (first_round_matches * 2) + (leaf - first_round_matches) + 1
      ];

      update public.matches
      set player_one = advanced_player,
          player_two = null,
          winner_id = advanced_player,
          status = 'bye'
      where id = ids[(bracket_size / 2) + leaf];
    end if;
  end loop;

  -- A bye advances a player into the next slot, not past the next match.
  for node in reverse total_nodes..2 loop
    select winner_id into advanced_player
    from public.matches
    where id = ids[node]
      and status = 'bye';

    if advanced_player is not null then
      parent_node := floor(node / 2.0)::integer;

      if node % 2 = 0 then
        update public.matches
        set player_one = advanced_player,
            status = case when player_two is null then 'waiting' else 'scheduled' end,
            winner_id = null
        where id = ids[parent_node];
      else
        update public.matches
        set player_two = advanced_player,
            status = case when player_one is null then 'waiting' else 'scheduled' end,
            winner_id = null
        where id = ids[parent_node];
      end if;
    end if;
  end loop;

  insert into public.audit_logs (
    actor_id, actor_role, action, entity_type, entity_id, details
  )
  values (
    auth.uid(),
    'operator',
    'tournament_fixtures_generated',
    'tournament',
    target_tournament_id::text,
    jsonb_build_object(
      'confirmed_players', player_count,
      'bracket_size', bracket_size,
      'matches_created', inserted_count
    )
  );

  return inserted_count;
end;
$$;

revoke all on function public.pfc_generate_tournament_fixtures(uuid,timestamptz)
  from public, anon;

grant execute on function public.pfc_generate_tournament_fixtures(uuid,timestamptz)
  to authenticated;

-- Opponents can read each other's submissions for their shared match.
drop policy if exists "match opponents can read submissions" on public.scores;

create policy "match opponents can read submissions"
on public.scores for select
using (
  exists (
    select 1
    from public.matches m
    where m.id = scores.match_id
      and (
        m.player_one = auth.uid()
        or m.player_two = auth.uid()
      )
  )
);
