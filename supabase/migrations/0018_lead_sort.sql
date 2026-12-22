-- 0018: sort the lead list either way.
--
-- Lead Gen gains a Sort picker (Oldest first / Newest first) for everyone who
-- sees leads. gr_lead_page takes p_sort: 'old' or 'new'. Left out (null) it
-- orders as before: "Open for my contractors" oldest first (the leads that
-- have waited longest), every other list newest first. Otherwise the function
-- is as 0017 made it: same filters, same columns, same permissions.

-- a parameter is added, so the function is replaced, not altered
drop function public.gr_lead_page(text, text, text, text[], bigint[], int, int);

create function public.gr_lead_page(
  p_view text default 'all', p_q text default null, p_month text default null,
  p_codes text[] default null, p_ids bigint[] default null,
  p_offset int default 0, p_limit int default 150, p_sort text default null)
returns table (id bigint, d date, inf boolean, p text, co text, r text, l text, cp text,
               n text, e text, nt text, st jsonb, total bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare
  vw text := coalesce(nullif(p_view, ''), 'all');
  q text := nullif(lower(btrim(coalesce(p_q, ''))), '');
  m0 date := case when p_month ~ '^\d{4}-\d{2}$' then to_date(p_month || '-01', 'YYYY-MM-DD') end;
  lim int := least(greatest(coalesce(p_limit, 150), 1), 500);
  off int := greatest(coalesce(p_offset, 0), 0);
  -- oldest first? as asked, else the list's usual order
  up boolean := case p_sort when 'old' then true when 'new' then false else coalesce(nullif(p_view, ''), 'all') = 'open' end;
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

  if vw = 'all' then
    -- nothing to work out per lead: pick the page straight from the leads
    select count(*) into tot
    from public.gr_leads g
    where g.deleted_at is null
      and (p_ids is null or g.id = any (p_ids))
      and (m0 is null or (g.sourced_on >= m0 and g.sourced_on < (m0 + interval '1 month')::date))
      and (q is null or strpos(lower(coalesce(g.company, '') || ' ' || coalesce(g.role_title, '') || ' ' || coalesce(g.platform, '') || ' ' || coalesce(g.notes, '')), q) > 0);
    select coalesce(array_agg(x.id order by x.k), '{}') into page
    from (select g.id, row_number() over (order by
                   case when up then g.sourced_on end asc, case when up then g.id end asc,
                   g.sourced_on desc, g.id desc) k
          from public.gr_leads g
          where g.deleted_at is null
            and (p_ids is null or g.id = any (p_ids))
            and (m0 is null or (g.sourced_on >= m0 and g.sourced_on < (m0 + interval '1 month')::date))
            and (q is null or strpos(lower(coalesce(g.company, '') || ' ' || coalesce(g.role_title, '') || ' ' || coalesce(g.platform, '') || ' ' || coalesce(g.notes, '')), q) > 0)
          order by k offset off limit lim) x;
  else
    -- the other views depend on who has each lead, so work that out first
    with lv as (
      select g.id, g.sourced_on from public.gr_leads g
      where g.deleted_at is null
        and (p_ids is null or g.id = any (p_ids))
        and (m0 is null or (g.sourced_on >= m0 and g.sourced_on < (m0 + interval '1 month')::date))
        and (q is null or strpos(lower(coalesce(g.company, '') || ' ' || coalesce(g.role_title, '') || ' ' || coalesce(g.platform, '') || ' ' || coalesce(g.notes, '')), q) > 0)
    ),
    pa as (
      select pt.lead_id, array_agg(distinct pt.contractor_code) used,
             max(case pt.status when 'Closed' then 6 when 'Scheduled DC' then 5 when 'Warm Lead' then 4
                                when 'Replied' then 3 else 1 end) filter (where pt.status is distinct from 'Pending') best
      from public.gr_pitches pt join lv on lv.id = pt.lead_id
      where pt.deleted_at is null
      group by pt.lead_id
    ),
    sk as (
      select s.lead_id, array_agg(s.contractor_code) used
      from public.gr_lead_skips s join lv on lv.id = s.lead_id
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
  end if;

  -- each lead on the page with its per-contractor state, as gr_lead_queue gives it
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
  )
  select g.id, g.sourced_on, g.date_inferred, g.platform, g.company, g.role_title, g.link,
         g.compensation, g.contact_name, g.email, g.notes, coalesce(stt.v, '{}'::jsonb), tot
  from pg join public.gr_leads g on g.id = pg.id
  left join stt on stt.lead_id = g.id
  order by pg.k;
end $$;

revoke all on function public.gr_lead_page(text, text, text, text[], bigint[], int, int, text) from public, anon;
grant execute on function public.gr_lead_page(text, text, text, text[], bigint[], int, int, text) to authenticated;
