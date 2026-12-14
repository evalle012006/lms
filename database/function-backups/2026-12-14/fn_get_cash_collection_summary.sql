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
