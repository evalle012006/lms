-- cashcollection_net_loan_balance("cashCollections")
CREATE OR REPLACE FUNCTION public.cashcollection_net_loan_balance(c_row "cashCollections")
 RETURNS integer
 LANGUAGE sql
 STABLE
AS $function$
  SELECT COALESCE(c_row."loanBalance"::int, 0) - COALESCE(c_row."mcbu"::int, 0)
$function$;
