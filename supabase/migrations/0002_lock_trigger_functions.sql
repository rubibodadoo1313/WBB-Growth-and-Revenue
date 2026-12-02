-- The audit trigger function is only ever run by its trigger; nobody should be
-- able to call it over the API.
revoke execute on function public.gr_pitch_audit() from public, anon, authenticated;
revoke execute on function public.gr_touch_row() from public, anon, authenticated;
