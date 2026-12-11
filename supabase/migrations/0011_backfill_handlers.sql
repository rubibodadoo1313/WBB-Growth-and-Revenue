-- 0011: fill in the handler on every existing pitch from who looks after the
-- contractor (decided 2026-12-11, replacing "imported pitches: not recorded"):
--   HFC, MAP -> Apple
--   AB, KPK  -> Luzee (the account first created as "Temporary Dansh")
--
-- Before this ran, all 26,310 pitches (ids up to 26315, none deleted) had no
-- handler. To undo: update public.gr_pitches set handled_by = null where id <= 26315;
-- (with the audit trigger disabled the same way, so last-edited stamps survive).
--
-- Only blank handlers are filled. The audit trigger is switched off for this
-- statement so every pitch keeps its real updated_at / updated_by.

alter table public.gr_pitches disable trigger gr_pitches_audit;

update public.gr_pitches g
   set handled_by = p.id
  from public.gr_profiles p
 where g.handled_by is null
   and p.active
   and p.role = 'sales'
   and ((g.contractor_code in ('HFC', 'MAP') and p.display_name = 'Apple')
     or (g.contractor_code in ('AB', 'KPK') and p.display_name = 'Luzee'));

alter table public.gr_pitches enable trigger gr_pitches_audit;
