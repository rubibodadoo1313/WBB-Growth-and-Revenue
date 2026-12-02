-- Growth & Revenue dashboard: schema, access rules and summary function.
--
-- SHARED PROJECT: this runs inside the operations project, so every object is
-- prefixed gr_ and none of it touches an operations table. The operations
-- tables are readable by the anon key; these are not (anon is revoked below).
--
-- Applied once, as a migration. It adds objects only; it never alters or
-- drops anything that already exists in the project.
--
-- Access model (enforced here, not in the browser):
--   admin   everything, and manages people
--   mgp     reads everything, edits pitches/leads/social/targets/assignments,
--           writes the monthly evaluations of the people she supervises
--   sales   (Apple, Dansh) leads, and pitches under their own contractors
--   leadgen (Rey)          leads
--   smm     (Noe)          the social log
-- Evaluations about a person are never readable by that person.

-- ---------------------------------------------------------------- people

create type public.gr_role as enum ('admin', 'mgp', 'sales', 'leadgen', 'smm');

create table public.gr_profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  role         public.gr_role not null,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

create table public.gr_contractors (
  code    text primary key,
  name    text not null,
  tracked boolean not null default true
);
insert into public.gr_contractors (code, name, tracked) values
  ('AB', 'AB', true), ('HFC', 'HFC', true), ('KPK', 'KPK', true), ('MAP', 'MAP', true),
  ('DCA', 'DCA', false), ('PNL', 'PNL', false);

-- Who looks after which contractor, and for how long. 'cover' rows let one
-- person take over another's contractors while they are away.
create table public.gr_assignments (
  id            bigint generated always as identity primary key,
  contractor_code text not null references public.gr_contractors (code),
  person_id     uuid not null references public.gr_profiles (id) on delete cascade,
  kind          text not null default 'owner' check (kind in ('owner', 'cover')),
  starts_on     date not null,
  ends_on       date,
  check (ends_on is null or ends_on >= starts_on)
);
create index gr_assignments_person_idx on public.gr_assignments (person_id, starts_on);

create table public.gr_targets (
  id        bigint generated always as identity primary key,
  metric    text not null check (metric in ('outreach', 'responded', 'warm', 'calls', 'closed')),
  value     integer not null check (value >= 0),
  starts_on date not null,
  unique (metric, starts_on)
);

-- ---------------------------------------------------------------- the data

create table public.gr_leads (
  id            bigint generated always as identity primary key,
  sourced_on    date not null,
  date_inferred boolean not null default false,
  platform      text,
  company       text,
  role_title    text,
  link          text,
  link_key      text unique,           -- normalised job link; ties pitches to a lead
  compensation  text,
  contact_name  text,
  email         text,
  source        text not null default 'import' check (source in ('import', 'manual')),
  created_by    uuid references public.gr_profiles (id),
  created_at    timestamptz not null default now()
);
create index gr_leads_sourced_idx on public.gr_leads (sourced_on);

create table public.gr_pitches (
  id            bigint generated always as identity primary key,
  lead_id       bigint references public.gr_leads (id) on delete set null,
  contractor_code text not null references public.gr_contractors (code),
  pitched_on    date not null,
  date_inferred boolean not null default false,
  platform      text,
  status        text,
  company       text,
  role_title    text,
  link          text,
  contact_name  text,
  email         text,
  notes         text,
  follow_up_on  date,
  dedupe_key    text unique,           -- stops the importer inserting a row twice
  source        text not null default 'import' check (source in ('import', 'manual')),
  created_by    uuid references public.gr_profiles (id),
  updated_by    uuid references public.gr_profiles (id),
  updated_at    timestamptz not null default now(),
  created_at    timestamptz not null default now()
);
create index gr_pitches_contractor_date_idx on public.gr_pitches (contractor_code, pitched_on);
create index gr_pitches_lead_idx on public.gr_pitches (lead_id);

-- Every status change, so history is kept instead of overwritten.
create table public.gr_pitch_events (
  id          bigint generated always as identity primary key,
  pitch_id    bigint not null references public.gr_pitches (id) on delete cascade,
  from_status text,
  to_status   text,
  by_user     uuid references public.gr_profiles (id),
  at          timestamptz not null default now()
);
create index gr_pitch_events_pitch_idx on public.gr_pitch_events (pitch_id);

create table public.gr_social_daily (
  id              bigint generated always as identity primary key,
  day             date not null,
  platform        text not null check (platform in ('Facebook', 'Instagram', 'LinkedIn')),
  followers       numeric,
  new_followers   numeric,
  impressions     numeric,
  reach           numeric,
  profile_visits  numeric,
  likes           numeric,
  comments        numeric,
  shares          numeric,
  saves           numeric,
  link_clicks     numeric,
  content_views   numeric,
  stories_views   numeric,
  updated_by      uuid references public.gr_profiles (id),
  updated_at      timestamptz not null default now(),
  unique (day, platform)
);

-- One review per month + person + evaluator + direction. 'down' is MGP
-- reviewing her team; 'up' is the team reviewing MGP, added later with no
-- schema change.
create table public.gr_evaluations (
  id           uuid primary key default gen_random_uuid(),
  month        date not null check (extract(day from month) = 1),
  subject_id   uuid not null references public.gr_profiles (id),
  evaluator_id uuid not null references public.gr_profiles (id),
  direction    text not null default 'down' check (direction in ('down', 'up')),
  ratings      jsonb not null default '{}'::jsonb,
  comments     jsonb not null default '{}'::jsonb,
  status       text not null default 'draft' check (status in ('draft', 'submitted')),
  submitted_at timestamptz,
  updated_at   timestamptz not null default now(),
  unique (month, subject_id, evaluator_id, direction)
);

-- Facts the importer records about itself: raw daily lead rows before
-- de-duplication, the data-quality report, workbook count.
create table public.gr_import_stats (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- helpers

create function public.gr_my_role() returns public.gr_role
language sql stable security definer set search_path = ''
as $$ select role from public.gr_profiles where id = auth.uid() and active $$;

create function public.gr_is_staff() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(public.gr_my_role() in ('admin', 'mgp'), false) $$;

create function public.gr_is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(public.gr_my_role() = 'admin', false) $$;

create function public.gr_my_contractors() returns setof text
language sql stable security definer set search_path = ''
as $$
  select contractor_code from public.gr_assignments
  where person_id = auth.uid()
    and starts_on <= current_date and (ends_on is null or ends_on >= current_date)
$$;

-- Stamp who changed a pitch, and keep the status history.
create function public.gr_pitch_audit() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.updated_by := auth.uid();
    new.updated_at := now();
    if new.status is distinct from old.status then
      insert into public.gr_pitch_events (pitch_id, from_status, to_status, by_user)
      values (new.id, old.status, new.status, auth.uid());
    end if;
  elsif tg_op = 'INSERT' and auth.uid() is not null then
    new.created_by := coalesce(new.created_by, auth.uid());
    new.updated_by := auth.uid();
  end if;
  return new;
end $$;
create trigger gr_pitches_audit before insert or update on public.gr_pitches
  for each row execute function public.gr_pitch_audit();

create function public.gr_touch_row() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_table_name = 'gr_social_daily' then new.updated_by := auth.uid(); end if;
  return new;
end $$;
create trigger gr_social_touch before insert or update on public.gr_social_daily
  for each row execute function public.gr_touch_row();
create trigger gr_evals_touch before update on public.gr_evaluations
  for each row execute function public.gr_touch_row();

-- ---------------------------------------------------------------- access rules

alter table public.gr_profiles      enable row level security;
alter table public.gr_contractors   enable row level security;
alter table public.gr_assignments   enable row level security;
alter table public.gr_targets       enable row level security;
alter table public.gr_leads         enable row level security;
alter table public.gr_pitches       enable row level security;
alter table public.gr_pitch_events  enable row level security;
alter table public.gr_social_daily  enable row level security;
alter table public.gr_evaluations   enable row level security;
alter table public.gr_import_stats  enable row level security;

-- profiles: any signed-in, active person can see names and roles; only an
-- admin changes them. Accounts themselves are created by an admin.
create policy gr_profiles_read on public.gr_profiles for select to authenticated using (public.gr_my_role() is not null);
create policy gr_profiles_admin_write on public.gr_profiles for all to authenticated
  using (public.gr_is_admin()) with check (public.gr_is_admin());

create policy gr_contractors_read on public.gr_contractors for select to authenticated using (public.gr_my_role() is not null);
create policy gr_contractors_admin on public.gr_contractors for all to authenticated
  using (public.gr_is_admin()) with check (public.gr_is_admin());

create policy gr_assignments_read on public.gr_assignments for select to authenticated using (public.gr_my_role() is not null);
create policy gr_assignments_staff on public.gr_assignments for all to authenticated
  using (public.gr_is_staff()) with check (public.gr_is_staff());

create policy gr_targets_read on public.gr_targets for select to authenticated using (public.gr_my_role() is not null);
create policy gr_targets_staff on public.gr_targets for all to authenticated
  using (public.gr_is_staff()) with check (public.gr_is_staff());

-- leads: sourcing and sales people read; staff and lead-gen write.
create policy gr_leads_read on public.gr_leads for select to authenticated
  using (public.gr_my_role() in ('admin', 'mgp', 'leadgen', 'sales'));
create policy gr_leads_write on public.gr_leads for all to authenticated
  using (public.gr_my_role() in ('admin', 'mgp', 'leadgen'))
  with check (public.gr_my_role() in ('admin', 'mgp', 'leadgen'));

-- pitches: staff see and change all; sales only the contractors assigned to
-- them today (including cover assignments).
create policy gr_pitches_read on public.gr_pitches for select to authenticated
  using (public.gr_is_staff() or (public.gr_my_role() = 'sales' and contractor_code in (select public.gr_my_contractors())));
create policy gr_pitches_insert on public.gr_pitches for insert to authenticated
  with check (public.gr_is_staff() or (public.gr_my_role() = 'sales' and contractor_code in (select public.gr_my_contractors())));
create policy gr_pitches_update on public.gr_pitches for update to authenticated
  using (public.gr_is_staff() or (public.gr_my_role() = 'sales' and contractor_code in (select public.gr_my_contractors())))
  with check (public.gr_is_staff() or (public.gr_my_role() = 'sales' and contractor_code in (select public.gr_my_contractors())));
create policy gr_pitches_delete on public.gr_pitches for delete to authenticated using (public.gr_is_admin());

create policy gr_pitch_events_read on public.gr_pitch_events for select to authenticated
  using (exists (select 1 from public.gr_pitches p where p.id = pitch_id));

-- social: everyone signed in can read the public numbers; Noe and staff write.
create policy gr_social_read on public.gr_social_daily for select to authenticated using (public.gr_my_role() is not null);
create policy gr_social_write on public.gr_social_daily for all to authenticated
  using (public.gr_my_role() in ('admin', 'mgp', 'smm'))
  with check (public.gr_my_role() in ('admin', 'mgp', 'smm'));

-- evaluations: the author writes; an admin reads everything; nobody reads a
-- review written about themselves.
create policy gr_evals_read on public.gr_evaluations for select to authenticated
  using (public.gr_is_admin() or (evaluator_id = auth.uid() and subject_id <> auth.uid()));
create policy gr_evals_write on public.gr_evaluations for insert to authenticated
  with check (evaluator_id = auth.uid() and subject_id <> auth.uid()
              and direction = 'down' and public.gr_my_role() = 'mgp');
create policy gr_evals_edit on public.gr_evaluations for update to authenticated
  using (evaluator_id = auth.uid() and public.gr_my_role() = 'mgp')
  with check (evaluator_id = auth.uid() and subject_id <> auth.uid()
              and direction = 'down' and public.gr_my_role() = 'mgp');

create policy gr_import_stats_staff on public.gr_import_stats for select to authenticated using (public.gr_is_staff());

-- ---------------------------------------------------------------- summary
--
-- Returns the same shape the front end read from summary.json, so the page
-- logic does not change. security definer because it aggregates every
-- contractor; it refuses anyone who is not admin or MGP.

create function public.gr_dashboard_summary() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.gr_is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  with p as (
    select c.code as c, to_char(pt.pitched_on, 'YYYY-MM') as m,
           coalesce(pt.platform, 'Unspecified') as plat,
           coalesce(pt.status, 'Unspecified') as s,
           (pt.lead_id is not null)::int as t, pt.pitched_on, pt.date_inferred
    from public.gr_pitches pt join public.gr_contractors c on c.code = pt.contractor_code
  ),
  lead_best as (
    select l.id, to_char(l.sourced_on, 'YYYY-MM') as m, coalesce(l.platform, 'Unspecified') as plat,
           count(pt.id) as np, count(distinct pt.contractor_code) as nc,
           max(case pt.status when 'Closed' then 6 when 'Scheduled DC' then 5 when 'Warm Lead' then 4
                              when 'Replied' then 3 else 1 end) as rank
    from public.gr_leads l left join public.gr_pitches pt on pt.lead_id = l.id
    group by l.id, l.sourced_on, l.platform
  )
  select jsonb_build_object(
    'meta', jsonb_build_object(
      'generated', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS'),
      'rows', (select count(*) from p),
      'contractors', coalesce((select jsonb_object_agg(c, n) from (select c, count(*) n from p group by c) x), '{}'::jsonb),
      'first', (select min(pitched_on) from p),
      'last', (select max(pitched_on) from p),
      'workbooks', coalesce((select (value)::int from public.gr_import_stats where key = 'workbooks'), 0),
      'leads', (select count(*) from public.gr_leads),
      'leads_first', (select min(sourced_on) from public.gr_leads),
      'leads_last', (select max(sourced_on) from public.gr_leads),
      'social_rows', (select count(*) from public.gr_social_daily)
    ),
    'facts', coalesce((select jsonb_agg(jsonb_build_object('m', m, 'c', c, 'p', plat, 's', s, 't', t, 'n', n) order by m, c, plat, s, t)
                       from (select m, c, plat, s, t, count(*) n from p group by m, c, plat, s, t) f), '[]'::jsonb),
    'daily', coalesce((select jsonb_agg(jsonb_build_object('d', d, 'c', c, 'n', n) order by d, c)
                       from (select pitched_on d, c, count(*) n from p where not date_inferred group by pitched_on, c) f), '[]'::jsonb),
    'weekly', coalesce((select jsonb_agg(jsonb_build_object('m', m, 'w', w, 'c', c, 'n', n) order by m, w, c)
                        from (select m, least(((extract(day from pitched_on)::int - 1) / 7) + 1, 5) w, c, count(*) n
                              from p group by m, 2, c) f), '[]'::jsonb),
    'lfacts', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                'm', m, 'p', plat, 'n', n, 'pitched', pitched, 'pitches', pitches,
                'replied', nullif(replied, 0), 'warm', nullif(warm, 0), 'calls', nullif(calls, 0), 'closed', nullif(closed, 0))) order by m, plat)
              from (select m, plat, count(*) n, count(*) filter (where np > 0) pitched, coalesce(sum(np), 0) pitches,
                           count(*) filter (where rank >= 3) replied, count(*) filter (where rank >= 4) warm,
                           count(*) filter (where rank >= 5) calls, count(*) filter (where rank >= 6) closed
                    from lead_best group by m, plat) f), '[]'::jsonb),
    'lead_daily', coalesce((select jsonb_agg(jsonb_build_object('d', d, 'n', n) order by d)
                            from (select sourced_on d, count(*) n from public.gr_leads where not date_inferred group by sourced_on) f), '[]'::jsonb),
    'lead_logged', coalesce((select value from public.gr_import_stats where key = 'lead_logged'), '[]'::jsonb),
    'lead_fan', coalesce((select jsonb_object_agg(nc::text, n) from (select nc, count(*) n from lead_best group by nc) f), '{}'::jsonb),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('r', r, 'n', n, 'rep', rep, 'won', won))
                       from (select left(role_title, 70) r, count(*) n,
                                    count(*) filter (where status in ('Replied', 'Warm Lead', 'Scheduled DC', 'Closed')) rep,
                                    count(*) filter (where status = 'Closed') won
                             from public.gr_pitches where role_title is not null group by 1 order by n desc limit 200) f), '[]'::jsonb),
    'platform_rollup', '["BossJob","External","Glassdoor","Indeed","Other"]'::jsonb,
    'funnel_order', '["Sent","Pending","Replied","Warm Lead","Scheduled DC","Closed"]'::jsonb,
    'dead_statuses', '["Lost","No Response"]'::jsonb,
    'follow_up_statuses', '["1st Follow Up","2nd Follow Up","3rd Follow Up"]'::jsonb
  ) into result;

  return result;
end $$;

revoke all on function public.gr_dashboard_summary() from public, anon;
grant execute on function public.gr_dashboard_summary() to authenticated;

-- The helper functions are for the policies, not for direct calls.
revoke all on function public.gr_my_role(), public.gr_is_staff(), public.gr_is_admin(), public.gr_my_contractors()
  from public, anon;
grant execute on function public.gr_my_role(), public.gr_is_staff(), public.gr_is_admin(), public.gr_my_contractors()
  to authenticated;

-- Nothing here is for visitors who are not signed in. Supabase grants new
-- public tables to anon by default; take that away explicitly.
revoke all on public.gr_profiles, public.gr_contractors, public.gr_assignments, public.gr_targets,
  public.gr_leads, public.gr_pitches, public.gr_pitch_events, public.gr_social_daily,
  public.gr_evaluations, public.gr_import_stats from anon;
