-- PFC tournament bracket publishing and locking.
-- Requires the tournament match-engine migration.

create or replace function public.pfc_publish_tournament_bracket(
  target_tournament_id uuid
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  first_round integer;
  confirmed_count integer;
  distinct_player_count integer;
  match_count integer;
  actor_role_name text;
  locked_count integer;
begin
  -- Authorization
  if auth.uid() is null or not public.is_operator() then
    raise exception 'Only authorized operators can publish brackets.';
  end if;

  -- Serialize publishing for this tournament.
  perform 1
  from public.tournaments
  where id = target_tournament_id
  for update;

  if not found then
    raise exception 'Tournament not found.';
  end if;

  -- Lock and inspect all bracket matches.
  perform id
  from public.matches
  where tournament_id = target_tournament_id
  for update;

  -- The fixture generator numbers the first round as round 1.
  select count(*), min(round_number)
  into match_count, first_round
  from public.matches
  where tournament_id = target_tournament_id;

  if match_count = 0 or first_round is null then
    raise exception 'Generate tournament fixtures before publishing.';
  end if;

  if exists (
    select 1
    from public.matches
    where tournament_id = target_tournament_id
      and bracket_locked = true
  ) then
    raise exception 'Bracket is already locked or partially published.';
  end if;

  -- Every first-round position must contain a valid player or bye.
  if exists (
    select 1
    from public.matches
    where tournament_id = target_tournament_id
      and round_number = first_round
      and (
        player_one is null
        or (
          status = 'bye'
          and (
            player_two is not null
            or winner_id is distinct from player_one
          )
        )
        or (
          status <> 'bye'
          and (
            player_two is null
            or player_one = player_two
            or winner_id is not null
            or status <> 'scheduled'
          )
        )
      )
  ) then
    raise exception 'First-round matches or byes are incomplete or invalid.';
  end if;

  -- No participant may appear more than once in the first round.
  if exists (
    select participant_id
    from (
      select player_one as participant_id
      from public.matches
      where tournament_id = target_tournament_id
        and round_number = first_round

      union all

      select player_two
      from public.matches
      where tournament_id = target_tournament_id
        and round_number = first_round
        and player_two is not null
    ) participants
    group by participant_id
    having count(*) > 1
  ) then
    raise exception 'A participant appears more than once in the bracket.';
  end if;

  -- Compare the first-round participants with confirmed registrations.
  select count(*)
  into confirmed_count
  from public.registrations
  where tournament_id = target_tournament_id
    and status = 'confirmed';

  select count(distinct participant_id)
  into distinct_player_count
  from (
    select player_one as participant_id
    from public.matches
    where tournament_id = target_tournament_id
      and round_number = first_round

    union all

    select player_two
    from public.matches
    where tournament_id = target_tournament_id
      and round_number = first_round
      and player_two is not null
  ) participants;

  if confirmed_count < 2
     or distinct_player_count <> confirmed_count then
    raise exception
      'Bracket participants do not match confirmed registrations.';
  end if;

  if exists (
    select 1
    from public.registrations r
    where r.tournament_id = target_tournament_id
      and r.status = 'confirmed'
      and not exists (
        select 1
        from public.matches m
        where m.tournament_id = target_tournament_id
          and m.round_number = first_round
          and (
            m.player_one = r.user_id
            or m.player_two = r.user_id
          )
      )
  ) then
    raise exception 'A confirmed participant is missing from the bracket.';
  end if;

  if exists (
    select 1
    from public.matches m
    where m.tournament_id = target_tournament_id
      and m.round_number = first_round
      and (
        not exists (
          select 1
          from public.registrations r
          where r.tournament_id = target_tournament_id
            and r.user_id = m.player_one
            and r.status = 'confirmed'
        )
        or (
          m.player_two is not null
          and not exists (
            select 1
            from public.registrations r
            where r.tournament_id = target_tournament_id
              and r.user_id = m.player_two
              and r.status = 'confirmed'
          )
        )
      )
  ) then
    raise exception 'Bracket contains a player without confirmed registration.';
  end if;

  -- Lock the entire bracket atomically.
  update public.matches
  set bracket_locked = true
  where tournament_id = target_tournament_id
    and bracket_locked = false;

  get diagnostics locked_count = row_count;

  if locked_count <> match_count then
    raise exception 'Not all bracket matches could be locked.';
  end if;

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
    actor_id,
    actor_role,
    action,
    entity_type,
    entity_id,
    details
  )
  values (
    auth.uid(),
    actor_role_name,
    'tournament_bracket_published',
    'tournament',
    target_tournament_id::text,
    jsonb_build_object(
      'confirmed_players', confirmed_count,
      'first_round', first_round,
      'matches_locked', locked_count
    )
  );

  return locked_count;
end;
$$;

revoke all on function public.pfc_publish_tournament_bracket(uuid)
from public, anon;

grant execute on function public.pfc_publish_tournament_bracket(uuid)
to authenticated;
