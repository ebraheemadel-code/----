export type WorkspaceRole = "system_admin" | "hr_admin" | "hiring_manager" | "viewer";

export type WorkspaceModuleId =
  "cv" | "simulator" | "records" | "onboarding" | "jobs" | "notifications" | "companies";

export type WorkspaceAction =
  | "run_analysis"
  | "compare_candidates"
  | "set_hr_decision"
  | "export_report"
  | "view_records"
  | "delete_records"
  | "manage_retention"
  | "view_audit_log"
  | "edit_handbook"
  | "edit_policies"
  | "revert_policies"
  | "manage_jobs"
  | "delete_jobs"
  | "view_applications"
  | "manage_onboarding_tasks"
  | "manage_companies"
  | "manage_members";

export const WORKSPACE_ROLE_META: Record<
  WorkspaceRole,
  {
    label: string;
    shortLabel: string;
    description: string;
  }
> = {
  system_admin: {
    label: "مالك الشركة / مدير النظام (System Admin)",
    shortLabel: "مالك الشركة / مدير النظام",
    description:
      "صلاحيات كاملة لإدارة الشركة، السياسات، التوظيف، الإشعارات، الأعضاء، وسجل التدقيق.",
  },
  hr_admin: {
    label: "مسؤول الموارد البشرية (HR Admin)",
    shortLabel: "مسؤول HR",
    description:
      "فرز السير، تعديل السياسات ودليل الشركة، إدارة الوظائف، مراجعة المتقدمين والسجلات.",
  },
  hiring_manager: {
    label: "مدير التوظيف (Hiring Manager)",
    shortLabel: "مدير التوظيف",
    description: "مراجعة المتقدمين والسير، فرز ومقارنة المرشحين، ومتابعة تأهيل الأسبوع الأول.",
  },
  viewer: {
    label: "مشاهد / زائر خارجي (Viewer)",
    shortLabel: "مشاهد",
    description:
      "عرض محدود للواجهة دون صلاحية تعديل السياسات أو الوصول لملفات وبيانات الشركات الأخرى.",
  },
};

const ROLE_MODULES: Record<WorkspaceRole, ReadonlySet<WorkspaceModuleId>> = {
  system_admin: new Set([
    "cv",
    "simulator",
    "records",
    "onboarding",
    "jobs",
    "notifications",
    "companies",
  ]),
  hr_admin: new Set(["cv", "simulator", "records", "onboarding", "jobs", "notifications"]),
  hiring_manager: new Set(["cv", "simulator", "onboarding", "notifications"]),
  viewer: new Set(["onboarding"]),
};

const ROLE_ACTIONS: Record<WorkspaceRole, ReadonlySet<WorkspaceAction>> = {
  system_admin: new Set([
    "run_analysis",
    "compare_candidates",
    "set_hr_decision",
    "export_report",
    "view_records",
    "delete_records",
    "manage_retention",
    "view_audit_log",
    "edit_handbook",
    "edit_policies",
    "revert_policies",
    "manage_jobs",
    "delete_jobs",
    "view_applications",
    "manage_onboarding_tasks",
    "manage_companies",
    "manage_members",
  ]),
  hr_admin: new Set([
    "run_analysis",
    "compare_candidates",
    "set_hr_decision",
    "export_report",
    "view_records",
    "delete_records",
    "manage_retention",
    "view_audit_log",
    "edit_handbook",
    "edit_policies",
    "revert_policies",
    "manage_jobs",
    "delete_jobs",
    "view_applications",
    "manage_onboarding_tasks",
  ]),
  hiring_manager: new Set([
    "run_analysis",
    "compare_candidates",
    "set_hr_decision",
    "export_report",
    "view_applications",
    "manage_onboarding_tasks",
  ]),
  viewer: new Set([]),
};

export const POLICY_EDIT_DENIED_MESSAGE = "ليس لديك صلاحية لتعديل السياسات";

export function canAccessModule(role: WorkspaceRole | null, moduleId: WorkspaceModuleId): boolean {
  if (!role) return false;
  return ROLE_MODULES[role].has(moduleId);
}

export function canPerformAction(role: WorkspaceRole | null, action: WorkspaceAction): boolean {
  if (!role) return false;
  return ROLE_ACTIONS[role].has(action);
}

export function getPermittedModules(role: WorkspaceRole): WorkspaceModuleId[] {
  return Array.from(ROLE_MODULES[role]);
}
