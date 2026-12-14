-- trg_groups_capacity_refresh()
CREATE OR REPLACE FUNCTION public.trg_groups_capacity_refresh()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM refresh_group_slots(NEW._id);
  RETURN NULL;
END $function$;
