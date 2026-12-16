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
