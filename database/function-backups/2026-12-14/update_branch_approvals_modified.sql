-- update_branch_approvals_modified()
CREATE OR REPLACE FUNCTION public.update_branch_approvals_modified()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    NEW."dateModified" = NOW();
    RETURN NEW;
END;
$function$;
