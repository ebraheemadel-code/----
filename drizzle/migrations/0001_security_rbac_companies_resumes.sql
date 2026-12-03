DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM ('system_admin', 'hr_admin', 'hiring_manager', 'viewer');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS email text NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL DEFAULT 'viewer',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);
GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.companies (
  id text PRIMARY KEY,
  name text NOT NULL,
  department text NOT NULL DEFAULT 'الموارد البشرية والتوظيف',
  hiring_manager text NOT NULL DEFAULT '',
  city_or_ref text NOT NULL DEFAULT 'الرياض',
  closing_notes text NOT NULL DEFAULT '',
  handbook text NOT NULL,
  hiring_policy jsonb NOT NULL DEFAULT '{}'::jsonb,
  owner_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, UPDATE ON public.companies TO authenticated;
GRANT ALL ON public.companies TO service_role;
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.company_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  role public.app_role NOT NULL DEFAULT 'viewer',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.company_memberships TO authenticated;
GRANT ALL ON public.company_memberships TO service_role;
ALTER TABLE public.company_memberships ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role); $$;

CREATE OR REPLACE FUNCTION public.is_company_member(_user_id uuid, _company_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.company_memberships WHERE user_id = _user_id AND company_id = _company_id); $$;

CREATE OR REPLACE FUNCTION public.has_company_role(_user_id uuid, _company_id text, _roles public.app_role[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.company_memberships WHERE user_id = _user_id AND company_id = _company_id AND role = ANY(_roles)); $$;

CREATE TABLE IF NOT EXISTS public.policy_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  policy_type text NOT NULL CHECK (policy_type IN ('handbook', 'hiring_policy')),
  version_number integer NOT NULL,
  changed_by uuid NOT NULL,
  changed_by_name text NOT NULL DEFAULT '',
  changed_by_email text NOT NULL DEFAULT '',
  previous_content text NOT NULL,
  new_content text NOT NULL,
  change_summary text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.policy_versions TO authenticated;
GRANT ALL ON public.policy_versions TO service_role;
ALTER TABLE public.policy_versions ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.job_templates (
  id text PRIMARY KEY,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  title text NOT NULL,
  department text NOT NULL DEFAULT '',
  requirements text NOT NULL,
  handbook text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.job_templates TO authenticated;
GRANT ALL ON public.job_templates TO service_role;
ALTER TABLE public.job_templates ENABLE ROW LEVEL SECURITY;

ALTER TABLE IF EXISTS public.candidates
  ADD COLUMN IF NOT EXISTS company_id text REFERENCES public.companies(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS resume_storage_path text;

ALTER TABLE IF EXISTS public.analyses
  ADD COLUMN IF NOT EXISTS company_id text REFERENCES public.companies(id) ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS public.applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number text NOT NULL UNIQUE,
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id text NOT NULL REFERENCES public.job_templates(id) ON DELETE CASCADE,
  job_title text NOT NULL,
  applicant_name text NOT NULL,
  applicant_email text NOT NULL,
  applicant_phone text NOT NULL DEFAULT '',
  cover_note text NOT NULL DEFAULT '',
  cv_text text NOT NULL,
  resume_storage_path text NOT NULL,
  resume_file_name text NOT NULL,
  resume_mime_type text NOT NULL,
  status text NOT NULL DEFAULT 'new',
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.applications TO authenticated;
GRANT ALL ON public.applications TO service_role;
ALTER TABLE public.applications ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  application_id uuid REFERENCES public.applications(id) ON DELETE CASCADE,
  candidate_name text NOT NULL,
  job_title text NOT NULL,
  reference_number text NOT NULL DEFAULT '',
  resume_storage_path text NOT NULL DEFAULT '',
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated;
GRANT ALL ON public.notifications TO service_role;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id text NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  actor_user_id uuid,
  actor_name text NOT NULL,
  actor_email text NOT NULL DEFAULT '',
  actor_role text NOT NULL,
  action text NOT NULL CHECK (action IN ('upload', 'view', 'create', 'edit', 'delete', 'bulk_delete', 'export', 'purge_expired', 'revert')),
  target_label text NOT NULL,
  details text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.audit_logs TO authenticated;
GRANT ALL ON public.audit_logs TO service_role;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  value boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.app_settings TO authenticated;
GRANT ALL ON public.app_settings TO service_role;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

INSERT INTO public.app_settings (key, value) VALUES ('admin_bootstrap_done', false) ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.bootstrap_first_system_admin(_target_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  _done boolean := false;
  _admin_exists boolean := false;
  _primary_company_id text;
BEGIN
  IF _target_user_id IS NULL THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('nukhba_admin_bootstrap_done'));
  SELECT COALESCE(value, false) INTO _done FROM public.app_settings WHERE key = 'admin_bootstrap_done' FOR UPDATE;
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'system_admin') INTO _admin_exists;
  IF COALESCE(_done, false) OR _admin_exists THEN RETURN false; END IF;
  INSERT INTO public.user_roles (user_id, role) VALUES (_target_user_id, 'system_admin') ON CONFLICT (user_id, role) DO NOTHING;
  SELECT id INTO _primary_company_id FROM public.companies ORDER BY created_at ASC LIMIT 1;
  IF _primary_company_id IS NOT NULL THEN
    INSERT INTO public.company_memberships (company_id, user_id, role) VALUES (_primary_company_id, _target_user_id, 'system_admin') ON CONFLICT (user_id) DO NOTHING;
    UPDATE public.companies SET owner_user_id = COALESCE(owner_user_id, _target_user_id) WHERE id = _primary_company_id;
  END IF;
  INSERT INTO public.app_settings (key, value, updated_at) VALUES ('admin_bootstrap_done', true, now())
  ON CONFLICT (key) DO UPDATE SET value = true, updated_at = now();
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.bootstrap_first_system_admin(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bootstrap_first_system_admin(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.handle_profile_admin_bootstrap()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$ BEGIN PERFORM public.bootstrap_first_system_admin(NEW.id); RETURN NEW; END; $$;
REVOKE EXECUTE ON FUNCTION public.handle_profile_admin_bootstrap() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_profile_created_bootstrap_admin ON public.profiles;
CREATE TRIGGER on_profile_created_bootstrap_admin AFTER INSERT ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.handle_profile_admin_bootstrap();

DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
CREATE POLICY "Users read own profile or system_admin reads all" ON public.profiles FOR SELECT TO authenticated
USING (id = auth.uid() OR public.has_role(auth.uid(), 'system_admin'));

CREATE POLICY "System admins read app settings" ON public.app_settings FOR SELECT TO authenticated
USING (public.has_role(auth.uid(), 'system_admin'));

CREATE POLICY "Users read own roles" ON public.user_roles FOR SELECT TO authenticated
USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'system_admin'));

CREATE POLICY "Members view own company" ON public.companies FOR SELECT TO authenticated
USING (public.is_company_member(auth.uid(), id) OR public.has_role(auth.uid(), 'system_admin'));

CREATE POLICY "Only HR Admin or System Admin update company policies" ON public.companies FOR UPDATE TO authenticated
USING (public.has_company_role(auth.uid(), id, ARRAY['hr_admin', 'system_admin']::public.app_role[]))
WITH CHECK (public.has_company_role(auth.uid(), id, ARRAY['hr_admin', 'system_admin']::public.app_role[]));

CREATE POLICY "Members view company memberships" ON public.company_memberships FOR SELECT TO authenticated
USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'system_admin'));

CREATE POLICY "System admins manage company memberships" ON public.company_memberships FOR ALL TO authenticated
USING (public.has_role(auth.uid(), 'system_admin'))
WITH CHECK (public.has_role(auth.uid(), 'system_admin'));

CREATE POLICY "Members view policy versions" ON public.policy_versions FOR SELECT TO authenticated
USING (public.is_company_member(auth.uid(), company_id));

CREATE POLICY "Authorized admins insert policy versions" ON public.policy_versions FOR INSERT TO authenticated
WITH CHECK (changed_by = auth.uid() AND public.has_company_role(auth.uid(), company_id, ARRAY['hr_admin', 'system_admin']::public.app_role[]));

CREATE POLICY "Members view company jobs" ON public.job_templates FOR SELECT TO authenticated
USING (public.is_company_member(auth.uid(), company_id));

CREATE POLICY "Authorized HR/Admin manage company jobs" ON public.job_templates FOR ALL TO authenticated
USING (public.has_company_role(auth.uid(), company_id, ARRAY['hr_admin', 'system_admin']::public.app_role[]))
WITH CHECK (public.has_company_role(auth.uid(), company_id, ARRAY['hr_admin', 'system_admin']::public.app_role[]));

CREATE POLICY "Authorized HR and Hiring Manager read applications" ON public.applications FOR SELECT TO authenticated
USING (public.has_company_role(auth.uid(), company_id, ARRAY['system_admin', 'hr_admin', 'hiring_manager']::public.app_role[]));

CREATE POLICY "Authorized HR/Admin manage notifications" ON public.notifications FOR ALL TO authenticated
USING (public.has_company_role(auth.uid(), company_id, ARRAY['system_admin', 'hr_admin', 'hiring_manager']::public.app_role[]))
WITH CHECK (public.has_company_role(auth.uid(), company_id, ARRAY['system_admin', 'hr_admin', 'hiring_manager']::public.app_role[]));

CREATE POLICY "Company owner and HR read audit logs" ON public.audit_logs FOR SELECT TO authenticated
USING (public.has_company_role(auth.uid(), company_id, ARRAY['system_admin', 'hr_admin']::public.app_role[]));

CREATE POLICY "Authorized company HR/Hiring Manager read private resumes" ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'resumes' AND public.has_company_role(auth.uid(), split_part(name, '/', 1), ARRAY['system_admin', 'hr_admin', 'hiring_manager']::public.app_role[]));

REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.is_company_member(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_company_member(uuid, text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.has_company_role(uuid, text, public.app_role[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_company_role(uuid, text, public.app_role[]) TO authenticated, service_role;