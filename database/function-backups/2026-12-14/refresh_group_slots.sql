-- refresh_group_slots(text)
CREATE OR REPLACE FUNCTION public.refresh_group_slots(gid text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  cnt   integer;
  cap   numeric;
  slots jsonb;
  st    text;
BEGIN
  IF gid IS NULL THEN RETURN; END IF;

  SELECT capacity INTO cap FROM groups WHERE _id = gid;
  IF NOT FOUND THEN RETURN; END IF;

  WITH held AS (
    SELECT l."clientId" AS client_id, l."slotNo"::int AS slot_no
    FROM loans l
    LEFT JOIN client c ON c._id = l."clientId"
    WHERE l."groupId" = gid
      AND (l.status IN ('active', 'pending')
           OR (l.status = 'completed' AND c."groupId" = gid))
  )
  SELECT
    (SELECT count(DISTINCT client_id) FROM held),
    COALESCE((SELECT jsonb_agg(gs.n ORDER BY gs.n)
              FROM generate_series(1, COALESCE(cap::int, 40)) AS gs(n)
              WHERE NOT EXISTS (SELECT 1 FROM held h WHERE h.slot_no = gs.n)), '[]'::jsonb)
  INTO cnt, slots;

  st := CASE WHEN cap IS NOT NULL AND cnt >= cap THEN 'full' ELSE 'available' END;

  UPDATE groups g
  SET "noOfClients" = cnt, "availableSlots" = slots, status = st
  WHERE g._id = gid
    AND (g."noOfClients" IS DISTINCT FROM cnt
      OR g."availableSlots" IS DISTINCT FROM slots
      OR g.status IS DISTINCT FROM st);
END $function$;
