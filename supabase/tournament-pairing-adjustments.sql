-- Atomic first-round pairing adjustments before bracket publication.

create or replace function public.pfc_update_tournament_pairings(
  target_tournament_id uuid,
  pairings jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  first_round integer;
  match_count integer;
  confirmed_count integer;
  submitted_count integer;
  distinct_match_count integer;
  participant_count integer;
  distinct_participant_count integer;
  child record;
  updated_count integer;
  actor_role_name text;
begin
  if auth.uid() is null or not public.is_operator() then
    raise exception 'Only authorized operators can adjust pairings.';
  end if;

  if pairings is null or jsonb_typeof(pairings) <> 'array' then
    raise exception 'Pairings must be supplied as a JSON array.';
  end if;

  perform 1
  from public.tournaments
  where id = target_tournament_id
  for update;

  if not found then
    raise exception 'Tournament not found.';
  end if;

  perform id
  from public.matches
  where tournament_id = target_tournament_id
  for update;

  select count(*), min(round_number)
  into match_count, first_round
  from public.matches
  where tournament_id = target_tournament_id;

  if match_count = 0 or first_round is null then
    raise exception 'Generate fixtures before adjusting pairings.';
  end if;

  if exists (
    select 1
    from public.matches
    where tournament_id = target_tournament_id
      and bracket_locked = true
  ) then
    raise exception 'Published brackets cannot be edited.';
  end if;

  select count(*)
  into submitted_count
  from jsonb_to_recordset(pairings)
    as p(match_id uuid, player_one uuid, player_two uuid);

  select count(distinct match_id)
  into distinct_match_count
  from jsonb_to_recordset(pairings)
    as p(match_id uuid, player_one uuid, player_two uuid);

  select count(*)
  into confirmed_count
  from public.registrations
  where tournament_id = target_tournament_id
    and status = 'confirmed';

  if submitted_count <> (
    select count(*)
    from public.matches
    where tournament_id = target_tournament_id
      and round_number = first_round
  ) or submitted_count <> distinct_match_count then
    raise exception 'Submit every first-round match exactly once.';
  end if;

  if exists (
    select 1
    from public.matches m
    where m.tournament_id = target_tournament_id
      and m.round_number = first_round
      and not exists (
        select 1
        from jsonb_to_recordset(pairings)
          as p(match_id uuid, player_one uuid, player_two uuid)
        where p.match_id = m.id
      )
  ) then
    raise exception 'A first-round match is missing from the submission.';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(pairings)
      as p(match_id uuid, player_one uuid, player_two uuid)
    where not exists (
      select 1
      from public.matches m
      where m.id = p.match_id
        and m.tournament_id = target_tournament_id
        and m.round_number = first_round
    )
  ) then
    raise exception 'Submission contains an invalid match.';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(pairings)
      as p(match_id uuid, player_one uuid, player_two uuid)
    where p.player_one is null
       or p.player_one = p.player_two
  ) then
    raise exception 'Each match needs a player one and cannot contain a self-match.';
  end if;

  select count(*), count(distinct participant_id)
  into participant_count, distinct_participant_count
  from (
    select player_one as participant_id
    from jsonb_to_recordset(pairings)
      as p(match_id uuid, player_one uuid, player_two uuid)

    union all

    select player_two
    from jsonb_to_recordset(pairings)
      as p(match_id uuid, player_one uuid, player_two uuid)
    where player_two is not null
  ) submitted_players;

  if participant_count <> confirmed_count
     or distinct_participant_count <> confirmed_count then
    raise exception 'Every confirmed participant must appear exactly once.';
  end if;

  if exists (
    select participant_id
    from (
      select player_one as participant_id
      from jsonb_to_recordset(pairings)
        as p(match_id uuid, player_one uuid, player_two uuid)

      union all

      select player_two
      from jsonb_to_recordset(pairings)
        as p(match_id uuid, player_one uuid, player_two uuid)
      where player_two is not null
    ) submitted_players
    where not exists (
      select 1
      from public.registrations r
      where r.tournament_id = target_tournament_id
        and r.user_id = submitted_players.participant_id
        and r.status = 'confirmed'
    )
  ) then
    raise exception 'Only confirmed participants can be paired.';
  end if;

  -- Apply all first-round pairings atomically.
  update public.matches m
  set player_one = p.player_one,
      player_two = p.player_two,
      winner_id = case
        when p.player_two is null then p.player_one
        else null
      end,
      status = case
        when p.player_two is null then 'bye'
        else 'scheduled'
      end
  from jsonb_to_recordset(pairings)
    as p(match_id uuid, player_one uuid, player_two uuid)
  where m.id = p.match_id
    and m.tournament_id = target_tournament_id
    and m.round_number = first_round;

  get diagnostics updated_count = row_count;

  if updated_count <> submitted_count then
    raise exception 'Not all first-round pairings were updated.';
  end if;

  -- Rebuild the next-round slots fed by first-round byes.
  for child in
    select id, next_match_id, next_slot, player_one, status
    from public.matches
    where tournament_id = target_tournament_id
      and round_number = first_round
      and next_match_id is not null
  loop
    if child.next_slot = 1 then
      update public.matches parent
      set player_one = case
            when child.status = 'bye' then child.player_one
            else null
          end,
          winner_id = null,
          status = case
            when child.status = 'bye' and parent.player_two is not null
              then 'scheduled'
            else 'waiting'
          end
      where parent.id = child.next_match_id
        and parent.tournament_id = target_tournament_id;
    elsif child.next_slot = 2 then
      update public.matches parent
      set player_two = case
            when child.status = 'bye' then child.player_one
            else null
          end,
          winner_id = null,
          status = case
            when child.status = 'bye' and parent.player_one is not null
              then 'scheduled'
            else 'waiting'
          end
      where parent.id = child.next_match_id
        and parent.tournament_id = target_tournament_id;
    end if;
  end loop;

  select role::text
  into actor_role_name
  from public.user_roles
  where user_id = auth.uid()
    and role in ('owner', 'operator', 'moderator')
  order by case role::text
    when 'owner' then 1
    when 'operator' then 2
    else 3
  end
  limit 1;

  insert into public.audit_logs (
    actor_id, actor_role, action, entity_type, entity_id, details
  )
  values (
    auth.uid(),
    actor_role_name,
    'tournament_pairings_adjusted',
    'tournament',
    target_tournament_id::text,
    jsonb_build_object(
      'first_round_matches', updated_count,
      'confirmed_players', confirmed_count
    )
  );

  return updated_count;
end;
$$;

revoke all on function public.pfc_update_tournament_pairings(uuid, jsonb)
from public, anon;

grant execute on function public.pfc_update_tournament_pairings(uuid, jsonb)
to authenticated;
