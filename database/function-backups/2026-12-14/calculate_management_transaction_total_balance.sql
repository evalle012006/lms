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
