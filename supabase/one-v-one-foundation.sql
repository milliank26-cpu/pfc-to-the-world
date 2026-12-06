-- PFC 1v1 Foundation
-- Uses existing games, profiles, wallets and platform_settings.

begin;

-- 1. 1v1 challenge and match records
create table if not exists public.one_v_one_matches (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id),
  challenger_id uuid not null references auth.users(id),
  opponent_id uuid not null references auth.users(id),
  stake numeric(14,2) not null check (stake > 0),
  currency char(3) not null default 'UGX' check (currency = 'UGX'),
  commission_percent numeric(5,2) not null default 5.00
    check (commission_percent >= 0 and commission_percent <= 100),
  status text not null default 'pending'
    check (status in (
      'pending','accepted','declined','cancelled','in_progress',
      'awaiting_opponent','disputed','completed','forfeited','expired'
    )),
  winner_id uuid references auth.users(id),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  settled_at timestamptz,
  check (challenger_id <> opponent_id)
);

create index if not exists one_v_one_challenger_idx
  on public.one_v_one_matches(challenger_id, created_at desc);

create index if not exists one_v_one_opponent_idx
  on public.one_v_one_matches(opponent_id, created_at desc);

create index if not exists one_v_one_status_idx
  on public.one_v_one_matches(status, created_at desc);

-- 2. Match-specific escrow record
create table if not exists public.one_v_one_escrows (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null unique
    references public.one_v_one_matches(id) on delete restrict,
  challenger_stake numeric(14,2) not null check (challenger_stake > 0),
  opponent_stake numeric(14,2) not null check (opponent_stake > 0),
  total_pot numeric(14,2) not null check (total_pot > 0),
  status text not null default 'held'
    check (status in ('held','settled','refunded')),
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

-- 3. Link future 1v1 financial ledger entries to their match.
alter table public.wallet_transactions
  add column if not exists one_v_one_match_id uuid
  references public.one_v_one_matches(id) on delete restrict;

alter table public.wallet_transactions
  drop constraint if exists wallet_transactions_transaction_type_check;

alter table public.wallet_transactions
  add constraint wallet_transactions_transaction_type_check
  check (transaction_type in (
    'deposit','withdrawal','tournament_entry','tournament_win',
    'refund','adjustment','one_v_one_stake','one_v_one_win',
    'one_v_one_fee','one_v_one_refund'
  ));

create index if not exists wallet_transactions_one_v_one_idx
  on public.wallet_transactions(one_v_one_match_id);

-- 4. Access policies
alter table public.one_v_one_matches enable row level security;
alter table public.one_v_one_escrows enable row level security;

drop policy if exists "Players and operators read 1v1 matches"
  on public.one_v_one_matches;

create policy "Players and operators read 1v1 matches"
on public.one_v_one_matches for select
to authenticated
using (
  challenger_id = auth.uid()
  or opponent_id = auth.uid()
  or public.is_operator()
);

drop policy if exists "Players and operators read 1v1 escrow"
  on public.one_v_one_escrows;

create policy "Players and operators read 1v1 escrow"
on public.one_v_one_escrows for select
to authenticated
using (
  exists (
    select 1
    from public.one_v_one_matches m
    where m.id = match_id
      and (
        m.challenger_id = auth.uid()
        or m.opponent_id = auth.uid()
        or public.is_operator()
      )
  )
);

revoke all on public.one_v_one_matches from anon, authenticated;
revoke all on public.one_v_one_escrows from anon, authenticated;
grant select on public.one_v_one_matches to authenticated;
grant select on public.one_v_one_escrows to authenticated;

-- 5. Create a challenge.
create or replace function public.pfc_create_one_v_one_challenge(
  target_game_id uuid,
  target_opponent_id uuid,
  target_stake numeric
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_match_id uuid;
  v_wallet public.wallets;
  v_fee numeric(5,2);
begin
  if auth.uid() is null then
    raise exception 'Please sign in first.';
  end if;

  if target_opponent_id is null
     or target_opponent_id = auth.uid() then
    raise exception 'Choose another player as your opponent.';
  end if;

  if target_stake is null or target_stake <= 0
     or target_stake <> round(target_stake, 2) then
    raise exception 'Enter a valid stake amount.';
  end if;

  if not exists (
    select 1 from public.games
    where id = target_game_id and active = true
  ) then
    raise exception 'This game is not currently available.';
  end if;

  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and status = 'active'
  ) or not exists (
    select 1 from public.profiles
    where id = target_opponent_id and status = 'active'
  ) then
    raise exception 'Both players must have active accounts.';
  end if;

  v_wallet := public.wallet_get_my_wallet();

  select * into v_wallet
  from public.wallets
  where id = v_wallet.id
  for update;

  if v_wallet.balance - v_wallet.reserved_balance < target_stake then
    raise exception 'Your available wallet balance is too low for this stake.';
  end if;

  -- Read the configurable commission; use 5% until operator settings exist.
  select coalesce(
    (
      select (value->>'one_v_one_commission_percent')::numeric
      from public.platform_settings
      where key = 'one_v_one_commission'
    ),
    5.00
  ) into v_fee;

  if v_fee < 0 or v_fee > 100 then
    raise exception 'The configured 1v1 commission is invalid.';
  end if;

  insert into public.one_v_one_matches (
    game_id, challenger_id, opponent_id, stake, commission_percent
  )
  values (
    target_game_id, auth.uid(), target_opponent_id,
    target_stake, v_fee
  )
  returning id into v_match_id;

  return v_match_id;
end;
$$;

-- 6. Accept a challenge and lock both players' stakes.
create or replace function public.pfc_accept_one_v_one_challenge(
  target_match_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_match public.one_v_one_matches;
  v_wallet_one public.wallets;
  v_wallet_two public.wallets;
begin
  if auth.uid() is null then
    raise exception 'Please sign in first.';
  end if;

  select * into v_match
  from public.one_v_one_matches
  where id = target_match_id
  for update;

  if not found then
    raise exception 'Challenge not found.';
  end if;

  if v_match.opponent_id <> auth.uid() then
    raise exception 'Only the invited opponent can accept this challenge.';
  end if;

  if v_match.status <> 'pending' then
    raise exception 'This challenge is no longer available.';
  end if;

  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and status = 'active'
  ) then
    raise exception 'Your account must be active to accept a challenge.';
  end if;

  -- Ensure both wallets exist.
  insert into public.wallets(user_id, currency)
  values (v_match.challenger_id, 'UGX'),
         (v_match.opponent_id, 'UGX')
  on conflict (user_id, currency) do nothing;

  -- Lock both wallet rows in a consistent order.
  perform id
  from public.wallets
  where user_id in (v_match.challenger_id, v_match.opponent_id)
    and currency = 'UGX'
  order by id
  for update;

  select * into v_wallet_one
  from public.wallets
  where user_id = v_match.challenger_id and currency = 'UGX';

  select * into v_wallet_two
  from public.wallets
  where user_id = v_match.opponent_id and currency = 'UGX';

  if v_wallet_one.balance - v_wallet_one.reserved_balance < v_match.stake then
    raise exception 'The challenging player no longer has enough available funds.';
  end if;

  if v_wallet_two.balance - v_wallet_two.reserved_balance < v_match.stake then
    raise exception 'You do not have enough available funds to accept this challenge.';
  end if;

  -- Reserve both stakes. Neither player can spend these funds elsewhere.
  update public.wallets
  set reserved_balance = reserved_balance + v_match.stake,
      updated_at = now()
  where id in (v_wallet_one.id, v_wallet_two.id);

  insert into public.one_v_one_escrows (
    match_id, challenger_stake, opponent_stake, total_pot
  )
  values (
    v_match.id, v_match.stake, v_match.stake, v_match.stake * 2
  );

  update public.one_v_one_matches
  set status = 'accepted',
      accepted_at = now()
  where id = v_match.id;
end;
$$;

-- 7. Decline a pending challenge.
create or replace function public.pfc_decline_one_v_one_challenge(
  target_match_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Please sign in first.';
  end if;

  update public.one_v_one_matches
  set status = 'declined'
  where id = target_match_id
    and opponent_id = auth.uid()
    and status = 'pending';

  if not found then
    raise exception 'This challenge cannot be declined.';
  end if;
end;
$$;

-- 8. Challenger cancels before acceptance.
create or replace function public.pfc_cancel_one_v_one_challenge(
  target_match_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Please sign in first.';
  end if;

  update public.one_v_one_matches
  set status = 'cancelled'
  where id = target_match_id
    and challenger_id = auth.uid()
    and status = 'pending';

  if not found then
    raise exception 'This challenge can no longer be cancelled.';
  end if;
end;
$$;

-- 9. Function permissions.
revoke all on function public.pfc_create_one_v_one_challenge(uuid,uuid,numeric)
  from public, anon;
revoke all on function public.pfc_accept_one_v_one_challenge(uuid)
  from public, anon;
revoke all on function public.pfc_decline_one_v_one_challenge(uuid)
  from public, anon;
revoke all on function public.pfc_cancel_one_v_one_challenge(uuid)
  from public, anon;

grant execute on function public.pfc_create_one_v_one_challenge(uuid,uuid,numeric)
  to authenticated;
grant execute on function public.pfc_accept_one_v_one_challenge(uuid)
  to authenticated;
grant execute on function public.pfc_decline_one_v_one_challenge(uuid)
  to authenticated;
grant execute on function public.pfc_cancel_one_v_one_challenge(uuid)
  to authenticated;

commit;
