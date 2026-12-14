-- cascade_area_to_users()
CREATE OR REPLACE FUNCTION public.cascade_area_to_users()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  UPDATE users SET "regionId" = NEW."regionId", "divisionId" = NEW."divisionId"
  WHERE "areaId" = NEW."_id";
  RETURN NULL;
END $function$;
