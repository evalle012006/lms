-- to_jsonb_or_null(text)
CREATE OR REPLACE FUNCTION public.to_jsonb_or_null(v_input text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
declare v_jsonb jsonb default null;
begin
  begin
    v_jsonb := v_input::jsonb;
  exception when others then
    raise notice 'Invalid jsonb value: "%".  Returning NULL.', v_input;
    return null;
  end;
  return v_jsonb;
end;
$function$;
