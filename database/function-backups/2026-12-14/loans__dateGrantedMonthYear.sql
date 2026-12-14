-- "loans__dateGrantedMonthYear"(loans)
CREATE OR REPLACE FUNCTION public."loans__dateGrantedMonthYear"(c_row loans)
 RETURNS character varying
 LANGUAGE sql
 STABLE
AS $function$
SELECT TO_CHAR(c_row."dateGranted", 'mm/yyyy')
$function$;
