-- trg_client_refresh_group()
CREATE OR REPLACE FUNCTION public.trg_client_refresh_group()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM refresh_group_slots(OLD."groupId");
  PERFORM refresh_group_slots(NEW."groupId");
  RETURN NULL;
END $function$;
