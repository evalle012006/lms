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
