-- 0021: Lead Gen by week, and by the contractors a lead was pitched under.
--
-- * gr_lead_page takes p_from / p_to (a week's first and last day) and
--   p_under (contractor codes: only leads pitched under any of them,
--   Pending included).
-- * gr_lead_usage takes p_from / p_to.
-- * gr_dashboard_summary's lfacts gain 'w' (week of the month, days 1-7 =
--   Week 1 ... 29 to the end = Week 5), so the cards can show one week.
--   Rows are now one per month, week and platform; summing by month gives
--   what it gave before.
-- Read-only functions: no table or row changes.

drop function if exists public.gr_lead_page(text, text, text, text[], bigint[], integer, integer, text);

create function public.gr_lead_page(
  p_view text default 'all', p_q text default null, p_month text default null, p_codes text[] default null,
  p_ids bigint[] default null, p_offset integer default 0, p_limit integer default 150, p_sort text default null,
  p_from date default null, p_to date default null, p_under text[] default null)
returns table(id bigint, d date, inf boolean, p text, co text, r text, l text, cp text, n text, e text, nt text, nn integer, st jsonb, total bigint)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  vw text := coalesce(nullif(p_view, ''), 'all');
  q text := nullif(lower(btrim(coalesce(p_q, ''))), '');
  m0 date := case when p_month ~ '^\d{4}-\d{2}$' then to_date(p_month || '-01', 'YYYY-MM-DD') end;
  lim int := least(greatest(coalesce(p_limit, 150), 1), 500);
  off int := greatest(coalesce(p_offset, 0), 0);
  -- oldest first? as asked, else the list's usual order
  up boolean := case p_sort when 'old' then true when 'new' then false else coalesce(nullif(p_view, ''), 'all') = 'open' end;
  under text[] := case when cardinality(p_under) > 0 then p_under end;
  tracked text[];
  codes text[];
  page bigint[];
  tot bigint;
begin
  if not (coalesce(public.gr_is_staff(), false)
          or public.gr_my_role() = any (array['sales', 'leadgen']::public.gr_role[])) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select coalesce(array_agg(c.code), '{}') into tracked from public.gr_contractors c where c.tracked;
  codes := coalesce(p_codes, tracked);

  with lv as (
    select g.id, g.sourced_on from public.gr_leads g
    where g.deleted_at is null
      and (p_ids is null or g.id = any (p_ids))
      and (m0 is null or (g.sourced_on >= m0 and g.sourced_on < (m0 + interval '1 month')::date))
      and (p_from is null or g.sourced_on >= p_from)
      and (p_to is null or g.sourced_on <= p_to)
      and (under is null or exists (select 1 from public.gr_pitches u
                                    where u.lead_id = g.id and u.deleted_at is null and u.contractor_code = any (under)))
      and (q is null or strpos(lower(coalesce(g.company, '') || ' ' || coalesce(g.role_title, '') || ' ' || coalesce(g.platform, '') || ' ' || coalesce(g.notes, '')), q) > 0
           or exists (select 1 from public.gr_lead_comments c where c.lead_id = g.id and c.deleted_at is null and strpos(lower(c.body), q) > 0))
  ),
  pa as (
    select pt.lead_id, array_agg(distinct pt.contractor_code) used,
           max(case pt.status when 'Closed' then 6 when 'Scheduled DC' then 5 when 'Warm Lead' then 4
                              when 'Replied' then 3 else 1 end) filter (where pt.status is distinct from 'Pending') best
    from public.gr_pitches pt join lv on lv.id = pt.lead_id
    where vw <> 'all' and pt.deleted_at is null
    group by pt.lead_id
  ),
  sk as (
    select s.lead_id, array_agg(s.contractor_code) used
    from public.gr_lead_skips s join lv on lv.id = s.lead_id
    where vw <> 'all'
    group by s.lead_id
  ),
  s as (
    select lv.id, lv.sourced_on, coalesce(pa.used, '{}') || coalesce(sk.used, '{}') used, coalesce(pa.best, 0) best
    from lv left join pa on pa.lead_id = lv.id left join sk on sk.lead_id = lv.id
  ),
  f as (
    select s.id, s.sourced_on from s
    where case vw
      when 'open' then exists (select 1 from unnest(codes) c where not (c = any (s.used)))
      when 'unpitched' then not (s.used && tracked)
      when 'partly' then (s.used && tracked) and not (tracked <@ s.used)
      when 'replied' then s.best >= 3
      when 'closed' then s.best = 6
      else true end
  )
  select (select count(*) from f),
         coalesce((select array_agg(y.id order by y.k) from (
           select f.id, row_number() over (order by
             case when up then f.sourced_on end asc, case when up then f.id end asc,
             f.sourced_on desc, f.id desc) k
           from f) y where y.k > off and y.k <= off + lim), '{}')
    into tot, page;

  return query
  with pg as (select u.id, u.k from unnest(page) with ordinality u(id, k)),
  pc as (
    select pt.lead_id, pt.contractor_code c, count(*)::int n, min(pt.pitched_on) d,
           (array_agg(pt.handled_by order by pt.pitched_on, pt.id) filter (where pt.handled_by is not null))[1] h,
           max(case pt.status when 'Closed' then 6 when 'Scheduled DC' then 5 when 'Warm Lead' then 4
                              when 'Replied' then 3 when 'Pending' then 0 else 1 end) b,
           (count(*) filter (where pt.status = 'Pending'))::int pd
    from public.gr_pitches pt join pg on pg.id = pt.lead_id
    where pt.deleted_at is null
    group by pt.lead_id, pt.contractor_code
  ),
  stt as (
    select x.lead_id, jsonb_object_agg(x.c, x.v) v
    from (
      select pc.lead_id, pc.c, jsonb_build_object('k', 'p', 'n', pc.n, 'd', pc.d, 'h', pc.h, 'b', pc.b, 'pd', pc.pd) v from pc
      union all
      select s.lead_id, s.contractor_code,
             jsonb_build_object('k', 'x', 'id', s.id, 'd', s.skipped_at::date, 'h', s.skipped_by, 'why', s.reason)
      from public.gr_lead_skips s join pg on pg.id = s.lead_id
      where not exists (select 1 from pc where pc.lead_id = s.lead_id and pc.c = s.contractor_code)
    ) x
    group by x.lead_id
  ),
  cm as (
    select c.lead_id, count(*)::int n from public.gr_lead_comments c join pg on pg.id = c.lead_id
    where c.deleted_at is null group by c.lead_id
  )
  select g.id, g.sourced_on, g.date_inferred, g.platform, g.company, g.role_title, g.link,
         g.compensation, g.contact_name, g.email, g.notes, coalesce(cm.n, 0), coalesce(stt.v, '{}'::jsonb), tot
  from pg join public.gr_leads g on g.id = pg.id
  left join stt on stt.lead_id = g.id
  left join cm on cm.lead_id = g.id
  order by pg.k;
end $function$;

revoke all on function public.gr_lead_page(text, text, text, text[], bigint[], integer, integer, text, date, date, text[]) from public, anon;
grant execute on function public.gr_lead_page(text, text, text, text[], bigint[], integer, integer, text, date, date, text[]) to authenticated;


drop function if exists public.gr_lead_usage(text);

create function public.gr_lead_usage(p_month text default null, p_from date default null, p_to date default null)
returns table(leads bigint, waiting bigint, partly bigint, fully bigint, oldest date, contractors integer)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  m0 date := case when p_month ~ '^\d{4}-\d{2}$' then to_date(p_month || '-01', 'YYYY-MM-DD') end;
  tracked text[];
begin
  if not (coalesce(public.gr_is_staff(), false)
          or public.gr_my_role() = any (array['sales', 'leadgen']::public.gr_role[])) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select coalesce(array_agg(c.code), '{}') into tracked from public.gr_contractors c where c.tracked;
  return query
  with lv as (
    select g.id, g.sourced_on from public.gr_leads g
    where g.deleted_at is null
      and (m0 is null or (g.sourced_on >= m0 and g.sourced_on < (m0 + interval '1 month')::date))
      and (p_from is null or g.sourced_on >= p_from)
      and (p_to is null or g.sourced_on <= p_to)
  ),
  u as (
    select x.lead_id, count(distinct x.c) nu from (
      select pt.lead_id, pt.contractor_code c from public.gr_pitches pt join lv on lv.id = pt.lead_id
      where pt.deleted_at is null and pt.contractor_code = any (tracked)
      union all
      select s.lead_id, s.contractor_code from public.gr_lead_skips s join lv on lv.id = s.lead_id
      where s.contractor_code = any (tracked)
    ) x group by x.lead_id
  )
  select count(*), count(*) filter (where coalesce(u.nu, 0) = 0),
         count(*) filter (where u.nu > 0 and u.nu < cardinality(tracked)),
         count(*) filter (where u.nu >= cardinality(tracked)),
         min(lv.sourced_on) filter (where coalesce(u.nu, 0) = 0),
         cardinality(tracked)
  from lv left join u on u.lead_id = lv.id;
end $function$;

revoke all on function public.gr_lead_usage(text, date, date) from public, anon;
grant execute on function public.gr_lead_usage(text, date, date) to authenticated;


-- Summary: unchanged apart from the week in lead_best and lfacts.
create or replace function public.gr_dashboard_summary()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $function$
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
      and pt.status is distinct from 'Pending'
      and (staff or pt.contractor_code in (select public.gr_my_contractors()))
  ),
  pend as (
    select pt.contractor_code as c, to_char(pt.pitched_on, 'YYYY-MM') as m,
           least(((extract(day from pt.pitched_on)::int - 1) / 7) + 1, 5) as w
    from public.gr_pitches pt
    where pitch_ok and pt.deleted_at is null and pt.status = 'Pending'
      and (staff or pt.contractor_code in (select public.gr_my_contractors()))
  ),
  lead_best as (
    select l.id, to_char(l.sourced_on, 'YYYY-MM') as m,
           least(((extract(day from l.sourced_on)::int - 1) / 7) + 1, 5) as w,
           coalesce(l.platform, 'Unspecified') as plat,
           count(pt.id) as np, count(distinct pt.contractor_code) as nc,
           max(case pt.status when 'Closed' then 6 when 'Scheduled DC' then 5 when 'Warm Lead' then 4
                              when 'Replied' then 3 else 1 end) as rank
    from public.gr_leads l left join public.gr_pitches pt on pt.lead_id = l.id and pt.deleted_at is null
                                                        and pt.status is distinct from 'Pending'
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
    'wfacts', coalesce((select jsonb_agg(jsonb_build_object('m', m, 'w', w, 'c', c, 'p', plat, 's', s, 'n', n) order by m, w, c, plat, s)
                        from (select m, least(((extract(day from pitched_on)::int - 1) / 7) + 1, 5) w, c, plat, s, count(*) n
                              from p group by m, 2, c, plat, s) f), '[]'::jsonb),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('m', m, 'w', w, 'c', c, 'n', n) order by m, w, c)
                         from (select m, w, c, count(*) n from pend group by m, w, c) f), '[]'::jsonb),
    'lfacts', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                'm', m, 'w', w, 'p', plat, 'n', n, 'pitched', pitched, 'pitches', pitches,
                'replied', nullif(replied, 0), 'warm', nullif(warm, 0), 'calls', nullif(calls, 0), 'closed', nullif(closed, 0))) order by m, w, plat)
              from (select m, w, plat, count(*) n, count(*) filter (where np > 0) pitched, coalesce(sum(np), 0) pitches,
                           count(*) filter (where rank >= 3) replied, count(*) filter (where rank >= 4) warm,
                           count(*) filter (where rank >= 5) calls, count(*) filter (where rank >= 6) closed
                    from lead_best group by m, w, plat) f), '[]'::jsonb),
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
    'funnel_order', '["Sent","Replied","Warm Lead","Scheduled DC","Closed"]'::jsonb,
    'dead_statuses', '["Lost","No Response"]'::jsonb,
    'follow_up_statuses', '["1st Follow Up","2nd Follow Up","3rd Follow Up"]'::jsonb
  ) into result;

  return result;
end $function$;
