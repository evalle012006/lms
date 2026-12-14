-- is_date(character varying)
CREATE OR REPLACE FUNCTION public.is_date(s character varying)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
begin
  if s is null then
     return false;
  end if;
  perform s::date;
  return true;
exception when others then
  return false;
end;
$function$;
