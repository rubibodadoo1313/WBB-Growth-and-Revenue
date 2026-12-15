-- Lead queue: Rey sources leads, Apple and Luzee pitch them. A lead is never
-- used up by one person. It is tracked per contractor: pitched, marked "not a
-- fit", or still open. One person's pick shows to everyone and hides the lead
-- from no one, and a lead is fully used once every tracked contractor has
-- either pitched it or passed on it.
--
-- Pitching from the queue writes ordinary rows to gr_pitches (with lead_id),
-- so the access rules on pitches apply unchanged: a sales person can log
-- pitches only for their own contractors.

-- ---------------------------------------------------------------- not a fit
create table public.gr_lead_skips (
  id              bigint generated always as identity primary key,
  lead_id         bigint not null references public.gr_leads (id) on delete cascade,
  contractor_code text not null references public.gr_contractors (code),
  reason          text check (reason is null or length(reason) <= 300),
  skipped_by      uuid not null default auth.uid() references public.gr_profiles (id),
  skipped_at      timestamptz not null default now(),
  unique (lead_id, contractor_code)
);
create index gr_lead_skips_lead_idx on public.gr_lead_skips (lead_id);

alter table public.gr_lead_skips enable row level security;
revoke all on public.gr_lead_skips from anon;

create policy gr_lead_skips_read on public.gr_lead_skips for select to authenticated
  using ((select public.gr_my_role()) = any (array['admin','mgp','leadgen','sales']::public.gr_role[]));

-- Marking and reopening: staff for any contractor, a sales person for their own.
-- The mark carries who made it; nobody can file one under someone else's name.
create policy gr_lead_skips_add on public.gr_lead_skips for insert to authenticated
  with check (skipped_by = (select auth.uid())
    and ((select public.gr_is_staff())
         or ((select public.gr_my_role()) = 'sales'::public.gr_role
             and contractor_code in (select public.gr_my_contractors()))));

create policy gr_lead_skips_remove on public.gr_lead_skips for delete to authenticated
  using ((select public.gr_is_staff())
         or ((select public.gr_my_role()) = 'sales'::public.gr_role
             and contractor_code in (select public.gr_my_contractors())));

-- ---------------------------------------------------------------- the queue
-- Leads with, per contractor, either
--   {"k":"p", "n":pitches, "d":first pitched, "h":handler id, "b":best status rank}
--   {"k":"x", "id":mark id, "d":day marked, "h":who marked it, "why":reason}
-- A contractor missing from st is open. security definer so Luzee can see that
-- Apple already pitched a lead for HFC (contractor, date and who only) without
-- being able to read Apple's pitches.
create function public.gr_lead_queue(p_since date default null)
returns table (id bigint, d date, inf boolean, p text, co text, r text, l text, cp text,
               n text, e text, st jsonb)
language sql stable security definer set search_path = ''
as $$
  with lv as (
    select g.* from public.gr_leads g
    where g.deleted_at is null
      and (p_since is null or g.sourced_on >= p_since)
      and ((select public.gr_is_staff())
           or (select public.gr_my_role()) = any (array['sales','leadgen']::public.gr_role[]))
  ),
  pc as (
    select pt.lead_id, pt.contractor_code c, count(*)::int n, min(pt.pitched_on) d,
           (array_agg(pt.handled_by order by pt.pitched_on, pt.id) filter (where pt.handled_by is not null))[1] h,
           max(case pt.status when 'Closed' then 6 when 'Scheduled DC' then 5 when 'Warm Lead' then 4
                              when 'Replied' then 3 else 1 end) b
    from public.gr_pitches pt join lv on lv.id = pt.lead_id
    where pt.deleted_at is null
    group by pt.lead_id, pt.contractor_code
  ),
  st as (
    select u.lead_id, jsonb_object_agg(u.c, u.v) v
    from (
      select pc.lead_id, pc.c, jsonb_build_object('k', 'p', 'n', pc.n, 'd', pc.d, 'h', pc.h, 'b', pc.b) v from pc
      union all
      select s.lead_id, s.contractor_code,
             jsonb_build_object('k', 'x', 'id', s.id, 'd', s.skipped_at::date, 'h', s.skipped_by, 'why', s.reason)
      from public.gr_lead_skips s join lv on lv.id = s.lead_id
      where not exists (select 1 from pc where pc.lead_id = s.lead_id and pc.c = s.contractor_code)
    ) u
    group by u.lead_id
  )
  select lv.id, lv.sourced_on, lv.date_inferred, lv.platform, lv.company, lv.role_title, lv.link,
         lv.compensation, lv.contact_name, lv.email, coalesce(st.v, '{}'::jsonb)
  from lv left join st on st.lead_id = lv.id
$$;
revoke all on function public.gr_lead_queue(date) from public, anon;
grant execute on function public.gr_lead_queue(date) to authenticated;

-- ---------------------------------------------------------------- Lead Gen
-- Rey's list gains nu: how many tracked contractors have used the lead,
-- pitched or passed on. Same rows and rules as before otherwise.
drop function public.gr_lead_rows();
create function public.gr_lead_rows()
returns table (id bigint, d date, inf boolean, p text, co text, r text, l text, cp text,
               n text, e text, np int, nc int, bo text, nu int)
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
         end,
         (select count(*)::int from public.gr_contractors k
           where k.tracked
             and (exists (select 1 from public.gr_pitches q
                          where q.lead_id = l.id and q.contractor_code = k.code and q.deleted_at is null)
                  or exists (select 1 from public.gr_lead_skips s
                             where s.lead_id = l.id and s.contractor_code = k.code)))
  from public.gr_leads l
  left join public.gr_pitches pt on pt.lead_id = l.id and pt.deleted_at is null
  where l.deleted_at is null
    and ((select public.gr_is_staff()) or (select public.gr_my_role()) = 'leadgen')
  group by l.id
$$;
revoke all on function public.gr_lead_rows() from public, anon;
grant execute on function public.gr_lead_rows() to authenticated;
