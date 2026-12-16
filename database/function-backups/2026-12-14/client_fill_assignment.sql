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
