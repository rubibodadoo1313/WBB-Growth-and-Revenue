-- An allowlisted address also says who the person is and what they do, so
-- creating their login in the dashboard creates their profile automatically.
--
-- The allowlist ROWS (names, roles and email addresses) are people's personal
-- details and are deliberately not in this file: they were added directly in
-- the database. To add someone:
--   insert into public.gr_allowed_emails (email, display_name, role, note)
--   values ('person@example.com', 'Name', 'sales', 'Sales');
alter table public.gr_allowed_emails
  add column display_name text,
  add column role public.gr_role;

create function public.gr_provision_profile() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.gr_profiles (id, display_name, role)
  select new.id, a.display_name, a.role
  from public.gr_allowed_emails a
  where a.email = lower(new.email) and a.display_name is not null and a.role is not null
  on conflict (id) do nothing;
  return new;
end $$;
revoke execute on function public.gr_provision_profile() from public, anon, authenticated;

-- Inert for everyone who is not on the allowlist: the select finds no row.
create trigger gr_on_auth_user_created after insert on auth.users
  for each row execute function public.gr_provision_profile();
