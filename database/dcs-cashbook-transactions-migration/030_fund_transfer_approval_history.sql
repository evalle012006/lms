-- 030: Fund Transfer approval timestamps and transaction history.
-- Reproduce the existing Hasura Development implementation.
-- Preserve existing Fund Transfer records and approval history.

BEGIN;

-- ============================================================
-- 1. FUND TRANSFER TIMESTAMP COLUMNS
-- ============================================================

ALTER TABLE public.fund_transfer
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS giver_action_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS receiver_action_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS final_action_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS final_action_by VARCHAR;

ALTER TABLE public.fund_transfer
    ALTER COLUMN created_at SET DEFAULT now();


-- ============================================================
-- 2. FUND TRANSFER HISTORY TABLE
-- ============================================================

CREATE TABLE IF NOT EXISTS public.fund_transfer_history (
    id BIGSERIAL PRIMARY KEY,
    fund_transfer_id VARCHAR NOT NULL,
    transaction_code VARCHAR,
    action VARCHAR NOT NULL,
    performed_by VARCHAR,
    performed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    previous_status VARCHAR,
    new_status VARCHAR,
    before_data JSONB,
    after_data JSONB
);


-- ============================================================
-- 3. FUND TRANSFER HISTORY INDEX
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_fund_transfer_history_transfer
ON public.fund_transfer_history (
    fund_transfer_id,
    performed_at DESC,
    id DESC
);


-- ============================================================
-- 4. FUND TRANSFER TIMESTAMP FUNCTION
-- ============================================================

CREATE OR REPLACE FUNCTION public.fn_fund_transfer_timestamps()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
    action_time TIMESTAMPTZ := clock_timestamp();
BEGIN

    IF TG_OP = 'INSERT' THEN

        NEW.created_at := action_time;

        RETURN NEW;

    END IF;

    -- Preserve the original creation timestamp.
    NEW.created_at := OLD.created_at;

    -- Preserve existing action timestamps unless
    -- the corresponding approval status changes.
    NEW.giver_action_at := OLD.giver_action_at;
    NEW.receiver_action_at := OLD.receiver_action_at;
    NEW.final_action_at := OLD.final_action_at;
    NEW.final_action_by := OLD.final_action_by;

    -- Giver approval or rejection.
    IF NEW."giverApprovalStatus"
        IS DISTINCT FROM OLD."giverApprovalStatus"
    THEN

        IF NEW."giverApprovalStatus"
            IN ('approved', 'rejected')
        THEN
            NEW.giver_action_at := action_time;
        ELSE
            NEW.giver_action_at := NULL;
        END IF;

    END IF;

    -- Receiver approval or rejection.
    IF NEW."receiverApprovalStatus"
        IS DISTINCT FROM OLD."receiverApprovalStatus"
    THEN

        IF NEW."receiverApprovalStatus"
            IN ('approved', 'rejected')
        THEN
            NEW.receiver_action_at := action_time;
        ELSE
            NEW.receiver_action_at := NULL;
        END IF;

    END IF;

    -- Overall transaction approval or rejection.
    IF NEW.status IS DISTINCT FROM OLD.status THEN

        IF NEW.status IN ('approved', 'rejected') THEN

            NEW.final_action_at := action_time;
            NEW.final_action_by := NEW."modifiedById";

        ELSE

            NEW.final_action_at := NULL;
            NEW.final_action_by := NULL;

        END IF;

    END IF;

    RETURN NEW;

END;
$function$;


-- ============================================================
-- 5. FUND TRANSFER HISTORY FUNCTION
-- ============================================================

CREATE OR REPLACE FUNCTION public.fn_fund_transfer_history()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
    event_action VARCHAR(50);
    actor_id VARCHAR;
    old_data JSONB;
    new_data JSONB;
BEGIN

    IF TG_OP = 'INSERT' THEN

        INSERT INTO public.fund_transfer_history (
            fund_transfer_id,
            transaction_code,
            action,
            performed_by,
            performed_at,
            previous_status,
            new_status,
            before_data,
            after_data
        )
        VALUES (
            NEW._id,
            NEW."transactionCode",
            'CREATED',
            NEW."insertedById",
            NEW.created_at,
            NULL,
            NEW.status,
            NULL,
            to_jsonb(NEW)
        );

        RETURN NEW;

    END IF;

    old_data := to_jsonb(OLD);
    new_data := to_jsonb(NEW);

    -- Ignore updates that do not change any values.
    IF old_data = new_data THEN
        RETURN NEW;
    END IF;

    actor_id := NEW."modifiedById";

    -- Soft deletion.
    IF NEW.deleted IS TRUE
        AND OLD.deleted IS DISTINCT FROM TRUE
    THEN

        event_action := 'DELETED';

        actor_id := COALESCE(
            NEW."deletedById",
            NEW."modifiedById"
        );

    -- Final approval.
    ELSIF NEW.status = 'approved'
        AND OLD.status IS DISTINCT FROM 'approved'
    THEN

        event_action := 'FINAL_APPROVED';

    -- Giver rejection.
    ELSIF NEW."giverApprovalStatus" = 'rejected'
        AND OLD."giverApprovalStatus"
            IS DISTINCT FROM 'rejected'
    THEN

        event_action := 'GIVER_REJECTED';

    -- Receiver rejection.
    ELSIF NEW."receiverApprovalStatus" = 'rejected'
        AND OLD."receiverApprovalStatus"
            IS DISTINCT FROM 'rejected'
    THEN

        event_action := 'RECEIVER_REJECTED';

    -- Overall rejection.
    ELSIF NEW.status = 'rejected'
        AND OLD.status IS DISTINCT FROM 'rejected'
    THEN

        event_action := 'REJECTED';

    -- Both branch approvals in the same update.
    ELSIF NEW."giverApprovalStatus" = 'approved'
        AND OLD."giverApprovalStatus"
            IS DISTINCT FROM 'approved'
        AND NEW."receiverApprovalStatus" = 'approved'
        AND OLD."receiverApprovalStatus"
            IS DISTINCT FROM 'approved'
    THEN

        event_action := 'BOTH_BRANCHES_APPROVED';

    -- Giver approval.
    ELSIF NEW."giverApprovalStatus" = 'approved'
        AND OLD."giverApprovalStatus"
            IS DISTINCT FROM 'approved'
    THEN

        event_action := 'GIVER_APPROVED';

    -- Receiver approval.
    ELSIF NEW."receiverApprovalStatus" = 'approved'
        AND OLD."receiverApprovalStatus"
            IS DISTINCT FROM 'approved'
    THEN

        event_action := 'RECEIVER_APPROVED';

    -- Approval reset.
    ELSIF (
        NEW."giverApprovalStatus" = 'pending'
        AND OLD."giverApprovalStatus"
            IS DISTINCT FROM 'pending'
    ) OR (
        NEW."receiverApprovalStatus" = 'pending'
        AND OLD."receiverApprovalStatus"
            IS DISTINCT FROM 'pending'
    )
    THEN

        event_action := 'EDITED_APPROVAL_RESET';

    ELSE

        event_action := 'EDITED';

    END IF;

    INSERT INTO public.fund_transfer_history (
        fund_transfer_id,
        transaction_code,
        action,
        performed_by,
        performed_at,
        previous_status,
        new_status,
        before_data,
        after_data
    )
    VALUES (
        NEW._id,
        NEW."transactionCode",
        event_action,
        actor_id,
        clock_timestamp(),
        OLD.status,
        NEW.status,
        old_data,
        new_data
    );

    RETURN NEW;

END;
$function$;


-- ============================================================
-- 6. FUND TRANSFER TIMESTAMP TRIGGER
-- ============================================================

DROP TRIGGER IF EXISTS trg_fund_transfer_timestamps
ON public.fund_transfer;

CREATE TRIGGER trg_fund_transfer_timestamps
BEFORE INSERT OR UPDATE
ON public.fund_transfer
FOR EACH ROW
EXECUTE FUNCTION public.fn_fund_transfer_timestamps();


-- ============================================================
-- 7. FUND TRANSFER HISTORY TRIGGER
-- ============================================================

DROP TRIGGER IF EXISTS trg_fund_transfer_history
ON public.fund_transfer;

CREATE TRIGGER trg_fund_transfer_history
AFTER INSERT OR UPDATE
ON public.fund_transfer
FOR EACH ROW
EXECUTE FUNCTION public.fn_fund_transfer_history();


COMMIT;