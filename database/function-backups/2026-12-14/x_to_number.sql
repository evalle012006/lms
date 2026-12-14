-- x_to_number(text)
CREATE OR REPLACE FUNCTION public.x_to_number(text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE STRICT
RETURN CASE WHEN ($1 = '-'::text) THEN (0)::numeric ELSE to_number(translate($1, '()'::text, '<>'::text), '9999999999d99PR'::text) END;
