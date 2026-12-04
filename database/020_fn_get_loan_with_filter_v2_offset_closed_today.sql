-- ============================================================================
-- Branch Cash Collections (ModernBranchCashCollections): an Offset client
-- (e.g. "For Close/Offset - Unclaimed Amount") must not count as an active /
-- pending client once its cashCollections row for the viewed date is 'closed'.
--
-- Cause: fn_get_loan_with_filter_v2 counts activeClients / pendingClients from
-- the LIVE loans table (status != 'closed'). When the loan row is still
-- 'completed' (closed cashCollections row, closedDate/loanCycle=0 already set,
-- but loans.status never flipped to 'closed'), the client is counted as active
-- on the Branch page even though the LOR shows the row as closed.
--
-- Change vs the current DB version (3 spots, marked  -- CHANGED):
--   1. activeClients : 0 when today's cc row is 'closed'
--   2. pendingClients: 0 when today's cc row is 'closed'
--   3. groupDay      : MAX(g.day)  (already applied in DB on 2026-12-01; kept here
--                      so this file is the full current definition)
-- Nothing else changes. Same signature / return columns.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_get_loan_with_filter_v2(_lo_group text, _filter text, _current_date date, _date_added date, _lo_id text, _group_id text, _branch_id text, _area_id text, _division_id text, _region_id text)
 RETURNS TABLE(_id character varying, code character varying, name character varying, "transactionType" character varying, "loNo" numeric, "groupNo" numeric, occurence character varying, "groupDay" character varying, "activeClients" bigint, "activeBorrowers" bigint, mcbu numeric, "pendingClients" bigint, "totalLoanRelease" numeric, "totalLoanBalance" numeric, "targetLoanCollection" numeric, csf numeric, "admissionCollection" numeric, "lrfCollection" numeric, "cbhbCollection" numeric, "otherPassbookCollection" numeric, "otherPictureCollection" numeric, "csfCollection" numeric, "csfWithdrawal" numeric, "csfReturnAmt" numeric, "otherCollection" numeric, "addHospitalization" numeric, "approvalStatus" text)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY
        select
            o.*
        from (
        select
            case
                when _filter = 'branch' then b._id
                when _filter = 'area' then a._id
                when _filter = 'division' then d._id
                when _filter = 'region' then r._id
                when _filter = 'lo' then u._id
                when _filter = 'group' then g._id
                when _filter = 'client' then l._id
                else _filter::varchar
            end "_id",
            case
                when _filter = 'branch' then b.code
                when _filter = 'area' then a.name
                when _filter = 'division' then d.name
                when _filter = 'region' then r.name
                when _filter = 'lo' then LPAD(u."loNo"::text, 4, '0')
                when _filter = 'group' then LPAD( TRUNC( g."groupNo" * 1 )::text, 4, '0')
                when _filter = 'client' then LPAD( TRUNC( l."slotNo" * 1 )::text , 4, '0')
                else _filter::varchar
            end "code",
            case
                when _filter = 'branch' then b.name
                when _filter = 'area' then a.name
                when _filter = 'division' then d.name
                when _filter = 'region' then r.name
                when _filter = 'lo' then concat(u."firstName", ' ', u."lastName")
                when _filter = 'group' then g.name
                when _filter = 'client' then concat(cl."firstName", ' ', cl."lastName")
                else _filter::varchar
            end "name",
            case
                when _filter = 'lo' then u."transactionType"
                else 'all'
            end "transactionType",
            case
                when _filter = 'lo' then u."loNo"
                else null
            end "loNo",
            case
                when _filter = 'group' then g."groupNo"
                else null
            end "groupNo",
            case
                when _filter = 'group' then g.occurence
                else null
            end "occurence",
            case
                when _filter = 'group' then MAX(g.day)::character varying   -- CHANGED (already live in DB since 2026-12-01)
                else null
            end "groupDay",
            sum(
                case
                    when cc.status = 'closed' then 0                          -- CHANGED: offset closed on this date is not active
                    when l.status != 'pending' and l.status != 'closed' then 1
                    when l.status = 'pending' and l."loanCycle" > 1 and l."advanceTransaction" is not true then 1
                    else 0
                end
            ) "activeClients",

            sum(
                case
                    when l.status = 'active' then 1
                    else 0
                end
            ) "activeBorrowers",

            sum(coalesce(l.mcbu, 0)) mcbu,

            sum(
                case
                    when cc.status = 'closed' then 0                          -- CHANGED: offset closed on this date is not pending
                    when l.status = 'completed' and l.transferred is not true then 1
                    else 0
                end
            ) "pendingClients",

            sum(case
                when cc.status = 'tomorrow' OR l.status = 'pending' then 0
                when l.status = 'closed' and l.history->'remarks'->>'value' like 'reloaner%' then 0
                else l."amountRelease"
            end) as "totalLoanRelease",

            sum(
                    case
                        when cc.status = 'tomorrow' OR l.status = 'pending' then 0
                        when l.status = 'closed' and l.history->'remarks'->>'value' like 'reloaner%' then 0
                        else l."loanBalance"
                    end
                ) "totalLoanBalance",

            sum(
                    case
                        when g.occurence = 'daily' or (g.occurence = 'weekly' and g."day" = LOWER(TO_CHAR(_date_added, 'FMDay'))) then
                            case
                                when cc._id is not null then
                                        case
                                            when l.status = 'closed' and cc.remarks->>'value' like 'reloaner%' then 0
                                            when cc.status != 'pending' and cc.transfer is not true then
                                                case
                                                    when cc.occurence = 'daily' or (cc.occurence = 'weekly' and cc."groupDay" = LOWER(TO_CHAR(_date_added, 'FMDay'))) then
                                                        case
                                                            when cc."activeLoan" = 0 and cc."fullPaymentDate" = _date_added then coalesce(cc.history->>'activeLoan', '0')::numeric
                                                            else
                                                                case
                                                                    when cc.remarks->>'value' in ('delinquent', 'delinquent-mcbu', 'excused advance payment') or cc.remarks->>'value' like 'excused-%' then 0
                                                                    else
                                                                        case
                                                                            when cc.status != 'tomorrow' then cc."activeLoan"
                                                                            when cc.status = 'tomorrow' and cc."activeLoan" > 0 then coalesce(cc.history->>'activeLoan', '0')::numeric
                                                                            else 0
                                                                        end

                                                                end

                                                        end
                                                    else 0

                                                end
                                            else 0
                                        end
                                else
                                    case
                                        when l.status = 'closed' and l.history->'remarks'->>'value' like 'reloaner%' then 0
                                        when l.status = 'pending' or l."startDate"::date > _date_added then 0
                                        else
                                            case
                                                when l."activeLoan" = 0 and l."fullPaymentDate"::date = _date_added then coalesce(l.history->>'activeLoan'::text, '0')::numeric
                                                else l."activeLoan"
                                            end
                                    end
                            end
                        else 0
                    end
            ) "targetLoanCollection",

            coalesce(sum ( l."csf" ) , 0) "csf",
            coalesce(sum ( cc."admissionCollection" ), 0) "admissionCollection",
            coalesce(sum ( cc."lrfCollection" ), 0) "lrfCollection",
            coalesce(sum ( cc."cbhbCollection" ), 0) "cbhbCollection",
            coalesce(sum ( cc."otherPassbookCollection" ), 0) "otherPassbookCollection",
            coalesce(sum ( cc."otherPictureCollection" ), 0) "otherPictureCollection",
            coalesce(sum ( cc."csfCollection"), 0 ) "csfCollection",
            coalesce(sum ( cc."csfWithdrawal"), 0 ) "csfWithdrawal",
            coalesce(sum ( cc."csfReturnAmt" ), 0) "csfReturnAmt",
            coalesce(sum (
               cc."otherPassbookCollection" + l."otherPictureCollection"
            ), 0) "otherCollection",
            coalesce(sum (cc."addHospitalization")),
            case
                when COUNT(DISTINCT b._id) = COUNT(DISTINCT CASE WHEN ba."status" = 'closed' THEN b._id END)
                then 'closed'
                else 'open'
            end "approvalStatus"
        from "groups" g
        inner join "users" u on g."loanOfficerId" = u._id
            and u."transactionType" = g.occurence
            and (g.occurence != 'weekly' or u."weeklyScheduleType" IS NOT DISTINCT FROM g."weeklyScheduleType")
        inner join "branches" b on b."_id" = u."designatedBranchId"
        inner join "areas" a on a."_id" = b."areaId"
        inner join "divisions" d on d."_id" = b."divisionId"
        inner join "regions" r on r."_id" = b."regionId"
        left join (
                select l.* from "loans" l
                inner join branches b on b._id = l."branchId"
                where l.status != 'reject'
                and (
                    ( l.status = 'closed' and l."fullPaymentDate"::date = _date_added and l."transferredReleased" is not true )
                    or
                    ( l.status = 'closed' and l."closedDate"::date = _date_added)
                    or
                    ( l.status = 'closed' and l.transferred = true and l."transferredDate"::date = _date_added)
                    or
                    ( l.status in ('active', 'completed'))
                )
                and (
                    case when _lo_id is not null then l."loId" = _lo_id else l."loId" is not null end
                        and
                    case when _branch_id is not null then l."branchId" = _branch_id else l."branchId" is not null end
                        and
                    case when _area_id is not null then b."areaId" = _area_id else b."areaId" is not null end
                        and
                    case when _region_id is not null then b."regionId" = _region_id else b."regionId" is not null end
                        and
                    case when _division_id is not null then b."divisionId" = _division_id else b."divisionId" is not null end
                        and
                    case when _group_id is not null then l."groupId" = _group_id else l."groupId" is not null end
                )
        ) l on l."groupId" = g._id
        left join "client" cl on cl."_id" = l."clientId"
        left join "cashCollections" cc on cc."loanId" = l._id and cc."dateAdded" = _date_added
        left join "branchApprovals" ba on ba."branchId" = b._id and ba."dateFor" = _date_added
        where (
                    case when _lo_id is not null then u._id = _lo_id else true end
                        and
                    case when _branch_id is not null then u."designatedBranchId" = _branch_id else true end
                        and
                    case when _area_id is not null then b."areaId" = _area_id else true end
                        and
                    case when _region_id is not null then b."regionId" = _region_id else true end
                        and
                    case when _division_id is not null then b."divisionId" = _division_id else true end
                        and
                    case when _group_id is not null then g._id = _group_id else true end
        )
        and (
                case
                    when _lo_group = 'all' then true
                    when _lo_group = 'main' then (u."loNo" >= 1 and u."loNo" <= 10)
                    when _lo_group = 'ext' then (u."loNo" > 10)
                    else true
                end
            )


        group by 1, 2, 3, 4, 5, 6, 7
    ) o;

END;
$function$;


-- ============================================================================
-- DIAGNOSTIC (run separately, read-only): loans whose cashCollections row is
-- 'closed' but the loan itself never became 'closed'. Each row is a loan that
-- the LOR shows as closed while loans.status is still active/completed.
-- (healUnclosedLoans in saveV2.js is meant to prevent this.)
-- ============================================================================
-- select cc."dateAdded", cc."clientId", cc."loanId", cc."slotNo", cc.remarks->>'value' as remark,
--        l.status as loan_status, l."closedDate", l."loanCycle", l.advance, l."bmRevertCount", l."revertedDateTime"
-- from "cashCollections" cc
-- join loans l on l._id = cc."loanId"
-- where cc.status = 'closed' and l.status <> 'closed'
-- order by cc."dateAdded" desc;
