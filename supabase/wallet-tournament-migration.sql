-- PFC Wallet Tournament Entry
-- Additive migration: preserves the existing manual payment flow.

begin;

create or replace function public.wallet_join_tournament(
  target_tournament_id uuid
)
returns public.registrations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tournament public.tournaments;
  v_registration public.registrations;
  v_payment public.payments;
  v_wallet public.wallets;
  v_profile_status public.account_status;
  v_active_count integer;
  v_new_balance numeric(14,2);
  v_has_registration boolean;
  v_has_payment boolean;
begin
  if auth.uid() is null then
    raise exception 'Please sign in before joining a competition';
  end if;

  -- Lock the tournament to serialize all entry attempts.
  select *
  into v_tournament
  from public.tournaments
  where id = target_tournament_id
    and status = 'open'
    and access = 'public'
  for update;

  if not found then
    raise exception 'Competition is not accepting public entries';
  end if;

  if v_tournament.currency <> 'UGX' then
    raise exception 'Wallet entry currently supports UGX tournaments only';
  end if;

  select status
  into v_profile_status
  from public.profiles
  where id = auth.uid();

  if not found or v_profile_status <> 'active' then
    raise exception 'Account is not active';
  end if;

  -- Lock an existing registration, if present.
  select *
  into v_registration
  from public.registrations
  where tournament_id = v_tournament.id
    and user_id = auth.uid()
  for update;

  v_has_registration := found;

  -- Prevent paying through the wallet while a manual payment
  -- is pending, or paying twice after a verified manual payment.
  select *
  into v_payment
  from public.payments
  where tournament_id = v_tournament.id
    and user_id = auth.uid()
  order by created_at desc
  limit 1
  for update;

  v_has_payment := found;

  if v_has_payment and v_payment.status = 'verified' then
    raise exception 'Your competition entry has already been paid';
  end if;

  if v_has_payment and v_payment.status = 'pending' then
    raise exception 'You already have a pending manual payment for this competition. Resolve it first';
  end if;

  if v_has_registration
     and v_registration.status = 'confirmed' then
    raise exception 'You are already registered for this competition';
  end if;

  -- Check capacity while the tournament row remains locked.
  select count(*)
  into v_active_count
  from public.registrations
  where tournament_id = v_tournament.id
    and status in ('pending', 'confirmed')
    and user_id <> auth.uid();

  if v_active_count >= v_tournament.max_players then
    raise exception 'Competition is full';
  end if;

  -- Create the wallet if necessary, then lock it.
  insert into public.wallets(user_id, currency)
  values (auth.uid(), 'UGX')
  on conflict (user_id, currency) do nothing;

  select *
  into v_wallet
  from public.wallets
  where user_id = auth.uid()
    and currency = 'UGX'
  for update;

  if not found then
    raise exception 'Wallet account could not be loaded';
  end if;

  if v_wallet.balance - v_wallet.reserved_balance
     < v_tournament.entry_fee then
    raise exception 'Insufficient available wallet balance';
  end if;

  -- Debit and ledger entry are part of this same transaction.
  -- Free tournaments do not create zero-value ledger rows.
  if v_tournament.entry_fee > 0 then
    update public.wallets
    set balance = balance - v_tournament.entry_fee,
        updated_at = now()
    where id = v_wallet.id
    returning balance into v_new_balance;

    insert into public.wallet_transactions(
      wallet_id,
      user_id,
      transaction_type,
      direction,
      amount,
      currency,
      balance_after,
      description
    )
    values (
      v_wallet.id,
      auth.uid(),
      'tournament_entry',
      'debit',
      v_tournament.entry_fee,
      v_tournament.currency,
      v_new_balance,
      'Tournament entry: ' || v_tournament.title
    );
  end if;

  -- Confirm the existing registration or create a new one.
  if v_has_registration then
    update public.registrations
    set status = 'confirmed'
    where id = v_registration.id
    returning * into v_registration;
  else
    insert into public.registrations(
      tournament_id,
      user_id,
      status
    )
    values (
      v_tournament.id,
      auth.uid(),
      'confirmed'
    )
    returning * into v_registration;
  end if;

  insert into public.audit_logs(
    actor_id,
    action,
    entity_type,
    entity_id,
    details
  )
  values (
    auth.uid(),
    'wallet_tournament_entry',
    'registration',
    v_registration.id::text,
    jsonb_build_object(
      'tournament_id', v_tournament.id,
      'tournament_title', v_tournament.title,
      'amount', v_tournament.entry_fee,
      'currency', v_tournament.currency,
      'wallet_id', v_wallet.id
    )
  );

  return v_registration;
end;
$$;

revoke all on function public.wallet_join_tournament(uuid)
  from public, anon;

grant execute on function public.wallet_join_tournament(uuid)
  to authenticated;

comment on function public.wallet_join_tournament(uuid) is
  'Atomically charges a player wallet and confirms a tournament registration.';

commit;
