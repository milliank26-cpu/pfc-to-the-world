-- PFC Wallet Foundation
-- Apply this migration to an EXISTING PFC Supabase project.
-- Do not rerun supabase/schema.sql.
--
-- Initial release: UGX only, manual deposit confirmation, operator-reviewed
-- withdrawals. Balances can only be changed by the SECURITY DEFINER functions
-- in this migration. wallet_transactions is an append-only ledger.

begin;

create table if not exists public.wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  currency char(3) not null default 'UGX' check (currency = 'UGX'),
  balance numeric(14,2) not null default 0 check (balance >= 0),
  reserved_balance numeric(14,2) not null default 0
    check (reserved_balance >= 0 and reserved_balance <= balance),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, currency)
);

create table if not exists public.wallet_requests (
  id uuid primary key default gen_random_uuid(),
  wallet_id uuid not null references public.wallets(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  request_type text not null check (request_type in ('deposit','withdrawal')),
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null default 'UGX' check (currency = 'UGX'),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','cancelled')),
  payment_method text,
  payment_reference text,
  payout_method text,
  payout_account text,
  proof_path text,
  review_note text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check (
    (request_type = 'deposit' and payment_method is not null
      and payout_method is null and payout_account is null)
    or
    (request_type = 'withdrawal' and payout_method is not null
      and payout_account is not null and payment_method is null)
  )
);

create table if not exists public.wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  wallet_id uuid not null references public.wallets(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  request_id uuid unique references public.wallet_requests(id) on delete restrict,
  transaction_type text not null
    check (transaction_type in
      ('deposit','withdrawal','tournament_entry','tournament_win','refund','adjustment')),
  direction text not null check (direction in ('credit','debit')),
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null default 'UGX' check (currency = 'UGX'),
  balance_after numeric(14,2) not null check (balance_after >= 0),
  description text,
  created_at timestamptz not null default now()
);

create index if not exists wallets_user_currency_idx
  on public.wallets(user_id, currency);
create index if not exists wallet_requests_user_created_idx
  on public.wallet_requests(user_id, created_at desc);
create index if not exists wallet_requests_status_created_idx
  on public.wallet_requests(status, created_at desc);
create index if not exists wallet_transactions_user_created_idx
  on public.wallet_transactions(user_id, created_at desc);
create index if not exists wallet_transactions_wallet_created_idx
  on public.wallet_transactions(wallet_id, created_at desc);

alter table public.wallets enable row level security;
alter table public.wallet_requests enable row level security;
alter table public.wallet_transactions enable row level security;

drop policy if exists "wallet owner or finance operator reads wallets"
  on public.wallets;
create policy "wallet owner or finance operator reads wallets"
  on public.wallets for select
  using (
    user_id = auth.uid()
    or public.has_role(array['owner','operator']::public.app_role[])
  );

drop policy if exists "wallet owner or finance operator reads requests"
  on public.wallet_requests;
create policy "wallet owner or finance operator reads requests"
  on public.wallet_requests for select
  using (
    user_id = auth.uid()
    or public.has_role(array['owner','operator']::public.app_role[])
  );

drop policy if exists "wallet owner or finance operator reads transactions"
  on public.wallet_transactions;
create policy "wallet owner or finance operator reads transactions"
  on public.wallet_transactions for select
  using (
    user_id = auth.uid()
    or public.has_role(array['owner','operator']::public.app_role[])
  );

-- No direct client-side inserts, updates or deletes on financial records.
revoke all on public.wallets from anon, authenticated;
revoke all on public.wallet_requests from anon, authenticated;
revoke all on public.wallet_transactions from anon, authenticated;
grant select on public.wallets to authenticated;
grant select on public.wallet_requests to authenticated;
grant select on public.wallet_transactions to authenticated;

create or replace function public.wallet_prevent_transaction_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'Wallet ledger records are immutable';
end;
$$;

drop trigger if exists wallet_transactions_immutable
  on public.wallet_transactions;
create trigger wallet_transactions_immutable
before update or delete on public.wallet_transactions
for each row execute function public.wallet_prevent_transaction_mutation();

revoke all on function public.wallet_prevent_transaction_mutation()
  from public, anon, authenticated;

-- Create/read the signed-in player's UGX wallet.
create or replace function public.wallet_get_my_wallet()
returns public.wallets
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_wallet public.wallets;
begin
  if auth.uid() is null then
    raise exception 'Please sign in to access your wallet';
  end if;

  insert into public.wallets(user_id, currency)
  values (auth.uid(), 'UGX')
  on conflict (user_id, currency) do nothing;

  select * into v_wallet
  from public.wallets
  where user_id = auth.uid() and currency = 'UGX';

  return v_wallet;
end;
$$;

-- Player submits a deposit request. This does NOT credit the wallet.
create or replace function public.wallet_create_deposit_request(
  target_amount numeric,
  target_payment_method text,
  target_payment_reference text default null
)
returns public.wallet_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_wallet public.wallets;
  v_request public.wallet_requests;
  v_profile_status public.account_status;
begin
  if auth.uid() is null then
    raise exception 'Please sign in before requesting a deposit';
  end if;

  if target_amount is null or target_amount <= 0
     or target_amount <> round(target_amount, 2) then
    raise exception 'Enter a valid amount in UGX';
  end if;

  if length(trim(coalesce(target_payment_method, ''))) < 2 then
    raise exception 'Select a valid deposit method';
  end if;

  select status into v_profile_status
  from public.profiles where id = auth.uid();

  if v_profile_status is distinct from 'active'::public.account_status then
    raise exception 'Your account is not active';
  end if;

  v_wallet := public.wallet_get_my_wallet();

  insert into public.wallet_requests(
    wallet_id, user_id, request_type, amount, currency,
    payment_method, payment_reference
  )
  values (
    v_wallet.id, auth.uid(), 'deposit', target_amount, 'UGX',
    trim(target_payment_method), nullif(trim(coalesce(target_payment_reference,'')), '')
  )
  returning * into v_request;

  return v_request;
end;
$$;

-- Player requests a withdrawal. Funds are reserved immediately and cannot
-- be spent while the request is pending.
create or replace function public.wallet_request_withdrawal(
  target_amount numeric,
  target_payout_method text,
  target_payout_account text
)
returns public.wallet_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_wallet public.wallets;
  v_request public.wallet_requests;
  v_profile_status public.account_status;
begin
  if auth.uid() is null then
    raise exception 'Please sign in before requesting a withdrawal';
  end if;

  if target_amount is null or target_amount <= 0
     or target_amount <> round(target_amount, 2) then
    raise exception 'Enter a valid withdrawal amount';
  end if;

  if length(trim(coalesce(target_payout_method, ''))) < 2
     or length(trim(coalesce(target_payout_account, ''))) < 5 then
    raise exception 'Enter valid payout details';
  end if;

  select status into v_profile_status
  from public.profiles where id = auth.uid();

  if v_profile_status is distinct from 'active'::public.account_status then
    raise exception 'Your account is not active';
  end if;

  v_wallet := public.wallet_get_my_wallet();

  select * into v_wallet
  from public.wallets
  where id = v_wallet.id
  for update;

  if (v_wallet.balance - v_wallet.reserved_balance) < target_amount then
    raise exception 'Insufficient available wallet balance';
  end if;

  update public.wallets
  set reserved_balance = reserved_balance + target_amount,
      updated_at = now()
  where id = v_wallet.id
  returning * into v_wallet;

  insert into public.wallet_requests(
    wallet_id, user_id, request_type, amount, currency,
    payout_method, payout_account
  )
  values (
    v_wallet.id, auth.uid(), 'withdrawal', target_amount, 'UGX',
    trim(target_payout_method), trim(target_payout_account)
  )
  returning * into v_request;

  return v_request;
end;
$$;

-- Only owners/operators can approve or reject a request.
-- Approval of a deposit credits once; approval of a withdrawal debits once.
-- Rejection of a withdrawal releases its reserved funds.
create or replace function public.wallet_review_request(
  target_request_id uuid,
  decision text,
  review_note text
)
returns public.wallet_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_request public.wallet_requests;
  v_wallet public.wallets;
  v_new_balance numeric(14,2);
  v_actor_role text;
begin
  if auth.uid() is null
     or not public.has_role(array['owner','operator']::public.app_role[]) then
    raise exception 'Not authorised to review wallet requests';
  end if;

  if decision is null or decision not in ('approved','rejected') then
    raise exception 'Decision must be approved or rejected';
  end if;

  if length(trim(coalesce(review_note,''))) < 5 then
    raise exception 'A clear review note is required';
  end if;

  select * into v_request
  from public.wallet_requests
  where id = target_request_id
  for update;

  if not found then
    raise exception 'Wallet request not found';
  end if;

  if v_request.status <> 'pending' then
    raise exception 'This wallet request has already been reviewed';
  end if;

  select * into v_wallet
  from public.wallets
  where id = v_request.wallet_id
  for update;

  if not found then
    raise exception 'Wallet account not found';
  end if;

  if decision = 'approved' and v_request.request_type = 'deposit' then
    update public.wallets
    set balance = balance + v_request.amount,
        updated_at = now()
    where id = v_wallet.id
    returning balance into v_new_balance;

    insert into public.wallet_transactions(
      wallet_id, user_id, request_id, transaction_type,
      direction, amount, currency, balance_after, description
    )
    values (
      v_wallet.id, v_request.user_id, v_request.id, 'deposit',
      'credit', v_request.amount, v_request.currency, v_new_balance,
      'Wallet deposit approved'
    );

  elsif v_request.request_type = 'withdrawal' then
    if v_wallet.reserved_balance < v_request.amount then
      raise exception 'Reserved withdrawal balance is inconsistent';
    end if;

    if decision = 'approved' then
      if v_wallet.balance < v_request.amount then
        raise exception 'Wallet balance is insufficient for this withdrawal';
      end if;

      update public.wallets
      set balance = balance - v_request.amount,
          reserved_balance = reserved_balance - v_request.amount,
          updated_at = now()
      where id = v_wallet.id
      returning balance into v_new_balance;

      insert into public.wallet_transactions(
        wallet_id, user_id, request_id, transaction_type,
        direction, amount, currency, balance_after, description
      )
      values (
        v_wallet.id, v_request.user_id, v_request.id, 'withdrawal',
        'debit', v_request.amount, v_request.currency, v_new_balance,
        'Wallet withdrawal approved'
      );
    else
      update public.wallets
      set reserved_balance = reserved_balance - v_request.amount,
          updated_at = now()
      where id = v_wallet.id;
    end if;
  end if;

  update public.wallet_requests
  set status = decision,
      review_note = trim(review_note),
      reviewed_by = auth.uid(),
      reviewed_at = now()
  where id = v_request.id
  returning * into v_request;

  select role::text into v_actor_role
  from public.user_roles
  where user_id = auth.uid()
    and role in ('owner','operator')
  order by case role when 'owner' then 1 else 2 end
  limit 1;

  insert into public.audit_logs(
    actor_id, actor_role, action, entity_type, entity_id, details
  )
  values (
    auth.uid(),
    v_actor_role,
    'wallet_request_' || decision,
    'wallet_request',
    v_request.id::text,
    jsonb_build_object(
      'request_type', v_request.request_type,
      'user_id', v_request.user_id,
      'amount', v_request.amount,
      'currency', v_request.currency,
      'review_note', trim(review_note)
    )
  );

  return v_request;
end;
$$;

revoke all on function public.wallet_get_my_wallet()
  from public, anon;
revoke all on function public.wallet_create_deposit_request(numeric, text, text)
  from public, anon;
revoke all on function public.wallet_request_withdrawal(numeric, text, text)
  from public, anon;
revoke all on function public.wallet_review_request(uuid, text, text)
  from public, anon;

grant execute on function public.wallet_get_my_wallet()
  to authenticated;
grant execute on function public.wallet_create_deposit_request(numeric, text, text)
  to authenticated;
grant execute on function public.wallet_request_withdrawal(numeric, text, text)
  to authenticated;
grant execute on function public.wallet_review_request(uuid, text, text)
  to authenticated;

comment on table public.wallets is
  'PFC player wallet accounts. Balance changes only through trusted wallet functions.';
comment on table public.wallet_requests is
  'Player deposit and withdrawal requests with operator review.';
comment on table public.wallet_transactions is
  'Append-only PFC wallet ledger. Each approved request creates at most one ledger row.';

commit;
