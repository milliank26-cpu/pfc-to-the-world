
-- ============================================================
-- PFC MATCH RESULT WORKFLOW
-- Player submission -> Opponent response -> Operator review
-- Only verified results advance tournament brackets.
-- ============================================================

-- 1. RESULT REPORTS TABLE

create table if not exists public.match_result_reports (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id),
  match_id uuid not null references public.matches(id),
  submitted_by uuid not null references auth.users(id),
  winner_id uuid not null references auth.users(id),

  player_one_score numeric(16,3) not null
    check (player_one_score >= 0),

  player_two_score numeric(16,3) not null
    check (player_two_score >= 0),

  evidence_path text,

  status text not null default 'awaiting_opponent'
    check (status in (
      'awaiting_opponent',
      'awaiting_operator',
      'disputed',
      'verified',
      'rejected'
    )),

  opponent_response text
    check (
      opponent_response is null
      or opponent_response in ('agreed','disputed')
    ),

  opponent_note text,
  opponent_evidence_path text,

  submitted_at timestamptz not null default now(),
  responded_at timestamptz,

  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  operator_note text
);

create index if not exists match_result_reports_tournament_idx
  on public.match_result_reports(tournament_id, submitted_at desc);

create index if not exists match_result_reports_match_idx
  on public.match_result_reports(match_id, submitted_at desc);

-- Only one active report per match.
-- Rejected and verified reports remain in history.

create unique index if not exists match_result_reports_one_active_per_match
  on public.match_result_reports(match_id)
  where status in (
    'awaiting_opponent',
    'awaiting_operator',
    'disputed'
  );

-- 2. ROW LEVEL SECURITY

alter table public.match_result_reports enable row level security;

drop policy if exists "match participants read result reports"
  on public.match_result_reports;

create policy "match participants read result reports"
on public.match_result_reports
for select
to authenticated
using (
  public.is_operator()
  or exists (
    select 1
    from public.matches m
    where m.id = match_result_reports.match_id
      and (
        m.player_one = auth.uid()
        or m.player_two = auth.uid()
      )
  )
);

revoke all on public.match_result_reports
  from anon, authenticated;

grant select on public.match_result_reports
  to authenticated;


-- ============================================================
-- 3. PLAYER SUBMITS RESULT
-- ============================================================

create or replace function public.pfc_submit_match_result(
  target_match_id uuid,
  reported_winner_id uuid,
  reported_player_one_score numeric,
  reported_player_two_score numeric,
  reported_evidence_path text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.matches%rowtype;
  report_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Please sign in to submit a result.';
  end if;

  if reported_player_one_score is null
     or reported_player_two_score is null
     or reported_player_one_score < 0
     or reported_player_two_score < 0
     or reported_player_one_score = reported_player_two_score then
    raise exception 'Enter valid scores. A tied result cannot be submitted.';
  end if;

  select *
  into m
  from public.matches
  where id = target_match_id
  for update;

  if not found then
    raise exception 'Match not found.';
  end if;

  if auth.uid() not in (m.player_one, m.player_two) then
    raise exception 'Only a player in this match can submit its result.';
  end if;

  if m.bracket_locked is not true then
    raise exception 'The tournament bracket must be published first.';
  end if;

  if m.status not in ('scheduled','in_progress')
     or m.winner_id is not null then
    raise exception 'This match is not available for result submission.';
  end if;

  if exists (
    select 1
    from public.match_result_reports
    where match_id = m.id
      and status in (
        'awaiting_opponent',
        'awaiting_operator',
        'disputed'
      )
  ) then
    raise exception 'An active result report already exists for this match.';
  end if;

  if reported_winner_id is null
     or reported_winner_id not in (m.player_one, m.player_two) then
    raise exception 'The reported winner must be one of the match players.';
  end if;

  if (
    reported_winner_id = m.player_one
    and reported_player_one_score <= reported_player_two_score
  ) or (
    reported_winner_id = m.player_two
    and reported_player_two_score <= reported_player_one_score
  ) then
    raise exception 'The reported winner must have the higher score.';
  end if;

  insert into public.match_result_reports (
    tournament_id,
    match_id,
    submitted_by,
    winner_id,
    player_one_score,
    player_two_score,
    evidence_path
  )
  values (
    m.tournament_id,
    m.id,
    auth.uid(),
    reported_winner_id,
    reported_player_one_score,
    reported_player_two_score,
    nullif(trim(reported_evidence_path), '')
  )
  returning id into report_id;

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
    'player',
    'match_result_submitted',
    'match',
    m.id::text,
    jsonb_build_object('report_id', report_id)
  );

  return report_id;
end;
$$;


-- ============================================================
-- 4. OPPONENT AGREES OR DISPUTES
-- ============================================================

create or replace function public.pfc_respond_match_result(
  target_report_id uuid,
  response text,
  response_note text default null,
  response_evidence_path text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.match_result_reports%rowtype;
  m public.matches%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Please sign in to respond.';
  end if;

  if response not in ('agreed','disputed') then
    raise exception 'Choose agree or dispute.';
  end if;

  select *
  into r
  from public.match_result_reports
  where id = target_report_id
  for update;

  if not found then
    raise exception 'Result report not found.';
  end if;

  select *
  into m
  from public.matches
  where id = r.match_id;

  if not found then
    raise exception 'The associated match could not be found.';
  end if;

  if m.tournament_id <> r.tournament_id then
    raise exception 'The report tournament does not match the associated match.';
  end if;

  if auth.uid() not in (m.player_one, m.player_two)
     or auth.uid() = r.submitted_by then
    raise exception 'Only the opposing player can respond to this report.';
  end if;

  if r.status <> 'awaiting_opponent' then
    raise exception 'This report is no longer awaiting an opponent response.';
  end if;

  update public.match_result_reports
  set opponent_response = response,
      opponent_note = nullif(trim(response_note), ''),
      opponent_evidence_path = nullif(trim(response_evidence_path), ''),
      responded_at = now(),
      status = case
        when response = 'agreed' then 'awaiting_operator'
        else 'disputed'
      end
  where id = target_report_id;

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
    'player',
    'match_result_opponent_response',
    'match',
    r.match_id::text,
    jsonb_build_object(
      'report_id', target_report_id,
      'response', response
    )
  );
end;
$$;


-- ============================================================
-- 5. OPERATOR VERIFIES OR REJECTS RESULT
-- ============================================================

create or replace function public.pfc_review_match_result(
  target_report_id uuid,
  decision text,
  review_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.match_result_reports%rowtype;
  m public.matches%rowtype;
  parent_match public.matches%rowtype;
begin
  if auth.uid() is null or not public.is_operator() then
    raise exception 'Only authorized operators can review match results.';
  end if;

  if decision not in ('verify','reject') then
    raise exception 'Decision must be verify or reject.';
  end if;

  select *
  into r
  from public.match_result_reports
  where id = target_report_id
  for update;

  if not found then
    raise exception 'Result report not found.';
  end if;

  if r.status not in ('awaiting_operator','disputed') then
    raise exception 'This report is not awaiting operator review.';
  end if;

  select *
  into m
  from public.matches
  where id = r.match_id
  for update;

  if not found then
    raise exception 'The associated match could not be found.';
  end if;

  if m.tournament_id <> r.tournament_id then
    raise exception 'The report tournament does not match the associated match.';
  end if;

  if decision = 'reject' then

    update public.match_result_reports
    set status = 'rejected',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        operator_note = nullif(trim(review_note), '')
    where id = target_report_id;

  else

    if m.winner_id is not null
       or m.status not in ('scheduled','in_progress') then
      raise exception 'Match has already been decided or is not reviewable.';
    end if;

    update public.match_result_reports
    set status = 'verified',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        operator_note = nullif(trim(review_note), '')
    where id = target_report_id;

    -- Update the match result.

    update public.matches
    set winner_id = r.winner_id,
        status = 'completed'
    where id = m.id;

    -- Update or insert player one verified score.

    update public.scores
    set score = r.player_one_score,
        status = 'verified',
        verified_by = auth.uid(),
        verified_at = now()
    where match_id = m.id
      and user_id = m.player_one;

    if not found then
      insert into public.scores (
        tournament_id,
        match_id,
        user_id,
        score,
        status,
        verified_by,
        verified_at
      )
      values (
        m.tournament_id,
        m.id,
        m.player_one,
        r.player_one_score,
        'verified',
        auth.uid(),
        now()
      );
    end if;

    -- Update or insert player two verified score.

    update public.scores
    set score = r.player_two_score,
        status = 'verified',
        verified_by = auth.uid(),
        verified_at = now()
    where match_id = m.id
      and user_id = m.player_two;

    if not found then
      insert into public.scores (
        tournament_id,
        match_id,
        user_id,
        score,
        status,
        verified_by,
        verified_at
      )
      values (
        m.tournament_id,
        m.id,
        m.player_two,
        r.player_two_score,
        'verified',
        auth.uid(),
        now()
      );
    end if;

    -- Advance the winner only after operator verification.

    if m.next_match_id is not null then

      select *
      into parent_match
      from public.matches
      where id = m.next_match_id
        and tournament_id = m.tournament_id
      for update;

      if not found then
        raise exception 'The next bracket match could not be found.';
      end if;

      if m.next_slot = 1 then

        if parent_match.player_one is not null
           and parent_match.player_one <> r.winner_id then
          raise exception 'The next match slot is already occupied.';
        end if;

        update public.matches
        set player_one = r.winner_id,
            status = case
              when player_two is null then 'waiting'
              else 'scheduled'
            end
        where id = parent_match.id;

      elsif m.next_slot = 2 then

        if parent_match.player_two is not null
           and parent_match.player_two <> r.winner_id then
          raise exception 'The next match slot is already occupied.';
        end if;

        update public.matches
        set player_two = r.winner_id,
            status = case
              when player_one is null then 'waiting'
              else 'scheduled'
            end
        where id = parent_match.id;

      else
        raise exception 'The bracket next-slot configuration is invalid.';
      end if;

    else

      -- No next match means this is the tournament final.

      update public.tournaments
      set status = 'completed'
      where id = m.tournament_id;

    end if;

  end if;

  -- Audit operator decision.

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
    'operator',
    case
      when decision = 'verify'
        then 'match_result_verified'
      else 'match_result_rejected'
    end,
    'match',
    r.match_id::text,
    jsonb_build_object(
      'report_id', target_report_id,
      'note', review_note
    )
  );

end;
$$;


-- ============================================================
-- 6. FUNCTION PERMISSIONS
-- ============================================================

revoke all on function public.pfc_submit_match_result(
  uuid, uuid, numeric, numeric, text
) from public, anon;

revoke all on function public.pfc_respond_match_result(
  uuid, text, text, text
) from public, anon;

revoke all on function public.pfc_review_match_result(
  uuid, text, text
) from public, anon;

grant execute on function public.pfc_submit_match_result(
  uuid, uuid, numeric, numeric, text
) to authenticated;

grant execute on function public.pfc_respond_match_result(
  uuid, text, text, text
) to authenticated;

grant execute on function public.pfc_review_match_result(
  uuid, text, text
) to authenticated;

-- ============================================================
-- END OF PFC MATCH RESULT WORKFLOW
-- ============================================================
