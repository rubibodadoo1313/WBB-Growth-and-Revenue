-- Who looks after which contractor today. These drive what a sales person is
-- allowed to see, so they must exist before sales people sign in. Applied once
-- on 2026-12-02; to change them later use Manage in the dashboard, which closes
-- the old assignment and opens a new one so history stays on record.
insert into public.gr_assignments (contractor_code, person_id, kind, starts_on)
select v.code, p.id, 'owner', date '2026-06-01'
from (values ('HFC', 'Apple'), ('MAP', 'Apple'), ('AB', 'Temporary Dansh'), ('KPK', 'Temporary Dansh')) as v(code, person)
join public.gr_profiles p on p.display_name = v.person
where not exists (
  select 1 from public.gr_assignments a
  where a.contractor_code = v.code and a.kind = 'owner' and a.ends_on is null);
