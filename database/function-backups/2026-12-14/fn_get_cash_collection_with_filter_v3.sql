-- fn_get_cash_collection_with_filter_v3(text,text,date,date,text,text,text,text,text,text)
CREATE OR REPLACE FUNCTION public.fn_get_cash_collection_with_filter_v3(_lo_group text, _filter text, _current_date date, _date_added date, _lo_id text, _group_id text, _branch_id text, _area_id text, _division_id text, _region_id text)
 RETURNS TABLE(_id character varying, "transactionType" character varying, "activeClients" bigint, mcbu numeric, "activeBorrowers" bigint, "totalLoanRelease" numeric, "totalLoanBalance" numeric, "currentReleasePerson_New" bigint, "currentReleasePerson_Rel" bigint, "currentReleaseAmount" numeric, "currentReleasePerson_New_Weekly" bigint, "currentReleasePerson_Rel_Weekly" bigint, "currentReleaseAmount_New_Weekly" numeric, "currentReleaseAmount_Rel_Weekly" numeric, "mcbuCollection" numeric, "targetLoanCollection" numeric, excess numeric, "actualLoanCollection" numeric, "mcbuWithdrawal" numeric, "mcbuReturnNo" bigint, "mcbuReturn" numeric, "fullPaymentPerson" bigint, "fullPaymentAmount" numeric, mispay bigint, "pastDueNo" bigint, "pastDueAmount" numeric, "pendingClients" bigint, "transferClients" bigint, "transferredClients" bigint, "loanCollectionDaily" numeric, "loanCollectionWeekly" numeric, "groupStatus" text, "isDraft" boolean, "admissionCollection" numeric, "lrfCollection" numeric, "cbhbCollection" numeric, "otherPassbookCollection" numeric, "otherPictureCollection" numeric, "csfCollection" numeric, "csfWithdrawal" numeric, csf numeric, "csfReturnAmt" numeric, "otherCollection" numeric, "otherIncome" numeric, "csfIn" numeric, "addHospitalization" numeric, "mcbuInterest" numeric, delinquent bigint, "excusedPerson" bigint, hospitalization bigint, death bigint, "branchApprovalDate" date, "branchApprovalStatus" text, "documentsStale" boolean, "staleReason" jsonb, "staleAt" timestamp with time zone, "excusedActiveLoan" numeric, "excusedLoanBalance" numeric, "excusedNetRiskBalance" numeric, "pdActiveLoan" numeric, "pdLoanBalance" numeric, "pdNetRisk" numeric, "offsetPerson" bigint)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY
    SELECT
        -- ── grouping key ───────────────────────────────────────────────────
        CASE
            WHEN _filter = 'branch'  THEN b._id
            WHEN _filter = 'area'    THEN a._id
            WHEN _filter = 'division' THEN d._id
            WHEN _filter = 'region'  THEN r._id
            WHEN _filter = 'lo'      THEN u._id
            WHEN _filter = 'group'   THEN g._id
            WHEN _filter = 'client'  THEN cc."loanId"
            ELSE _filter::varchar
        END "_id",

        CASE
            WHEN _filter = 'lo' THEN u."transactionType"
            ELSE 'all'
        END "transactionType",

        -- ── client counts ──────────────────────────────────────────────────
        SUM(
            CASE
                WHEN cc.status != 'pending' AND cc.status != 'closed' THEN 1
                WHEN cc.status = 'pending'  AND cc."loanCycle" > 1    THEN 1
                ELSE 0
            END
        ) "activeClients",

        SUM(COALESCE(cc.mcbu, 0)) AS mcbu,

        SUM(
            CASE
                WHEN cc.status != 'pending' AND cc."loanBalance" > 0 THEN 1
                WHEN cc.status != 'pending' AND cc.status = 'tomorrow'
                     AND (cc."loanBalance" = 0 OR cc."loanBalance" IS NULL) THEN 1
                ELSE 0
            END
        ) "activeBorrowers",

        -- ── loan totals ────────────────────────────────────────────────────
        SUM(
            CASE
                WHEN cc.status != 'pending' AND cc.status != 'tomorrow' THEN cc."amountRelease"
                ELSE 0
            END
        ) "totalLoanRelease",

        SUM(
            CASE
                WHEN cc.status != 'pending' AND cc.status != 'tomorrow' THEN cc."loanBalance"
                ELSE 0
            END
        ) "totalLoanBalance",

        -- ── current release (ALL LOs) ──────────────────────────────────────
        SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE AND cc."loanCycle" = 1  THEN 1 ELSE 0 END) "currentReleasePerson_New",
        SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE AND cc."loanCycle" > 1  THEN 1 ELSE 0 END) "currentReleasePerson_Rel",
        SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE THEN cc."currentReleaseAmount" ELSE 0 END) "currentReleaseAmount",

        -- ── current release split by WEEKLY transactionType ───────────────
        SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE
                      AND cc."loanCycle" = 1 AND u."transactionType" = 'weekly'
                 THEN 1 ELSE 0 END) "currentReleasePerson_New_Weekly",

        SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE
                      AND cc."loanCycle" > 1 AND u."transactionType" = 'weekly'
                 THEN 1 ELSE 0 END) "currentReleasePerson_Rel_Weekly",

        SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE
                      AND cc."loanCycle" = 1 AND u."transactionType" = 'weekly'
                 THEN cc."currentReleaseAmount" ELSE 0 END) "currentReleaseAmount_New_Weekly",

        SUM(CASE WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE
                      AND cc."loanCycle" > 1 AND u."transactionType" = 'weekly'
                 THEN cc."currentReleaseAmount" ELSE 0 END) "currentReleaseAmount_Rel_Weekly",

        -- ── collections ────────────────────────────────────────────────────
        SUM(COALESCE(cc."mcbuCol", 0)) AS "mcbuCollection",

        SUM(
            CASE
                WHEN l.status != 'pending' AND cc.status != 'pending' AND cc.transfer IS NOT TRUE THEN
                    CASE
                        WHEN cc.occurence = 'daily'
                            OR (cc.occurence = 'weekly' AND cc."groupDay" = LOWER(TO_CHAR(_date_added, 'FMDay'))) THEN
                            CASE
                                WHEN cc."activeLoan" = 0 AND cc."fullPaymentDate" = _date_added
                                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                                ELSE
                                    CASE
                                        WHEN cc.remarks->>'value' IN ('delinquent','delinquent-mcbu','excused advance payment')
                                             OR cc.remarks->>'value' LIKE 'excused-%' THEN 0
                                        ELSE
                                            CASE
                                                WHEN cc.status != 'tomorrow' THEN cc."activeLoan"
                                                WHEN cc.status = 'tomorrow' AND cc."activeLoan" > 0
                                                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                                                ELSE 0
                                            END
                                    END
                            END
                        ELSE 0
                    END
                ELSE 0
            END
        ) AS "targetLoanCollection",

        SUM(cc."excess") "excess",
        SUM(cc."paymentCollection") "actualLoanCollection",
        SUM(COALESCE(cc."mcbuWithdrawal", 0)) "mcbuWithdrawal",

        -- ── mcbuReturnNo: rows where remarks start with 'offset' ──────────
        SUM(CASE WHEN cc.remarks->>'value' LIKE 'offset%' THEN 1 ELSE 0 END) "mcbuReturnNo",

        SUM(COALESCE(cc."mcbuReturnAmt", 0)) "mcbuReturn",

        SUM(CASE WHEN cc."fullPaymentDate" = _date_added THEN 1 ELSE 0 END) "fullPaymentPerson",
        SUM(CASE WHEN cc."fullPaymentDate" = _date_added THEN cc."fullPayment" ELSE 0 END) "fullPaymentAmount",
        SUM(CASE WHEN cc."mispayment" IS TRUE THEN 1 ELSE 0 END) mispay,
        SUM(CASE WHEN cc."pastDue" > 0 THEN 1 ELSE 0 END) "pastDueNo",
        SUM(COALESCE(cc."pastDue", 0)) "pastDueAmount",
        SUM(CASE WHEN cc.status IN ('completed') AND cc.transferred IS NOT TRUE THEN 1 ELSE 0 END) "pendingClients",
        SUM(CASE WHEN cc.transfer = TRUE THEN 1 ELSE 0 END) "transferClients",
        SUM(CASE WHEN cc.transferred = TRUE THEN 1 ELSE 0 END) "transferredClients",

        COALESCE(SUM(COALESCE(cc."paymentCollection", 0)) FILTER (WHERE cc."occurence" = 'daily'),  0) "loanCollectionDaily",
        COALESCE(SUM(COALESCE(cc."paymentCollection", 0)) FILTER (WHERE cc."occurence" = 'weekly'), 0) "loanCollectionWeekly",

        CASE WHEN SUM(CASE WHEN cc."groupStatus" = 'closed' THEN 0 ELSE 1 END) > 0 THEN 'pending' ELSE 'closed' END "groupStatus",
        CASE WHEN SUM(CASE WHEN cc.draft IS TRUE THEN 1 ELSE 0 END) > 0 THEN TRUE ELSE FALSE END "isDraft",

        -- ── other collections ──────────────────────────────────────────────
        COALESCE(SUM(cc."admissionCollection"),       0) "admissionCollection",
        COALESCE(SUM(cc."lrfCollection"),             0) "lrfCollection",
        COALESCE(SUM(cc."cbhbCollection"),            0) "cbhbCollection",
        COALESCE(SUM(cc."otherPassbookCollection"),   0) "otherPassbookCollection",
        COALESCE(SUM(cc."otherPictureCollection"),    0) "otherPictureCollection",
        COALESCE(SUM(cc."csfCollection"),             0) "csfCollection",
        COALESCE(SUM(cc."csfWithdrawal"),             0) "csfWithdrawal",
        COALESCE(SUM(cc."csf"),                       0) "csf",
        COALESCE(SUM(cc."csfReturnAmt"),              0) "csfReturnAmt",
        COALESCE(SUM(cc."otherPassbookCollection" + cc."otherPictureCollection" + cc."csfIn"), 0) "otherCollection",
        COALESCE(SUM(cc."otherPassbookCollection" + cc."otherPictureCollection"),             0) "otherIncome",
        COALESCE(SUM(cc."csfIn"),                     0) "csfIn",
        COALESCE(SUM(cc."addHospitalization"),         0) "addHospitalization",

        CASE
            WHEN EXTRACT(MONTH FROM _date_added) = 12 THEN COALESCE(SUM(cc."mcbuInterest"), 0)
            ELSE NULL
        END AS "mcbuInterest",

        -- ── mis-payment categories ─────────────────────────────────────────
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' LIKE 'delinquent%'           THEN 1 ELSE 0 END), 0) AS delinquent,
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' = 'excused-calamity'          THEN 1 ELSE 0 END), 0) AS "excusedPerson",
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' = 'excused-hospital'          THEN 1 ELSE 0 END), 0) AS hospitalization,
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' = 'excused-death'             THEN 1 ELSE 0 END), 0) AS death,

        MAX(ba."dateAdded")::date  "branchApprovalDate",
        MAX(ba."status")::text     "branchApprovalStatus",

        bool_or(COALESCE(ba."documentsStale", false)) AS "documentsStale",
        MAX(ba."staleReason"::text)::jsonb AS "staleReason",
        MAX(ba."staleAt")::timestamptz AS "staleAt",

        -- ── excused loan metrics ───────────────────────────────────────────
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' = 'excused-calamity' THEN cc."activeLoan"  ELSE 0 END), 0) AS "excusedActiveLoan",
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' = 'excused-calamity' THEN cc."loanBalance" ELSE 0 END), 0) AS "excusedLoanBalance",
        0::numeric AS "excusedNetRiskBalance",

        -- ── past due loan metrics ──────────────────────────────────────────
        SUM(CASE WHEN cc."pastDue" > 0 THEN cc."activeLoan"  ELSE 0 END) "pdActiveLoan",
        SUM(CASE WHEN cc."pastDue" > 0 THEN cc."loanBalance" ELSE 0 END) "pdLoanBalance",
        0::numeric AS "pdNetRisk",

        -- ── offset person: remarks starting with 'offset' ─────────────────
        COALESCE(SUM(CASE WHEN cc.remarks->>'value' LIKE 'offset%' THEN 1 ELSE 0 END), 0)::bigint AS "offsetPerson"

    FROM "cashCollections" cc
    INNER JOIN "users"    u  ON u."_id"    = cc."loId"
    INNER JOIN "branches" b  ON b."_id"    = cc."branchId"
    INNER JOIN "areas"    a  ON a."_id"    = b."areaId"
    INNER JOIN "divisions" d ON d."_id"   = b."divisionId"
    INNER JOIN "regions"  r  ON r."_id"    = b."regionId"
    INNER JOIN "groups"   g  ON g."_id"    = cc."groupId"
    INNER JOIN "client"   cl ON cl."_id"   = cc."clientId"
    INNER JOIN "loans"    l  ON l._id      = cc."loanId"
    LEFT  JOIN "branchApprovals" ba ON ba."branchId" = b."_id" AND ba."dateFor" = cc."dateAdded"

    WHERE cc.status != 'reject'
      AND cc."dateAdded" = _date_added
      AND cc.transferred IS NOT TRUE
      AND (
            (CASE WHEN _lo_id      IS NOT NULL THEN cc."loId"    = _lo_id      ELSE cc."loId"    IS NOT NULL END)
        AND (CASE WHEN _branch_id  IS NOT NULL THEN cc."branchId"= _branch_id  ELSE cc."branchId" IS NOT NULL END)
        AND (CASE WHEN _area_id    IS NOT NULL THEN b."areaId"   = _area_id    ELSE b."areaId"    IS NOT NULL END)
        AND (CASE WHEN _region_id  IS NOT NULL THEN b."regionId" = _region_id  ELSE b."regionId"  IS NOT NULL END)
        AND (CASE WHEN _division_id IS NOT NULL THEN b."divisionId" = _division_id ELSE b."divisionId" IS NOT NULL END)
        AND (CASE WHEN _group_id   IS NOT NULL THEN cc."groupId" = _group_id   ELSE cc."groupId"  IS NOT NULL END)
      )
      AND (
        CASE
            WHEN _lo_group = 'all'  THEN TRUE
            WHEN _lo_group = 'main' THEN (u."loNo" >= 1 AND u."loNo" <= 10)
            WHEN _lo_group = 'ext'  THEN (u."loNo" > 10)
            ELSE TRUE
        END
      )
    GROUP BY 1, 2;
END;
$function$;
