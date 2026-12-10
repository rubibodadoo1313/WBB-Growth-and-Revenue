-- Manage: add contractors, add team members, rename people, mark them as left.
--
-- Who may do what (decided 2026-12-10):
--   admin and MGP: add and edit contractors; add Sales, Lead gen and Social
--                  members; rename people; mark people as left or bring back.
--   admin only:    add, rename or change the status of a Leader or an Admin.
--   nobody:        mark themselves as left.
-- A new member's login is still created by hand in the Supabase dashboard;
-- adding them here puts their email on the allowlist with their name and role,
-- so their profile appears the moment that login exists.

-- ---------------------------------------------------------------- contractors
drop policy gr_contractors_admin on public.gr_contractors;
create policy gr_contractors_staff on public.gr_contractors for all to authenticated
  using (public.gr_is_staff()) with check (public.gr_is_staff());

alter table public.gr_contractors
  add constraint gr_contractors_code_format check (code ~ '^[A-Z0-9]{2,6}$');

-- ---------------------------------------------------------------- team
-- Everyone with a login, plus people added here who have no login yet.
-- Emails come from the sign-in records, so only staff get this list.
create function public.gr_team()
returns table (id uuid, name text, role public.gr_role, active boolean, email text, status text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.display_name, p.role, p.active, u.email::text,
         case when p.active then 'active' else 'left' end
  from public.gr_profiles p
  join auth.users u on u.id = p.id
  where public.gr_is_staff()
  union all
  select null, a.display_name, a.role, true, a.email, 'waiting'
  from public.gr_allowed_emails a
  where public.gr_is_staff() and a.display_name is not null and a.role is not null
    and not exists (select 1 from auth.users u where lower(u.email) = a.email)
$$;

create function public.gr_guard_team_change(target_role public.gr_role) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.gr_is_staff() then
    raise exception 'Only the admin or the team leader can change the team.' using errcode = '42501';
  end if;
  if target_role in ('admin', 'mgp') and not public.gr_is_admin() then
    raise exception 'Only the admin can add or change a Leader or an Admin.' using errcode = '42501';
  end if;
end $$;

create function public.gr_add_member(p_email text, p_name text, p_role public.gr_role) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  e text := lower(btrim(coalesce(p_email, '')));
  n text := btrim(coalesce(p_name, ''));
  uid uuid;
begin
  perform public.gr_guard_team_change(p_role);
  if e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'That email does not look right.' using errcode = '22023';
  end if;
  if n = '' then
    raise exception 'Give their name.' using errcode = '22023';
  end if;
  -- names label people everywhere on the site, so two active people cannot share one
  if exists (select 1 from public.gr_profiles where lower(display_name) = lower(n) and active)
     or exists (select 1 from public.gr_allowed_emails a where lower(a.display_name) = lower(n)
                and not exists (select 1 from auth.users u where lower(u.email) = a.email)) then
    raise exception 'Someone on the team already has the name %.', n using errcode = '23505';
  end if;
  if exists (select 1 from public.gr_allowed_emails where email = e) then
    raise exception 'That email is already on the team list.' using errcode = '23505';
  end if;
  insert into public.gr_allowed_emails (email, display_name, role, note)
  values (e, n, p_role, 'Added on the site');
  -- if their login already exists, they get their profile now
  select id into uid from auth.users where lower(email) = e;
  if uid is not null then
    insert into public.gr_profiles (id, display_name, role) values (uid, n, p_role)
    on conflict (id) do nothing;
    return 'ready';
  end if;
  return 'waiting';
end $$;

create function public.gr_rename_member(p_id uuid, p_name text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  n text := btrim(coalesce(p_name, ''));
  target public.gr_role;
begin
  select role into target from public.gr_profiles where id = p_id;
  if target is null then raise exception 'No such person.' using errcode = '22023'; end if;
  if p_id <> auth.uid() then perform public.gr_guard_team_change(target);
  elsif not public.gr_is_staff() then raise exception 'Only the admin or the team leader can rename people.' using errcode = '42501';
  end if;
  if n = '' then raise exception 'Give a name.' using errcode = '22023'; end if;
  if exists (select 1 from public.gr_profiles where lower(display_name) = lower(n) and active and id <> p_id) then
    raise exception 'Someone on the team already has the name %.', n using errcode = '23505';
  end if;
  update public.gr_profiles set display_name = n where id = p_id;
  update public.gr_allowed_emails set display_name = n
  where email = (select lower(email) from auth.users where id = p_id);
end $$;

create function public.gr_set_member_active(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare target public.gr_role;
begin
  select role into target from public.gr_profiles where id = p_id;
  if target is null then raise exception 'No such person.' using errcode = '22023'; end if;
  perform public.gr_guard_team_change(target);
  if p_id = auth.uid() then
    raise exception 'You cannot mark yourself as left.' using errcode = '42501';
  end if;
  update public.gr_profiles set active = p_active where id = p_id;
end $$;

-- Take back someone added by mistake, before their login exists.
create function public.gr_remove_invite(p_email text) returns void
language plpgsql security definer set search_path = ''
as $$
declare r public.gr_role;
begin
  select role into r from public.gr_allowed_emails where email = lower(btrim(p_email));
  if r is null then return; end if;
  perform public.gr_guard_team_change(r);
  if exists (select 1 from auth.users where lower(email) = lower(btrim(p_email))) then
    raise exception 'Their login already exists; mark them as left instead.' using errcode = '22023';
  end if;
  delete from public.gr_allowed_emails where email = lower(btrim(p_email));
end $$;

revoke all on function public.gr_team(), public.gr_guard_team_change(public.gr_role),
  public.gr_add_member(text, text, public.gr_role), public.gr_rename_member(uuid, text),
  public.gr_set_member_active(uuid, boolean), public.gr_remove_invite(text) from public, anon;
grant execute on function public.gr_team(), public.gr_add_member(text, text, public.gr_role),
  public.gr_rename_member(uuid, text), public.gr_set_member_active(uuid, boolean),
  public.gr_remove_invite(text) to authenticated;
