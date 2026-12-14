-- to_timetz_or_null(text)
CREATE OR REPLACE FUNCTION public.to_timetz_or_null(v_input text)
 RETURNS time with time zone
 LANGUAGE plpgsql
AS $function$
declare v_time timetz default null;
begin
  begin
    v_time := v_input::timetz;
  exception when others then
    raise notice 'Invalid timetz value: "%".  Returning NULL.', v_input;
    return null;
  end;
  return v_time;
end;
$function$;
