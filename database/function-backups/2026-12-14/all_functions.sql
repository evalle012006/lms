-- Backup of public functions, 2026-12-14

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

-- calculate_management_transaction_total_balance()
CREATE OR REPLACE FUNCTION public.calculate_management_transaction_total_balance()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    NEW.total_balance := NEW.previous_balance + NEW.debit - NEW.credit;
    RETURN NEW;
END;
$function$;

-- cascade_area_to_users()
CREATE OR REPLACE FUNCTION public.cascade_area_to_users()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  UPDATE users SET "regionId" = NEW."regionId", "divisionId" = NEW."divisionId"
  WHERE "areaId" = NEW."_id";
  RETURN NULL;
END $function$;

-- cascade_branch_to_users()
CREATE OR REPLACE FUNCTION public.cascade_branch_to_users()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  UPDATE users SET "areaId" = NEW."areaId", "regionId" = NEW."regionId", "divisionId" = NEW."divisionId"
  WHERE "designatedBranchId" = NEW."_id";
  RETURN NULL;
END $function$;

-- cashcollection_mispayment_int("cashCollections")
CREATE OR REPLACE FUNCTION public.cashcollection_mispayment_int(c_row "cashCollections")
 RETURNS integer
 LANGUAGE sql
 STABLE
AS $function$
  SELECT c_row.mispayment::int
$function$;

-- cashcollection_net_loan_balance("cashCollections")
CREATE OR REPLACE FUNCTION public.cashcollection_net_loan_balance(c_row "cashCollections")
 RETURNS integer
 LANGUAGE sql
 STABLE
AS $function$
  SELECT COALESCE(c_row."loanBalance"::int, 0) - COALESCE(c_row."mcbu"::int, 0)
$function$;

-- cashcollection_remarks_value("cashCollections")
CREATE OR REPLACE FUNCTION public.cashcollection_remarks_value(c_row "cashCollections")
 RETURNS character varying
 LANGUAGE sql
 STABLE
AS $function$
  SELECT c_row.remarks->>'value'
$function$;

-- client_fill_assignment()
CREATE OR REPLACE FUNCTION public.client_fill_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare g text; lo text; gn text; br text;
begin
  if new.status = 'active' and (new."groupId" is null or new."loId" is null) then
    select l."groupId", l."loId", l."groupName", l."branchId" into g, lo, gn, br
    from loans l
    where l."clientId" = new._id and l.status in ('active','completed') and l."loanCycle" <> 0
    order by (l.status = 'active') desc, l."dateGranted" desc nulls last
    limit 1;
    if found then
      new."groupId" := coalesce(new."groupId", g);
      new."loId"    := coalesce(new."loId", lo);
      new."groupName" := coalesce(new."groupName", gn);
      new."branchId"  := coalesce(new."branchId", br);
      raise log 'client_fill_assignment healed client % (no group/LO on activate)', new._id;
    end if;
  end if;
  return new;
end $function$;

-- collection_summary(text,character varying)
CREATE OR REPLACE FUNCTION public.collection_summary(table_name text, _id character varying)
 RETURNS SETOF temp_loan_group
 LANGUAGE sql
 STABLE
AS $function$
 select 
    to_jsonb(o.*) "data",
    o._id
from (
    SELECT 
    case 
        when table_name = 'branches'::text then cc."branchId"
        when table_name = 'groups'::text then cc."groupId"
        when table_name = 'users'::text then cc."loId"
        else cc._id
    end as "_id",
    sum(
        CASE
            WHEN (cc.mispayment = true) THEN 1
            ELSE 0
        END) AS mispayment,
    sum(
        CASE
            WHEN (((cc.remarks ->> 'value'::text) = 'delinquent'::text) OR ((cc.remarks ->> 'value'::text) = 'delinquent-mcbu'::text) OR ((cc.remarks ->> 'value'::text) = 'excused advance payment'::text) OR ((cc.remarks ->> 'value'::text) ~~ 'excused%'::text)) THEN (COALESCE((cc."prevData" ->> 'activeLoan'::text), '0'::text))::numeric
            ELSE (0)::numeric
        END) AS "loanTarget",
    sum(COALESCE(cc."paymentCollection", (0)::numeric)) AS collection,
    sum(COALESCE(cc.excess, (0)::numeric)) AS excess,
    sum(COALESCE(cc.total, (0)::numeric)) AS total,
    sum(
        CASE
            WHEN ((cc.remarks ->> 'value'::text) ~~ 'offset%'::text) THEN 1
            ELSE 0
        END) AS "offsetPerson",
    sum(COALESCE(cc.mcbu, (0)::numeric)) AS mcbu,
    sum(COALESCE(cc."mcbuCol", (0)::numeric)) AS "mcbuCol",
    sum(COALESCE(cc."mcbuWithdrawal", (0)::numeric)) AS "mcbuWithdrawal",
    sum(
        CASE
            WHEN (((cc.remarks ->> 'value'::text) ~~ 'offset%'::text) AND (cc."mcbuReturnAmt" > (0)::numeric)) THEN 1
            ELSE 0
        END) AS "mcbuReturnNo",
    sum(COALESCE(cc."mcbuReturnAmt", (0)::numeric)) AS "mcbuReturnAmt",
    sum(COALESCE(cc."mcbuInterest", (0)::numeric)) AS "mcbuInterest",
    sum(
        CASE
            WHEN (cc.transfer = true) THEN 1
            ELSE 0
        END) AS transfer,
    sum(
        CASE
            WHEN (cc.transferred = true) THEN 1
            ELSE 0
        END) AS transferred,
    COALESCE((array_to_json(array_agg(DISTINCT cc."groupStatus") FILTER (WHERE (((cc.status)::text = 'pending'::text) OR (((cc.status)::text <> 'tomorrow'::text) AND (cc."loanCycle" <> (1)::numeric))))))::jsonb, '[]'::jsonb) AS "groupStatusArr",
    COALESCE((array_to_json(array_agg(DISTINCT cc.draft) FILTER (WHERE (cc.draft IS NOT NULL))))::jsonb, '[]'::jsonb) AS "hasDraftsArr"
   FROM "cashCollections" cc
   where
      case
        when table_name = 'branches'::text then cc."branchId" = _id
        when table_name = 'groups'::text then cc."groupId" = _id
        when table_name = 'users'::text then cc."loId" = _id
        else cc._id = _id
      end
  GROUP BY 1
) o
$function$;

-- f_is_json(text)
CREATE OR REPLACE FUNCTION public.f_is_json(_txt text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE STRICT
AS $function$
BEGIN
   RETURN _txt::json IS NOT NULL;
EXCEPTION
   WHEN SQLSTATE '22P02' THEN  -- invalid_text_representation
      RETURN false;
END
$function$;

-- fn_dcs_beginning_balance_updated_at()
CREATE OR REPLACE FUNCTION public.fn_dcs_beginning_balance_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$function$;

-- fn_get_branch_coh_with_filter(text,date,text,text,text,text)
CREATE OR REPLACE FUNCTION public.fn_get_branch_coh_with_filter(_filter text, _date_added date, _branch_id text, _area_id text, _division_id text, _region_id text)
 RETURNS TABLE(_id character varying, "cashOnHand" numeric, "hasAcceleratedWeeklyLo" boolean)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY
		select
			case
				when _filter = 'branch' then b._id
				when _filter = 'area' then a._id
				when _filter = 'division' then d._id
				when _filter = 'region' then r._id
				else _filter::varchar
			end "_id",
			SUM(bc.amount) "cashOnHand",
			-- NEW: unrelated to COH — piggybacked here to avoid a second
			-- endpoint/round-trip. Per-branch: does it have >=1 loan officer
			-- currently transactionType='weekly' + weeklyScheduleType='accelerated'?
			-- Used only for a UI text-color indicator on branch cash collections.
			bool_or(coalesce(lo."hasAcceleratedWeeklyLo", false)) "hasAcceleratedWeeklyLo"
		from branches b
		left join lateral (
			select distinct on (bc."branchId") ROW_NUMBER() OVER (ORDER BY bc."dateAdded" DESC) AS row_num, bc.* from public."branchCOH" bc
				where bc."branchId" = b._id and bc."dateAdded" = _date_added and bc.amount > 0
			) bc on true and bc.row_num = 1
			left join lateral (
				select true "hasAcceleratedWeeklyLo"
				from "users" uu
				where uu."designatedBranchId" = b._id
				and uu."transactionType" = 'weekly'
				and uu."weeklyScheduleType" = 'accelerated'
				limit 1
			) lo on true
			inner join areas a on a."_id" = b."areaId"
			inner join divisions d on d."_id" = b."divisionId"
			inner join regions r on r."_id" = b."regionId"
			where _filter in ('branch', 'area', 'region', 'division', 'region', '_total')
			and

				case when _branch_id is not null then b._id = _branch_id else b._id is not null end
					and
				case when _area_id is not null then b."areaId" = _area_id else b."areaId" is not null end
					and
				case when _region_id is not null then b."regionId" = _region_id else b."regionId" is not null end
					and
				case when _division_id is not null then b."divisionId" = _division_id else b."divisionId" is not null end
		group by 1;

END;
$function$;

-- fn_get_cash_collection_summary(text,text,text,date)
CREATE OR REPLACE FUNCTION public.fn_get_cash_collection_summary(_txn_type text, _branch_id text, _lo_id text, _selected_date date)
 RETURNS TABLE(txn_type text, period date, data jsonb)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY (
		select
				o.txn_type,
				o.period,
				to_jsonb(o.*) data
		from (
			select 
				dt.txn_type,
				case
					when _txn_type = 'COMMULATIVE' then dt.to_dt
					when _txn_type = 'FORWARDED' then (date_trunc('month', dt.from_dt) + interval '-1 day')::date
					when _txn_type = 'WEEKLY' then 
						CASE 
						    WHEN date_trunc('week', cc."dateAdded") + interval '5 days' <= date_trunc('month', cc."dateAdded") + interval '1 month - 1 day'
						    THEN (date_trunc('week', cc."dateAdded") + interval '5 days')::date
						    ELSE (date_trunc('month', cc."dateAdded") + interval '1 month - 1 day')::date
						 END
					when _txn_type = 'MONTHLY' then (date_trunc('month', cc."dateAdded") + INTERVAL '1 month - 1 day')::date
					else date_trunc('day', cc."dateAdded")::date
				end period,
				sum(
							case 
								when cc.status != 'pending' and cc.status != 'closed' then 1
								when cc.status = 'pending' and cc."loanCycle" > 1 then 1
								else 0
							end
						) "activeClients",
						sum(coalesce (cc.mcbu, 0)) as mcbu,
						sum(
							case 
								when cc.status != 'pending' and cc."loanBalance" > 0 then 1
								when cc.status != 'pending' and cc.status = 'tomorrow' and (cc."loanBalance" = 0 or cc."loanBalance" IS NULL) then 1
								else 0
							end
						) "activeBorrowers",
						sum(cc."amountRelease") "totalLoanRelease",
						sum(
							case 
								when cc.status != 'pending' and cc.status != 'tomorrow' then cc."loanBalance"
							end
						) "totalLoanBalance",
						
						sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc."loanCycle" = 1 then 1 else 0 end) "currentReleasePerson_New",
						sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc."loanCycle" > 1 then 1 else 0 end) "currentReleasePerson_Rel",
						sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc.occurence = 'daily' then 1 else 0 end) "currentReleasePersonDaily",
						sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc.occurence = 'weekly' then 1 else 0 end) "currentReleasePersonWeekly",
						sum(case
							when cc.status = 'tomorrow' and cc.transfer IS NOT true then cc."currentReleaseAmount"
							else 0
						end) "currentReleaseAmount" ,
						sum(case
							when cc.status = 'tomorrow' and cc.transfer IS NOT true and cc.occurence = 'daily' then cc."currentReleaseAmount"
							else 0
						end) "currentReleaseAmountDaily" ,
						sum(case
							when cc.status = 'tomorrow' and cc.transfer IS NOT true and cc.occurence = 'weekly' then cc."currentReleaseAmount"
							else 0
						end) "currentReleaseAmountWeekly" ,
						sum(coalesce (cc."mcbuCol", 0)) as "mcbuCollection",
						sum( case 
							when cc."paymentCollection" > 0 then cc."activeLoan"
							else 0
						end
						) as "targetLoanCollection", --needs to be the same in LOR this will not be accurate
						sum( case 
							when cc."paymentCollection" > 0 and cc.occurence = 'daily' then cc."activeLoan"
							else 0
						end
						) as "targetLoanCollectionDaily", --needs to be the same in LOR this will not be accurate
						sum( case 
							when cc."paymentCollection" > 0 and cc.occurence = 'weekly' then cc."activeLoan"
							else 0
						end
						) as "targetLoanCollectionWeekly", --needs to be the same in LOR this will not be accurate
						sum(coalesce(cc."paymentCollection", 0)) - 
						sum( case 
							when cc."paymentCollection" > 0 then cc."excess"
							else 0
						end
						) "excess",
						sum( case 
							when cc."paymentCollection" > 0 and cc.occurence = 'daily' then cc."excess"
							else 0
						end
						) "excessDaily",
						sum( case 
							when cc."paymentCollection" > 0 and cc.occurence = 'weekly' then cc."excess"
							else 0
						end
						) "excessWeekly",
						sum(coalesce(cc."paymentCollection", 0)) "actualLoanCollection" ,
						sum(coalesce(cc."mcbuWithdrawal", 0)) "mcbuWithdrawal",
						sum(case
							when cc."mcbuReturnAmt" > 0 then 1
							else 0
						end
						) "mcbuReturnNo", 
						sum(coalesce(cc."mcbuReturnAmt", 0)) "mcbuReturn",
						sum(case
							when cc."fullPaymentDate" = cc."dateAdded" then 1
							else 0
						end) "fullPaymentPerson",
						sum(case
							when cc."fullPaymentDate" = cc."dateAdded" then cc."fullPayment"
							else 0
						end) "fullPaymentAmount",
						sum(case
							when cc."fullPaymentDate" = cc."dateAdded" and cc.occurence = 'daily' then 1
							else 0
						end) "fullPaymentPersonDaily",
						sum(case
							when cc."fullPaymentDate" = cc."dateAdded" and cc.occurence = 'daily' then cc."fullPayment"
							else 0
						end) "fullPaymentAmountDaily",
						sum(case
							when cc."fullPaymentDate" = cc."dateAdded" and cc.occurence = 'weekly' then 1
							else 0
						end) "fullPaymentPersonWeekly",
						sum(case
							when cc."fullPaymentDate" = cc."dateAdded" and cc.occurence = 'weekly' then cc."fullPayment"
							else 0
						end) "fullPaymentAmountWeekly",
						sum(case
							when cc."mispayment" is true then 1
							else 0
						end
						) mispay ,
						sum(case when cc."pastDue" > 0 then 1 else 0  end) "pastDueNo",
						sum(coalesce(cc."pastDue", 0)) "pastDueAmount",
						sum(
						case 
							when cc.status in ('completed') and cc.transferred IS NOT true then 1 else 0
						end
						) "pendingClients",
						sum(case when cc.transfer = true then 1 else 0 end) "transferClients",
						sum(case when cc.transferred = true then 1 else 0 end) "transferredClients",
		                coalesce(sum(coalesce(cc."paymentCollection", 0)) filter (where cc."occurence" = 'daily'), 0) "loanCollectionDaily",
		    			coalesce(sum(coalesce(cc."paymentCollection", 0)) filter (where cc."occurence" = 'weekly'), 0) "loanCollectionWeekly",
						case when sum(case when cc."groupStatus" = 'pending' then 1 else 0 end) > 0 then 'pending' else 'closed' end "groupStatus",
		    			case when sum(case when cc.draft is true then 1 else 0 end) > 0 then true else false end "isDraft",
						coalesce(sum(cc."csfWithdrawal"), 0) "csfWithdrawal",
						coalesce(sum(cc."csf"), 0) "csf",
						coalesce(sum(cc."csfReturnAmt"), 0) "csfReturnAmt",
						coalesce(sum(cc."admissionCollection"), 0) "admissionCollection",
						coalesce(sum(cc."lrfCollection"), 0) "lrfCollection",
						coalesce(sum(cc."cbhbCollection"), 0) "cbhbCollection",
						coalesce(sum(cc."otherPassbookCollection"), 0) "otherPassbookCollection",
						coalesce(sum(cc."otherPictureCollection"), 0) "otherPictureCollection",
						coalesce(sum(cc."csfCollection"), 0) "csfCollection",
						coalesce(sum(cc."otherPassbookCollection" + cc."otherPictureCollection" + cc."csfIn"), 0) "otherCollection",
						coalesce(sum(
							case
								when cc."otherIncome" = 0 then cc."otherPassbookCollection" + cc."otherPictureCollection"
								else cc."otherIncome"
							end
						), 0) "otherIncome",
						coalesce(sum(cc."csfIn"), 0) "csfIn",
						sum((case
					      when cc.occurence = 'weekly' then coalesce((cc."mcbuTarget")::numeric, 0)
					      else 0
					     end)) "mcbuTarget"
			from  "branches" b
			inner join lateral (
				select 
					date_trunc('month', _selected_date)::date AS from_dt,
					(date_trunc('month', _selected_date) + INTERVAL '1 month - 1 day')::date AS to_dt,
					case
						when _txn_type = 'FORWARDED' then 'FORWARDED'
						when _txn_type = 'COMMULATIVE' then 'COMMULATIVE'
						when _txn_type = 'MONTHLY' then 'MONTHLY'
						when _txn_type = 'WEEKLY' then 'WEEKLY'
						when _txn_type = 'COMMULATIVE' then 'COMMULATIVE'
						when _txn_type = 'DAILY' then 'DAILY'
					end txn_type
			) dt on true
			inner join "cashCollections" cc on cc."branchId" = b._id
			inner join "loans" l on l._id = cc."loanId"
			where b._id = _branch_id 
			and cc.status != 'reject'
			and case when _lo_id is not null then cc."loId" = _lo_id else cc."loId" is not null end
			and (
				case
					when _txn_type = 'COMMULATIVE' then cc."dateAdded" <= dt.to_dt
					when _txn_type = 'FORWARDED' then cc."dateAdded" <= dt.from_dt
					else cc."dateAdded" between dt.from_dt  and dt.to_dt
				end
				
			)
			group by 1, 2
		) o  
	);
END;
$function$;

-- fn_get_cash_collection_summary_v2(text,text,text,date)
CREATE OR REPLACE FUNCTION public.fn_get_cash_collection_summary_v2(_txn_type text, _branch_id text, _lo_id text, _selected_date date)
 RETURNS TABLE(txn_type text, period date, data jsonb)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY
		select
				o.txn_type,
				o.period,
				to_jsonb(o.*) data
		from (
			select
				_txn_type txn_type,
				 case
					when _txn_type = 'COMMULATIVE' then (date_trunc('month', _selected_date::date) + INTERVAL '1 month - 1 day')::date
					when _txn_type = 'FORWARDED' then (date_trunc('month', (date_trunc('month', _selected_date::date) + interval '- 1 month')) + interval '1 month - 1 day')::date
					when _txn_type = 'WEEKLY' then 
						CASE 
						    WHEN date_trunc('week', t.period) + interval '5 days' <= date_trunc('month', t.period) + interval '1 month - 1 day'
						    THEN (date_trunc('week', t.period) + interval '5 days')::date
						    ELSE (date_trunc('month', t.period) + interval '1 month - 1 day')::date
						 END
					when _txn_type = 'MONTHLY' then (date_trunc('month', t.period) + INTERVAL '1 month - 1 day')::date
					else date_trunc('day', t.period)::date
				 end period,
				 (ARRAY_AGG(t."activeClients" ORDER BY t.period DESC))[1] AS "activeClients",
				 (ARRAY_AGG(t."mcbu" ORDER BY t.period DESC))[1] AS "mcbu",
				 (ARRAY_AGG(t."activeBorrowers" ORDER BY t.period DESC))[1] AS "activeBorrowers",
				 (ARRAY_AGG(t."totalLoanRelease" ORDER BY t.period DESC))[1] AS "totalLoanRelease",
				 (ARRAY_AGG(t."totalLoanBalance" ORDER BY t.period DESC))[1] AS "totalLoanBalance",
				 SUM(t."currentReleasePerson_New") AS "currentReleasePerson_New",
				 case
					when _txn_type = 'COMMULATIVE' then 0
					else (ARRAY_AGG(t."currentReleasePerson_Rel" ORDER BY t.period DESC))[1] 
				 end AS "currentReleasePerson_Rel",
				 case
					when _txn_type = 'COMMULATIVE' then 0
					else (ARRAY_AGG(t."currentReleasePersonDaily" ORDER BY t.period DESC))[1] 
				 end AS "currentReleasePersonDaily",
				 case
					when _txn_type = 'COMMULATIVE' then 0
					else (ARRAY_AGG(t."currentReleasePersonWeekly" ORDER BY t.period DESC))[1] 
				 end AS "currentReleasePersonWeekly",
				case
					when _txn_type = 'COMMULATIVE' then 0
					else (ARRAY_AGG(t."currentReleaseAmount" ORDER BY t.period DESC))[1] 
				 end AS "currentReleaseAmount",
				case
					when _txn_type = 'COMMULATIVE' then 0
					else (ARRAY_AGG(t."currentReleaseAmountDaily" ORDER BY t.period DESC))[1] 
				 end AS "currentReleaseAmountDaily",
				case
					when _txn_type = 'COMMULATIVE' then 0
					else (ARRAY_AGG(t."currentReleaseAmountWeekly" ORDER BY t.period DESC))[1]
				 end AS "currentReleaseAmountWeekly",
				 SUM(t."mcbuCollection") AS "mcbuCollection",
				 SUM(t."targetLoanCollection") AS "targetLoanCollection",
				 SUM(t."targetLoanCollectionDaily") AS "targetLoanCollectionDaily",
				 SUM(t."targetLoanCollectionWeekly") AS "targetLoanCollectionWeekly",
				 SUM(t."excess") AS "excess",
				 SUM(t."excessDaily") AS "excessDaily",
				 SUM(t."excessWeekly") AS "excessWeekly",
				 SUM(t."actualLoanCollection") AS "actualLoanCollection",
				 SUM(t."mcbuWithdrawal") AS "mcbuWithdrawal",
				 SUM(t."mcbuReturnNo") AS "mcbuReturnNo",
				 SUM(t."mcbuReturn") AS "mcbuReturn",
				 SUM(t."fullPaymentPerson") AS "fullPaymentPerson",
				 SUM(t."fullPaymentAmount") AS "fullPaymentAmount",
				 SUM(t."fullPaymentPersonDaily") AS "fullPaymentPersonDaily",
				 SUM(t."fullPaymentAmountDaily") AS "fullPaymentAmountDaily",
				 SUM(t."fullPaymentPersonWeekly") AS "fullPaymentPersonWeekly",
				 SUM(t."fullPaymentAmountWeekly") AS "fullPaymentAmountWeekly",
				 SUM(t."mispay") AS "mispay",
				 SUM(t."pastDueNo") AS "pastDueNo",
				 SUM(t."pastDueAmount") AS "pastDueAmount",
				 SUM(t."pendingClients") AS "pendingClients",
				 SUM(t."transferClients") AS "transferClients",
				 SUM(t."transferredClients") AS "transferredClients",
				 SUM(t."loanCollectionDaily") AS "loanCollectionDaily",
				 SUM(t."loanCollectionWeekly") AS "loanCollectionWeekly",
				 case when sum(case when t."groupStatus" = 'pending' then 1 else 0 end) > 0 then 'pending' else 'closed' end "groupStatus",
				 case when sum(case when t."isDraft" is true then 1 else 0 end) > 0 then true else false end "isDraft",
				 SUM(t."csfWithdrawal") AS "csfWithdrawal",
				 SUM(t."csf") AS "csf",
				 SUM(t."csfReturnAmt") AS "csfReturnAmt",
				 SUM(t."admissionCollection") AS "admissionCollection",
				 SUM(t."lrfCollection") AS "lrfCollection",
				 SUM(t."cbhbCollection") AS "cbhbCollection",
				 SUM(t."otherPassbookCollection") AS "otherPassbookCollection",
				 SUM(t."otherPictureCollection") AS "otherPictureCollection",
				 SUM(t."csfCollection") AS "csfCollection",
				 SUM(t."otherCollection") AS "otherCollection",
				 SUM(t."otherIncome") AS "otherIncome",
				 SUM(t."csfIn") AS "csfIn",
				 SUM(t."addHospitalization") AS "addHospitalization",
				 SUM(t."mcbuInterest") AS "mcbuInterest",
				 SUM(t."mcbuTarget") AS "mcbuTarget"
			from (
				select 
						dt.txn_type,
						date_trunc('day', cc."dateAdded")::date period,
						sum(
							case 
								when cc.status != 'pending' and cc.status != 'closed' then 1
								when cc.status = 'pending' and cc."loanCycle" > 1 then 1
								else 0
							end
						) "activeClients",
						sum(coalesce (cc.mcbu, 0)) as mcbu,
						sum(
							case 
								when cc.status != 'pending' and cc."loanBalance" > 0 then 1
								when cc.status != 'pending' and cc.status = 'tomorrow' and (cc."loanBalance" = 0 or cc."loanBalance" IS NULL) then 1
								else 0
							end
						) "activeBorrowers",
						sum(
							case 
								when cc.status != 'pending' and cc.status != 'tomorrow' then cc."amountRelease"
								else 0
							end
						) "totalLoanRelease",
						sum(
							case 
				                when cc.status = 'tomorrow' and cc.transfer IS NOT true then cc."currentReleaseAmount"
								when cc.status != 'pending' and cc.status != 'tomorrow' then cc."loanBalance"
								else 0
							end
						) "totalLoanBalance",
						
						sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc."loanCycle" = 1 then 1 else 0 end) "currentReleasePerson_New",
						sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc."loanCycle" > 1 then 1 else 0 end) "currentReleasePerson_Rel",
						sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc.occurence = 'daily' then 1 else 0 end) "currentReleasePersonDaily",
						sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc.occurence = 'weekly' and cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay')) then 1 else 0 end) "currentReleasePersonWeekly",
						sum(case
							when cc.status = 'tomorrow' and cc.transfer IS NOT true then cc."currentReleaseAmount"
							else 0
						end) "currentReleaseAmount" ,
						sum(case
							when cc.status = 'tomorrow' and cc.transfer IS NOT true and cc.occurence = 'daily' then cc."currentReleaseAmount"
							else 0
						end) "currentReleaseAmountDaily" ,
						sum(case
							when cc.status = 'tomorrow' and cc.transfer IS NOT true and cc.occurence = 'weekly' and cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay')) then cc."currentReleaseAmount"
							else 0
						end) "currentReleaseAmountWeekly" ,
						sum(coalesce (cc."mcbuCol", 0)) as "mcbuCollection",
						sum(
					
							case
								when l.status != 'pending' and cc.status != 'pending' and cc.transfer is not true then 
									case 
										when cc.occurence = 'daily' or (cc.occurence = 'weekly' and cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))) then 
											case 
												when cc."activeLoan" = 0 and cc."fullPaymentDate" = cc."dateAdded" then coalesce(cc.history->>'activeLoan', '0')::numeric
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
							
						) as "targetLoanCollection",
						sum(
					
							case
								when l.status != 'pending' and cc.status != 'pending' and cc.transfer is not true then 
									case 
										when cc.occurence = 'daily' then 
											case 
												when cc."activeLoan" = 0 and cc."fullPaymentDate" = cc."dateAdded" then coalesce(cc.history->>'activeLoan', '0')::numeric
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
							
						) as "targetLoanCollectionDaily",
						sum(
					
							case
								when l.status != 'pending' and cc.status != 'pending' and cc.transfer is not true then 
									case 
										when(cc.occurence = 'weekly' and cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))) then 
											case 
												when cc."activeLoan" = 0 and cc."fullPaymentDate" = cc."dateAdded" then coalesce(cc.history->>'activeLoan', '0')::numeric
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
							
						) as "targetLoanCollectionWeekly",
						sum(cc."excess") "excess",
						sum(case when cc.occurence = 'daily' then cc.excess else 0 end) "excessDaily",
						sum(case when cc.occurence = 'weekly' and cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay')) then cc.excess else 0 end) "excessWeekly",
						sum(cc."paymentCollection") "actualLoanCollection" ,
						sum(coalesce(cc."mcbuWithdrawal", 0)) "mcbuWithdrawal",
						sum(case
							when cc.remarks->>'value' like 'offset%' then 1
							else 0
						end
						) "mcbuReturnNo", 
						sum(coalesce(cc."mcbuReturnAmt", 0)) "mcbuReturn",
						sum(case
							when cc."fullPaymentDate" = cc."dateAdded" then 1
							else 0
						end) "fullPaymentPerson",
						sum(case
							when cc."fullPaymentDate" = cc."dateAdded" then cc."fullPayment"
							else 0
						end) "fullPaymentAmount",
						sum(case
							when cc."fullPaymentDate" = cc."dateAdded" and cc.occurence = 'daily' then 1
							else 0
						end) "fullPaymentPersonDaily",
						sum(case
							when cc."fullPaymentDate" = cc."dateAdded" and cc.occurence = 'daily' then cc."fullPayment"
							else 0
						end) "fullPaymentAmountDaily",
						sum(case
							when cc."fullPaymentDate" = cc."dateAdded" and cc.occurence = 'weekly' and cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay')) then 1
							else 0
						end) "fullPaymentPersonWeekly",
						sum(case
							when cc."fullPaymentDate" = cc."dateAdded" and cc.occurence = 'weekly' and cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay')) then cc."fullPayment"
							else 0
						end) "fullPaymentAmountWeekly",
						sum(case
							when cc."mispayment" is true then 1
							else 0
						end
						) mispay ,
						sum(case when cc."pastDue" > 0 then 1 else 0  end) "pastDueNo",
						sum(coalesce(cc."pastDue", 0)) "pastDueAmount",
						sum(
						case 
							when cc.status in ('completed') and cc.transferred IS NOT true then 1 else 0
						end
						) "pendingClients",
						sum(case when cc.transfer = true then 1 else 0 end) "transferClients",
						sum(case when cc.transferred = true then 1 else 0 end) "transferredClients",
				        coalesce(sum(coalesce(cc."paymentCollection", 0)) filter (where cc."occurence" = 'daily'), 0) "loanCollectionDaily",
						coalesce(sum(coalesce(cc."paymentCollection", 0)) filter (where cc."occurence" = 'weekly'), 0) "loanCollectionWeekly",
						case when sum(case when cc."groupStatus" = 'closed' then 0 else 1 end) > 0 then 'pending' else 'closed' end "groupStatus",
						case when sum(case when cc.draft is true then 1 else 0 end) > 0 then true else false end "isDraft",
						coalesce(sum ( cc."admissionCollection" ), 0) "admissionCollection",
				        coalesce(sum ( cc."lrfCollection" ), 0) "lrfCollection",
						coalesce(sum ( cc."cbhbCollection" ), 0) "cbhbCollection",
						coalesce(sum ( cc."otherPassbookCollection" ), 0) "otherPassbookCollection",
						coalesce(sum ( cc."otherPictureCollection" ), 0) "otherPictureCollection",
						coalesce(sum ( cc."csfCollection"), 0 ) "csfCollection",
						coalesce(sum ( cc."csfWithdrawal"), 0 ) "csfWithdrawal",
						coalesce(sum ( cc."csf" ) , 0) "csf",
						coalesce(sum ( cc."csfReturnAmt" ), 0) "csfReturnAmt",
						coalesce(sum (cc."otherPassbookCollection" + cc."otherPictureCollection" + cc."csfIn"), 0) "otherCollection",
						coalesce(sum (cc."otherPassbookCollection" + cc."otherPictureCollection"), 0) "otherIncome",
				        coalesce( sum (cc."csfIn"), 0) "csfIn",
						coalesce( sum (cc."addHospitalization"), 0) "addHospitalization",
						coalesce( sum (cc."mcbuInterest"), 0) "mcbuInterest",
						sum((case
					      when cc.occurence = 'weekly' and cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay')) then coalesce((cc."mcbuTarget")::numeric, 0)
					      else 0
					     end)) "mcbuTarget"
				from  "branches" b
				inner join lateral (
					select 
						case
							when _txn_type in ('FORWARDED') then (date_trunc('month', _selected_date::date) + interval '- 1 month')::date
						else date_trunc('month', _selected_date::date)::date
					end AS from_dt,
					case
						when _txn_type in ('FORWARDED') then (date_trunc('month', (date_trunc('month', _selected_date::date) + interval '- 1 month')) + interval '1 month - 1 day')::date
						else (date_trunc('month', _selected_date::date) + INTERVAL '1 month - 1 day')::date
					end as to_dt,
					'DAILY' AS txn_type
				) dt on true
				inner join "cashCollections" cc on cc."branchId" = b._id
				inner join "loans" l on l._id = cc."loanId"
				where b._id = _branch_id 
				and cc.status != 'reject'
				and case when _lo_id is not null then cc."loId" = _lo_id else cc."loId" is not null end
				and (
					case
						when _txn_type in ('FORWARDED', 'COMMULATIVE') then cc."dateAdded" <= dt.to_dt
						else cc."dateAdded" between dt.from_dt  and dt.to_dt
					end
				)
				
				
				group by 1, 2
			) t
			group by 2
	) o;
END;
$function$;

-- fn_get_cash_collection_with_filter(text,date,text,text,text,text,text,text)
CREATE OR REPLACE FUNCTION public.fn_get_cash_collection_with_filter(_filter text, _date_added date, _lo_id text, _group_id text, _branch_id text, _area_id text, _division_id text, _region_id text)
 RETURNS TABLE(_id character varying, "transactionType" character varying, "activeClients" bigint, mcbu numeric, "activeBorrowers" bigint, "totalLoanRelease" numeric, "totalLoanBalance" numeric, "currentReleasePerson_New" bigint, "currentReleasePerson_Rel" bigint, "currentReleaseAmount" numeric, "mcbuCollection" numeric, "targetLoanCollection" numeric, excess numeric, "actualLoanCollection" numeric, "mcbuWithdrawal" numeric, "mcbuReturnNo" bigint, "mcbuReturn" numeric, "fullPaymentPerson" bigint, "fullPaymentAmount" numeric, mispay bigint, "pastDueNo" bigint, "pastDueAmount" numeric, "pendingClients" bigint, "transferClients" bigint, "transferredClients" bigint, "loanCollectionDaily" numeric, "loanCollectionWeekly" numeric, "groupStatus" text, "isDraft" boolean, "admissionCollection" numeric, "lrfCollection" numeric, "cbhbCollection" numeric, "otherPassbookCollection" numeric, "otherPictureCollection" numeric, "csfCollection" numeric, "csfWithdrawal" numeric, csf numeric, "csfReturnAmt" numeric, "otherCollection" numeric, "otherIncome" numeric, "csfIn" numeric)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY select 
				case 
					when _filter = 'branch' then b._id
					when _filter = 'area' then a._id
					when _filter = 'division' then d._id
					when _filter = 'region' then r._id
					when _filter = 'lo' then u._id
					when _filter = 'group' then g._id
					when _filter = 'client' then cc._id
					else _filter::varchar
				end "_id",
				case 
					when _filter = 'lo' then u."transactionType"
					else 'all'
				end "transactionType",
				sum(
					case 
						when cc.status != 'pending' and cc.status != 'closed' then 1
						when cc.status = 'pending' and cc."loanCycle" > 1 then 1
						else 0
					end
				) "activeClients",
				sum(coalesce (cc.mcbu, 0)) as mcbu,
				sum(
					case 
						when cc.status != 'pending' and cc."loanBalance" > 0 then 1
						when cc.status != 'pending' and cc.status = 'tomorrow' and (cc."loanBalance" = 0 or cc."loanBalance" IS NULL) then 1
						else 0
					end
				) "activeBorrowers",
				sum(
    				case 
    					when cc.status != 'pending' and cc.status != 'tomorrow' then cc."amountRelease"
						else 0
    				end
    			) "totalLoanRelease",
				sum(
					case 
						when cc.status != 'pending' and cc.status != 'tomorrow' then cc."loanBalance"
					end
				) "totalLoanBalance",
				
				sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc."loanCycle" = 1 then 1 else 0 end) "currentReleasePerson_New",
				sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc."loanCycle" > 1 then 1 else 0 end) "currentReleasePerson_Rel",
				sum(case
					when cc.status = 'tomorrow' and cc.transfer IS NOT true then cc."currentReleaseAmount"
					else 0
				end) "currentReleaseAmount" ,
				sum(coalesce (cc."mcbuCol", 0)) as "mcbuCollection",
				coalesce(sum(case when cc.status = 'active' and cc.mispayment is not true then cc."activeLoan" else 0 end), 0) as "targetLoanCollection",
				sum(cc."excess") "excess",
				sum(cc."paymentCollection") "actualLoanCollection" ,
				sum(coalesce(cc."mcbuWithdrawal", 0)) "mcbuWithdrawal",
				sum(case
					when cc."mcbuReturnAmt" > 0 then 1
					else 0
				end
				) "mcbuReturnNo", 
				sum(coalesce(cc."mcbuReturnAmt", 0)) "mcbuReturn",
				sum(case
					when cc."fullPaymentDate" = _date_added then 1
					else 0
				end) "fullPaymentPerson",
				sum(case
					when cc."fullPaymentDate" = _date_added then cc."fullPayment"
					else 0
				end) "fullPaymentAmount",
				sum(case
					when cc."mispayment" is true then 1
					else 0
				end
				) mispay ,
				sum(case when cc."pastDue" > 0 then 1 else 0  end) "pastDueNo",
				sum(coalesce(cc."pastDue", 0)) "pastDueAmount",
				sum(
				case 
					when cc.status in ('completed') and cc.transferred IS NOT true then 1 else 0
				end
				) "pendingClients",
				sum(case when cc.transfer = true then 1 else 0 end) "transferClients",
				sum(case when cc.transferred = true then 1 else 0 end) "transferredClients",
                coalesce(sum(coalesce(cc."paymentCollection", 0)) filter (where cc."occurence" = 'daily'), 0) "loanCollectionDaily",
    			coalesce(sum(coalesce(cc."paymentCollection", 0)) filter (where cc."occurence" = 'weekly'), 0) "loanCollectionWeekly",
				case when sum(case when cc."groupStatus" = 'closed' then 1 else 0 end) > 0 then 'closed' else 'pending' end "groupStatus",
    			case when sum(case when cc.draft is true then 1 else 0 end) > 0 then true else false end "isDraft",
				coalesce(sum ( cc."admissionCollection" ), 0) "admissionCollection",
	            coalesce(sum ( cc."lrfCollection" ), 0) "lrfCollection",
	 			coalesce(sum ( cc."cbhbCollection" ), 0) "cbhbCollection",
	 			coalesce(sum ( cc."otherPassbookCollection" ), 0) "otherPassbookCollection",
	 			coalesce(sum ( cc."otherPictureCollection" ), 0) "otherPictureCollection",
	 			coalesce(sum ( cc."csfCollection"), 0 ) "csfCollection",
	 			coalesce(sum ( cc."csfWithdrawal"), 0 ) "csfWithdrawal",
	 			coalesce(sum ( cc."csf" ) , 0) "csf",
	 			coalesce(sum ( cc."csfReturnAmt" ), 0) "csfReturnAmt",
				coalesce(sum (
	               cc."otherPassbookCollection" + cc."otherPictureCollection" + cc."csfIn"
				), 0) "otherCollection",
				coalesce( sum (
                  cc."otherPassbookCollection" + cc."otherPictureCollection"
                ), 0) "otherIncome",
                coalesce( sum (cc."csfIn")) "csfIn"
			from "cashCollections" cc
			inner join "users" u on u."_id" = cc."loId"
			inner join "branches" b on b."_id" = cc."branchId"
			inner join "areas" a on a."_id" = b."areaId"
			inner join "divisions" d on d."_id" = b."divisionId"
			inner join "regions" r on r."_id" = b."regionId"
			inner join "groups" g on g."_id" = cc."groupId"
			inner join "client" cl on cl."_id" = cc."clientId"
			where cc.status != 'reject'
			and cc."dateAdded" = _date_added
			and (
				case when _lo_id is not null then cc."loId" = _lo_id else cc."loId" is not null end
					and
				case when _branch_id is not null then cc."branchId" = _branch_id else cc."branchId" is not null end 
					and
				case when _area_id is not null then b."areaId" = _area_id else b."areaId" is not null end 
					and
				case when _region_id is not null then b."regionId" = _region_id else b."regionId" is not null end 
					and
				case when _division_id is not null then b."divisionId" = _division_id else b."divisionId" is not null end 
					and
				case when _group_id is not null then cc."groupId" = _group_id else cc."groupId" is not null end
			)
			
			group by 1, 2;
END;
$function$;

-- fn_get_cash_collection_with_filter_v2(text,text,date,date,text,text,text,text,text,text)
CREATE OR REPLACE FUNCTION public.fn_get_cash_collection_with_filter_v2(_lo_group text, _filter text, _current_date date, _date_added date, _lo_id text, _group_id text, _branch_id text, _area_id text, _division_id text, _region_id text)
 RETURNS TABLE(_id character varying, "transactionType" character varying, "activeClients" bigint, mcbu numeric, "activeBorrowers" bigint, "totalLoanRelease" numeric, "totalLoanBalance" numeric, "currentReleasePerson_New" bigint, "currentReleasePerson_Rel" bigint, "currentReleaseAmount" numeric, "mcbuCollection" numeric, "targetLoanCollection" numeric, excess numeric, "actualLoanCollection" numeric, "mcbuWithdrawal" numeric, "mcbuReturnNo" bigint, "mcbuReturn" numeric, "fullPaymentPerson" bigint, "fullPaymentAmount" numeric, mispay bigint, "pastDueNo" bigint, "pastDueAmount" numeric, "pendingClients" bigint, "transferClients" bigint, "transferredClients" bigint, "loanCollectionDaily" numeric, "loanCollectionWeekly" numeric, "groupStatus" text, "isDraft" boolean, "admissionCollection" numeric, "lrfCollection" numeric, "cbhbCollection" numeric, "otherPassbookCollection" numeric, "otherPictureCollection" numeric, "csfCollection" numeric, "csfWithdrawal" numeric, csf numeric, "csfReturnAmt" numeric, "otherCollection" numeric, "otherIncome" numeric, "csfIn" numeric, "addHospitalization" numeric, "mcbuInterest" numeric, delinquent bigint, "excusedPerson" bigint, hospitalization bigint, death bigint, "branchApprovalDate" date, "branchApprovalStatus" text, "excusedActiveLoan" numeric, "excusedLoanBalance" numeric, "excusedNetRiskBalance" numeric, "pdActiveLoan" numeric, "pdLoanBalance" numeric, "pdNetRisk" numeric)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY select 
				case 
					when _filter = 'branch' then b._id
					when _filter = 'area' then a._id
					when _filter = 'division' then d._id
					when _filter = 'region' then r._id
					when _filter = 'lo' then u._id
					when _filter = 'group' then g._id
					when _filter = 'client' then cc."loanId"
					else _filter::varchar
				end "_id",
				case 
					when _filter = 'lo' then u."transactionType"
					else 'all'
				end "transactionType",
				sum(
					case 
						when cc.status != 'pending' and cc.status != 'closed' then 1
						when cc.status = 'pending' and cc."loanCycle" > 1 then 1
						else 0
					end
				) "activeClients",
				sum(coalesce (cc.mcbu, 0)) as mcbu,
				sum(
					case 
						when cc.status != 'pending' and cc."loanBalance" > 0 then 1
						when cc.status != 'pending' and cc.status = 'tomorrow' and (cc."loanBalance" = 0 or cc."loanBalance" IS NULL) then 1
						else 0
					end
				) "activeBorrowers",
				sum(
    				case 
    					when cc.status != 'pending' and cc.status != 'tomorrow' then cc."amountRelease"
						else 0
    				end
    			) "totalLoanRelease",
				sum(
					case 
						when cc.status != 'pending' and cc.status != 'tomorrow' then cc."loanBalance"
						else 0
					end
				) "totalLoanBalance",
				
				sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc."loanCycle" = 1 then 1 else 0 end) "currentReleasePerson_New",
				sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc."loanCycle" > 1 then 1 else 0 end) "currentReleasePerson_Rel",
				sum(case
					when cc.status = 'tomorrow' and cc.transfer IS NOT true then cc."currentReleaseAmount"
					else 0
				end) "currentReleaseAmount" ,
				sum(coalesce (cc."mcbuCol", 0)) as "mcbuCollection",
				sum(
			
					case
						when l.status != 'pending' and cc.status != 'pending' and cc.transfer is not true then 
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
					
				) as "targetLoanCollection",
				sum(cc."excess") "excess",
				sum(cc."paymentCollection") "actualLoanCollection" ,
				sum(coalesce(cc."mcbuWithdrawal", 0)) "mcbuWithdrawal",
				sum(case
					when cc.remarks->>'value' like 'offset%' then 1
					else 0
				end
				) "mcbuReturnNo", 
				sum(coalesce(cc."mcbuReturnAmt", 0)) "mcbuReturn",
				sum(case
					when cc."fullPaymentDate" = _date_added then 1
					else 0
				end) "fullPaymentPerson",
				sum(case
					when cc."fullPaymentDate" = _date_added then cc."fullPayment"
					else 0
				end) "fullPaymentAmount",
				sum(case
					when cc."mispayment" is true then 1
					else 0
				end
				) mispay ,
				sum(case when cc."pastDue" > 0 then 1 else 0  end) "pastDueNo",
				sum(coalesce(cc."pastDue", 0)) "pastDueAmount",
				sum(
				case 
					when cc.status in ('completed') and cc.transferred IS NOT true then 1 else 0
				end
				) "pendingClients",
				sum(case when cc.transfer = true then 1 else 0 end) "transferClients",
				sum(case when cc.transferred = true then 1 else 0 end) "transferredClients",
                coalesce(sum(coalesce(cc."paymentCollection", 0)) filter (where cc."occurence" = 'daily'), 0) "loanCollectionDaily",
    			coalesce(sum(coalesce(cc."paymentCollection", 0)) filter (where cc."occurence" = 'weekly'), 0) "loanCollectionWeekly",
				case when sum(case when cc."groupStatus" = 'closed' then 0 else 1 end) > 0 then 'pending' else 'closed' end "groupStatus",
    			case when sum(case when cc.draft is true then 1 else 0 end) > 0 then true else false end "isDraft",
				coalesce(sum ( cc."admissionCollection" ), 0) "admissionCollection",
	            coalesce(sum ( cc."lrfCollection" ), 0) "lrfCollection",
	 			coalesce(sum ( cc."cbhbCollection" ), 0) "cbhbCollection",
	 			coalesce(sum ( cc."otherPassbookCollection" ), 0) "otherPassbookCollection",
	 			coalesce(sum ( cc."otherPictureCollection" ), 0) "otherPictureCollection",
	 			coalesce(sum ( cc."csfCollection"), 0 ) "csfCollection",
	 			coalesce(sum ( cc."csfWithdrawal"), 0 ) "csfWithdrawal",
	 			coalesce(sum ( cc."csf" ) , 0) "csf",
	 			coalesce(sum ( cc."csfReturnAmt" ), 0) "csfReturnAmt",
				coalesce(sum (
	               cc."otherPassbookCollection" + cc."otherPictureCollection" + cc."csfIn"
				), 0) "otherCollection",
				coalesce( sum (
                  cc."otherPassbookCollection" + cc."otherPictureCollection"
                ), 0) "otherIncome",
                coalesce( sum (cc."csfIn"), 0) "csfIn",
				coalesce( sum (cc."addHospitalization"), 0) "addHospitalization",
				CASE 
			        WHEN EXTRACT(MONTH FROM _date_added) = 12 
			        THEN coalesce( sum (cc."mcbuInterest"), 0)
			        ELSE NULL
			    END AS "mcbuInterest",
				coalesce (sum (
                  case
					when cc.remarks->>'value' like 'delinquent%' then 1
					else 0
				  end
				)) as delinquent,
				coalesce (sum (
                  case
					when cc.remarks->>'value' in ('excused-calamity') then 1
					else 0
				  end
				)) as "excusedPerson",
				coalesce (sum (
                  case
					when cc.remarks->>'value' in ('excused-hospital') then 1
					else 0
				  end
				)) as "hospitalization",
				coalesce (sum (
                  case
					when cc.remarks->>'value' in ('excused-death') then 1
					else 0
				  end
				)) as "death",
				MAX(ba."dateAdded")::date "branchApprovalDate",
				MAX(ba."status")::text "branchApprovalStatus",
				coalesce (sum (
                  case
					when cc.remarks->>'value' in ('excused-calamity') then cc."activeLoan"
					else 0
				  end
				)) as "excusedActiveLoan",
				coalesce (sum (
                  case
					when cc.remarks->>'value' in ('excused-calamity') then cc."loanBalance"
					else 0
				  end
				)) as "excusedLoanBalance",
 				0::numeric as "excusedNetRiskBalance",
				
				sum(case when cc."pastDue" > 0 then cc."activeLoan" else 0  end) "pdActiveLoan",
                sum(case when cc."pastDue" > 0 then cc."loanBalance" else 0  end) "pdLoanBalance",
				0::numeric as "pdNetRisk"


			from "cashCollections" cc
			inner join "users" u on u."_id" = cc."loId"
			inner join "branches" b on b."_id" = cc."branchId"
			inner join "areas" a on a."_id" = b."areaId"
			inner join "divisions" d on d."_id" = b."divisionId"
			inner join "regions" r on r."_id" = b."regionId"
			inner join "groups" g on g."_id" = cc."groupId"
			inner join "client" cl on cl."_id" = cc."clientId"
			inner join "loans" l on l._id = cc."loanId"
			left join "branchApprovals" ba on ba."branchId" = b."_id" and ba."dateFor" = cc."dateAdded"
			where cc.status != 'reject'
			and cc."dateAdded" = _date_added
			and cc.transferred is not true
			and (
				case when _lo_id is not null then cc."loId" = _lo_id else cc."loId" is not null end
					and
				case when _branch_id is not null then cc."branchId" = _branch_id else cc."branchId" is not null end 
					and
				case when _area_id is not null then b."areaId" = _area_id else b."areaId" is not null end 
					and
				case when _region_id is not null then b."regionId" = _region_id else b."regionId" is not null end 
					and
				case when _division_id is not null then b."divisionId" = _division_id else b."divisionId" is not null end 
					and
				case when _group_id is not null then cc."groupId" = _group_id else cc."groupId" is not null end
			)
			and (
				case
					when _lo_group = 'all' then true
					when _lo_group = 'main' then (u."loNo" >= 1 and u."loNo" <= 10)
					when _lo_group = 'ext' then (u."loNo" > 10)
					else true
				end
			)
			
			group by 1, 2;
END;
$function$;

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

-- fn_get_cashbook_loan_releases(text,date)
CREATE OR REPLACE FUNCTION public.fn_get_cashbook_loan_releases(_branch_id text, _selected_date date)
 RETURNS TABLE(regular_loan_release_persons integer, regular_loan_release_principal numeric, other_loan_release_persons integer, other_loan_release_principal numeric)
 LANGUAGE sql
 STABLE
AS $function$

    WITH eligible_releases AS (
        SELECT
            COALESCE(
                NULLIF(LOWER(TRIM(cc.occurence)), ''),
                NULLIF(LOWER(TRIM(l.occurence)), '')
            ) AS loan_type,

            l."principalLoan" AS principal

        FROM public."cashCollections" cc

        INNER JOIN public.loans l
            ON l._id::text = cc."loanId"::text

        WHERE cc."branchId" = _branch_id

          AND cc."dateAdded"::date = _selected_date

          AND cc.status = 'tomorrow'

          AND cc.transfer IS NOT TRUE


          AND l."principalLoan" > 0
    )

    SELECT

        COUNT(*) FILTER (
            WHERE loan_type = 'daily'
        )::integer AS regular_loan_release_persons,

        COALESCE(
            SUM(principal) FILTER (
                WHERE loan_type = 'daily'
            ),
            0
        ) AS regular_loan_release_principal,

        COUNT(*) FILTER (
            WHERE loan_type = 'weekly'
        )::integer AS other_loan_release_persons,

        COALESCE(
            SUM(principal) FILTER (
                WHERE loan_type = 'weekly'
            ),
            0
        ) AS other_loan_release_principal

    FROM eligible_releases;

$function$;

-- fn_get_daily_collection_sheet(text,text,date)
CREATE OR REPLACE FUNCTION public.fn_get_daily_collection_sheet(_branch_id text, _lo_id text, _selected_date date)
 RETURNS TABLE(row_no integer, lo_id text, lo_name text, group_id text, group_name text, mcbu_target numeric, mcbu_actual numeric, regular_loan_target numeric, regular_loan_advance numeric, regular_loan_actual numeric, other_loan_target numeric, other_loan_advance numeric, other_loan_actual numeric, admission_no integer, admission_amount numeric, lrf_collection numeric, cbhb_no integer, cbhb_amount numeric, add_hospitalization numeric, other_income numeric, total_collection numeric, mcbu_withdrawal numeric, mcbu_return_no integer, mcbu_return_amount numeric, net_collection numeric, renewal_no integer, renewal_amount numeric, offset_no integer, offset_amount numeric, full_payment_clients integer, other_loan_weekly_fp numeric, active_clients integer, active_borrowers integer, total_loan_balance numeric, mcbu_balance numeric, csf_balance numeric, past_due_no integer, past_due_amount numeric, mispay_count integer, pending_clients integer, transfer_clients integer, current_release_new integer, current_release_rel integer, current_release_amount numeric, data jsonb)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY
    WITH lo_data AS (
        SELECT 
            u._id as lo_id,
            CONCAT(u."firstName", ' ', u."lastName") as lo_name,
            u."loNo",
            u."designatedBranchId" as branch_id
        FROM users u
        WHERE (_branch_id IS NULL OR u."designatedBranchId" = _branch_id)
        AND u.role->>'rep' = '4'
        AND CASE WHEN _lo_id IS NOT NULL THEN u._id = _lo_id ELSE TRUE END
        ORDER BY u."loNo"
    ),
    collection_data AS (
        SELECT 
            cc."loId",
            cc."groupId",
            g.name as group_name,
            -- MCBU
            SUM(CASE 
                WHEN cc.occurence = 'weekly' AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay')) 
                THEN COALESCE(cc."mcbuTarget"::numeric, 0) 
                ELSE 0 
            END) as mcbu_target,
            SUM(COALESCE(cc."mcbuCol", 0)) as mcbu_actual,
            -- Regular Loan (Daily/60 Days)
            SUM(CASE 
                WHEN cc.occurence = 'daily' AND l.status != 'pending' AND cc.status != 'pending' AND cc.transfer IS NOT TRUE
                THEN CASE 
                    WHEN cc."activeLoan" = 0 AND cc."fullPaymentDate" = cc."dateAdded" 
                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                    WHEN cc.remarks->>'value' IN ('delinquent', 'delinquent-mcbu', 'excused advance payment') 
                         OR cc.remarks->>'value' LIKE 'excused-%' THEN 0
                    WHEN cc.status != 'tomorrow' THEN cc."activeLoan"
                    WHEN cc.status = 'tomorrow' AND cc."activeLoan" > 0 
                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                    ELSE 0
                END
                ELSE 0
            END) as regular_loan_target,
            SUM(CASE WHEN cc.occurence = 'daily' THEN COALESCE(cc.excess, 0) ELSE 0 END) as regular_loan_advance,
            SUM(CASE WHEN cc.occurence = 'daily' THEN COALESCE(cc."paymentCollection", 0) ELSE 0 END) as regular_loan_actual,
            -- Other Loan (Weekly)
            SUM(CASE 
                WHEN cc.occurence = 'weekly' AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
                     AND l.status != 'pending' AND cc.status != 'pending' AND cc.transfer IS NOT TRUE
                THEN CASE 
                    WHEN cc."activeLoan" = 0 AND cc."fullPaymentDate" = cc."dateAdded" 
                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                    WHEN cc.remarks->>'value' IN ('delinquent', 'delinquent-mcbu', 'excused advance payment') 
                         OR cc.remarks->>'value' LIKE 'excused-%' THEN 0
                    WHEN cc.status != 'tomorrow' THEN cc."activeLoan"
                    WHEN cc.status = 'tomorrow' AND cc."activeLoan" > 0 
                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                    ELSE 0
                END
                ELSE 0
            END) as other_loan_target,
            SUM(CASE 
                WHEN cc.occurence = 'weekly' AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
                THEN COALESCE(cc.excess, 0) 
                ELSE 0 
            END) as other_loan_advance,
            SUM(CASE WHEN cc.occurence = 'weekly' THEN COALESCE(cc."paymentCollection", 0) ELSE 0 END) as other_loan_actual,
            -- Admission Fee (new clients * 100)
            SUM(CASE 
                WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE AND cc."loanCycle" = 1 
                THEN 1 ELSE 0 
            END)::integer as admission_no,
            SUM(COALESCE(cc."admissionCollection", 0)) as admission_collection,
            -- LRF
            SUM(COALESCE(cc."lrfCollection", 0)) as lrf_collection,
            -- CBHB Collection (new clients * 200)
            SUM(COALESCE(cc."cbhbCollection", 0)) as cbhb_collection,
            -- Additional Hospitalization
            SUM(COALESCE(cc."addHospitalization", 0)) as add_hospitalization,
            -- Other Income
            SUM(COALESCE(cc."otherPassbookCollection", 0) + COALESCE(cc."otherPictureCollection", 0)) as other_income,
            -- MCBU Withdrawal
            SUM(COALESCE(cc."mcbuWithdrawal", 0)) as mcbu_withdrawal,
            -- MCBU Return
            SUM(CASE WHEN cc.remarks->>'value' LIKE 'offset%' THEN 1 ELSE 0 END)::integer as mcbu_return_no,
            SUM(COALESCE(cc."mcbuReturnAmt", 0)) as mcbu_return_amount,
            -- Full Payment - Renewal (Regular)
            SUM(CASE 
                WHEN cc."fullPaymentDate" = cc."dateAdded" AND cc.occurence = 'daily' 
                THEN 1 ELSE 0 
            END)::integer as renewal_no,
            SUM(CASE 
                WHEN cc."fullPaymentDate" = cc."dateAdded" AND cc.occurence = 'daily' 
                THEN COALESCE(cc."fullPayment", 0) ELSE 0 
            END) as renewal_amount,
            -- Full Payment - Offset (Regular)
            SUM(CASE 
                WHEN cc.remarks->>'value' LIKE 'offset%' 
                THEN 1 ELSE 0 
            END)::integer as offset_no,
            SUM(COALESCE(cc."mcbuReturnAmt", 0)) as offset_amount,
            -- Full Payment - No. of Clients
            SUM(CASE WHEN cc."fullPaymentDate" = cc."dateAdded" THEN 1 ELSE 0 END)::integer as full_payment_clients,
            -- Other Loan Weekly Full Payment
            SUM(CASE 
                WHEN cc."fullPaymentDate" = cc."dateAdded" AND cc.occurence = 'weekly' 
                     AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
                THEN COALESCE(cc."fullPayment", 0) ELSE 0 
            END) as other_loan_weekly_fp,
            -- Summary fields
            SUM(CASE 
                WHEN cc.status != 'pending' AND cc.status != 'closed' THEN 1
                WHEN cc.status = 'pending' AND cc."loanCycle" > 1 THEN 1
                ELSE 0
            END)::integer as active_clients,
            SUM(CASE 
                WHEN cc.status != 'pending' AND cc."loanBalance" > 0 THEN 1
                WHEN cc.status != 'pending' AND cc.status = 'tomorrow' 
                     AND (cc."loanBalance" = 0 OR cc."loanBalance" IS NULL) THEN 1
                ELSE 0
            END)::integer as active_borrowers,
            SUM(CASE 
                WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE THEN cc."currentReleaseAmount"
                WHEN cc.status != 'pending' AND cc.status != 'tomorrow' THEN cc."loanBalance"
                ELSE 0
            END) as total_loan_balance,
            SUM(COALESCE(cc.mcbu, 0)) as mcbu_balance,
            SUM(COALESCE(cc.csf, 0)) as csf_balance,
            SUM(CASE WHEN cc."pastDue" > 0 THEN 1 ELSE 0 END)::integer as past_due_no,
            SUM(COALESCE(cc."pastDue", 0)) as past_due_amount,
            SUM(CASE WHEN cc."mispayment" IS TRUE THEN 1 ELSE 0 END)::integer as mispay_count,
            SUM(CASE WHEN cc.status IN ('completed') AND cc.transferred IS NOT TRUE THEN 1 ELSE 0 END)::integer as pending_clients,
            SUM(CASE WHEN cc.transfer = TRUE THEN 1 ELSE 0 END)::integer as transfer_clients,
            -- Current Release
            SUM(CASE 
                WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE AND cc."loanCycle" = 1 
                THEN 1 ELSE 0 
            END)::integer as current_release_new,
            SUM(CASE 
                WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE AND cc."loanCycle" > 1 
                THEN 1 ELSE 0 
            END)::integer as current_release_rel,
            SUM(CASE 
                WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE 
                THEN COALESCE(cc."currentReleaseAmount", 0) ELSE 0 
            END) as current_release_amount
        FROM "cashCollections" cc
        INNER JOIN loans l ON l._id = cc."loanId"
        LEFT JOIN groups g ON g._id = cc."groupId"
        WHERE (_branch_id IS NULL OR cc."branchId" = _branch_id)
        AND cc."dateAdded"::date = _selected_date
        AND cc.status != 'reject'
        AND CASE WHEN _lo_id IS NOT NULL THEN cc."loId" = _lo_id ELSE TRUE END
        GROUP BY cc."loId", cc."groupId", g.name
    )
    SELECT 
        ROW_NUMBER() OVER (ORDER BY ld.lo_name, cd.group_name)::integer as row_no,
        ld.lo_id::text,
        ld.lo_name::text,
        cd."groupId"::text as group_id,
        COALESCE(cd.group_name, '-')::text as group_name,
        -- MCBU Collection
        COALESCE(cd.mcbu_target, 0)::numeric as mcbu_target,
        COALESCE(cd.mcbu_actual, 0)::numeric as mcbu_actual,
        -- Regular Loan
        COALESCE(cd.regular_loan_target, 0)::numeric,
        COALESCE(cd.regular_loan_advance, 0)::numeric,
        COALESCE(cd.regular_loan_actual, 0)::numeric,
        -- Other Loan
        COALESCE(cd.other_loan_target, 0)::numeric,
        COALESCE(cd.other_loan_advance, 0)::numeric,
        COALESCE(cd.other_loan_actual, 0)::numeric,
        -- Admission
        COALESCE(cd.admission_no, 0)::integer,
        COALESCE(cd.admission_collection, 0)::numeric,
        -- LRF
        COALESCE(cd.lrf_collection, 0)::numeric,
        -- CBHB
        COALESCE(cd.admission_no, 0)::integer as cbhb_no,
        COALESCE(cd.cbhb_collection, 0)::numeric,
        -- Add Hospitalization
        COALESCE(cd.add_hospitalization, 0)::numeric,
        -- Other Income
        COALESCE(cd.other_income, 0)::numeric,
        -- Total Collection
        (COALESCE(cd.mcbu_actual, 0) + 
         COALESCE(cd.regular_loan_actual, 0) + 
         COALESCE(cd.other_loan_actual, 0) +
         COALESCE(cd.admission_collection, 0) + 
         COALESCE(cd.lrf_collection, 0) + 
         COALESCE(cd.cbhb_collection, 0) +
         COALESCE(cd.add_hospitalization, 0) + 
         COALESCE(cd.other_income, 0))::numeric as total_collection,
        -- Less Returns & Withdrawals
        COALESCE(cd.mcbu_withdrawal, 0)::numeric,
        COALESCE(cd.mcbu_return_no, 0)::integer,
        COALESCE(cd.mcbu_return_amount, 0)::numeric,
        -- Net Collection
        (COALESCE(cd.mcbu_actual, 0) + 
         COALESCE(cd.regular_loan_actual, 0) + 
         COALESCE(cd.other_loan_actual, 0) +
         COALESCE(cd.admission_collection, 0) + 
         COALESCE(cd.lrf_collection, 0) + 
         COALESCE(cd.cbhb_collection, 0) +
         COALESCE(cd.add_hospitalization, 0) + 
         COALESCE(cd.other_income, 0) -
         COALESCE(cd.mcbu_withdrawal, 0) - 
         COALESCE(cd.mcbu_return_amount, 0))::numeric as net_collection,
        -- Full Payment Info
        COALESCE(cd.renewal_no, 0)::integer,
        COALESCE(cd.renewal_amount, 0)::numeric,
        COALESCE(cd.offset_no, 0)::integer,
        COALESCE(cd.offset_amount, 0)::numeric,
        COALESCE(cd.full_payment_clients, 0)::integer,
        COALESCE(cd.other_loan_weekly_fp, 0)::numeric,
        -- Summary
        COALESCE(cd.active_clients, 0)::integer,
        COALESCE(cd.active_borrowers, 0)::integer,
        COALESCE(cd.total_loan_balance, 0)::numeric,
        COALESCE(cd.mcbu_balance, 0)::numeric,
        COALESCE(cd.csf_balance, 0)::numeric,
        COALESCE(cd.past_due_no, 0)::integer,
        COALESCE(cd.past_due_amount, 0)::numeric,
        COALESCE(cd.mispay_count, 0)::integer,
        COALESCE(cd.pending_clients, 0)::integer,
        COALESCE(cd.transfer_clients, 0)::integer,
        -- Current Release
        COALESCE(cd.current_release_new, 0)::integer,
        COALESCE(cd.current_release_rel, 0)::integer,
        COALESCE(cd.current_release_amount, 0)::numeric,
        -- JSONB data
        jsonb_build_object(
            'loId', ld.lo_id,
            'loName', ld.lo_name,
            'groupId', cd."groupId",
            'groupName', cd.group_name,
            'mcbuTarget', COALESCE(cd.mcbu_target, 0),
            'mcbuActual', COALESCE(cd.mcbu_actual, 0),
            'regularLoanTarget', COALESCE(cd.regular_loan_target, 0),
            'regularLoanAdvance', COALESCE(cd.regular_loan_advance, 0),
            'regularLoanActual', COALESCE(cd.regular_loan_actual, 0),
            'otherLoanTarget', COALESCE(cd.other_loan_target, 0),
            'otherLoanAdvance', COALESCE(cd.other_loan_advance, 0),
            'otherLoanActual', COALESCE(cd.other_loan_actual, 0),
            'admissionNo', COALESCE(cd.admission_no, 0),
            'admissionAmount', COALESCE(cd.admission_collection, 0),
            'lrfCollection', COALESCE(cd.lrf_collection, 0),
            'cbhbNo', COALESCE(cd.admission_no, 0),
            'cbhbAmount', COALESCE(cd.cbhb_collection, 0),
            'addHospitalization', COALESCE(cd.add_hospitalization, 0),
            'otherIncome', COALESCE(cd.other_income, 0),
            'mcbuWithdrawal', COALESCE(cd.mcbu_withdrawal, 0),
            'mcbuReturnNo', COALESCE(cd.mcbu_return_no, 0),
            'mcbuReturnAmount', COALESCE(cd.mcbu_return_amount, 0),
            'renewalNo', COALESCE(cd.renewal_no, 0),
            'renewalAmount', COALESCE(cd.renewal_amount, 0),
            'offsetNo', COALESCE(cd.offset_no, 0),
            'offsetAmount', COALESCE(cd.offset_amount, 0),
            'fullPaymentClients', COALESCE(cd.full_payment_clients, 0),
            'activeClients', COALESCE(cd.active_clients, 0),
            'activeBorrowers', COALESCE(cd.active_borrowers, 0),
            'totalLoanBalance', COALESCE(cd.total_loan_balance, 0),
            'mcbuBalance', COALESCE(cd.mcbu_balance, 0),
            'pastDueNo', COALESCE(cd.past_due_no, 0),
            'pastDueAmount', COALESCE(cd.past_due_amount, 0),
            'mispayCount', COALESCE(cd.mispay_count, 0),
            'pendingClients', COALESCE(cd.pending_clients, 0),
            'transferClients', COALESCE(cd.transfer_clients, 0)
        ) as data
    FROM lo_data ld
    LEFT JOIN collection_data cd ON cd."loId" = ld.lo_id
    WHERE cd."loId" IS NOT NULL
    ORDER BY ld."loNo", cd.group_name;
END;
$function$;

-- fn_get_daily_collection_sheet_v2(text,text,date)
CREATE OR REPLACE FUNCTION public.fn_get_daily_collection_sheet_v2(_branch_id text, _lo_id text, _selected_date date)
 RETURNS TABLE(row_no integer, lo_id text, lo_name text, group_id text, group_name text, mcbu_target numeric, mcbu_actual numeric, csf_collection numeric, regular_loan_target numeric, regular_loan_advance numeric, regular_loan_actual numeric, other_loan_target numeric, other_loan_advance numeric, other_loan_actual numeric, admission_no integer, admission_amount numeric, lrf_collection numeric, cbhb_no integer, cbhb_amount numeric, add_hospitalization numeric, other_income numeric, total_collection numeric, mcbu_withdrawal numeric, mcbu_return_no integer, mcbu_return_amount numeric, csf_withdrawal numeric, csf_return_no integer, csf_return_amount numeric, net_collection numeric, renewal_no integer, renewal_amount numeric, offset_no integer, offset_amount numeric, full_payment_clients integer, other_loan_weekly_fp numeric, active_clients integer, active_borrowers integer, total_loan_balance numeric, mcbu_balance numeric, csf_balance numeric, past_due_no integer, past_due_amount numeric, mispay_count integer, pending_clients integer, transfer_clients integer, current_release_new integer, current_release_rel integer, current_release_amount numeric, morning_remittance numeric, afternoon_remittance numeric, denom_net_collection numeric, data jsonb)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY
    WITH lo_data AS (
        SELECT
            u._id as lo_id,
            CONCAT(u."firstName", ' ', u."lastName") as lo_name,
            u."loNo",
            u."designatedBranchId" as branch_id
        FROM users u
        WHERE (_branch_id IS NULL OR u."designatedBranchId" = _branch_id)
        AND u.role->>'rep' = '4'
        AND CASE WHEN _lo_id IS NOT NULL THEN u._id = _lo_id ELSE TRUE END
        ORDER BY u."loNo"
    ),
    collection_data AS (
        SELECT
            cc."loId",
            cc."groupId",
            g.name as group_name,
            g.occurence as group_occurence,
            g."day" as group_day,
            -- MCBU
            SUM(CASE
                WHEN cc.occurence = 'weekly' AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
                THEN COALESCE(cc."mcbuTarget"::numeric, 0)
                ELSE 0
            END) as mcbu_target,
            SUM(COALESCE(cc."mcbuCol", 0)) as mcbu_actual,
            -- CSF Collection
            SUM(COALESCE(cc."csfCollection", 0)) AS csf_collection,

            -- CSF IN (separate additional CSF deposits)
            SUM(COALESCE(cc."csfIn", 0)) AS csf_in,
            -- Regular Loan (Daily/60 Days)
            SUM(CASE
                WHEN cc.occurence = 'daily' AND l.status != 'pending' AND cc.status != 'pending' AND cc.transfer IS NOT TRUE
                THEN CASE
                    WHEN cc."activeLoan" = 0 AND cc."fullPaymentDate" = cc."dateAdded"
                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                    WHEN cc.remarks->>'value' IN ('delinquent', 'delinquent-mcbu', 'excused advance payment')
                         OR cc.remarks->>'value' LIKE 'excused-%' THEN 0
                    WHEN cc.status != 'tomorrow' THEN cc."activeLoan"
                    WHEN cc.status = 'tomorrow' AND cc."activeLoan" > 0
                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                    ELSE 0
                END
                ELSE 0
            END) as regular_loan_target,
            SUM(CASE WHEN cc.occurence = 'daily' THEN COALESCE(cc.excess, 0) ELSE 0 END) as regular_loan_advance,
            SUM(CASE WHEN cc.occurence = 'daily' THEN COALESCE(cc."paymentCollection", 0) ELSE 0 END) as regular_loan_actual,
            -- Other Loan (Weekly)
            SUM(CASE
                WHEN cc.occurence = 'weekly'
				     AND l."loanTerms" = 24
				     AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
                     AND l.status != 'pending' AND cc.status != 'pending' AND cc.transfer IS NOT TRUE
                THEN CASE
                    WHEN cc."activeLoan" = 0 AND cc."fullPaymentDate" = cc."dateAdded"
                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                    WHEN cc.remarks->>'value' IN ('delinquent', 'delinquent-mcbu', 'excused advance payment')
                         OR cc.remarks->>'value' LIKE 'excused-%' THEN 0
                    WHEN cc.status != 'tomorrow' THEN cc."activeLoan"
                    WHEN cc.status = 'tomorrow' AND cc."activeLoan" > 0
                    THEN COALESCE(cc.history->>'activeLoan', '0')::numeric
                    ELSE 0
                END
                ELSE 0
            END) as other_loan_target,
            SUM(CASE
                WHEN cc.occurence = 'weekly'
			     AND l."loanTerms" = 24
			     AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
                THEN COALESCE(cc.excess, 0)
                ELSE 0
            END) as other_loan_advance,
            SUM(
			    CASE
			        WHEN cc.occurence = 'weekly'
			             AND l."loanTerms" = 24
			        THEN COALESCE(cc."paymentCollection", 0)
			        ELSE 0
			    END
			) AS other_loan_actual,
			-- =====================================================
			-- WEEKLY (12 WEEKS)
			-- =====================================================

			-- Target
			SUM(
			    CASE
			        WHEN cc.occurence = 'weekly'
			             AND l."loanTerms" = 12
			             AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
			             AND l.status != 'pending'
			             AND cc.status != 'pending'
			             AND cc.transfer IS NOT TRUE
			        THEN
			            CASE
			                WHEN cc."activeLoan" = 0
			                     AND cc."fullPaymentDate" = cc."dateAdded"
			                THEN COALESCE(cc.history->>'activeLoan', '0')::numeric

			                WHEN cc.remarks->>'value' IN (
			                    'delinquent',
			                    'delinquent-mcbu',
			                    'excused advance payment'
			                )
			                OR cc.remarks->>'value' LIKE 'excused-%'
			                THEN 0

			                WHEN cc.status != 'tomorrow'
			                THEN COALESCE(cc."activeLoan", 0)

			                WHEN cc.status = 'tomorrow'
			                     AND cc."activeLoan" > 0
			                THEN COALESCE(cc.history->>'activeLoan', '0')::numeric

			                ELSE 0
			            END
			        ELSE 0
			    END
			) AS weekly12_target,

			-- Advance
			SUM(
			    CASE
			        WHEN cc.occurence = 'weekly'
			             AND l."loanTerms" = 12
			             AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
			        THEN COALESCE(cc.excess, 0)
			        ELSE 0
			    END
			) AS weekly12_advance,

			-- Actual
			SUM(
			    CASE
			        WHEN cc.occurence = 'weekly'
			             AND l."loanTerms" = 12
			        THEN COALESCE(cc."paymentCollection", 0)
			        ELSE 0
			    END
			) AS weekly12_actual,
            -- Admission Fee
            SUM(CASE
                WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE AND cc."loanCycle" = 1
                THEN 1 ELSE 0
            END)::integer as admission_no,
            SUM(COALESCE(cc."admissionCollection", 0)) as admission_collection,
            -- LRF
            SUM(COALESCE(cc."lrfCollection", 0)) as lrf_collection,
            -- CBHB Collection
            SUM(COALESCE(cc."cbhbCollection", 0)) as cbhb_collection,
            -- Additional Hospitalization
            SUM(COALESCE(cc."addHospitalization", 0)) as add_hospitalization,
            -- Other Income
            SUM(COALESCE(cc."otherPassbookCollection", 0) + COALESCE(cc."otherPictureCollection", 0)) as other_income,
            -- MCBU Withdrawal
            SUM(COALESCE(cc."mcbuWithdrawal", 0)) as mcbu_withdrawal,
            -- MCBU Return
            SUM(CASE WHEN cc.remarks->>'value' LIKE 'offset%' THEN 1 ELSE 0 END)::integer as mcbu_return_no,
            -- mcbuReturnAmt already includes CSF: actual MCBU return = mcbuReturnAmt - csfReturnAmt (rule from 021 / PR #546).
            SUM(
                COALESCE(cc."mcbuReturnAmt", 0)
                - COALESCE(cc."csfReturnAmt", 0)
            ) as mcbu_return_amount,
            -- MCBU Interest (informational only - credited to client MCBU balance, not cash)
            SUM(COALESCE(cc."mcbuInterest", 0)) as mcbu_interest,
            -- CSF Withdrawal
            SUM(COALESCE(cc."csfWithdrawal", 0)) as csf_withdrawal,
            -- CSF Return
            SUM(CASE WHEN cc."csfReturnAmt" > 0 THEN 1 ELSE 0 END)::integer as csf_return_no,
            SUM(COALESCE(cc."csfReturnAmt", 0)) as csf_return_amount,
            -- Full Payment - Renewal (daily + weekly)
            SUM(CASE
                WHEN cc."fullPaymentDate" = cc."dateAdded"
                THEN 1 ELSE 0
            END)::integer as renewal_no,
            SUM(CASE
                WHEN cc."fullPaymentDate" = cc."dateAdded"
                THEN COALESCE(cc."fullPayment", 0) ELSE 0
            END) as renewal_amount,
            -- Full Payment - Offset (Regular)
            SUM(CASE
                WHEN cc.remarks->>'value' LIKE 'offset%'
                THEN 1 ELSE 0
            END)::integer as offset_no,
            SUM(COALESCE(cc."mcbuReturnAmt", 0)) as offset_amount,
            -- Full Payment - No. of Clients
            SUM(CASE WHEN cc."fullPaymentDate" = cc."dateAdded" THEN 1 ELSE 0 END)::integer as full_payment_clients,
            -- Other Loan Weekly Full Payment
            SUM(CASE
                WHEN cc."fullPaymentDate" = cc."dateAdded" AND cc.occurence = 'weekly'
                     AND cc."groupDay" = LOWER(TO_CHAR(cc."dateAdded", 'FMDay'))
                THEN COALESCE(cc."fullPayment", 0) ELSE 0
            END) as other_loan_weekly_fp,
            -- Summary fields
            SUM(CASE
                WHEN cc.status != 'pending' AND cc.status != 'closed' THEN 1
                WHEN cc.status = 'pending' AND cc."loanCycle" > 1 THEN 1
                ELSE 0
            END)::integer as active_clients,
            SUM(CASE
                WHEN cc.status != 'pending' AND cc."loanBalance" > 0 THEN 1
                WHEN cc.status != 'pending' AND cc.status = 'tomorrow'
                     AND (cc."loanBalance" = 0 OR cc."loanBalance" IS NULL) THEN 1
                ELSE 0
            END)::integer as active_borrowers,
            SUM(CASE
                WHEN cc.status = 'tomorrow' AND cc.transfer IS NOT TRUE THEN cc."currentReleaseAmount"
                WHEN cc.status != 'pending' AND cc.status != 'tomorrow' THEN cc."loanBalance"
                ELSE 0
            END) as total_loan_balance,
            SUM(COALESCE(cc.mcbu, 0)) as mcbu_balance,
            SUM(COALESCE(cc.csf, 0)) as csf_balance,
            SUM(CASE WHEN cc."pastDue" > 0 THEN 1 ELSE 0 END)::integer as past_due_no,
            SUM(COALESCE(cc."pastDue", 0)) as past_due_amount,
            SUM(CASE WHEN cc."mispayment" IS TRUE THEN 1 ELSE 0 END)::integer as mispay_count,
            SUM(CASE WHEN cc.status IN ('completed') AND cc.transferred IS NOT TRUE THEN 1 ELSE 0 END)::integer as pending_clients,
            SUM(CASE WHEN cc.transfer = TRUE THEN 1 ELSE 0 END)::integer as transfer_clients,

			-- Current Release (Existing: New / Repeat)
            SUM(CASE
                WHEN cc.status = 'tomorrow'
                     AND cc.transfer IS NOT TRUE
                     AND cc."loanCycle" = 1
                THEN 1 ELSE 0
            END)::integer AS current_release_new,

            SUM(CASE
                WHEN cc.status = 'tomorrow'
                     AND cc.transfer IS NOT TRUE
                     AND cc."loanCycle" > 1
                THEN 1 ELSE 0
            END)::integer AS current_release_rel,

            SUM(CASE
                WHEN cc.status = 'tomorrow'
                     AND cc.transfer IS NOT TRUE
                THEN COALESCE(cc."currentReleaseAmount", 0)
                ELSE 0
            END) AS current_release_amount,

            -- =====================================================
            -- RELEASE WITHOUT SERVICE CHARGE
            -- Includes 60 Days, 24 Weeks, and 12 Weeks
            -- =====================================================

            -- Number of loan releases without SC
            COUNT(
                CASE
                    WHEN cc.status = 'tomorrow'
                         AND cc.transfer IS NOT TRUE
                         AND cc.transferred IS NOT TRUE
                         AND l."principalLoan" > 0
                         AND l."loanTerms" IN (12, 24, 60)
                    THEN 1
                    ELSE NULL
                END
            )::integer AS release_without_sc_no,

            -- Total principal amount without SC
            COALESCE(
                SUM(
                    CASE
                        WHEN cc.status = 'tomorrow'
                             AND cc.transfer IS NOT TRUE
                             AND cc.transferred IS NOT TRUE
                             AND l."principalLoan" > 0
                             AND l."loanTerms" IN (12, 24, 60)
                        THEN l."principalLoan"
                        ELSE 0
                    END
                ),
                0
            ) AS release_without_sc
        FROM "cashCollections" cc
        INNER JOIN loans l ON l._id = cc."loanId"
        LEFT JOIN groups g ON g._id = cc."groupId"
        WHERE (_branch_id IS NULL OR cc."branchId" = _branch_id)
        AND cc."dateAdded"::date = _selected_date
        AND cc.status != 'reject'
        AND CASE WHEN _lo_id IS NOT NULL THEN cc."loId" = _lo_id ELSE TRUE END
        GROUP BY cc."loId", cc."groupId", g.name, g.occurence, g."day"
    ),
    denom_data AS (
        SELECT
            d.lo_id,
            SUM(COALESCE(d.morning_remittance, 0)) as morning_remittance,
            SUM(COALESCE(d.afternoon_remittance, 0)) as afternoon_remittance,
            SUM(COALESCE(d.total_net_collection, 0)) as denom_net_collection
        FROM denomination d
        WHERE (_branch_id IS NULL OR d.branch_id = _branch_id)
        AND d.date_added = _selected_date
        AND CASE WHEN _lo_id IS NOT NULL THEN d.lo_id = _lo_id ELSE TRUE END
        GROUP BY d.lo_id
    )
    SELECT
        ROW_NUMBER() OVER (ORDER BY ld."loNo",
                 CASE WHEN cd.group_occurence = 'weekly' THEN 0 ELSE 1 END,
                 CASE LOWER(COALESCE(cd.group_day, ''))
                     WHEN 'monday' THEN 1 WHEN 'tuesday' THEN 2 WHEN 'wednesday' THEN 3
                     WHEN 'thursday' THEN 4 WHEN 'friday' THEN 5 WHEN 'saturday' THEN 6
                     WHEN 'sunday' THEN 7 ELSE 99
                 END,
                 cd.group_name)::integer as row_no,
        ld.lo_id::text,
        ld.lo_name::text,
        cd."groupId"::text as group_id,
        COALESCE(cd.group_name, '-')::text as group_name,
        -- MCBU
        COALESCE(cd.mcbu_target, 0)::numeric,
        COALESCE(cd.mcbu_actual, 0)::numeric,
        -- CSF Collection
        COALESCE(cd.csf_collection, 0)::numeric,
        -- Regular Loan
        COALESCE(cd.regular_loan_target, 0)::numeric,
        COALESCE(cd.regular_loan_advance, 0)::numeric,
        COALESCE(cd.regular_loan_actual, 0)::numeric,
        -- Other Loan
        COALESCE(cd.other_loan_target, 0)::numeric,
        COALESCE(cd.other_loan_advance, 0)::numeric,
        COALESCE(cd.other_loan_actual, 0)::numeric,
        -- Admission
        COALESCE(cd.admission_no, 0)::integer,
        COALESCE(cd.admission_collection, 0)::numeric,
        -- LRF
        COALESCE(cd.lrf_collection, 0)::numeric,
        -- CBHB
        COALESCE(cd.admission_no, 0)::integer as cbhb_no,
        COALESCE(cd.cbhb_collection, 0)::numeric,
        -- Add Hospitalization
        COALESCE(cd.add_hospitalization, 0)::numeric,
        -- Other Income
        COALESCE(cd.other_income, 0)::numeric,
        -- Total Collection (includes CSF Collection and CSF IN)
        (COALESCE(cd.mcbu_actual, 0) +
         COALESCE(cd.csf_collection, 0) +
         COALESCE(cd.csf_in, 0) +
         COALESCE(cd.regular_loan_actual, 0) +
         COALESCE(cd.other_loan_actual, 0) +
         COALESCE(cd.weekly12_actual, 0) +
         COALESCE(cd.admission_collection, 0) +
         COALESCE(cd.lrf_collection, 0) +
         COALESCE(cd.cbhb_collection, 0) +
         COALESCE(cd.add_hospitalization, 0) +
         COALESCE(cd.other_income, 0))::numeric as total_collection,
        -- MCBU Less Returns
        COALESCE(cd.mcbu_withdrawal, 0)::numeric,
        COALESCE(cd.mcbu_return_no, 0)::integer,
        COALESCE(cd.mcbu_return_amount, 0)::numeric,
        -- CSF Less Returns
        COALESCE(cd.csf_withdrawal, 0)::numeric,
        COALESCE(cd.csf_return_no, 0)::integer,
        COALESCE(cd.csf_return_amount, 0)::numeric,
        -- Net Collection
        (COALESCE(cd.mcbu_actual, 0) +
         COALESCE(cd.csf_collection, 0) +
         COALESCE(cd.csf_in, 0) +
         COALESCE(cd.regular_loan_actual, 0) +
         COALESCE(cd.other_loan_actual, 0) +
         COALESCE(cd.weekly12_actual, 0) +
         COALESCE(cd.admission_collection, 0) +
         COALESCE(cd.lrf_collection, 0) +
         COALESCE(cd.cbhb_collection, 0) +
         COALESCE(cd.add_hospitalization, 0) +
         COALESCE(cd.other_income, 0) -
         COALESCE(cd.mcbu_withdrawal, 0) -
         COALESCE(cd.mcbu_return_amount, 0) -
         COALESCE(cd.csf_withdrawal, 0) -
         COALESCE(cd.csf_return_amount, 0))::numeric as net_collection,
        -- Full Payment Info
        COALESCE(cd.renewal_no, 0)::integer,
        COALESCE(cd.renewal_amount, 0)::numeric,
        COALESCE(cd.offset_no, 0)::integer,
        COALESCE(cd.offset_amount, 0)::numeric,
        COALESCE(cd.full_payment_clients, 0)::integer,
        COALESCE(cd.other_loan_weekly_fp, 0)::numeric,
        -- Summary
        COALESCE(cd.active_clients, 0)::integer,
        COALESCE(cd.active_borrowers, 0)::integer,
        COALESCE(cd.total_loan_balance, 0)::numeric,
        COALESCE(cd.mcbu_balance, 0)::numeric,
        COALESCE(cd.csf_balance, 0)::numeric,
        COALESCE(cd.past_due_no, 0)::integer,
        COALESCE(cd.past_due_amount, 0)::numeric,
        COALESCE(cd.mispay_count, 0)::integer,
        COALESCE(cd.pending_clients, 0)::integer,
        COALESCE(cd.transfer_clients, 0)::integer,
        -- Current Release
        COALESCE(cd.current_release_new, 0)::integer,
        COALESCE(cd.current_release_rel, 0)::integer,
        COALESCE(cd.current_release_amount, 0)::numeric,
        -- Denomination per LO
        COALESCE(dd.morning_remittance, 0)::numeric,
        COALESCE(dd.afternoon_remittance, 0)::numeric,
        COALESCE(dd.denom_net_collection, 0)::numeric,
        -- JSONB data
        jsonb_build_object(
            'loId', ld.lo_id,
            'loName', ld.lo_name,
            'groupId', cd."groupId",
            'groupName', cd.group_name,

            -- Release Without Service Charge
            'releaseWithoutSCNo', COALESCE(cd.release_without_sc_no, 0),
            'releaseWithoutSC', COALESCE(cd.release_without_sc, 0),
            'mcbuTarget', COALESCE(cd.mcbu_target, 0),
            'mcbuActual', COALESCE(cd.mcbu_actual, 0),

            'csfCollection', COALESCE(cd.csf_collection, 0),

            'csfIn', COALESCE(cd.csf_in, 0),
            'regularLoanTarget', COALESCE(cd.regular_loan_target, 0),
            'regularLoanAdvance', COALESCE(cd.regular_loan_advance, 0),
            'regularLoanActual', COALESCE(cd.regular_loan_actual, 0),
            'otherLoanTarget', COALESCE(cd.other_loan_target, 0),
            'otherLoanAdvance', COALESCE(cd.other_loan_advance, 0),
            'otherLoanActual', COALESCE(cd.other_loan_actual, 0),
			-- Weekly (12 Weeks)
			'weekly12Target', COALESCE(cd.weekly12_target, 0),
			'weekly12Advance', COALESCE(cd.weekly12_advance, 0),
			'weekly12Actual', COALESCE(cd.weekly12_actual, 0),
            'admissionNo', COALESCE(cd.admission_no, 0),
            'admissionAmount', COALESCE(cd.admission_collection, 0),
            'lrfCollection', COALESCE(cd.lrf_collection, 0),
            'cbhbNo', COALESCE(cd.admission_no, 0),
            'cbhbAmount', COALESCE(cd.cbhb_collection, 0),
            'addHospitalization', COALESCE(cd.add_hospitalization, 0),
            'otherIncome', COALESCE(cd.other_income, 0),
            'mcbuWithdrawal', COALESCE(cd.mcbu_withdrawal, 0),
            'mcbuReturnNo', COALESCE(cd.mcbu_return_no, 0),
            'mcbuReturnAmount', COALESCE(cd.mcbu_return_amount, 0),
            'mcbuInterest', COALESCE(cd.mcbu_interest, 0),
            'csfWithdrawal', COALESCE(cd.csf_withdrawal, 0),
            'csfReturnNo', COALESCE(cd.csf_return_no, 0),
            'csfReturnAmount', COALESCE(cd.csf_return_amount, 0),
            'renewalNo', COALESCE(cd.renewal_no, 0),
            'renewalAmount', COALESCE(cd.renewal_amount, 0),
            'offsetNo', COALESCE(cd.offset_no, 0),
            'offsetAmount', COALESCE(cd.offset_amount, 0),
            'fullPaymentClients', COALESCE(cd.full_payment_clients, 0),
            'activeClients', COALESCE(cd.active_clients, 0),
            'activeBorrowers', COALESCE(cd.active_borrowers, 0)
        ) || jsonb_build_object(
            'totalLoanBalance', COALESCE(cd.total_loan_balance, 0),
            'mcbuBalance', COALESCE(cd.mcbu_balance, 0),
            'csfBalance', COALESCE(cd.csf_balance, 0),
            'pastDueNo', COALESCE(cd.past_due_no, 0),
            'pastDueAmount', COALESCE(cd.past_due_amount, 0),
            'mispayCount', COALESCE(cd.mispay_count, 0),
            'pendingClients', COALESCE(cd.pending_clients, 0),
            'transferClients', COALESCE(cd.transfer_clients, 0),
            'morningRemittance', COALESCE(dd.morning_remittance, 0),
            'afternoonRemittance', COALESCE(dd.afternoon_remittance, 0),
            'denomNetCollection', COALESCE(dd.denom_net_collection, 0)
        ) || jsonb_build_object(
            'groupDay', cd.group_day,
            'occurence', cd.group_occurence
        ) as data
    FROM lo_data ld
    LEFT JOIN collection_data cd ON cd."loId" = ld.lo_id
    LEFT JOIN denom_data dd ON dd.lo_id = ld.lo_id
    WHERE cd."loId" IS NOT NULL
    ORDER BY ld."loNo",
                 CASE WHEN cd.group_occurence = 'weekly' THEN 0 ELSE 1 END,
                 CASE LOWER(COALESCE(cd.group_day, ''))
                     WHEN 'monday' THEN 1 WHEN 'tuesday' THEN 2 WHEN 'wednesday' THEN 3
                     WHEN 'thursday' THEN 4 WHEN 'friday' THEN 5 WHEN 'saturday' THEN 6
                     WHEN 'sunday' THEN 7 ELSE 99
                 END,
                 cd.group_name;
END;
$function$;

-- fn_get_dcs_daily_cash_movement(text,date)
CREATE OR REPLACE FUNCTION public.fn_get_dcs_daily_cash_movement(_branch_id text, _selected_date date)
 RETURNS TABLE(receipts numeric, payments numeric)
 LANGUAGE sql
 STABLE
AS $function$

    WITH summary_data AS (
        SELECT *
        FROM public.fn_get_dcs_summary(
            _branch_id,
            NULL::text,
            _selected_date
        )
    ),

    dcs_totals AS (
        SELECT
            COALESCE(SUM(d.mcbu_actual), 0) AS mcbu_actual,

            COALESCE(SUM(d.csf_collection), 0) AS csf_collection,

            COALESCE(SUM(d.regular_loan_actual), 0)
                AS regular_loan_actual,

            COALESCE(SUM(d.other_loan_actual), 0)
                AS other_loan_actual,

            COALESCE(
                SUM(
                    COALESCE(
                        (d.data->>'weekly12Actual')::numeric,
                        0
                    )
                ),
                0
            ) AS weekly12_actual,

            COALESCE(SUM(d.mcbu_return_amount), 0)
                AS mcbu_return_amount,

            COALESCE(SUM(d.csf_return_amount), 0)
                AS csf_return_amount,

            COALESCE(
                SUM(
                    COALESCE(
                        (d.data->>'mcbuWithdrawal')::numeric,
                        (d.data->>'mcbu_withdrawal')::numeric,
                        0
                    )
                ),
                0
            ) AS mcbu_withdrawal,

            COALESCE(
                SUM(
                    COALESCE(
                        (to_jsonb(d)->>'csf_withdrawal')::numeric,
                        (d.data->>'csfWithdrawal')::numeric,
                        (d.data->>'csf_withdrawal')::numeric,
                        0
                    )
                ),
                0
            ) AS csf_withdrawal,

            COALESCE(
                SUM(
                    COALESCE(
                        (d.data->>'admissionNo')::numeric,
                        (d.data->>'admission_no')::numeric,
                        0
                    )
                ),
                0
            ) AS admission_count

        FROM public.fn_get_daily_collection_sheet_v2(
            _branch_id,
            NULL::text,
            _selected_date
        ) d
    ),

    other_receipts AS (
        SELECT
            ROUND(
                COALESCE(SUM(t.amount), 0),
                2
            ) AS total
        FROM public.dcs_other_receipts_transactions t
        WHERE t.branch_id = _branch_id
        AND t.transaction_date = _selected_date
        AND t.amount > 0
        AND t.transaction_type IN (
            'bad_debt_collection',
            'staff_loan_collection',
            'staff_loan_interest',
            'staff_cbu_collection',
            'staff_cashbond_collection',
            'staff_sbf_utility_collection',
            'mpl_contribution',
            'sss_contribution',
            'ap_payroll',
            'overstated_management_expenses',
            'salary_advance',
            'motorcycle_loan',
            'cash_advance',
            'special_advance',
            'employers_contribution_sss_ph_hdmf',
            'witheld_tax',
            'office_rental_deposit',
            'pag_ibig_loan_collection',
            'sss_loan_collection'
        )
    ),

        -- Other Payments are already included in the DCS Summary.
        -- Only retain Salary Advance code 012 separately.
        -- This prevents duplicate voucher amounts.

        other_payment_vouchers AS (
            SELECT
                ROUND(
                    COALESCE(SUM(dti.amount), 0),
                    2
                ) AS total

            FROM public.dcs_transaction_items dti

            INNER JOIN public.dcs_transactions dt
                ON dt.id = dti.transaction_id

            WHERE dt.branch_id = _branch_id
                AND dt.transaction_date::date = _selected_date
                AND dti.amount > 0
                AND LOWER(TRIM(dti.category)) = 'other payments'
                AND TRIM(dti.code) ~ '^012([^0-9]|$)'
        ),

        fund_transfer_payments AS (
            SELECT
                ROUND(
                    COALESCE(SUM(dti.amount), 0),
                    2
                ) AS total

            FROM public.dcs_transaction_items dti

            INNER JOIN public.dcs_transactions dt
                ON dt.id = dti.transaction_id

            WHERE dt.branch_id = _branch_id
                AND dt.transaction_date::date = _selected_date
                AND dti.amount > 0
                AND LOWER(TRIM(dti.category)) = 'other payments'
                AND TRIM(dti.code) ~ '^036([^0-9]|$)'
        ),

        other_income AS (
        SELECT
            ROUND(
                COALESCE(
                    SUM(t.amount) FILTER (
                        WHERE t.transaction_type IN (
                            'penalty',
                            'excess_remittance',
                            'passbook',
                            'bank_withdrawal'
                        )
                    ),
                    0
                ),
                2
            ) AS additional_receipts,

            ROUND(
                COALESCE(
                    SUM(t.amount) FILTER (
                        WHERE t.transaction_type = 'bank_deposit'
                    ),
                    0
                ),
                2
            ) AS additional_payments

        FROM public.dcs_other_income_transactions t

        WHERE t.branch_id = _branch_id

          AND t.transaction_date = _selected_date

          AND t.amount > 0
    )

    SELECT

        -- Corrected daily receipts aligned with Cashbook.
        -- Preserve Fund Transfer In from fn_get_dcs_summary.
        -- Incoming transfers may originate from another branch
        -- and must not be recalculated using local vouchers only.
        ROUND(
            COALESCE(s.total_receipts, 0)

            + (d.mcbu_actual - COALESCE(s.rcpt_mcbu, 0))
            + (d.csf_collection - COALESCE(s.rcpt_csf, 0))
            + (d.regular_loan_actual - COALESCE(s.rcpt_regular_loan, 0))
            + (d.other_loan_actual + d.weekly12_actual - COALESCE(s.rcpt_other_loan, 0))

            -- Replace summary passbook with admission-based income
            + (
                (
                    d.admission_count * (
                        SELECT ts."otherPassbookFee"
                        FROM public."transactionSettings" ts
                    )
                )
                - COALESCE(s.rcpt_other_income_passbook, 0)
            )

            -- Replace summary picture with loan-release-based income
            + (
                (
                    COALESCE(s.pay_loan_release_no, 0) * (
                        SELECT ts."otherPictureFee"
                        FROM public."transactionSettings" ts
                    )
                )
                - COALESCE(s.rcpt_other_receipts_picture, 0)
            )

            + o.total
            + oi.additional_receipts,

            2
        ) AS receipts,

        -- Corrected daily payments aligned with Cashbook
        ROUND(
            COALESCE(s.total_payments, 0)

            -- Preserve separate MCBU and CSF returns
            + (
                d.mcbu_return_amount
                - COALESCE(s.pay_mcbu_return, 0)
            )
            + (
                d.csf_return_amount
                - COALESCE(s.pay_csf_return, 0)
            )

            -- Replace summary MCBU withdrawal with DCS withdrawal
            + (
                d.mcbu_withdrawal
                - COALESCE(s.pay_mcbu_withdrawal, 0)
            )

            -- Replace summary CSF withdrawal with DCS withdrawal
            + (
                d.csf_withdrawal
                - COALESCE(s.pay_csf_withdrawal, 0)
            )

            -- Replace summary fund transfer with Cashbook fund transfer
            - COALESCE(s.pay_fund_transfer_out, 0)
            + ftp.total

            + oi.additional_payments
            + op.total,

            2
        ) AS payments
    FROM summary_data s
    CROSS JOIN dcs_totals d
    CROSS JOIN other_receipts o
    CROSS JOIN other_income oi
    CROSS JOIN other_payment_vouchers op
    CROSS JOIN fund_transfer_payments ftp;

$function$;

-- fn_get_dcs_effective_beginning_balance(text,date)
CREATE OR REPLACE FUNCTION public.fn_get_dcs_effective_beginning_balance(_branch_id text, _selected_date date)
 RETURNS TABLE(beginning_balance numeric, source text, has_override boolean, carried_from date)
 LANGUAGE plpgsql
 STABLE
AS $function$

DECLARE

    -- Maximum permitted carry-forward period.
    v_max_carry_forward_days CONSTANT integer := 366;
    v_override_date date;
    v_override_balance numeric;
    v_effective_balance numeric;
    v_date date;
    v_receipts numeric;
    v_payments numeric;

BEGIN

    -- Validate required parameters.

    IF _branch_id IS NULL
       OR TRIM(_branch_id) = ''
       OR _selected_date IS NULL
    THEN
        RAISE EXCEPTION
            'Branch ID and selected date are required.';
    END IF;


    -- Find the latest manual beginning balance override.

    SELECT
        b.balance_date,
        b.beginning_balance

    INTO
        v_override_date,
        v_override_balance

    FROM public.dcs_beginning_balances b
    WHERE b.branch_id = _branch_id
      AND b.balance_date <= _selected_date
    ORDER BY b.balance_date DESC
    LIMIT 1;


    -- No manual override.
    -- Preserve existing historical fallback behavior.

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT
            NULL::numeric,
            'historical'::text,
            FALSE,
            NULL::date;
        RETURN;
    END IF;


    -- Selected date has its own manual override.

    IF v_override_date = _selected_date THEN
        RETURN QUERY
        SELECT
            ROUND(v_override_balance, 2),
            'manual'::text,
            TRUE,
            NULL::date;
        RETURN;
    END IF;


    -- Prevent an unlimited carry-forward calculation.
    -- Do not silently truncate the range because that would
    -- produce an incorrect beginning balance.

        IF (_selected_date - v_override_date)
            > v_max_carry_forward_days
        THEN

            RETURN QUERY
            SELECT
                NULL::numeric,
                'carry_forward_limit'::text,
                FALSE,
                v_override_date;

            RETURN;

        END IF;


    -- Start from the latest manual beginning balance.

    v_effective_balance := v_override_balance;


    -- Calculate movements from the override date
    -- until the day before the selected date.
    --
    -- Always include the override date.
    -- Exclude Saturdays and Sundays on subsequent dates.

    FOR v_date IN

        SELECT dates.day::date
        FROM generate_series(
            v_override_date::timestamp,
            (_selected_date - 1)::timestamp,
            INTERVAL '1 day'
        ) AS dates(day)

        WHERE dates.day::date = v_override_date
           OR EXTRACT(ISODOW FROM dates.day)
                BETWEEN 1 AND 5
        ORDER BY dates.day

    LOOP
        SELECT
            movement.receipts,
            movement.payments
        INTO STRICT
            v_receipts,
            v_payments
        FROM public.fn_get_dcs_daily_cash_movement(
            _branch_id,
            v_date
        ) movement;


        -- Previous closing balance becomes
        -- the next day's beginning balance.

        IF v_receipts IS NULL OR v_payments IS NULL THEN
            RAISE EXCEPTION
                'Invalid DCS cash movement for branch %, date %. Verify transaction fee settings.',
                _branch_id,
                v_date;
        END IF;

        v_effective_balance := ROUND(
            v_effective_balance
            + v_receipts
            - v_payments,
            2
        );

    END LOOP;

    -- Return the calculated beginning balance.

    RETURN QUERY
    SELECT
        ROUND(v_effective_balance, 2),
        'carried_forward'::text,
        FALSE,
        v_override_date;

END;

$function$;

-- fn_get_dcs_performance_report(date,text,text,text,text,text)
CREATE OR REPLACE FUNCTION public.fn_get_dcs_performance_report(p_report_date date, p_division_id text DEFAULT NULL::text, p_region_id text DEFAULT NULL::text, p_area_id text DEFAULT NULL::text, p_branch_id text DEFAULT NULL::text, p_lo_id text DEFAULT NULL::text)
 RETURNS TABLE(category text, "activeClients" numeric, mcbu numeric, csf numeric, "totalLoanRelease" numeric, "totalLoanBalance" numeric, "activeBorrowers" numeric, "pastDuePerson" numeric, "pastDueMcbu" numeric, "pastDueLoanRelease" numeric, "pastDueLoanBalance" numeric, "pastDueNetRisk" numeric, "noOfExcuses" numeric, "excusesMcbu" numeric, "excusesLoanRelease" numeric, "excusesLoanBalance" numeric, "netLoanBalance" numeric)
 LANGUAGE sql
 STABLE
AS $function$
WITH classified_collections AS (
    SELECT
        CASE
            WHEN u."transactionType" = 'daily'
                THEN 'daily'

            WHEN u."transactionType" = 'weekly'
                 AND u."weeklyScheduleType" = 'standard'
                THEN 'weekly'

            WHEN u."transactionType" = 'weekly'
                 AND u."weeklyScheduleType" = 'accelerated'
                THEN 'accelerated'

            ELSE 'unclassified'
        END AS dcs_category,

        cc.status,
        cc.mcbu,
        cc.csf,
        cc."loanRelease",
        cc."loanBalance",
        cc."loanCycle",
        cc."pastDue",
        cc."activeLoan",
        cc.remarks,
        cc.excused

    FROM public."cashCollections" cc

    INNER JOIN public."users" u
        ON u."_id" = cc."loId"

    INNER JOIN public."branches" b
        ON b."_id" = cc."branchId"

    WHERE
        cc."dateAdded" = p_report_date

        AND cc.status IS DISTINCT FROM 'reject'

        AND cc.transferred IS NOT TRUE

        AND (
            p_division_id IS NULL
            OR b."divisionId" = p_division_id
        )

        AND (
            p_region_id IS NULL
            OR b."regionId" = p_region_id
        )

        AND (
            p_area_id IS NULL
            OR b."areaId" = p_area_id
        )

        AND (
            p_branch_id IS NULL
            OR b."_id" = p_branch_id
        )

        AND (
            p_lo_id IS NULL
            OR cc."loId" = p_lo_id
        )
),

category_totals AS (
    SELECT
        dcs_category AS category,

        SUM(
            CASE
                WHEN status NOT IN ('pending', 'closed')
                    THEN 1
                WHEN status = 'pending'
                     AND "loanCycle" > 1
                    THEN 1
                ELSE 0
            END
        )::numeric AS "activeClients",

        COALESCE(SUM(mcbu), 0)::numeric AS mcbu,

        COALESCE(SUM(csf), 0)::numeric AS csf,

        COALESCE(
            SUM(
                CASE
                    WHEN status NOT IN ('pending', 'tomorrow')
                        THEN "loanRelease"
                    ELSE 0
                END
            ),
            0
        )::numeric AS "totalLoanRelease",

        COALESCE(
            SUM(
                CASE
                    WHEN status NOT IN ('pending', 'tomorrow')
                        THEN "loanBalance"
                    ELSE 0
                END
            ),
            0
        )::numeric AS "totalLoanBalance",

        SUM(
            CASE
                WHEN status <> 'pending'
                     AND "loanBalance" > 0
                    THEN 1

                WHEN status = 'tomorrow'
                     AND COALESCE("loanBalance", 0) = 0
                    THEN 1

                ELSE 0
            END
        )::numeric AS "activeBorrowers",

        SUM(
            CASE
                WHEN COALESCE("pastDue", 0) > 0
                    THEN 1
                ELSE 0
            END
        )::numeric AS "pastDuePerson",

        COALESCE(
            SUM(
                CASE
                    WHEN COALESCE("pastDue", 0) > 0
                        THEN mcbu
                    ELSE 0
                END
            ),
            0
        )::numeric AS "pastDueMcbu",

        COALESCE(
            SUM(
                CASE
                    WHEN COALESCE("pastDue", 0) > 0
                        THEN "loanRelease"
                    ELSE 0
                END
            ),
            0
        )::numeric AS "pastDueLoanRelease",

        COALESCE(
            SUM(
                CASE
                    WHEN COALESCE("pastDue", 0) > 0
                        THEN "loanBalance"
                    ELSE 0
                END
            ),
            0
        )::numeric AS "pastDueLoanBalance",

        SUM(
            CASE
                WHEN
                    remarks->>'value' LIKE 'excused-%'
                    OR remarks->>'value' = 'excused advance payment'
                    OR excused IS TRUE
                THEN 1
                ELSE 0
            END
        )::numeric AS "noOfExcuses",

        COALESCE(
            SUM(
                CASE
                    WHEN
                        remarks->>'value' LIKE 'excused-%'
                        OR remarks->>'value' = 'excused advance payment'
                        OR excused IS TRUE
                    THEN mcbu
                    ELSE 0
                END
            ),
            0
        )::numeric AS "excusesMcbu",

        COALESCE(
            SUM(
                CASE
                    WHEN
                        remarks->>'value' LIKE 'excused-%'
                        OR remarks->>'value' = 'excused advance payment'
                        OR excused IS TRUE
                    THEN "loanRelease"
                    ELSE 0
                END
            ),
            0
        )::numeric AS "excusesLoanRelease",

        COALESCE(
            SUM(
                CASE
                    WHEN
                        remarks->>'value' LIKE 'excused-%'
                        OR remarks->>'value' = 'excused advance payment'
                        OR excused IS TRUE
                    THEN "loanBalance"
                    ELSE 0
                END
            ),
            0
        )::numeric AS "excusesLoanBalance"

    FROM classified_collections

    WHERE dcs_category IN (
        'daily',
        'weekly',
        'accelerated'
    )

    GROUP BY dcs_category
),

categories AS (
    SELECT 'daily'::text AS category
    UNION ALL
    SELECT 'weekly'::text
    UNION ALL
    SELECT 'accelerated'::text
),

complete_totals AS (
    SELECT
        c.category,

        COALESCE(t."activeClients", 0) AS "activeClients",
        COALESCE(t.mcbu, 0) AS mcbu,
        COALESCE(t.csf, 0) AS csf,
        COALESCE(t."totalLoanRelease", 0) AS "totalLoanRelease",
        COALESCE(t."totalLoanBalance", 0) AS "totalLoanBalance",
        COALESCE(t."activeBorrowers", 0) AS "activeBorrowers",
        COALESCE(t."pastDuePerson", 0) AS "pastDuePerson",
        COALESCE(t."pastDueMcbu", 0) AS "pastDueMcbu",
        COALESCE(t."pastDueLoanRelease", 0) AS "pastDueLoanRelease",
        COALESCE(t."pastDueLoanBalance", 0) AS "pastDueLoanBalance",
        COALESCE(t."noOfExcuses", 0) AS "noOfExcuses",
        COALESCE(t."excusesMcbu", 0) AS "excusesMcbu",
        COALESCE(t."excusesLoanRelease", 0) AS "excusesLoanRelease",
        COALESCE(t."excusesLoanBalance", 0) AS "excusesLoanBalance"

    FROM categories c

    LEFT JOIN category_totals t
        ON t.category = c.category
),

all_totals AS (
    SELECT * FROM complete_totals

    UNION ALL

    SELECT
        'consolidated'::text,

        SUM("activeClients"),
        SUM(mcbu),
        SUM(csf),
        SUM("totalLoanRelease"),
        SUM("totalLoanBalance"),
        SUM("activeBorrowers"),
        SUM("pastDuePerson"),
        SUM("pastDueMcbu"),
        SUM("pastDueLoanRelease"),
        SUM("pastDueLoanBalance"),
        SUM("noOfExcuses"),
        SUM("excusesMcbu"),
        SUM("excusesLoanRelease"),
        SUM("excusesLoanBalance")

    FROM complete_totals
)

SELECT
    category,

    "activeClients",
    mcbu,
    csf,
    "totalLoanRelease",
    "totalLoanBalance",
    "activeBorrowers",
    "pastDuePerson",
    "pastDueMcbu",
    "pastDueLoanRelease",
    "pastDueLoanBalance",

    (
        "pastDueLoanBalance" - "pastDueMcbu"
    )::numeric AS "pastDueNetRisk",

    "noOfExcuses",
    "excusesMcbu",
    "excusesLoanRelease",
    "excusesLoanBalance",

    (
        "totalLoanBalance" - mcbu
    )::numeric AS "netLoanBalance"

FROM all_totals

ORDER BY
    CASE category
        WHEN 'daily' THEN 1
        WHEN 'weekly' THEN 2
        WHEN 'accelerated' THEN 3
        WHEN 'consolidated' THEN 4
    END;
$function$;

-- fn_get_dcs_summary(text,text,date)
CREATE OR REPLACE FUNCTION public.fn_get_dcs_summary(_branch_id text, _lo_id text, _selected_date date)
 RETURNS TABLE(beginning_balance numeric, rcpt_mcbu numeric, rcpt_csf numeric, rcpt_regular_loan numeric, rcpt_other_loan numeric, rcpt_admin_fees numeric, rcpt_lrf numeric, rcpt_cbhb numeric, rcpt_add_hospi numeric, rcpt_other_income_passbook numeric, rcpt_other_income numeric, rcpt_other_income_csf numeric, rcpt_other_receipts_picture numeric, rcpt_staff_cbu numeric, rcpt_staff_principal numeric, rcpt_wtax numeric, rcpt_other_receipts_gl numeric, rcpt_gl_detail jsonb, rcpt_mcbu_unclaimed_in numeric, rcpt_fund_transfer_in numeric, rcpt_bank_withdrawal numeric, total_receipts numeric, pay_loan_release_no integer, pay_loan_release_amount numeric, pay_mcbu_withdrawal numeric, pay_csf_withdrawal numeric, pay_mcbu_return numeric, pay_csf_return numeric, pay_staff_loan_release numeric, pay_mngt_expenses numeric, pay_cbhb_disbursed numeric, pay_rebates numeric, pay_other_payments numeric, pay_gl_detail jsonb, pay_mcbu_unclaimed_out numeric, pay_fund_transfer_out numeric, pay_bank_deposits numeric, total_payments numeric, closing_balance numeric, loan_release_per_lo jsonb, denomination_summary jsonb)
 LANGUAGE plpgsql
AS $function$
DECLARE
    -- COH (beginning balance)
    v_beginning_balance         numeric := 0;

    -- Dashboard collection totals
    v_mcbu numeric := 0;
    v_csf numeric := 0;
    v_loan_daily numeric := 0;
    v_loan_weekly numeric := 0;
    v_admission numeric := 0;
    v_lrf numeric := 0;
    v_cbhb numeric := 0;
    v_add_hospi numeric := 0;
    v_passbook numeric := 0;
    v_other_income numeric := 0;
    v_csf_in numeric := 0;
    v_picture numeric := 0;
    v_loan_release_no integer := 0;
    v_loan_release_amount numeric := 0;
    v_mcbu_wd numeric := 0;
    v_csf_wd numeric := 0;
    v_mcbu_ret numeric := 0;
    v_csf_ret numeric := 0;
	v_rebates_transactions numeric := 0;

	-- Fund Transfer (Giver & Receiver )
	v_fund_transfer_receipts numeric := 0;
	v_fund_transfer_payments numeric := 0;

    -- GL totals
    v_staff_cbu numeric := 0;
    v_staff_principal numeric := 0;
    v_wtax numeric := 0;
    v_wtax_transactions numeric := 0;
    v_other_receipts_gl numeric := 0;
	v_other_receipts_transactions numeric := 0;
    v_staff_loan_release numeric := 0;
    v_mngt_expenses numeric := 0;
	v_mngt_expenses_transactions numeric := 0;
    -- Keep in sync with WTAX_CODE_SQL_PATTERN in src/lib/wtax-code.js (checked by __tests__/dcs/wtax-code.test.js).
    v_wtax_code_re CONSTANT text := '^055([^0-9]|$)';

	-- CBHB disbursements from saved transaction vouchers
	v_cbhb_disbursed numeric := 0;
	v_cbhb_transactions numeric := 0;

	v_rebates numeric := 0;
    v_other_payments numeric := 0;
    v_bank_withdrawal numeric := 0;  -- Cash In Bank credit
    v_bank_deposits numeric := 0;  -- Cash In Bank debit
    v_rcpt_gl_detail jsonb := '[]'::jsonb;
    v_pay_gl_detail jsonb := '[]'::jsonb;

    -- MCBU unclaimed
    v_mcbu_unclaimed_in numeric := 0;
    v_mcbu_unclaimed_out numeric := 0;

    -- Fund transfers
    v_ft_in numeric := 0;
    v_ft_out numeric := 0;

    -- Computed totals
    v_total_receipts numeric := 0;
    v_total_payments numeric := 0;
    v_closing_balance numeric := 0;
BEGIN

    -- ============================================================
    -- 1. BEGINNING BALANCE "branchCOH" (COH)
    --    Hasura model branchCOH maps to table "branchCOH" in PostgreSQL.
    --    Uses the PREVIOUS day's COH entry as today's opening balance.
    --    If your system stores today's opening directly, change the
    --    date filter to: = _selected_date
    -- ============================================================
    SELECT COALESCE(SUM(bc.amount), 0)
    INTO v_beginning_balance
    FROM "branchCOH" bc
    WHERE bc."branchId" = _branch_id
    AND bc."dateAdded"::date = (_selected_date - INTERVAL '1 day')::date;

    -- ============================================================
    -- 2. DASHBOARD DATA - from cashCollections directly
    -- ============================================================
    SELECT
        COALESCE(SUM(cc."mcbuCol"), 0),
        COALESCE(SUM(cc."csfCollection"), 0),
        COALESCE(SUM(cc."paymentCollection") FILTER (WHERE cc.occurence = 'daily'), 0),
        COALESCE(SUM(cc."paymentCollection") FILTER (WHERE cc.occurence = 'weekly'), 0),
        COALESCE(SUM(cc."admissionCollection"), 0),
        COALESCE(SUM(cc."lrfCollection"), 0),
        COALESCE(SUM(cc."cbhbCollection"), 0),
        COALESCE(SUM(cc."addHospitalization"), 0),
        COALESCE(SUM(cc."otherPassbookCollection"), 0),
        0::numeric,
        COALESCE(SUM(cc."csfIn"), 0),
        COALESCE(SUM(cc."otherPictureCollection"), 0),
        -- Loan Release (tomorrow status, not transfer)
        COALESCE(
		    SUM(
		        CASE
		            WHEN cc.status = 'tomorrow'
		                 AND cc.transfer IS NOT TRUE
		                 AND cc.transferred IS NOT TRUE
		                 AND EXISTS (
		                     SELECT 1
		                     FROM public.loans l
		                     WHERE l._id::text = cc."loanId"::text
		                       AND l."principalLoan" > 0
		                 )
		            THEN 1
		            ELSE 0
		        END
		    ),
		    0
		)::integer,

        COALESCE(
		    SUM(
		        CASE
		            WHEN cc.status = 'tomorrow'
		                 AND cc.transfer IS NOT TRUE
		                 AND cc.transferred IS NOT TRUE
		            THEN COALESCE(
		                (
		                    SELECT l."principalLoan"
		                    FROM public.loans l
		                    WHERE l._id::text = cc."loanId"::text
		                      AND l."principalLoan" > 0
		                    LIMIT 1
		                ),
		                0
		            )
		            ELSE 0
		        END
		    ),
		    0
		),
        -- MCBU & CSF Withdrawals
        COALESCE(SUM(cc."mcbuWithdrawal"), 0),
        COALESCE(SUM(cc."csfWithdrawal"), 0),

        -- MCBU & CSF Return
        -- mcbuReturnAmt already includes CSF.
        -- Deduct CSF to obtain the actual MCBU return.
        COALESCE(
            SUM(
                COALESCE(cc."mcbuReturnAmt", 0)
                - COALESCE(cc."csfReturnAmt", 0)
            ),
            0
        ),
        COALESCE(SUM(cc."csfReturnAmt"), 0)
    INTO
        v_mcbu, v_csf, v_loan_daily, v_loan_weekly,
        v_admission, v_lrf, v_cbhb, v_add_hospi,
        v_passbook, v_other_income, v_csf_in, v_picture,
        v_loan_release_no, v_loan_release_amount,
        v_mcbu_wd, v_csf_wd, v_mcbu_ret, v_csf_ret
    FROM "cashCollections" cc
    WHERE cc."branchId" = _branch_id
    AND cc."dateAdded"::date = _selected_date
    AND cc.status != 'reject'
    AND cc.transferred IS NOT TRUE
    AND (_lo_id IS NULL OR cc."loId" = _lo_id);

    -- ============================================================
    -- 3. GENERAL LEDGER management_transactions
    --    NOTE: Verify type_code values match your management_account_types table.
    --    Adjust type_code strings below to match your actual DB values.
    --
    --    RECEIPTS (credit side):
    --      STAFF_CBU        -> -> Staff Collection CBU / Cash Bond
    --      STAFF_PRINCIPAL  -> -> Staff Principal Loan Collection
    --      WTAX             -> -> W/Tax, EE&ER (Employee/Employer Contribution)
    --      OTHER_RECEIPTS   -> -> Other Receipts (Receipts Tab)
    --      CASH_IN_BANK     -> -> Bank Withdrawal (Credit = money coming IN from bank)
    --
    --    PAYMENTS (debit side):
    --      STAFF_LOAN_RELEASE -> -> Staff Loan Release / Staff CBU Withdrawal
    --      MNGT_EXPENSES      -> -> Management Expenses
    --      CBHB_DISBURSED     -> -> CBHB Disbursement
    --      REBATES            -> -> Rebates
    --      OTHER_PAYMENTS     -> -> Other Payments Tab
    --      CASH_IN_BANK       -> -> Bank Deposits (Debit = money going OUT to bank)
    -- ============================================================

    -- GL Receipts (credit transactions)
    SELECT
        COALESCE(SUM(mt.credit) FILTER (WHERE mat.type_code = 'STAFF_CBU'),         0),
        COALESCE(SUM(mt.credit) FILTER (WHERE mat.type_code = 'STAFF_PRINCIPAL'),    0),
        COALESCE(SUM(mt.credit) FILTER (WHERE mat.type_code = 'WTAX'),               0),
        COALESCE(SUM(mt.credit) FILTER (WHERE mat.type_code = 'OTHER_RECEIPTS'),     0),
        COALESCE(SUM(mt.credit) FILTER (WHERE mat.type_code = 'CASH_IN_BANK'),       0),
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id',          mt._id,
                    'accountName', ma.account_name,
                    'typeCode',    mat.type_code,
                    'typeName',    mat.type_name,
                    'debit',       COALESCE(mt.debit, 0),
                    'credit',      COALESCE(mt.credit, 0),
                    'remarks',     mt.remarks
                )
            ) FILTER (WHERE mt.transaction_type = 'credit'),
            '[]'::jsonb
        )
    INTO
        v_staff_cbu, v_staff_principal, v_wtax,
        v_other_receipts_gl, v_bank_withdrawal,
        v_rcpt_gl_detail
    FROM management_transactions mt
    JOIN management_accounts ma   ON ma._id  = mt.account_id
    JOIN management_account_types mat ON mat._id = ma.account_type_id
    WHERE mt.branch_id   = _branch_id
    AND mt.date_added::date = _selected_date
    AND mt.transaction_type = 'credit';

    -- GL Payments (debit transactions)
    SELECT
        COALESCE(SUM(mt.debit) FILTER (WHERE mat.type_code = 'STAFF_LOAN_RELEASE'), 0),
        COALESCE(SUM(mt.debit) FILTER (WHERE mat.type_code = 'MNGT_EXPENSES'),      0),
        COALESCE(SUM(mt.debit) FILTER (WHERE mat.type_code = 'CBHB_DISBURSED'),     0),
        COALESCE(SUM(mt.debit) FILTER (WHERE mat.type_code = 'REBATES'),            0),
        COALESCE(SUM(mt.debit) FILTER (WHERE mat.type_code = 'OTHER_PAYMENTS'),     0),
        COALESCE(SUM(mt.debit) FILTER (WHERE mat.type_code = 'CASH_IN_BANK'),       0),
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id',          mt._id,
                    'accountName', ma.account_name,
                    'typeCode',    mat.type_code,
                    'typeName',    mat.type_name,
                    'debit',       COALESCE(mt.debit, 0),
                    'credit',      COALESCE(mt.credit, 0),
                    'remarks',     mt.remarks
                )
            ) FILTER (WHERE mt.transaction_type = 'debit'),
            '[]'::jsonb
        )
    INTO
        v_staff_loan_release, v_mngt_expenses,
        v_cbhb_disbursed, v_rebates, v_other_payments,
        v_bank_deposits,
        v_pay_gl_detail
    FROM management_transactions mt
    JOIN management_accounts ma   ON ma._id  = mt.account_id
    JOIN management_account_types mat ON mat._id = ma.account_type_id
    WHERE mt.branch_id   = _branch_id
    AND mt.date_added::date = _selected_date
    AND mt.transaction_type = 'debit';

    -- ============================================================
    -- 4. MCBU UNCLAIMED (IN / OUT)
    --
    -- IN:
    -- Record the unclaimed amount on its original offset date.
    -- Keep the historical amount even after the client claims it.
    --
    -- OUT:
    -- Record the claimed amount on the actual claim date.
    -- ============================================================

    -- MCBU Unclaimed IN
    SELECT
        COALESCE(
            SUM(
                ROUND(COALESCE(cc."mcbuReturnAmt", 0), 2)
                - ROUND(COALESCE(cc."paymentCollection", 0), 2)
            ),
            0
        )
    INTO v_mcbu_unclaimed_in
    FROM public."cashCollections" cc
    WHERE cc."branchId" = _branch_id
      AND cc."dateAdded"::date = _selected_date
      AND cc.remarks->>'value' = 'offset-unclaimed'
      AND (
          ROUND(COALESCE(cc."mcbuReturnAmt", 0), 2)
          - ROUND(COALESCE(cc."paymentCollection", 0), 2)
      ) > 0
      AND (_lo_id IS NULL OR cc."loId" = _lo_id);

    -- ============================================================
    -- MANUAL MCBU / CSF UNCLAIMED IN
    -- Record manually registered receipts on their entry date.
    -- Preserve historical receipts even after claiming.
    -- ============================================================

    v_mcbu_unclaimed_in :=
        COALESCE(v_mcbu_unclaimed_in, 0)
        +
        (
            SELECT COALESCE(
                SUM(
                    COALESCE(ut.mcbu_amount, 0)
                    + COALESCE(ut.csf_amount, 0)
                ),
                0
            )
            FROM public.unclaimed_amount_transactions ut
            WHERE ut.source_type = 'manual'
              AND ut.branch_id = _branch_id
              AND ut.entry_date = _selected_date
              AND (_lo_id IS NULL OR ut.lo_id = _lo_id)
        );

    -- ============================================================
    -- MCBU UNCLAIMED OUT
    -- Source: Saved DCS Transaction Vouchers
    -- Category: Other Payments
    -- Transaction Code: 026 - Unclaimed Return (Out)
    -- ============================================================

    SELECT
        COALESCE(SUM(dti.amount), 0)
    INTO
        v_mcbu_unclaimed_out
    FROM public.dcs_transaction_items dti
    INNER JOIN public.dcs_transactions dt
        ON dt.id = dti.transaction_id
    WHERE
        dt.branch_id = _branch_id
        AND dt.transaction_date::date = _selected_date
        AND LOWER(TRIM(dti.category)) = 'other payments'
        AND TRIM(dti.code) ~ '^026([^0-9]|$)';

    -- ============================================================
    -- 5. FUND TRANSFERS
    --    IN  = approved transfers where THIS branch is the receiver
    --    OUT = approved transfers where THIS branch is the giver
    --    Filter: status = 'approved' AND date matches
    -- ============================================================

    SELECT
        COALESCE(SUM(ft.amount) FILTER (WHERE ft."receiverBranchId" = _branch_id), 0),
        COALESCE(SUM(ft.amount) FILTER (WHERE ft."giverBranchId"    = _branch_id), 0)
    INTO v_ft_in, v_ft_out
    FROM "fund_transfer" ft
    WHERE (ft."giverBranchId" = _branch_id OR ft."receiverBranchId" = _branch_id)
    AND ft.status = 'approved'
    AND ft.deleted IS NOT TRUE
    AND (
        ft."approvedRejectedDate"::date = _selected_date
    OR ft."insertedDate"::date = _selected_date  -- fallback if approval date not set
    );

    -- =====================================================
    -- TRANSACTION VOUCHERS - W/TAX, EE & ER
    -- Preserve original accounting treatment from migration 016.
    -- =====================================================

    SELECT COALESCE(SUM(dti.amount), 0)
    INTO v_wtax_transactions
    FROM public.dcs_transaction_items dti
    INNER JOIN public.dcs_transactions dt
        ON dt.id = dti.transaction_id
    WHERE dt.branch_id = _branch_id
      AND dt.transaction_date::date = _selected_date
      AND LOWER(TRIM(dti.category)) = 'management expenses'
      AND TRIM(dti.code) ~ v_wtax_code_re
      AND LOWER(TRIM(dti.account_title)) IN (
          'employers contribution (er)',
          'employers contribution (ee)',
          'witheld tax'
      );

    v_wtax := v_wtax + v_wtax_transactions;

    -- ============================================================
    -- TRANSACTION VOUCHERS - OTHER RECEIPTS
    -- ============================================================

	SELECT
	    COALESCE(SUM(dti.amount), 0)
	INTO
	    v_other_receipts_transactions
	FROM public.dcs_transaction_items dti
	INNER JOIN public.dcs_transactions dt
	    ON dt.id = dti.transaction_id
	WHERE
	    dt.branch_id = _branch_id
	    AND dt.transaction_date::date = _selected_date
	    AND LOWER(TRIM(dti.category)) = 'other receipts'
		AND COALESCE(TRIM(dti.code), '') <> '036';

	v_other_receipts_gl :=
	    v_other_receipts_gl + v_other_receipts_transactions;

	-- ============================================================
    -- TRANSACTION VOUCHERS - MANAGEMENT EXPENSES
    -- Preserve original accounting treatment from migration 016.
    -- ============================================================

    SELECT COALESCE(SUM(dti.amount), 0)
    INTO v_mngt_expenses_transactions
    FROM public.dcs_transaction_items dti
    INNER JOIN public.dcs_transactions dt
        ON dt.id = dti.transaction_id
    WHERE dt.branch_id = _branch_id
    AND dt.transaction_date::date = _selected_date
    AND LOWER(TRIM(dti.category)) = 'management expenses'

    -- Exclude W/Tax, EE & ER items already handled separately
    AND NOT (
        TRIM(dti.code) ~ v_wtax_code_re
        AND LOWER(TRIM(dti.account_title)) IN (
            'employers contribution (er)',
            'employers contribution (ee)',
            'witheld tax'
        )
    );

    -- Add voucher expenses to existing GL Management Expenses
    v_mngt_expenses :=
        COALESCE(v_mngt_expenses, 0)
        + COALESCE(v_mngt_expenses_transactions, 0);

	-- ============================================
	-- TRANSACTION VOUCHERS - REBATES
	-- ============================================

		SELECT COALESCE(SUM(dti.amount), 0)
		INTO v_rebates_transactions
		FROM public.dcs_transaction_items dti
		INNER JOIN public.dcs_transactions dt
		    ON dt.id = dti.transaction_id
		WHERE dt.branch_id = _branch_id
		  AND dt.transaction_date::date = _selected_date
		  AND LOWER(TRIM(dti.category)) = 'other payments'
		  AND (
		      LOWER(TRIM(dti.account_title)) = 'rebates'
		      OR TRIM(dti.code) ~ '^045([^0-9]|$)'
		  );

		-- Add Transaction voucher Rebates to the existing GL Rebates
		v_rebates := COALESCE(v_rebates, 0)
		           + COALESCE(v_rebates_transactions, 0);
	-- ============================================================
	-- TRANSACTION VOUCHERS - CBHB DISBURSEMENTS
	-- ============================================================
	-- Connects the nine CBHB accounts from saved transaction
	-- vouchers to DCS Summary -> PAYMENTS -> CBHB Disbursed.
	--
	-- Includes:
	-- 1. Scholarship Grant Program
	-- 2. Medical Mission Program
	-- 3. Business Development Program
	-- 4. Disaster/Calamity Assistance
	-- 5. Financial Assistance for Disaster Victims
	-- 6. Client Hospitalization Benefits
	-- 7. ADD Hospitalization Benefits
	-- 8. Financial Assistance (Animal Bite)
	-- 9. Financial Assistance (Dental)
	-- ============================================================

	SELECT
	    COALESCE(SUM(dti.amount), 0)
	INTO
	    v_cbhb_transactions
	FROM public.dcs_transaction_items dti
	INNER JOIN public.dcs_transactions dt
	    ON dt.id = dti.transaction_id
	WHERE
	    dt.branch_id = _branch_id
	    AND dt.transaction_date::date = _selected_date

	    -- Only saved Other Payments transactions
	    AND LOWER(TRIM(dti.category)) = 'other payments'

	    -- Match CBHB account titles
	    AND LOWER(TRIM(dti.account_title)) IN (
	        'scholarship grant program',
	        'medical mission program (health care)',
	        'business development program',
	        'calamity benefits: (relief & disaster assistance)',
	        'financial assistance for calamity/disaster victim',
	        'client hospitalization & beneficiary (c.b.h.b)',
	        'add hospitalization & health benefits (additional beneficiaries)',
	        'financial assistance (animal bite)',
	        'financial assistance (dental)'
	    );

	-- Add saved CBHB vouchers to existing GL CBHB disbursements
	v_cbhb_disbursed :=
	    COALESCE(v_cbhb_disbursed, 0)
	    + COALESCE(v_cbhb_transactions, 0);

    -- ============================================================
    -- 6. COMPUTE TOTALS
    -- ============================================================

    v_total_receipts :=
        v_mcbu + v_csf +
        v_loan_daily + v_loan_weekly +
        v_admission + v_lrf + v_cbhb + v_add_hospi +
        v_passbook + v_csf_in +
        v_picture +
        v_staff_cbu + v_staff_principal +
        v_wtax +
        v_mcbu_unclaimed_in +
        v_other_receipts_gl +
        v_ft_in +
        v_bank_withdrawal;

    v_total_payments :=
        v_loan_release_amount +
        v_mcbu_wd + v_csf_wd +
        v_mcbu_ret + v_csf_ret +
        v_staff_loan_release +
        v_mngt_expenses +
        v_cbhb_disbursed +
        v_mcbu_unclaimed_out +
        v_rebates +
        v_other_payments +
        v_ft_out +
        v_bank_deposits;



    v_closing_balance := v_beginning_balance + v_total_receipts - v_total_payments;

    -- ============================================================
    -- 7. RETURN RESULT
    -- ============================================================
    RETURN QUERY
    WITH loan_release_lo AS (
        SELECT
            COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'loId',          lo_grp."loId",
                        'loName',        CONCAT(u."firstName", ' ', u."lastName"),
                        'loNo',          u."loNo",
                        'noClients',     lo_grp.no_clients,
                        'releaseAmount', lo_grp.release_amount
                    )
                    ORDER BY u."loNo"
                ),
                '[]'::jsonb
            ) AS lo_releases
        FROM (
            SELECT
			    cc."loId",
			    COUNT(*)::integer AS no_clients,
			    COALESCE(SUM(l."principalLoan"), 0) AS release_amount
			FROM public."cashCollections" cc
			INNER JOIN public.loans l
			    ON l._id::text = cc."loanId"::text
			WHERE cc."branchId" = _branch_id
			  AND cc."dateAdded"::date = _selected_date
			  AND cc.status = 'tomorrow'
			  AND cc.transfer IS NOT TRUE
			  AND cc.transferred IS NOT TRUE
			  AND l."principalLoan" > 0
			  AND (_lo_id IS NULL OR cc."loId" = _lo_id)
			GROUP BY cc."loId"
        ) lo_grp
        JOIN users u ON u._id = lo_grp."loId"
    ),
    -- Pre-aggregate denomination per LO (SUM cannot be nested inside jsonb_agg)
    denom_agg AS (
        SELECT
            d.lo_id,
            CONCAT(u."firstName", ' ', u."lastName")  AS lo_name,
            u."loNo"                                    AS lo_no,
            COALESCE(SUM(d.morning_remittance),   0)    AS morning_remittance,
            COALESCE(SUM(d.afternoon_remittance), 0)    AS afternoon_remittance,
            COALESCE(SUM(d.total_net_collection), 0)    AS total_net_collection,
            COALESCE(SUM(d.bcc_vs_remittances),   0)    AS bcc_vs_remittances,
            MAX(d.status)                               AS status
        FROM denomination d
        JOIN users u ON u._id = d.lo_id
        WHERE d.branch_id = _branch_id
        AND   d.date_added  = _selected_date
        AND   (_lo_id IS NULL OR d.lo_id = _lo_id)
        GROUP BY d.lo_id, u."firstName", u."lastName", u."loNo"
    ),
    denom_lo AS (
        SELECT
            COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'loId',                da.lo_id,
                        'loName',              da.lo_name,
                        'loNo',                da.lo_no,
                        'morningRemittance',   da.morning_remittance,
                        'afternoonRemittance', da.afternoon_remittance,
                        'totalNetCollection',  da.total_net_collection,
                        'bccVsRemittances',    da.bcc_vs_remittances,
                        'status',              da.status
                    )
                    ORDER BY da.lo_no
                ),
                '[]'::jsonb
            ) AS denom_rows
        FROM denom_agg da
    )
    SELECT
        -- Beginning Balance
        v_beginning_balance,
        -- RECEIPTS Dashboard
        v_mcbu,
        v_csf,
        v_loan_daily,
        v_loan_weekly,
        v_admission,
        v_lrf,
        v_cbhb,
        v_add_hospi,
        v_passbook,
        v_other_income,
        v_csf_in,
        v_picture,
        -- RECEIPTS GL
        v_staff_cbu,
        v_staff_principal,
        v_wtax,
        v_other_receipts_gl,
        v_rcpt_gl_detail,
        -- RECEIPTS Unclaimed / FT / Bank
        v_mcbu_unclaimed_in,
        v_ft_in,
        v_bank_withdrawal,
        -- Total Receipts
        v_total_receipts,
        -- PAYMENTS Dashboard
        v_loan_release_no,
        v_loan_release_amount,
        v_mcbu_wd,
        v_csf_wd,
        v_mcbu_ret,
        v_csf_ret,
        -- PAYMENTS GL
        v_staff_loan_release,
        v_mngt_expenses,
        v_cbhb_disbursed,
        v_rebates,
        v_other_payments,
        v_pay_gl_detail,
        -- PAYMENTS Unclaimed / FT / Bank
        v_mcbu_unclaimed_out,
        v_ft_out,
        v_bank_deposits,
        -- Total Payments
        v_total_payments,
        -- Closing Balance
        v_closing_balance,
        -- Loan Release per LO
        (SELECT lo_releases FROM loan_release_lo),
        -- Denomination summary per LO
        (SELECT denom_rows FROM denom_lo);
END;
$function$;

-- fn_get_loan_with_filter(text,date,text,text,text,text,text,text)
CREATE OR REPLACE FUNCTION public.fn_get_loan_with_filter(_filter text, _date_added date, _lo_id text, _group_id text, _branch_id text, _area_id text, _division_id text, _region_id text)
 RETURNS TABLE(_id character varying, code character varying, name character varying, "transactionType" character varying, "loNo" numeric, "groupNo" numeric, occurence character varying, "groupDay" character varying, "activeClients" bigint, "activeBorrowers" bigint, mcbu numeric, "pendingClients" bigint, "totalLoanRelease" numeric, "totalLoanBalance" numeric, "targetLoanCollection" numeric, csf numeric, "admissionCollection" numeric, "lrfCollection" numeric, "cbhbCollection" numeric, "otherPassbookCollection" numeric, "otherPictureCollection" numeric, "csfCollection" numeric, "csfWithdrawal" numeric, "csfReturnAmt" numeric, "otherCollection" numeric)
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
				when _filter = 'group' then MAX(COALESCE(l."groupDay", g.day))::character varying
				else null 
			end "groupDay",
			sum(
				case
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
					when l.status = 'completed' and l.transferred is not true then 1
					else 0
				end
			) "pendingClients",
				sum(case
					when l.status = 'active' then l."amountRelease"
					else 0
				end) as "totalLoanRelease",

			sum(
					case 
						when l.status != 'pending' and l.status != 'tomorrow' then l."loanBalance"
					end
				) "totalLoanBalance",
			
			sum(
				case
					when cc._id is not null then cc."activeLoan"
					else
						case 
							when l.status = 'pending' then 0
							else
								case
									when l."activeLoan" = 0 and l."fullPaymentDate"::date = _date_added then coalesce(l.history->>'activeLoan'::text, '0')::numeric
									else l."activeLoan"
								end
						end
				end
			) filter (where l."startDate"::date <= _date_added) "targetLoanCollection",
			sum ( l."csf" ) "csf",
			sum ( cc."admissionCollection" ) "admissionCollection",
            sum ( cc."lrfCollection" ) "lrfCollection",
 			sum ( cc."cbhbCollection" ) "cbhbCollection",
 			sum ( cc."otherPassbookCollection" ) "otherPassbookCollection",
 			sum ( cc."otherPictureCollection" ) "otherPictureCollection",
 			sum ( cc."csfCollection") "csfCollection",
 			sum ( cc."csfWithdrawal") "csfWithdrawal",
 			sum ( cc."csfReturnAmt" ) "csfReturnAmt",
			sum (
               cc."otherPassbookCollection" + l."otherPictureCollection"
			) "otherCollection"
		from "groups" g
		inner join "users" u on g."loanOfficerId" = u._id and u."transactionType" = g.occurence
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
		
		group by 1, 2, 3, 4, 5, 6, 7
	) o;
	
END;
$function$;

-- fn_get_loan_with_filter_v2(text,text,date,date,text,text,text,text,text,text)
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
			    when _filter = 'group' then MAX(g.day)::character varying
			    else null 
			end "groupDay",
            sum(
                case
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

-- fn_get_payment_collection_chart(date,date,text,text,text,text,text)
CREATE OR REPLACE FUNCTION public.fn_get_payment_collection_chart(p_start_date date, p_end_date date, p_division_id text DEFAULT NULL::text, p_region_id text DEFAULT NULL::text, p_area_id text DEFAULT NULL::text, p_branch_id text DEFAULT NULL::text, p_lo_id text DEFAULT NULL::text)
 RETURNS TABLE(report_date date, "newMember" numeric, "totalReloaner" numeric, "mcbuWithdrawals" numeric, "csfWithdrawals" numeric, "mcbuReturnPerson" numeric, "mcbuCsfReturnAmount" numeric, "mcbuInterest" numeric, "fullyPaymentPerson" numeric, "fullyPaymentAmount" numeric)
 LANGUAGE sql
 STABLE
AS $function$
    SELECT
        d.report_date::date,

        COALESCE(t."currentReleasePerson_New", 0)::numeric,
        COALESCE(t."currentReleasePerson_Rel", 0)::numeric,

        COALESCE(t."mcbuWithdrawal", 0)::numeric,
        COALESCE(t."csfWithdrawal", 0)::numeric,

        COALESCE(t."mcbuReturnNo", 0)::numeric,

        (
            COALESCE(t."mcbuReturn", 0) +
            COALESCE(t."csfReturnAmt", 0)
        )::numeric,

        COALESCE(t."mcbuInterest", 0)::numeric,

        COALESCE(t."fullPaymentPerson", 0)::numeric,
        COALESCE(t."fullPaymentAmount", 0)::numeric

    FROM generate_series(
        p_start_date,
        p_end_date,
        INTERVAL '1 day'
    ) AS d(report_date)

    LEFT JOIN LATERAL (
        SELECT *
        FROM public.fn_get_cash_collection_with_filter_v3(
            'all',
            '_total',
            d.report_date::date,
            d.report_date::date,
            p_lo_id,
            NULL,
            p_branch_id,
            p_area_id,
            p_division_id,
            p_region_id
        )
    ) AS t ON TRUE;
$function$;

-- fn_get_transfer_with_filter(text,date,text,text,text,text,text,text,text,text)
CREATE OR REPLACE FUNCTION public.fn_get_transfer_with_filter(_filter text, _date_added date, _occurence text, _transfer_type text, _lo_id text, _group_id text, _branch_id text, _area_id text, _division_id text, _region_id text)
 RETURNS TABLE(_id character varying, "transactionType" character varying, "activeClients" bigint, mcbu numeric, "activeBorrowers" bigint, "totalLoanRelease" numeric, "totalLoanBalance" numeric, "currentReleasePerson_New" bigint, "currentReleasePerson_Rel" bigint, "currentReleaseAmount" numeric, "mcbuCollection" numeric, "targetLoanCollection" numeric, excess numeric, "actualLoanCollection" numeric, "mcbuWithdrawal" numeric, "mcbuReturnNo" bigint, "mcbuReturn" numeric, "fullPaymentPerson" bigint, "fullPaymentAmount" numeric, mispay bigint, "pastDueNo" bigint, "pastDueAmount" numeric, "pendingClients" bigint, "transferClients" bigint, "transferredClients" bigint, "loanCollectionDaily" numeric, "loanCollectionWeekly" numeric, "groupStatus" text, "isDraft" boolean, "admissionCollection" numeric, "lrfCollection" numeric, "cbhbCollection" numeric, "otherPassbookCollection" numeric, "otherPictureCollection" numeric, "csfCollection" numeric, "csfWithdrawal" numeric, csf numeric, "csfReturnAmt" numeric, "otherCollection" numeric, "otherIncome" numeric, "csfIn" numeric)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY select 
				
				_filter::varchar "_id",
				case 
					when _filter = 'lo' then u."transactionType"
					else 'all'
				end "transactionType",
				sum(
					case 
						when cc.status != 'pending' and cc.status != 'closed' then 1
						when cc.status = 'pending' and cc."loanCycle" > 1 then 1
						else 0
					end
				) "activeClients",
				sum(coalesce (cc.mcbu, 0)) as mcbu,
				sum(
					case 
						when cc.status != 'pending' and cc."loanBalance" > 0 then 1
						when cc.status != 'pending' and cc.status = 'tomorrow' and (cc."loanBalance" = 0 or cc."loanBalance" IS NULL) then 1
						else 0
					end
				) "activeBorrowers",
				sum(cc."amountRelease") "totalLoanRelease",
				sum(
					case 
						when cc.status != 'pending' and cc.status != 'tomorrow' then cc."loanBalance"
					end
				) "totalLoanBalance",
				
				sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc."loanCycle" = 1 then 1 else 0 end) "currentReleasePerson_New",
				sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc."loanCycle" > 1 then 1 else 0 end) "currentReleasePerson_Rel",
				sum(case
					when cc.status = 'tomorrow' and cc.transfer IS NOT true then cc."currentReleaseAmount"
					else 0
				end) "currentReleaseAmount" ,
				sum(coalesce (cc."mcbuCol", 0)) as "mcbuCollection",
				sum( case 
					when cc."paymentCollection" > 0 then cc."activeLoan"
					else 0
				end
				) as "targetLoanCollection",
				sum(coalesce(cc."paymentCollection", 0)) - 
				sum( case 
					when cc."paymentCollection" > 0 then cc."activeLoan"
					else 0
				end
				) "excess",
				sum(coalesce(cc."paymentCollection", 0)) "actualLoanCollection" ,
				sum(coalesce(cc."mcbuWithdrawal", 0)) "mcbuWithdrawal",
				sum(case
					when cc."mcbuReturnAmt" > 0 then 1
					else 0
				end
				) "mcbuReturnNo", 
				sum(coalesce(cc."mcbuReturnAmt", 0)) "mcbuReturn",
				sum(case
					when cc."fullPaymentDate" = _date_added then 1
					else 0
				end) "fullPaymentPerson",
				sum(case
					when cc."fullPaymentDate" = _date_added then cc."fullPayment"
					else 0
				end) "fullPaymentAmount",
				sum(case
					when cc."mispayment" is true then 1
					else 0
				end
				) mispay ,
				sum(case when cc."pastDue" > 0 then 1 else 0  end) "pastDueNo",
				sum(coalesce(cc."pastDue", 0)) "pastDueAmount",
				sum(
				case 
					when cc.status in ('completed') and cc.transferred IS NOT true then 1 else 0
				end
				) "pendingClients",
				sum(case when cc.transfer = true then 1 else 0 end) "transferClients",
				sum(case when cc.transferred = true then 1 else 0 end) "transferredClients",
                coalesce(sum(coalesce(cc."paymentCollection", 0)) filter (where cc."occurence" = 'daily'), 0) "loanCollectionDaily",
    			coalesce(sum(coalesce(cc."paymentCollection", 0)) filter (where cc."occurence" = 'weekly'), 0) "loanCollectionWeekly",
				case when sum(case when cc."groupStatus" = 'pending' then 1 else 0 end) > 0 then 'pending' else 'closed' end "groupStatus",
    			case when sum(case when cc.draft is true then 1 else 0 end) > 0 then true else false end "isDraft",
			coalesce(sum ( cc."admissionCollection" ), 0) "admissionCollection",
            coalesce(sum ( cc."lrfCollection" ), 0) "lrfCollection",
 			coalesce(sum ( cc."cbhbCollection" ), 0) "cbhbCollection",
 			coalesce(sum ( cc."otherPassbookCollection" ), 0) "otherPassbookCollection",
 			coalesce(sum ( cc."otherPictureCollection" ), 0) "otherPictureCollection",
 			coalesce(sum ( cc."csfCollection"), 0 ) "csfCollection",
 			coalesce(sum ( cc."csfWithdrawal"), 0 ) "csfWithdrawal",
 			coalesce(sum ( cc."csf" ) , 0) "csf",
 			coalesce(sum ( cc."csfReturnAmt" ), 0) "csfReturnAmt",
			coalesce(sum (
               cc."otherPassbookCollection" + cc."otherPictureCollection"
			), 0) "otherCollection",
			coalesce( sum (
                  case
					when cc."otherIncome" = 0 then  cc."otherPassbookCollection" + cc."otherPictureCollection"
                    else cc."otherIncome"
				  end
                ), 0) "otherIncome",
			coalesce(sum (cc."csfIn") , 0) "csfIn"
			from "cashCollections" cc
			inner join "cashCollections" cd on cc."oldLoanId" = cd."loanId"
			inner join "users" u on u."_id" = cd."loId"
			inner join "branches" b on b."_id" = cd."branchId"
			inner join "areas" a on a."_id" = b."areaId"
			inner join "divisions" d on d."_id" = b."divisionId"
			inner join "regions" r on r."_id" = b."regionId"
			inner join "groups" g on g."_id" = cd."groupId"
			inner join "client" cl on cl."_id" = cd."clientId"
			where cd.status != 'reject'
			and cd.occurence = _occurence
			and cd."dateAdded" = _date_added
			and (
				case 
					when _transfer_type = 'receiver' then cd.transferred is true
					when _transfer_type = 'giver' then cd.transfer is true
					else false
				end
			)
			and (
				case when _lo_id is not null then cd."loId" = _lo_id else cd."loId" is not null end
					and
				case when _branch_id is not null then cd."branchId" = _branch_id else cd."branchId" is not null end 
					and
				case when _area_id is not null then b."areaId" = _area_id else b."areaId" is not null end 
					and
				case when _region_id is not null then b."regionId" = _region_id else b."regionId" is not null end 
					and
				case when _division_id is not null then b."divisionId" = _division_id else b."divisionId" is not null end 
					and
				case when _group_id is not null then cd."groupId" = _group_id else cd."groupId" is not null end
			)
			
			group by 1, 2;
END;
$function$;

-- fn_get_transfer_with_filter_v2(text,text,date,date,text,text,text,text,text,text,text,text)
CREATE OR REPLACE FUNCTION public.fn_get_transfer_with_filter_v2(_lo_group text, _filter text, _current_date date, _date_added date, _occurence text, _transfer_type text, _lo_id text, _group_id text, _branch_id text, _area_id text, _division_id text, _region_id text)
 RETURNS TABLE(_id character varying, "transactionType" character varying, "activeClients" bigint, mcbu numeric, "activeBorrowers" bigint, "totalLoanRelease" numeric, "totalLoanBalance" numeric, "currentReleasePerson_New" bigint, "currentReleasePerson_Rel" bigint, "currentReleaseAmount" numeric, "mcbuCollection" numeric, "targetLoanCollection" numeric, excess numeric, "actualLoanCollection" numeric, "mcbuWithdrawal" numeric, "mcbuReturnNo" bigint, "mcbuReturn" numeric, "fullPaymentPerson" bigint, "fullPaymentAmount" numeric, mispay bigint, "pastDueNo" bigint, "pastDueAmount" numeric, "pendingClients" bigint, "transferClients" bigint, "transferredClients" bigint, "loanCollectionDaily" numeric, "loanCollectionWeekly" numeric, "groupStatus" text, "isDraft" boolean, "admissionCollection" numeric, "lrfCollection" numeric, "cbhbCollection" numeric, "otherPassbookCollection" numeric, "otherPictureCollection" numeric, "csfCollection" numeric, "csfWithdrawal" numeric, csf numeric, "csfReturnAmt" numeric, "otherCollection" numeric, "otherIncome" numeric, "csfIn" numeric, "addHospitalization" numeric, "mcbuInterest" numeric)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY select 
				
				_filter::varchar "_id",
				case 
					when _filter = 'lo' then u."transactionType"
					else 'all'
				end "transactionType",
				sum(
					case 
						when cc.status != 'pending' and cc.status != 'closed' then 1
						when cc.status = 'pending' and cc."loanCycle" > 1 then 1
						else 0
					end
				) "activeClients",
				sum(coalesce (cc.mcbu, 0)) as mcbu,
				sum(
					case 
						when cc.status != 'pending' and cc."loanBalance" > 0 then 1
						when cc.status != 'pending' and cc.status = 'tomorrow' and (cc."loanBalance" = 0 or cc."loanBalance" IS NULL) then 1
						else 0
					end
				) "activeBorrowers",
				sum(cc."amountRelease") "totalLoanRelease",
				sum(
					case 
						when cc.status != 'pending' and cc.status != 'tomorrow' then cc."loanBalance"
					end
				) "totalLoanBalance",
				
				sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc."loanCycle" = 1 then 1 else 0 end) "currentReleasePerson_New",
				sum(case when cc.status = 'tomorrow' and cc.transfer  IS NOT true and cc."loanCycle" > 1 then 1 else 0 end) "currentReleasePerson_Rel",
				sum(case
					when cc.status = 'tomorrow' and cc.transfer IS NOT true then cc."currentReleaseAmount"
					else 0
				end) "currentReleaseAmount" ,
				sum(coalesce (cc."mcbuCol", 0)) as "mcbuCollection",
				sum(
			
					case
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
					
				) as "targetLoanCollection",
				sum(coalesce(cc."paymentCollection", 0)) - 
				sum( case 
					when cc."paymentCollection" > 0 then cc."activeLoan"
					else 0
				end
				) "excess",
				sum(coalesce(cc."paymentCollection", 0)) "actualLoanCollection" ,
				sum(coalesce(cc."mcbuWithdrawal", 0)) "mcbuWithdrawal",
				sum(case
					when cc."mcbuReturnAmt" > 0 then 1
					else 0
				end
				) "mcbuReturnNo", 
				sum(coalesce(cc."mcbuReturnAmt", 0)) "mcbuReturn",
				sum(case
					when cc."fullPaymentDate" = _date_added then 1
					else 0
				end) "fullPaymentPerson",
				sum(case
					when cc."fullPaymentDate" = _date_added then cc."fullPayment"
					else 0
				end) "fullPaymentAmount",
				sum(case
					when cc."mispayment" is true then 1
					else 0
				end
				) mispay ,
				sum(case when cc."pastDue" > 0 then 1 else 0  end) "pastDueNo",
				sum(coalesce(cc."pastDue", 0)) "pastDueAmount",
				sum(
				case 
					when cc.status in ('completed') and cc.transferred IS NOT true then 1 else 0
				end
				) "pendingClients",
				sum(case when cc.transfer = true then 1 else 0 end) "transferClients",
				sum(case when cc.transferred = true then 1 else 0 end) "transferredClients",
                coalesce(sum(coalesce(cc."paymentCollection", 0)) filter (where cc."occurence" = 'daily'), 0) "loanCollectionDaily",
    			coalesce(sum(coalesce(cc."paymentCollection", 0)) filter (where cc."occurence" = 'weekly'), 0) "loanCollectionWeekly",
				case when sum(case when cc."groupStatus" = 'pending' then 1 else 0 end) > 0 then 'pending' else 'closed' end "groupStatus",
    			case when sum(case when cc.draft is true then 1 else 0 end) > 0 then true else false end "isDraft",
			coalesce(sum ( cc."admissionCollection" ), 0) "admissionCollection",
            coalesce(sum ( cc."lrfCollection" ), 0) "lrfCollection",
 			coalesce(sum ( cc."cbhbCollection" ), 0) "cbhbCollection",
 			coalesce(sum ( cc."otherPassbookCollection" ), 0) "otherPassbookCollection",
 			coalesce(sum ( cc."otherPictureCollection" ), 0) "otherPictureCollection",
 			coalesce(sum ( cc."csfCollection"), 0 ) "csfCollection",
 			coalesce(sum ( cc."csfWithdrawal"), 0 ) "csfWithdrawal",
 			coalesce(sum ( cc."csf" ) , 0) "csf",
 			coalesce(sum ( cc."csfReturnAmt" ), 0) "csfReturnAmt",
			coalesce(sum (
               cc."otherPassbookCollection" + cc."otherPictureCollection"
			), 0) "otherCollection",
			coalesce( sum (
                  case
					when cc."otherIncome" = 0 then  cc."otherPassbookCollection" + cc."otherPictureCollection"
                    else cc."otherIncome"
				  end
                ), 0) "otherIncome",
			coalesce(sum (cc."csfIn") , 0) "csfIn",
			coalesce(sum (cc."addHospitalization"), 0) "addHospitalization",
			CASE 
			        WHEN EXTRACT(MONTH FROM _date_added) = 12 
			        THEN coalesce( sum (cc."mcbuInterest"), 0)
			        ELSE NULL
			    END AS "mcbuInterest"
			from "cashCollections" cc
			inner join "cashCollections" cd on cc."oldLoanId" = cd."loanId"
			inner join "users" u on u."_id" = cd."loId"
			inner join "branches" b on b."_id" = cd."branchId"
			inner join "areas" a on a."_id" = b."areaId"
			inner join "divisions" d on d."_id" = b."divisionId"
			inner join "regions" r on r."_id" = b."regionId"
			inner join "groups" g on g."_id" = cd."groupId"
			inner join "client" cl on cl."_id" = cd."clientId"
			where cd.status != 'reject'
			and cd.occurence = _occurence
			and cd."dateAdded" = _date_added
			and (
				case 
					when _transfer_type = 'receiver' then cd.transferred is true
					when _transfer_type = 'giver' then cd.transfer is true
					else false
				end
			)
			and (
				case when _lo_id is not null then cd."loId" = _lo_id else cd."loId" is not null end
					and
				case when _branch_id is not null then cd."branchId" = _branch_id else cd."branchId" is not null end 
					and
				case when _area_id is not null then b."areaId" = _area_id else b."areaId" is not null end 
					and
				case when _region_id is not null then b."regionId" = _region_id else b."regionId" is not null end 
					and
				case when _division_id is not null then b."divisionId" = _division_id else b."divisionId" is not null end 
					and
				case when _group_id is not null then cd."groupId" = _group_id else cd."groupId" is not null end
			)
			and (
				case
					when _lo_group = 'all' then true
					when _lo_group = 'main' then (u."loNo" >= 1 or u."loNo" <= 10)
					when _lo_group = 'ext' then (u."loNo" > 10)
					else true
				end
			)
			
			group by 1, 2;
END;
$function$;

-- is_date(character varying)
CREATE OR REPLACE FUNCTION public.is_date(s character varying)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
begin
  if s is null then
     return false;
  end if;
  perform s::date;
  return true;
exception when others then
  return false;
end;
$function$;

-- "loans__dateGrantedMonthYear"(loans)
CREATE OR REPLACE FUNCTION public."loans__dateGrantedMonthYear"(c_row loans)
 RETURNS character varying
 LANGUAGE sql
 STABLE
AS $function$
SELECT TO_CHAR(c_row."dateGranted", 'mm/yyyy')
$function$;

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

-- to_numeric_or_null(text)
CREATE OR REPLACE FUNCTION public.to_numeric_or_null(v_input text)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
declare v_numeric numeric default null;
begin
  begin
    v_numeric := v_input::numeric;
  exception when others then
    raise notice 'Invalid numeric value: "%".  Returning NULL.', v_input;
    return null;
  end;
  return v_numeric;
end;
$function$;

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

-- to_timetz_or_null(text)
CREATE OR REPLACE FUNCTION public.to_timetz_or_null(v_input text)
 RETURNS time with time zone
 LANGUAGE plpgsql
AS $function$
declare v_time timetz default null;
begin
  begin
    v_time := v_input::timetz;
  exception when others then
    raise notice 'Invalid timetz value: "%".  Returning NULL.', v_input;
    return null;
  end;
  return v_time;
end;
$function$;

-- trg_client_refresh_group()
CREATE OR REPLACE FUNCTION public.trg_client_refresh_group()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM refresh_group_slots(OLD."groupId");
  PERFORM refresh_group_slots(NEW."groupId");
  RETURN NULL;
END $function$;

-- trg_groups_capacity_refresh()
CREATE OR REPLACE FUNCTION public.trg_groups_capacity_refresh()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM refresh_group_slots(NEW._id);
  RETURN NULL;
END $function$;

-- trg_loans_refresh_group()
CREATE OR REPLACE FUNCTION public.trg_loans_refresh_group()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM refresh_group_slots(OLD."groupId");
  ELSE
    PERFORM refresh_group_slots(NEW."groupId");
    IF TG_OP = 'UPDATE' AND OLD."groupId" IS DISTINCT FROM NEW."groupId" THEN
      PERFORM refresh_group_slots(OLD."groupId");
    END IF;
  END IF;
  RETURN NULL;
END $function$;

-- update_branch_approvals_modified()
CREATE OR REPLACE FUNCTION public.update_branch_approvals_modified()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    NEW."dateModified" = NOW();
    RETURN NEW;
END;
$function$;

-- x_to_number(text)
CREATE OR REPLACE FUNCTION public.x_to_number(text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE STRICT
RETURN CASE WHEN ($1 = '-'::text) THEN (0)::numeric ELSE to_number(translate($1, '()'::text, '<>'::text), '9999999999d99PR'::text) END;

