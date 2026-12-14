-- trg_loans_refresh_group()
CREATE OR REPLACE FUNCTION public.trg_loans_refresh_group()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM refresh_group_slots(OLD."groupId");
  ELSE
    PERFORM refresh_group_slots(NEW."groupId");
    IF TG_OP = 'UPDATE' AND OLD."groupId" IS DISTINCT FROM NEW."groupId" THEN
      PERFORM refresh_group_slots(OLD."groupId");
    END IF;
  END IF;
  RETURN NULL;
END $function$;
