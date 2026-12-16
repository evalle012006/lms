-- fn_dcs_beginning_balance_updated_at()
CREATE OR REPLACE FUNCTION public.fn_dcs_beginning_balance_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$function$;
