-- ============================================================================
-- Guard: an offset-closed loan must never be re-opened as active/completed.
--
-- Signature of an offset-closed loan: status = 'closed', closedDate set, loanCycle = 0
-- (saveV2.updateLoan stamps exactly these on a closing row).
-- Every legitimate re-open clears that signature in the SAME update:
--   * revert-transaction  -> closedDate = null, loanCycle restored
--   * reject.js reopening a reloaner-closed loan -> closedDate is null, loanCycle >= 1
-- A write that flips status back to active/completed while closedDate is still set and
-- loanCycle is still 0 is therefore always a stray status-only write (the bug seen on
-- loan 6a5a23e6-a510-4fde-97da-61af0d1e408c). This trigger keeps the loan 'closed'
-- and records the attempt so the real writer can be found.
--
-- Note: the Support Transaction Editor must also clear closedDate / set loanCycle when it
-- deliberately re-opens a loan, otherwise the status change is reverted by this trigger.
--
-- Rollback:  drop trigger if exists trg_loans_keep_offset_closed on public.loans;
--            drop function if exists public.fn_loans_keep_offset_closed();
-- ============================================================================

create or replace function public.fn_loans_keep_offset_closed()
returns trigger
language plpgsql
as $function$
begin
    if old.status = 'closed'
       and new.status in ('active', 'completed')
       and new."closedDate" is not null
       and coalesce(new."loanCycle", 0) = 0
    then
        raise warning 'loans % : blocked re-open of offset-closed loan (% -> %), txid %, app %',
            new._id, old.status, new.status, txid_current(), current_setting('application_name', true);

        -- best-effort trace so the writer can be identified; must never break the write
        begin
            insert into public.audit_logs (_id, "timestamp", action, category, severity, "entityType", "entityId", "clientId", description, metadata)
            values (gen_random_uuid()::text, now(), 'LOAN_REOPEN_BLOCKED', 'LOAN', 'CRITICAL', 'loan', new._id, new."clientId",
                    'Blocked status ' || old.status || ' -> ' || new.status || ' on an offset-closed loan (closedDate set, loanCycle 0)',
                    jsonb_build_object('txid', txid_current(), 'application', current_setting('application_name', true),
                                       'oldStatus', old.status, 'attemptedStatus', new.status, 'closedDate', new."closedDate"));
        exception when others then
            null;
        end;

        new.status := old.status;
    end if;
    return new;
end;
$function$;

drop trigger if exists trg_loans_keep_offset_closed on public.loans;
create trigger trg_loans_keep_offset_closed
    before update of status on public.loans
    for each row
    execute function public.fn_loans_keep_offset_closed();

-- After deploying, find the writer with:
-- select "timestamp", "entityId", description, metadata
-- from audit_logs where action = 'LOAN_REOPEN_BLOCKED' order by "timestamp" desc;
