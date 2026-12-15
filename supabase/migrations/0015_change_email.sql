-- 0015: the admin can change the email a person signs in with.
--
-- Made for Luzee, who took over Dansh's login: the account (and so her
-- contractors, handler credit and past pitches) stays the same and only the
-- sign-in address moves. Admin only, since the sign-in address is what
-- controls an account. The password is kept; other open sessions on that
-- account are ended, so whoever was signed in has to sign in again.
-- No email addresses are written here: they are typed on the site.

create function public.gr_change_email(p_id uuid, p_email text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  e text := lower(btrim(coalesce(p_email, '')));
  old text;
  v_name text;
  v_role public.gr_role;
begin
  if not coalesce(public.gr_is_admin(), false) then
    raise exception 'Only the admin can change a sign-in email.' using errcode = '42501';
  end if;
  if e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'That email does not look right.' using errcode = '22023';
  end if;
  select lower(u.email), p.display_name, p.role into old, v_name, v_role
  from public.gr_profiles p join auth.users u on u.id = p.id
  where p.id = p_id;
  if old is null then raise exception 'No such person.' using errcode = '22023'; end if;
  if e = old then raise exception 'That is already their email.' using errcode = '22023'; end if;
  if exists (select 1 from auth.users where lower(email) = e) then
    raise exception 'That email already has its own login.' using errcode = '23505';
  end if;
  if exists (select 1 from public.gr_allowed_emails where email = e) then
    raise exception 'That email is already on the team list.' using errcode = '23505';
  end if;

  -- the login itself: already confirmed, so the new address works at once
  update auth.users
     set email = e, email_change = '', email_change_token_new = '', email_change_token_current = '',
         email_change_confirm_status = 0, updated_at = now()
   where id = p_id;
  update auth.identities
     set identity_data = identity_data || jsonb_build_object('email', e), updated_at = now()
   where user_id = p_id and provider = 'email';

  -- the sign-in list follows the login
  update public.gr_allowed_emails set email = e where email = old;
  if not found then
    insert into public.gr_allowed_emails (email, display_name, role, note)
    values (e, v_name, v_role, 'Email changed on the site');
  end if;

  -- whoever is signed in on that account signs in again (not the admin's own)
  if p_id <> auth.uid() then
    delete from auth.sessions where user_id = p_id;
  end if;
end $$;

revoke all on function public.gr_change_email(uuid, text) from public, anon;
grant execute on function public.gr_change_email(uuid, text) to authenticated;
