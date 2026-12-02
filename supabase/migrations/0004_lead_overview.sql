-- One row per lead with how many pitches and contractors it reached and the
-- best result any of them got. The Lead Gen page reads this.
-- security_invoker: the viewer's own access rules apply to the pitches, so a
-- person who cannot read pitches simply sees zero for them.
create view public.gr_lead_overview with (security_invoker = true) as
select l.id,
       l.sourced_on as d,
       l.date_inferred as inf,
       l.platform as p,
       l.company as co,
       l.role_title as r,
       l.link as l,
       l.compensation as cp,
       count(pt.id)::int as np,
       count(distinct pt.contractor_code)::int as nc,
       case
         when count(pt.id) = 0 then null
         else case max(case pt.status when 'Closed' then 6 when 'Scheduled DC' then 5
                                     when 'Warm Lead' then 4 when 'Replied' then 3 else 1 end)
                when 6 then 'Closed' when 5 then 'Scheduled DC' when 4 then 'Warm Lead'
                when 3 then 'Replied' else 'Pitched' end
       end as bo
from public.gr_leads l
left join public.gr_pitches pt on pt.lead_id = l.id
group by l.id;

revoke all on public.gr_lead_overview from anon;
grant select on public.gr_lead_overview to authenticated;
