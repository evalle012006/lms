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
