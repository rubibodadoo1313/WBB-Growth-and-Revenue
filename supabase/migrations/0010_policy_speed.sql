-- 0010: make the row-level security rules check the signed-in person once per
-- request instead of once per row.
--
-- A bare call such as gr_is_staff() in a policy runs for every row the query
-- touches. With ~26k pitches that was ~26k profile lookups per Pitch Log page
-- (about 4 s), and with the count and a search it went over the 8 s statement
-- timeout. Wrapping each call in (select ...) lets Postgres run it once as an
-- InitPlan and reuse the answer. Who may see or change what is unchanged.

-- Pitches
alter policy gr_pitches_read on public.gr_pitches
  using ((select public.gr_is_staff())
         or ((select public.gr_my_role()) = 'sales'::public.gr_role
             and contractor_code in (select public.gr_my_contractors())));
alter policy gr_pitches_update on public.gr_pitches
  using ((select public.gr_is_staff())
         or ((select public.gr_my_role()) = 'sales'::public.gr_role
             and contractor_code in (select public.gr_my_contractors())))
  with check ((select public.gr_is_staff())
         or ((select public.gr_my_role()) = 'sales'::public.gr_role
             and contractor_code in (select public.gr_my_contractors())));
alter policy gr_pitches_insert on public.gr_pitches
  with check ((select public.gr_is_staff())
         or ((select public.gr_my_role()) = 'sales'::public.gr_role
             and contractor_code in (select public.gr_my_contractors())));
alter policy gr_pitches_delete on public.gr_pitches
  using ((select public.gr_is_admin()));

-- Leads
alter policy gr_leads_read on public.gr_leads
  using ((select public.gr_my_role()) = any (array['admin','mgp','leadgen','sales']::public.gr_role[]));
alter policy gr_leads_write on public.gr_leads
  using ((select public.gr_my_role()) = any (array['admin','mgp','leadgen']::public.gr_role[]))
  with check ((select public.gr_my_role()) = any (array['admin','mgp','leadgen']::public.gr_role[]));

-- Social log
alter policy gr_social_read on public.gr_social_daily
  using ((select public.gr_my_role()) is not null);
alter policy gr_social_write on public.gr_social_daily
  using ((select public.gr_my_role()) = any (array['admin','mgp','smm']::public.gr_role[]))
  with check ((select public.gr_my_role()) = any (array['admin','mgp','smm']::public.gr_role[]));

-- Import stats
alter policy gr_import_stats_read on public.gr_import_stats
  using ((select public.gr_is_staff()) or (select public.gr_my_role()) = 'leadgen'::public.gr_role);

-- Contractors, assignments, targets, profiles
alter policy gr_contractors_read on public.gr_contractors
  using ((select public.gr_my_role()) is not null);
alter policy gr_contractors_staff on public.gr_contractors
  using ((select public.gr_is_staff())) with check ((select public.gr_is_staff()));
alter policy gr_assignments_read on public.gr_assignments
  using ((select public.gr_my_role()) is not null);
alter policy gr_assignments_staff on public.gr_assignments
  using ((select public.gr_is_staff())) with check ((select public.gr_is_staff()));
alter policy gr_targets_read on public.gr_targets
  using ((select public.gr_my_role()) is not null);
alter policy gr_targets_staff on public.gr_targets
  using ((select public.gr_is_staff())) with check ((select public.gr_is_staff()));
alter policy gr_profiles_read on public.gr_profiles
  using ((select public.gr_my_role()) is not null);
alter policy gr_profiles_admin_write on public.gr_profiles
  using ((select public.gr_is_admin())) with check ((select public.gr_is_admin()));

-- Evaluations
alter policy gr_evals_read on public.gr_evaluations
  using ((select public.gr_is_admin())
         or (evaluator_id = (select auth.uid()) and subject_id <> (select auth.uid())));
alter policy gr_evals_write on public.gr_evaluations
  with check (evaluator_id = (select auth.uid()) and subject_id <> (select auth.uid())
              and direction = 'down' and (select public.gr_my_role()) = 'mgp'::public.gr_role);
alter policy gr_evals_edit on public.gr_evaluations
  using (evaluator_id = (select auth.uid()) and (select public.gr_my_role()) = 'mgp'::public.gr_role)
  with check (evaluator_id = (select auth.uid()) and subject_id <> (select auth.uid())
              and direction = 'down' and (select public.gr_my_role()) = 'mgp'::public.gr_role);
