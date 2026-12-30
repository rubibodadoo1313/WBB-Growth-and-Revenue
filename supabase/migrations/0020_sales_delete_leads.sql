-- 0020: Apple and Luzee (sales) may delete a lead, and undo their own delete.
--
-- Sales filter Rey's leads for their contractors. Some leads should go: a
-- company they know is bad, a role that no longer exists. They still may not
-- edit leads, so instead of opening the table to them this is one narrow
-- function: hide a lead, or bring back one they hid themselves. MGP and the
-- admin restore anything from Manage -> Deleted, as before.
--
-- Deleting stays soft: deleted_at is set and the gr_lead_stamp trigger records
-- who did it (deleted_by). Pitches already made from the lead are untouched.

create or replace function public.gr_set_lead_deleted(p_id bigint, p_deleted boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me public.gr_role := public.gr_my_role();
begin
  if me is null or me not in ('admin', 'mgp', 'leadgen', 'sales') then
    raise exception 'not allowed to delete leads' using errcode = '42501';
  end if;

  if p_deleted then
    update public.gr_leads set deleted_at = now()
     where id = p_id and deleted_at is null;
  else
    -- sales bring back only what they deleted themselves (Undo)
    update public.gr_leads set deleted_at = null
     where id = p_id and deleted_at is not null
       and (me <> 'sales' or deleted_by = auth.uid());
  end if;
  return found;
end $$;

revoke all on function public.gr_set_lead_deleted(bigint, boolean) from public, anon;
grant execute on function public.gr_set_lead_deleted(bigint, boolean) to authenticated;
