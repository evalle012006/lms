-- to_timestamptz_or_null(text)
CREATE OR REPLACE FUNCTION public.to_timestamptz_or_null(v_input text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
AS $function$
declare v_timestamp timestamptz default null;
begin
  begin
    v_timestamp := v_input::timestamptz;
  exception when others then
    raise notice 'Invalid timestamptz value: "%".  Returning NULL.', v_input;
    return null;
  end;
  return v_timestamp;
end;
$function$;
