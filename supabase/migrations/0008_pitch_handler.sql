-- Who handled a pitch, recorded on the pitch itself. Separate from the
-- contractor it was made under: when someone is away or leaves, whoever covers
-- logs the work under their own name, under the same contractor.
--
-- Imported pitches stay "not recorded" (null): the old sheets never said who
-- handled each one. Person-level figures still follow contractor ownership.

alter table public.gr_pitches
  add column handled_by uuid references public.gr_profiles (id);

create index gr_pitches_handled_by_idx on public.gr_pitches (handled_by) where handled_by is not null;

-- Only people who actually pitch can be named as the handler.
create function public.gr_pitch_check_handler() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.handled_by is not null
     and (tg_op = 'INSERT' or new.handled_by is distinct from old.handled_by)
     and not exists (select 1 from public.gr_profiles
                     where id = new.handled_by and role in ('sales', 'mgp')) then
    raise exception 'The handler must be someone who pitches (sales or the team leader).'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke execute on function public.gr_pitch_check_handler() from public, anon, authenticated;

create trigger gr_pitches_check_handler before insert or update of handled_by on public.gr_pitches
  for each row execute function public.gr_pitch_check_handler();
