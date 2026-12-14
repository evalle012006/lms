-- cascade_branch_to_users()
CREATE OR REPLACE FUNCTION public.cascade_branch_to_users()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  UPDATE users SET "areaId" = NEW."areaId", "regionId" = NEW."regionId", "divisionId" = NEW."divisionId"
  WHERE "designatedBranchId" = NEW."_id";
  RETURN NULL;
END $function$;
