-- audit_logs_fill_client_id()
CREATE OR REPLACE FUNCTION public.audit_logs_fill_client_id()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW."clientId" IS NULL AND NEW."entityId" IS NOT NULL THEN
    SELECT l."clientId" INTO NEW."clientId" FROM loans l WHERE l."_id" = NEW."entityId";
    IF NEW."clientId" IS NULL THEN
      SELECT COALESCE(t."promotedClientId", t."existingClientId") INTO NEW."clientId"
      FROM "temporaryLoanApplications" t WHERE t."_id" = NEW."entityId";
    END IF;
  END IF;
  IF NEW."clientId" IS NULL AND NEW.metadata ? 'ciReferenceCode' THEN
    SELECT COALESCE(t."promotedClientId", t."existingClientId") INTO NEW."clientId"
    FROM "temporaryLoanApplications" t
    WHERE t."ciReferenceCode" = NEW.metadata->>'ciReferenceCode' LIMIT 1;
  END IF;
  RETURN NEW;
END; $function$;
