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
