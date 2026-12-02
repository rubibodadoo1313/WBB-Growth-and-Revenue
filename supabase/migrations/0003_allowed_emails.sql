-- People who may sign in although their address is not on the company domain.
-- Managed by hand (SQL editor), never from the browser.
create table public.gr_allowed_emails (
  email    text primary key check (email = lower(email)),
  note     text,
  added_at timestamptz not null default now()
);
alter table public.gr_allowed_emails enable row level security;
revoke all on public.gr_allowed_emails from anon, authenticated;
-- No policies on purpose: the browser can neither read nor change the list.

-- The operations project's existing sign-in guard, unchanged except for one
-- extra way through: an address on the allowlist is accepted as well as the
-- company domain. Everything else about it is as it was.
create or replace function public.handle_new_auth_user()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_domain text := lower(split_part(coalesce(new.email, ''), '@', 2));
  v_allowed text := coalesce(current_setting('app.allowed_domain', true), 'workbeyondborder.com');
begin
  if v_domain <> lower(v_allowed)
     and not exists (select 1 from public.gr_allowed_emails a where a.email = lower(new.email)) then
    raise exception 'Sign-in is restricted to @% accounts.', v_allowed
      using errcode = 'insufficient_privilege';
  end if;

  update public.managers
     set auth_user_id = new.id
   where lower(email) = lower(new.email)
     and auth_user_id is null;

  return new;
end;
$function$;
