-- log_row_change()
CREATE OR REPLACE FUNCTION public.log_row_change()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  BEGIN
    IF TG_OP = 'DELETE' THEN
      INSERT INTO audit_row_changes(table_name, op, query, old_row)
      VALUES (TG_TABLE_NAME, 'DELETE', left(current_query(), 4000), to_jsonb(OLD));
    ELSE
      INSERT INTO audit_row_changes(table_name, op, query, old_row, new_row)
      VALUES (TG_TABLE_NAME, TG_OP, left(current_query(), 4000), to_jsonb(OLD), to_jsonb(NEW));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'audit_row_changes failed: %', SQLERRM;  -- never block the real write
  END;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;
