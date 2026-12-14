-- cashcollection_remarks_value("cashCollections")
CREATE OR REPLACE FUNCTION public.cashcollection_remarks_value(c_row "cashCollections")
 RETURNS character varying
 LANGUAGE sql
 STABLE
AS $function$
  SELECT c_row.remarks->>'value'
$function$;
