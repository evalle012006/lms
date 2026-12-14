-- to_numeric_or_null(text)
CREATE OR REPLACE FUNCTION public.to_numeric_or_null(v_input text)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
declare v_numeric numeric default null;
begin
  begin
    v_numeric := v_input::numeric;
  exception when others then
    raise notice 'Invalid numeric value: "%".  Returning NULL.', v_input;
    return null;
  end;
  return v_numeric;
end;
$function$;
