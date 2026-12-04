-- Rey's and Noe's dashboards: leads and social days can be added, edited and
-- (softly) deleted from the site, and Rey can see how his leads performed
-- without being able to read anyone's pitches.

-- ---------------------------------------------------------------- link keys
-- The same normalisation the importer uses (tools/linkkey.py), so a lead added
-- on the site matches its pitches exactly as an imported one does.
create function public.gr_link_key(url text) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  u text;
  m text;
begin
  if url is null then return null; end if;
  u := lower(btrim(url));
  if position('onlinejobs' in u) > 0 then u := regexp_replace(u, '[#?].*$', ''); end if;
  m := substring(u from 'currentjobid=(\d+)');
  if m is not null then return 'li:' || m; end if;
  m := substring(u from '/jobs/view/(?:[^/]*-)?(\d{6,})');
  if m is not null then return 'li:' || m; end if;
  u := rtrim(regexp_replace(u, 'https?://(www\.)?', '', 'g'), '/');
  return nullif(u, '');
end $$;

-- ---------------------------------------------------------------- leads
alter table public.gr_leads
  add column deleted_at timestamptz,
  add column deleted_by uuid references public.gr_profiles (id),
  add column updated_by uuid references public.gr_profiles (id),
  add column updated_at timestamptz;

create function public.gr_lead_stamp() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.link_key := public.gr_link_key(new.link);
  if tg_op = 'INSERT' then
    if auth.uid() is not null then new.created_by := coalesce(new.created_by, auth.uid()); end if;
  else
    new.updated_by := auth.uid();
    new.updated_at := now();
    if new.deleted_at is not null and old.deleted_at is null then
      new.deleted_by := auth.uid();
    elsif new.deleted_at is null then
      new.deleted_by := null;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.gr_lead_stamp() from public, anon, authenticated;
create trigger gr_leads_stamp before insert or update on public.gr_leads
  for each row execute function public.gr_lead_stamp();

-- A pitch typed on the site finds its lead by job link, as imported ones do.
create function public.gr_pitch_link_lead() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.lead_id is null and new.link is not null then
    select id into new.lead_id from public.gr_leads
    where link_key = public.gr_link_key(new.link) and deleted_at is null;
  end if;
  return new;
end $$;
revoke execute on function public.gr_pitch_link_lead() from public, anon, authenticated;
create trigger gr_pitches_link_lead before insert or update of link on public.gr_pitches
  for each row execute function public.gr_pitch_link_lead();

-- Leads with how far each got. security definer so Rey sees outcomes without
-- being able to read the pitches themselves; only staff and lead generation
-- get rows.
drop view public.gr_lead_overview;

create function public.gr_lead_rows()
returns table (id bigint, d date, inf boolean, p text, co text, r text, l text, cp text,
               n text, e text, np int, nc int, bo text)
language sql stable security definer set search_path = ''
as $$
  select l.id, l.sourced_on, l.date_inferred, l.platform, l.company, l.role_title, l.link,
         l.compensation, l.contact_name, l.email,
         count(pt.id)::int, count(distinct pt.contractor_code)::int,
         case
           when count(pt.id) = 0 then null
           else case max(case pt.status when 'Closed' then 6 when 'Scheduled DC' then 5
                                       when 'Warm Lead' then 4 when 'Replied' then 3 else 1 end)
                  when 6 then 'Closed' when 5 then 'Scheduled DC' when 4 then 'Warm Lead'
                  when 3 then 'Replied' else 'Pitched' end
         end
  from public.gr_leads l
  left join public.gr_pitches pt on pt.lead_id = l.id and pt.deleted_at is null
  where l.deleted_at is null
    and (public.gr_is_staff() or public.gr_my_role() = 'leadgen')
  group by l.id
$$;
revoke all on function public.gr_lead_rows() from public, anon;
grant execute on function public.gr_lead_rows() to authenticated;

-- The import report (tracker completeness) is useful to Rey too.
drop policy gr_import_stats_staff on public.gr_import_stats;
create policy gr_import_stats_read on public.gr_import_stats for select to authenticated
  using (public.gr_is_staff() or public.gr_my_role() = 'leadgen');

-- ---------------------------------------------------------------- social
alter table public.gr_social_daily
  add column deleted_at timestamptz,
  add column deleted_by uuid references public.gr_profiles (id);

create or replace function public.gr_touch_row() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_table_name = 'gr_social_daily' then
    new.updated_by := auth.uid();
    if new.deleted_at is null then
      new.deleted_by := null;
    elsif tg_op = 'INSERT' then
      new.deleted_by := auth.uid();
    elsif old.deleted_at is null then
      new.deleted_by := auth.uid();
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- summary
-- Staff: everything. Sales: their own contractors' pitches. Lead generation:
-- the lead figures only (how leads fared, never individual pitches).

create or replace function public.gr_dashboard_summary() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb;
  who public.gr_role := public.gr_my_role();
  staff boolean := public.gr_is_staff();
  pitch_ok boolean;
  lead_ok boolean;
begin
  if who is null or who not in ('admin', 'mgp', 'sales', 'leadgen') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  pitch_ok := staff or who = 'sales';
  lead_ok := staff or who = 'leadgen';

  with p as (
    select c.code as c, to_char(pt.pitched_on, 'YYYY-MM') as m,
           coalesce(pt.platform, 'Unspecified') as plat,
           coalesce(pt.status, 'Unspecified') as s,
           (pt.lead_id is not null)::int as t, pt.pitched_on, pt.date_inferred,
           pt.role_title, pt.status
    from public.gr_pitches pt join public.gr_contractors c on c.code = pt.contractor_code
    where pitch_ok and pt.deleted_at is null
      and (staff or pt.contractor_code in (select public.gr_my_contractors()))
  ),
  lead_best as (
    select l.id, to_char(l.sourced_on, 'YYYY-MM') as m, coalesce(l.platform, 'Unspecified') as plat,
           count(pt.id) as np, count(distinct pt.contractor_code) as nc,
           max(case pt.status when 'Closed' then 6 when 'Scheduled DC' then 5 when 'Warm Lead' then 4
                              when 'Replied' then 3 else 1 end) as rank
    from public.gr_leads l left join public.gr_pitches pt on pt.lead_id = l.id and pt.deleted_at is null
    where lead_ok and l.deleted_at is null
    group by l.id, l.sourced_on, l.platform
  )
  select jsonb_build_object(
    'meta', jsonb_build_object(
      'generated', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS'),
      'rows', (select count(*) from p),
      'contractors', coalesce((select jsonb_object_agg(c, n) from (select c, count(*) n from p group by c) x), '{}'::jsonb),
      'first', (select min(pitched_on) from p),
      'last', (select max(pitched_on) from p),
      'workbooks', coalesce((select (value)::int from public.gr_import_stats where key = 'workbooks' and staff), 0),
      'leads', (select count(*) from public.gr_leads where lead_ok and deleted_at is null),
      'leads_first', (select min(sourced_on) from public.gr_leads where lead_ok and deleted_at is null),
      'leads_last', (select max(sourced_on) from public.gr_leads where lead_ok and deleted_at is null),
      'social_rows', (select count(*) from public.gr_social_daily where staff and deleted_at is null)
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
                            from (select sourced_on d, count(*) n from public.gr_leads
                                  where lead_ok and deleted_at is null and not date_inferred group by sourced_on) f), '[]'::jsonb),
    'lead_logged', case when lead_ok then coalesce((select value from public.gr_import_stats where key = 'lead_logged'), '[]'::jsonb) else '[]'::jsonb end,
    'lead_fan', coalesce((select jsonb_object_agg(nc::text, n) from (select nc, count(*) n from lead_best group by nc) f), '{}'::jsonb),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('r', r, 'n', n, 'rep', rep, 'won', won))
                       from (select left(role_title, 70) r, count(*) n,
                                    count(*) filter (where status in ('Replied', 'Warm Lead', 'Scheduled DC', 'Closed')) rep,
                                    count(*) filter (where status = 'Closed') won
                             from p where role_title is not null group by 1 order by n desc limit 200) f), '[]'::jsonb),
    'platform_rollup', '["BossJob","External","Glassdoor","Indeed","Other"]'::jsonb,
    'funnel_order', '["Sent","Pending","Replied","Warm Lead","Scheduled DC","Closed"]'::jsonb,
    'dead_statuses', '["Lost","No Response"]'::jsonb,
    'follow_up_statuses', '["1st Follow Up","2nd Follow Up","3rd Follow Up"]'::jsonb
  ) into result;

  return result;
end $$;
