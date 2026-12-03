CREATE OR REPLACE FUNCTION public.get_my_portal_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN NULL
    WHEN EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('system_admin', 'hr_admin', 'hiring_manager')
    ) OR EXISTS (
      SELECT 1 FROM public.company_memberships
      WHERE user_id = auth.uid() AND role IN ('system_admin', 'hr_admin', 'hiring_manager')
    ) THEN 'hr'
    ELSE 'applicant'
  END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_my_portal_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_portal_role() TO authenticated;