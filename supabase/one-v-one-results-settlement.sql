begin;

create table if not exists public.one_v_one_result_reports (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null unique
    references public.one_v_one_matches(id) on delete restrict,
  reported_by uuid not null references auth.users(id),
  winner_id uuid not null references auth.users(id),
  result_note text,
  response_note text,
  operator_note text,
  status text not null default 'awaiting_opponent'
    check (status in ('awaiting_opponent','agreed','disputed','verified')),
  challenger_evidence_path text,
  opponent_evidence_path text,
  submitted_at timestamptz not null default now(),
  responded_at timestamptz,
  reviewed_at timestamptz
);

create index if not exists one_v_one_reports_status_idx
on public.one_v_one_result_reports(status);

create table if not exists public.platform_revenue (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null unique
    references public.one_v_one_matches(id),
  amount numeric(14,2) not null check (amount >= 0),
  currency char(3) not null default 'UGX',
  description text not null,
  created_at timestamptz not null default now()
);

alter table public.one_v_one_result_reports enable row level security;
alter table public.platform_revenue enable row level security;

drop policy if exists one_v_one_reports_participants
on public.one_v_one_result_reports;

create policy one_v_one_reports_participants
on public.one_v_one_result_reports
for select to authenticated
using (
  exists (
    select 1 from public.one_v_one_matches m
    where m.id = match_id
    and (
      m.challenger_id = auth.uid()
      or m.opponent_id = auth.uid()
      or public.is_operator()
    )
  )
);

drop policy if exists platform_revenue_operator_read
on public.platform_revenue;

create policy platform_revenue_operator_read
on public.platform_revenue
for select to authenticated
using (public.is_operator());

revoke all on public.one_v_one_result_reports from anon, authenticated;
revoke all on public.platform_revenue from anon, authenticated;
grant select on public.one_v_one_result_reports to authenticated;
grant select on public.platform_revenue to authenticated;

-- Atomic settlement: both stakes are deducted from player balances,
-- reservations are released, winner receives the net prize,
-- and PFC revenue is recorded exactly once.

create or replace function public.pfc_settle_one_v_one_match(
  target_match_id uuid,
  target_winner_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.one_v_one_matches%rowtype;
  v_escrow public.one_v_one_escrows%rowtype;
  v_ch_wallet public.wallets%rowtype;
  v_op_wallet public.wallets%rowtype;
  v_winner_wallet public.wallets%rowtype;
  v_fee numeric(14,2);
  v_prize numeric(14,2);
begin
  select * into v_match
  from public.one_v_one_matches
  where id = target_match_id
  for update;

  if not found then
    raise exception 'Match not found.';
  end if;

  if target_winner_id not in (v_match.challenger_id, v_match.opponent_id) then
    raise exception 'Winner must be one of the match participants.';
  end if;

  select * into v_escrow
  from public.one_v_one_escrows
  where match_id = target_match_id
  for update;

  if not found then
    raise exception 'Match escrow not found.';
  end if;

  -- Idempotency guard.
  if v_escrow.status = 'settled' then
    return;
  end if;

  if v_escrow.status <> 'held' then
    raise exception 'Escrow is not available for settlement.';
  end if;

  perform 1
  from public.wallets
  where user_id in (v_match.challenger_id, v_match.opponent_id)
    and currency = 'UGX'
  order by id
  for update;

  select * into v_ch_wallet
  from public.wallets
  where user_id = v_match.challenger_id and currency = 'UGX';

  select * into v_op_wallet
  from public.wallets
  where user_id = v_match.opponent_id and currency = 'UGX';

  if v_ch_wallet.id is null or v_op_wallet.id is null then
    raise exception 'A participant wallet could not be found.';
  end if;

  if v_ch_wallet.balance < v_escrow.challenger_stake
     or v_ch_wallet.reserved_balance < v_escrow.challenger_stake
     or v_op_wallet.balance < v_escrow.opponent_stake
     or v_op_wallet.reserved_balance < v_escrow.opponent_stake then
    raise exception 'Escrow reservation is inconsistent. Contact PFC support.';
  end if;

  v_fee := round(
    v_escrow.total_pot * v_match.commission_percent / 100,
    2
  );

  v_prize := v_escrow.total_pot - v_fee;

  update public.wallets
  set balance = balance - v_escrow.challenger_stake,
      reserved_balance = reserved_balance - v_escrow.challenger_stake
  where id = v_ch_wallet.id;

  update public.wallets
  set balance = balance - v_escrow.opponent_stake,
      reserved_balance = reserved_balance - v_escrow.opponent_stake
  where id = v_op_wallet.id;

  select * into v_ch_wallet
  from public.wallets where id = v_ch_wallet.id;

  select * into v_op_wallet
  from public.wallets where id = v_op_wallet.id;

  insert into public.wallet_transactions (
    wallet_id, user_id, transaction_type, direction,
    amount, currency, balance_after, description,
    one_v_one_match_id
  ) values
  (
    v_ch_wallet.id, v_match.challenger_id, 'one_v_one_stake',
    'debit', v_escrow.challenger_stake, 'UGX',
    v_ch_wallet.balance, '1v1 match stake',
    target_match_id
  ),
  (
    v_op_wallet.id, v_match.opponent_id, 'one_v_one_stake',
    'debit', v_escrow.opponent_stake, 'UGX',
    v_op_wallet.balance, '1v1 match stake',
    target_match_id
  );

  select * into v_winner_wallet
  from public.wallets
  where user_id = target_winner_id and currency = 'UGX'
  for update;

  update public.wallets
  set balance = balance + v_prize
  where id = v_winner_wallet.id
  returning * into v_winner_wallet;

  insert into public.wallet_transactions (
    wallet_id, user_id, transaction_type, direction,
    amount, currency, balance_after, description,
    one_v_one_match_id
  ) values (
    v_winner_wallet.id, target_winner_id, 'one_v_one_win',
    'credit', v_prize, 'UGX',
    v_winner_wallet.balance, '1v1 match prize',
    target_match_id
  );

  insert into public.platform_revenue (
    match_id, amount, currency, description
  ) values (
    target_match_id, v_fee, 'UGX', '1v1 platform commission'
  );

  update public.one_v_one_escrows
  set status = 'settled', settled_at = now()
  where id = v_escrow.id;
end;
$$;

-- Player submits a result without evidence.
create or replace function public.pfc_submit_one_v_one_result(
  target_match_id uuid,
  target_winner_id uuid,
  target_result_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.one_v_one_matches%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Please sign in.';
  end if;

  select * into v_match
  from public.one_v_one_matches
  where id = target_match_id
  for update;

  if not found then
    raise exception 'Match not found.';
  end if;

  if auth.uid() not in (v_match.challenger_id, v_match.opponent_id) then
    raise exception 'You are not a participant in this match.';
  end if;

  if v_match.status not in ('accepted','in_progress') then
    raise exception 'This match cannot receive a result now.';
  end if;

  if target_winner_id not in (v_match.challenger_id, v_match.opponent_id) then
    raise exception 'Select a valid match participant as winner.';
  end if;

  insert into public.one_v_one_result_reports (
    match_id, reported_by, winner_id, result_note
  ) values (
    target_match_id, auth.uid(), target_winner_id,
    left(target_result_note, 1000)
  );

  update public.one_v_one_matches
  set status = 'awaiting_opponent',
      winner_id = target_winner_id
  where id = target_match_id;
end;
$$;

-- Opponent agrees or disputes.
create or replace function public.pfc_respond_one_v_one_result(
  target_match_id uuid,
  target_response text,
  target_response_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.one_v_one_matches%rowtype;
  v_report public.one_v_one_result_reports%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Please sign in.';
  end if;

  if target_response not in ('agreed','disputed') then
    raise exception 'Invalid response.';
  end if;

  select * into v_match
  from public.one_v_one_matches
  where id = target_match_id
  for update;

  if not found or v_match.status <> 'awaiting_opponent' then
    raise exception 'This result is no longer awaiting a response.';
  end if;

  select * into v_report
  from public.one_v_one_result_reports
  where match_id = target_match_id
  for update;

  if auth.uid() not in (v_match.challenger_id, v_match.opponent_id)
     or auth.uid() = v_report.reported_by then
    raise exception 'Only the opposing player can respond.';
  end if;

  update public.one_v_one_result_reports
  set status = target_response,
      response_note = left(target_response_note, 1000),
      responded_at = now()
  where id = v_report.id;

  if target_response = 'agreed' then
    perform public.pfc_settle_one_v_one_match(
      target_match_id, v_report.winner_id
    );

    update public.one_v_one_matches
    set status = 'completed',
        winner_id = v_report.winner_id,
        settled_at = now()
    where id = target_match_id;
  else
    update public.one_v_one_matches
    set status = 'disputed'
    where id = target_match_id;
  end if;
end;
$$;

-- Save evidence after a dispute. Each player uploads their own file.
create or replace function public.pfc_submit_one_v_one_evidence(
  target_match_id uuid,
  target_evidence_path text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.one_v_one_matches%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Please sign in.';
  end if;

  select * into v_match
  from public.one_v_one_matches
  where id = target_match_id
  for update;

  if not found or v_match.status <> 'disputed' then
    raise exception 'Evidence can only be submitted for disputed matches.';
  end if;

  if auth.uid() not in (v_match.challenger_id, v_match.opponent_id) then
    raise exception 'You are not a participant in this match.';
  end if;

  if target_evidence_path not like
    target_match_id::text || '/' || auth.uid()::text || '/%' then
    raise exception 'Invalid evidence file path.';
  end if;

  if auth.uid() = v_match.challenger_id then
    update public.one_v_one_result_reports
    set challenger_evidence_path = target_evidence_path
    where match_id = target_match_id;
  else
    update public.one_v_one_result_reports
    set opponent_evidence_path = target_evidence_path
    where match_id = target_match_id;
  end if;
end;
$$;

-- Operator resolves a dispute only after both players submit evidence.
create or replace function public.pfc_review_one_v_one_dispute(
  target_match_id uuid,
  target_winner_id uuid,
  target_operator_note text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.one_v_one_matches%rowtype;
  v_report public.one_v_one_result_reports%rowtype;
begin
  if not public.is_operator() then
    raise exception 'Operator access required.';
  end if;

  select * into v_match
  from public.one_v_one_matches
  where id = target_match_id
  for update;

  if not found or v_match.status <> 'disputed' then
    raise exception 'This match is not awaiting dispute review.';
  end if;

  select * into v_report
  from public.one_v_one_result_reports
  where match_id = target_match_id
  for update;

  if v_report.challenger_evidence_path is null
     or v_report.opponent_evidence_path is null then
    raise exception 'Both players must submit evidence before review.';
  end if;

  if target_winner_id not in (v_match.challenger_id, v_match.opponent_id) then
    raise exception 'Select a valid winner.';
  end if;

  perform public.pfc_settle_one_v_one_match(
    target_match_id, target_winner_id
  );

  update public.one_v_one_result_reports
  set status = 'verified',
      winner_id = target_winner_id,
      operator_note = left(target_operator_note, 2000),
      reviewed_at = now()
  where id = v_report.id;

  update public.one_v_one_matches
  set status = 'completed',
      winner_id = target_winner_id,
      settled_at = now()
  where id = target_match_id;
end;
$$;

-- Voluntary quit/forfeit after acceptance.
create or replace function public.pfc_forfeit_one_v_one_match(
  target_match_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.one_v_one_matches%rowtype;
  v_winner uuid;
begin
  if auth.uid() is null then
    raise exception 'Please sign in.';
  end if;

  select * into v_match
  from public.one_v_one_matches
  where id = target_match_id
  for update;

  if not found
     or v_match.status not in ('accepted','in_progress') then
    raise exception 'This match cannot be forfeited now.';
  end if;

  if auth.uid() = v_match.challenger_id then
    v_winner := v_match.opponent_id;
  elsif auth.uid() = v_match.opponent_id then
    v_winner := v_match.challenger_id;
  else
    raise exception 'You are not a participant in this match.';
  end if;

  perform public.pfc_settle_one_v_one_match(
    target_match_id, v_winner
  );

  update public.one_v_one_matches
  set status = 'forfeited',
      winner_id = v_winner,
      settled_at = now()
  where id = target_match_id;
end;
$$;

revoke all on function public.pfc_settle_one_v_one_match(uuid,uuid) from public, anon, authenticated;

revoke all on function public.pfc_submit_one_v_one_result(uuid,uuid,text) from public, anon;
revoke all on function public.pfc_respond_one_v_one_result(uuid,text,text) from public, anon;
revoke all on function public.pfc_submit_one_v_one_evidence(uuid,text) from public, anon;
revoke all on function public.pfc_review_one_v_one_dispute(uuid,uuid,text) from public, anon;
revoke all on function public.pfc_forfeit_one_v_one_match(uuid) from public, anon;

grant execute on function public.pfc_submit_one_v_one_result(uuid,uuid,text) to authenticated;
grant execute on function public.pfc_respond_one_v_one_result(uuid,text,text) to authenticated;
grant execute on function public.pfc_submit_one_v_one_evidence(uuid,text) to authenticated;
grant execute on function public.pfc_review_one_v_one_dispute(uuid,uuid,text) to authenticated;
grant execute on function public.pfc_forfeit_one_v_one_match(uuid) to authenticated;

-- Private evidence bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'one-v-one-evidence',
  'one-v-one-evidence',
  false,
  10485760,
  array['image/jpeg','image/png','image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists one_v_one_evidence_upload
on storage.objects;

create policy one_v_one_evidence_upload
on storage.objects
for insert to authenticated
with check (
  bucket_id = 'one-v-one-evidence'
  and exists (
    select 1
    from public.one_v_one_matches m
    where m.id::text = (storage.foldername(name))[1]
      and (storage.foldername(name))[2] = auth.uid()::text
      and m.status = 'disputed'
      and auth.uid() in (m.challenger_id, m.opponent_id)
  )
);

drop policy if exists one_v_one_evidence_read
on storage.objects;

create policy one_v_one_evidence_read
on storage.objects
for select to authenticated
using (
  bucket_id = 'one-v-one-evidence'
  and exists (
    select 1
    from public.one_v_one_matches m
    where m.id::text = (storage.foldername(name))[1]
      and (
        auth.uid() in (m.challenger_id, m.opponent_id)
        or public.is_operator()
      )
  )
);

commit;
