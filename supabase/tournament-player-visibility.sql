-- PFC: Shared tournament visibility for authenticated players

create or replace view public.tournament_player_profiles
with (security_barrier = true)
as
select id, display_name, username, avatar_url
from public.profiles
where status = 'active';

revoke all on public.tournament_player_profiles from anon;
grant select on public.tournament_player_profiles to authenticated;

drop policy if exists
  "players see own registrations and operators see all"
  on public.registrations;

drop policy if exists
  "authenticated players see confirmed tournament participants"
  on public.registrations;

create policy "authenticated players see confirmed tournament participants"
on public.registrations
for select
to authenticated
using (
  status = 'confirmed'
  or user_id = auth.uid()
  or public.is_operator()
);

grant select on public.registrations to authenticated;

drop policy if exists
  "matches visible to participants or operators"
  on public.matches;

drop policy if exists
  "authenticated players see published tournament matches"
  on public.matches;

create policy "authenticated players see published tournament matches"
on public.matches
for select
to authenticated
using (
  bracket_locked = true
  or player_one = auth.uid()
  or player_two = auth.uid()
  or public.is_operator()
);

grant select on public.matches to authenticated;

drop policy if exists
  "scores visible to owner or operators and submitter"
  on public.scores;

drop policy if exists
  "authenticated tournament participants see verified scores"
  on public.scores;

create policy "authenticated tournament participants see verified scores"
on public.scores
for select
to authenticated
using (
  user_id = auth.uid()
  or public.is_operator()
  or (
    status = 'verified'
    and exists (
      select 1
      from public.registrations r
      where r.tournament_id = scores.tournament_id
        and r.user_id = auth.uid()
        and r.status = 'confirmed'
    )
  )
);

grant select on public.scores to authenticated;
