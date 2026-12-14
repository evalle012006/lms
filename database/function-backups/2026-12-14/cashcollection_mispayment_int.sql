-- cashcollection_mispayment_int("cashCollections")
CREATE OR REPLACE FUNCTION public.cashcollection_mispayment_int(c_row "cashCollections")
 RETURNS integer
 LANGUAGE sql
 STABLE
AS $function$
  SELECT c_row.mispayment::int
$function$;
