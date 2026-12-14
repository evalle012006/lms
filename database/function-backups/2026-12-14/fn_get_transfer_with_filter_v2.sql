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
