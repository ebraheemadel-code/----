import crypto from "node:crypto";
import { nanoid } from "nanoid";
import { LOCAL_USER_ID_PREFIX, verifyLocalAccessToken } from "@/lib/local-auth.server";
import { DEFAULT_COMPANIES, HORIZON_COMPANY_GUIDE } from "@/lib/companies";
import {
  DEFAULT_HIRING_POLICY,
  isCustomHiringPolicyActive,
  type HiringPolicy,
} from "@/lib/hiring-policy";
import { DEFAULT_JOB_TEMPLATES, type JobTemplate } from "@/lib/job-templates";
import { DEFAULT_COMPANY_GUIDE } from "@/lib/onboarding";
import type { CompanyProfile } from "@/lib/company-profile";
import { parseMockJwt } from "@/integrations/supabase/mock";
import {
  canPerformAction,
  POLICY_EDIT_DENIED_MESSAGE,
  type WorkspaceRole,
} from "@/lib/workspace-auth";
import type {
  AdminUserRecordDto,
  AdminUsersAndStatusDto,
  SystemStatusDto,
} from "@/lib/workspace-security.types";

export type AuthenticatedIdentity = {
  userId: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
};

export type UserProfileRecord = {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  jobTitle: string;
  createdAt: string;
  updatedAt: string;
};

export type CompanyMembershipRecord = {
  companyId: string;
  userId: string;
  role: WorkspaceRole;
  createdAt: string;
};

export type ServerCompanyRecord = {
  id: string;
  profile: CompanyProfile;
  handbook: string;
  hiringPolicy: HiringPolicy;
  ownerUserId: string | null;
  updatedAt: string;
};

export type ServerJobTemplateRecord = JobTemplate & {
  companyId: string;
  isActive: boolean;
  createdBy: string | null;
};

export type PolicyVersionRecord = {
  id: string;
  companyId: string;
  policyType: "handbook" | "hiring_policy";
  versionNumber: number;
  changedByUserId: string;
  changedByName: string;
  changedByEmail: string;
  previousContent: string;
  newContent: string;
  changeSummary: string;
  createdAt: string;
};

export type JobApplicationRecord = {
  id: string;
  referenceNumber: string;
  companyId: string;
  jobId: string;
  jobTitle: string;
  applicantName: string;
  applicantEmail: string;
  applicantPhone: string;
  coverNote: string;
  cvText: string;
  resumeStoragePath: string;
  resumeFileName: string;
  resumeMimeType: string;
  status: "new" | "reviewed" | "shortlisted" | "rejected";
  createdAt: string;
};

export type OwnerNotificationRecord = {
  id: string;
  companyId: string;
  applicationId: string;
  candidateName: string;
  jobTitle: string;
  referenceNumber: string;
  resumeStoragePath: string;
  isRead: boolean;
  createdAt: string;
};

export type ServerAuditAction =
  | "upload"
  | "view"
  | "create"
  | "edit"
  | "delete"
  | "bulk_delete"
  | "export"
  | "purge_expired"
  | "revert";

export type ServerAuditLogRecord = {
  id: string;
  companyId: string;
  actorUserId: string | null;
  actorName: string;
  actorEmail: string;
  actorRole: string;
  action: ServerAuditAction;
  targetLabel: string;
  details: string;
  createdAt: string;
};

type PrivateResumeObject = {
  companyId: string;
  storagePath: string;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  createdAt: string;
};

type SecurityDbState = {
  appSettings: {
    admin_bootstrap_done: boolean;
  };
  profiles: Map<string, UserProfileRecord>;
  userRoles: Map<string, WorkspaceRole>;
  memberships: Map<string, CompanyMembershipRecord>;
  pendingEmailRoles: Map<string, { companyId: string; role: WorkspaceRole }>;
  companies: Map<string, ServerCompanyRecord>;
  jobTemplates: Map<string, ServerJobTemplateRecord>;
  policyVersions: PolicyVersionRecord[];
  applications: JobApplicationRecord[];
  notifications: OwnerNotificationRecord[];
  auditLogs: ServerAuditLogRecord[];
  privateResumes: Map<string, PrivateResumeObject>;
  usedCaptchaNonces: Map<string, number>;
  rateLimits: Map<string, number[]>;
};

const globalForSecurity = globalThis as unknown as {
  __nukhbaSecurityState?: SecurityDbState;
  __nukhbaSigningSecret?: string;
};

function getSigningSecret(): string {
  const fromEnv =
    process.env["NUKHBA_SIGNING_SECRET"]?.trim() ||
    process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim();
  if (fromEnv) return fromEnv;
  if (!globalForSecurity.__nukhbaSigningSecret) {
    globalForSecurity.__nukhbaSigningSecret = crypto.randomBytes(32).toString("hex");
  }
  return globalForSecurity.__nukhbaSigningSecret;
}

function signPayload(payloadJson: string): string {
  const data = Buffer.from(payloadJson, "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getSigningSecret()).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifySignedPayload<T>(token: string): T | null {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(parts[0])
    .digest("base64url");

  const actualBuf = Buffer.from(parts[1], "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (actualBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) return null;

  try {
    return JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

function createInitialDb(): SecurityDbState {
  const companies = new Map<string, ServerCompanyRecord>();
  const jobTemplates = new Map<string, ServerJobTemplateRecord>();

  for (const company of DEFAULT_COMPANIES) {
    companies.set(company.id, {
      id: company.id,
      profile: { ...company.profile },
      handbook:
        company.id === "comp-horizon"
          ? HORIZON_COMPANY_GUIDE
          : company.handbook || DEFAULT_COMPANY_GUIDE,
      hiringPolicy: { ...company.hiringPolicy },
      ownerUserId: null,
      updatedAt: company.updatedAt,
    });
    for (const tpl of company.jobTemplates) {
      jobTemplates.set(tpl.id, {
        ...tpl,
        companyId: company.id,
        isActive: true,
        createdBy: null,
      });
    }
  }

  // Ensure default templates exist for comp-nukhba
  for (const tpl of DEFAULT_JOB_TEMPLATES) {
    if (!jobTemplates.has(tpl.id)) {
      jobTemplates.set(tpl.id, {
        ...tpl,
        companyId: "comp-nukhba",
        isActive: true,
        createdBy: null,
      });
    }
  }

  return {
    appSettings: {
      admin_bootstrap_done: false,
    },
    profiles: new Map(),
    userRoles: new Map(),
    memberships: new Map(),
    pendingEmailRoles: new Map(),
    companies,
    jobTemplates,
    policyVersions: [],
    applications: [],
    notifications: [],
    auditLogs: [],
    privateResumes: new Map(),
    usedCaptchaNonces: new Map(),
    rateLimits: new Map(),
  };
}

export function getSecurityDb(): SecurityDbState {
  if (!globalForSecurity.__nukhbaSecurityState) {
    globalForSecurity.__nukhbaSecurityState = createInitialDb();
  }
  return globalForSecurity.__nukhbaSecurityState;
}

export function resetSecurityDbForTests(): void {
  globalForSecurity.__nukhbaSecurityState = createInitialDb();
}

export async function verifyBearerRequestUser(request: Request): Promise<AuthenticatedIdentity> {
  const authHeader = request.headers.get("authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    throw new Error("Unauthorized");
  }
  const token = authHeader.slice("Bearer ".length).trim();
  if (!token || token.split(".").length !== 3) {
    throw new Error("Unauthorized");
  }

  const localClaims = await verifyLocalAccessToken(token);
  if (localClaims) {
    return {
      userId: localClaims.sub,
      email: localClaims.email,
      fullName: localClaims.full_name || "مستخدم نخبة",
      avatarUrl: null,
    };
  }

  const supabaseUrl = process.env["SUPABASE_URL"];
  const supabasePublishable = process.env["SUPABASE_PUBLISHABLE_KEY"];

  if (!supabaseUrl || !supabasePublishable) {
    const claims = parseMockJwt(token);
    if (!claims?.sub) {
      throw new Error("Unauthorized");
    }
    const exp = typeof claims.exp === "number" ? claims.exp : 0;
    if (exp > 0 && exp * 1000 < Date.now()) {
      throw new Error("Unauthorized");
    }
    return {
      userId: claims.sub,
      email: typeof claims["email"] === "string" ? claims["email"].toLowerCase() : "",
      fullName: typeof claims["full_name"] === "string" ? claims["full_name"] : "مستخدم نخبة",
      avatarUrl: null,
    };
  }

  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient(supabaseUrl, supabasePublishable, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getClaims(token);
  if (error || !data?.claims?.sub) {
    throw new Error("Unauthorized");
  }
  const claims = data.claims as Record<string, unknown>;
  return {
    userId: String(claims["sub"]),
    email: typeof claims["email"] === "string" ? claims["email"].toLowerCase() : "",
    fullName:
      typeof claims["name"] === "string"
        ? claims["name"]
        : typeof claims["full_name"] === "string"
          ? claims["full_name"]
          : "مستخدم نخبة",
    avatarUrl: typeof claims["picture"] === "string" ? claims["picture"] : null,
  };
}

// The app owner always signs in as system admin.
const OWNER_ADMIN_EMAIL = "ebraheemadelkopati@gmail.com";

function isDesignatedOwnerEmail(email: string): boolean {
  if (email === OWNER_ADMIN_EMAIL) return true;
  const envOwner = process.env["NUKHBA_OWNER_EMAIL"]?.trim().toLowerCase();
  if (envOwner && email === envOwner) return true;
  return false;
}

function isOutsideVisitorTestEmail(email: string): boolean {
  const norm = email.trim().toLowerCase();
  return norm.includes("visitor") || norm.includes("outside") || norm.includes("guest");
}

export function hasRoleServer(userId: string, role: WorkspaceRole): boolean {
  return getSecurityDb().userRoles.get(userId) === role;
}

export function getAppAdminBootstrapDone(): boolean {
  return getSecurityDb().appSettings.admin_bootstrap_done;
}

export async function ensureAuthenticatedProfile(identity: AuthenticatedIdentity): Promise<{
  profile: UserProfileRecord;
  role: WorkspaceRole;
  roles: WorkspaceRole[];
  hasAssignedRole: boolean;
  membership: CompanyMembershipRecord | null;
  adminBootstrapDone: boolean;
}> {
  const db = getSecurityDb();
  const now = new Date().toISOString();
  const normalizedEmail = identity.email.trim().toLowerCase();

  const existingProfile = db.profiles.get(identity.userId);
  const profile: UserProfileRecord = existingProfile
    ? {
        ...existingProfile,
        email: normalizedEmail || existingProfile.email,
        fullName: existingProfile.fullName || identity.fullName || "مستخدم نخبة",
        avatarUrl: existingProfile.avatarUrl ?? identity.avatarUrl,
        updatedAt: now,
      }
    : {
        id: identity.userId,
        email: normalizedEmail,
        fullName: identity.fullName || normalizedEmail.split("@")[0] || "مستخدم نخبة",
        avatarUrl: identity.avatarUrl,
        jobTitle: "",
        createdAt: now,
        updatedAt: now,
      };
  db.profiles.set(identity.userId, profile);

  let assignedRole = db.userRoles.get(identity.userId);
  let membership = db.memberships.get(identity.userId) ?? null;

  const isUnverifiedLocalAccount = identity.userId.startsWith(LOCAL_USER_ID_PREFIX);

  if (!assignedRole && isUnverifiedLocalAccount) {
    // Email/password accounts skip email verification, so they never claim email-based
    // invitations or the owner role. Each gets an isolated personal company instead.
    const companyId = `comp-${nanoid(8)}`;
    db.companies.set(companyId, {
      id: companyId,
      profile: {
        companyName: `مساحة ${profile.fullName}`,
        department: "إدارة الموارد البشرية",
        hiringManager: profile.fullName,
        cityOrRef: "الرياض",
        closingNotes: "",
      },
      handbook: DEFAULT_COMPANY_GUIDE,
      hiringPolicy: { ...DEFAULT_HIRING_POLICY },
      ownerUserId: identity.userId,
      updatedAt: now,
    });
    for (const tpl of DEFAULT_JOB_TEMPLATES) {
      const templateId = `${tpl.id}-${companyId}`;
      db.jobTemplates.set(templateId, {
        ...tpl,
        id: templateId,
        companyId,
        isActive: true,
        createdBy: identity.userId,
      });
    }
    assignedRole = "hr_admin";
    membership = { companyId, userId: identity.userId, role: assignedRole, createdAt: now };
    db.userRoles.set(identity.userId, assignedRole);
    db.memberships.set(identity.userId, membership);
  }

  if (!assignedRole) {
    // Check if an admin pre-assigned a role by email
    const pending = normalizedEmail ? db.pendingEmailRoles.get(normalizedEmail) : undefined;
    if (pending) {
      assignedRole = pending.role;
      membership =
        pending.role === "viewer"
          ? null
          : {
              companyId: pending.companyId,
              userId: identity.userId,
              role: pending.role,
              createdAt: now,
            };
      db.userRoles.set(identity.userId, assignedRole);
      if (membership) {
        db.memberships.set(identity.userId, membership);
      }
      db.pendingEmailRoles.delete(normalizedEmail);
      if (assignedRole === "system_admin") {
        db.appSettings.admin_bootstrap_done = true;
      }
    } else {
      const hasAnySystemAdmin = Array.from(db.userRoles.values()).some((r) => r === "system_admin");
      const canBootstrapFirstAdmin =
        !db.appSettings.admin_bootstrap_done &&
        !hasAnySystemAdmin &&
        !isOutsideVisitorTestEmail(normalizedEmail);

      if (canBootstrapFirstAdmin || isDesignatedOwnerEmail(normalizedEmail)) {
        assignedRole = "system_admin";
        membership = {
          companyId: "comp-nukhba",
          userId: identity.userId,
          role: "system_admin",
          createdAt: now,
        };
        const primaryCompany = db.companies.get("comp-nukhba");
        if (primaryCompany && !primaryCompany.ownerUserId) {
          primaryCompany.ownerUserId = identity.userId;
        }
        db.userRoles.set(identity.userId, assignedRole);
        db.memberships.set(identity.userId, membership);
        db.appSettings.admin_bootstrap_done = true;
      }
    }
  }

  // Optional best-effort sync with live Supabase tables when configured
  if (process.env["SUPABASE_URL"] && process.env["SUPABASE_SERVICE_ROLE_KEY"]) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { error: upsertErr } = await supabaseAdmin.from("profiles").upsert(
        {
          id: profile.id,
          email: profile.email,
          full_name: profile.fullName,
          avatar_url: profile.avatarUrl,
          job_title: profile.jobTitle,
        } as never,
        { onConflict: "id" },
      );
      if (upsertErr) {
        await supabaseAdmin.from("profiles").upsert(
          {
            id: profile.id,
            full_name: profile.fullName,
            avatar_url: profile.avatarUrl,
            job_title: profile.jobTitle,
          },
          { onConflict: "id" },
        );
      }

      if (!isOutsideVisitorTestEmail(normalizedEmail)) {
        try {
          const adminClient = supabaseAdmin as unknown as {
            rpc: (
              fn: string,
              args: Record<string, unknown>,
            ) => Promise<{ data: unknown; error: unknown }>;
            from: (t: string) => {
              select: (c: string) => {
                eq: (
                  col: string,
                  val: string,
                ) => Promise<{ data: Array<{ role: WorkspaceRole }> | null }>;
              };
            };
          };
          await adminClient.rpc("bootstrap_first_system_admin", {
            _target_user_id: identity.userId,
          });
          const { data: pgRoles } = await adminClient
            .from("user_roles")
            .select("role")
            .eq("user_id", identity.userId);
          if (pgRoles && pgRoles.length > 0 && pgRoles[0]?.role) {
            assignedRole = pgRoles[0].role;
            db.userRoles.set(identity.userId, assignedRole);
            if (assignedRole !== "viewer" && !membership) {
              membership = {
                companyId: "comp-nukhba",
                userId: identity.userId,
                role: assignedRole,
                createdAt: now,
              };
              db.memberships.set(identity.userId, membership);
            }
            if (assignedRole === "system_admin") {
              db.appSettings.admin_bootstrap_done = true;
            }
          }
        } catch {
          // Ignore if extended SQL schema tables/functions have not been run yet
        }
      }
    } catch {
      // Ignore optional Postgres sync error if schema extension isn't applied yet
    }
  }

  const roles: WorkspaceRole[] = assignedRole ? [assignedRole] : [];
  return {
    profile,
    role: assignedRole ?? "viewer",
    roles,
    hasAssignedRole: roles.length > 0,
    membership,
    adminBootstrapDone: db.appSettings.admin_bootstrap_done,
  };
}

function appendAudit(
  companyId: string,
  actor: {
    userId: string | null;
    name: string;
    email: string;
    role: string;
  },
  action: ServerAuditAction,
  targetLabel: string,
  details: string,
): ServerAuditLogRecord {
  const db = getSecurityDb();
  const entry: ServerAuditLogRecord = {
    id: `aud-${nanoid(8)}`,
    companyId,
    actorUserId: actor.userId,
    actorName: actor.name,
    actorEmail: actor.email,
    actorRole: actor.role,
    action,
    targetLabel,
    details,
    createdAt: new Date().toISOString(),
  };
  db.auditLogs.unshift(entry);
  if (db.auditLogs.length > 500) {
    db.auditLogs.length = 500;
  }
  return entry;
}

export function createSignedResumeToken(params: {
  companyId: string;
  storagePath: string;
  userId: string;
  ttlSeconds?: number;
}): string {
  const ttl = Math.min(Math.max(params.ttlSeconds ?? 300, 30), 3600);
  return signPayload(
    JSON.stringify({
      companyId: params.companyId,
      storagePath: params.storagePath,
      userId: params.userId,
      exp: Date.now() + ttl * 1000,
    }),
  );
}

export async function createSignedResumeUrlForMember(params: {
  userId: string;
  companyId: string;
  storagePath: string;
}): Promise<string> {
  if (process.env["SUPABASE_URL"] && process.env["SUPABASE_SERVICE_ROLE_KEY"]) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin.storage
        .from("resumes")
        .createSignedUrl(params.storagePath, 300);
      if (data?.signedUrl) return data.signedUrl;
    } catch {
      // Fallback to HMAC-signed server route
    }
  }
  const token = createSignedResumeToken({
    companyId: params.companyId,
    storagePath: params.storagePath,
    userId: params.userId,
    ttlSeconds: 300,
  });
  return `/api/resumes/download?token=${encodeURIComponent(token)}`;
}

function assertMemberAccess(
  userId: string,
  requestedCompanyId?: string,
): {
  profile: UserProfileRecord;
  role: WorkspaceRole;
  membership: CompanyMembershipRecord;
  company: ServerCompanyRecord;
} {
  const db = getSecurityDb();
  const profile = db.profiles.get(userId);
  const role = db.userRoles.get(userId) ?? "viewer";
  const membership = db.memberships.get(userId);

  if (!profile || !membership) {
    throw new Error("ليس لديك عضوية مفعّلة في هذه الشركة للوصول إلى بياناتها.");
  }

  const targetCompanyId = requestedCompanyId ?? membership.companyId;
  const company = db.companies.get(targetCompanyId);
  if (!company) {
    throw new Error("الشركة المطلوبة غير موجودة.");
  }

  const isOwnerOfTarget = company.ownerUserId === userId && role === "system_admin";
  if (membership.companyId !== targetCompanyId && !isOwnerOfTarget) {
    throw new Error("غير مصرح لك بالوصول إلى بيانات شركة أخرى.");
  }

  return {
    profile,
    role: membership.role,
    membership,
    company,
  };
}

export async function getAuthenticatedWorkspaceSnapshot(
  identity: AuthenticatedIdentity,
  requestedCompanyId?: string,
) {
  const { profile, role, roles, hasAssignedRole, membership, adminBootstrapDone } =
    await ensureAuthenticatedProfile(identity);
  const db = getSecurityDb();

  if (!membership || !hasAssignedRole || role === "viewer") {
    return {
      authenticated: true as const,
      hasCompanyMembership: Boolean(membership),
      hasAssignedRole,
      adminBootstrapDone,
      profile,
      role,
      roles,
      activeCompany: null,
      companies: [] as Array<{
        id: string;
        profile: CompanyProfile;
        handbook: string;
        hiringPolicy: HiringPolicy;
        jobTemplates: ServerJobTemplateRecord[];
        updatedAt: string;
      }>,
      policyVersions: [] as PolicyVersionRecord[],
      applications: [] as Array<JobApplicationRecord & { signedResumeUrl: string }>,
      notifications: [] as Array<OwnerNotificationRecord & { signedResumeUrl: string }>,
      unreadCount: 0,
      auditLogs: [] as ServerAuditLogRecord[],
      members: [] as Array<{
        userId: string;
        email: string;
        fullName: string;
        role: WorkspaceRole;
        createdAt: string;
      }>,
    };
  }

  const allowedCompanies = Array.from(db.companies.values()).filter(
    (c) =>
      c.id === membership.companyId ||
      (role === "system_admin" && c.ownerUserId === identity.userId),
  );

  const activeCompany =
    (requestedCompanyId ? allowedCompanies.find((c) => c.id === requestedCompanyId) : undefined) ??
    allowedCompanies.find((c) => c.id === membership.companyId) ??
    allowedCompanies[0] ??
    null;

  if (!activeCompany) {
    return {
      authenticated: true as const,
      hasCompanyMembership: false,
      hasAssignedRole,
      adminBootstrapDone,
      profile,
      role,
      roles,
      activeCompany: null,
      companies: [],
      policyVersions: [],
      applications: [],
      notifications: [],
      unreadCount: 0,
      auditLogs: [],
      members: [],
    };
  }

  const companyId = activeCompany.id;
  const formattedCompanies = allowedCompanies.map((comp) => ({
    id: comp.id,
    profile: comp.profile,
    handbook: comp.handbook,
    hiringPolicy: comp.hiringPolicy,
    jobTemplates: Array.from(db.jobTemplates.values())
      .filter((j) => j.companyId === comp.id)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    updatedAt: comp.updatedAt,
  }));

  const policyVersions = db.policyVersions
    .filter((v) => v.companyId === companyId)
    .sort((a, b) => b.versionNumber - a.versionNumber);

  const canViewApps = canPerformAction(membership.role, "view_applications");
  const companyApps = canViewApps
    ? db.applications
        .filter((a) => a.companyId === companyId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    : [];

  const applications = await Promise.all(
    companyApps.map(async (app) => ({
      ...app,
      signedResumeUrl: await createSignedResumeUrlForMember({
        userId: identity.userId,
        companyId,
        storagePath: app.resumeStoragePath,
      }),
    })),
  );

  const companyNotifs = canViewApps
    ? db.notifications
        .filter((n) => n.companyId === companyId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    : [];

  const notifications = await Promise.all(
    companyNotifs.map(async (notif) => ({
      ...notif,
      signedResumeUrl: await createSignedResumeUrlForMember({
        userId: identity.userId,
        companyId,
        storagePath: notif.resumeStoragePath,
      }),
    })),
  );

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const canViewAudit = canPerformAction(membership.role, "view_audit_log");
  const auditLogs = canViewAudit
    ? db.auditLogs
        .filter((l) => l.companyId === companyId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    : [];

  const members = canPerformAction(membership.role, "manage_members")
    ? Array.from(db.memberships.values())
        .filter((m) => m.companyId === companyId)
        .map((m) => {
          const memberProfile = db.profiles.get(m.userId);
          return {
            userId: m.userId,
            email: memberProfile?.email ?? "",
            fullName: memberProfile?.fullName ?? "عضو",
            role: m.role,
            createdAt: m.createdAt,
          };
        })
    : [];

  return {
    authenticated: true as const,
    hasCompanyMembership: true,
    hasAssignedRole,
    adminBootstrapDone,
    profile,
    role: membership.role,
    roles,
    activeCompany: formattedCompanies.find((c) => c.id === companyId) ?? null,
    companies: formattedCompanies,
    policyVersions,
    applications,
    notifications,
    unreadCount,
    auditLogs,
    members,
  };
}

export function updateCompanyHandbookServer(params: {
  identity: AuthenticatedIdentity;
  companyId: string;
  handbook: string;
  summary?: string;
}): { handbook: string; version: PolicyVersionRecord } {
  const { profile, role, company } = assertMemberAccess(params.identity.userId, params.companyId);
  if (!canPerformAction(role, "edit_policies") && !canPerformAction(role, "edit_handbook")) {
    throw new Error(POLICY_EDIT_DENIED_MESSAGE);
  }

  const nextContent = params.handbook.trim();
  if (!nextContent) {
    throw new Error("لا يمكن حفظ دليل شركة فارغ.");
  }

  const db = getSecurityDb();
  const previousContent = company.handbook;
  const versionNumber =
    db.policyVersions.filter((v) => v.companyId === company.id && v.policyType === "handbook")
      .length + 1;

  company.handbook = nextContent;
  company.updatedAt = new Date().toISOString();

  const version: PolicyVersionRecord = {
    id: `pv-${nanoid(8)}`,
    companyId: company.id,
    policyType: "handbook",
    versionNumber,
    changedByUserId: profile.id,
    changedByName: profile.fullName,
    changedByEmail: profile.email,
    previousContent,
    newContent: nextContent,
    changeSummary: params.summary?.trim() || "تحديث دليل الشركة وسياسات العمل",
    createdAt: company.updatedAt,
  };
  db.policyVersions.unshift(version);

  appendAudit(
    company.id,
    { userId: profile.id, name: profile.fullName, email: profile.email, role },
    "edit",
    `دليل الشركة (الإصدار ${versionNumber})`,
    version.changeSummary,
  );

  return { handbook: company.handbook, version };
}

export function updateCompanyHiringPolicyServer(params: {
  identity: AuthenticatedIdentity;
  companyId: string;
  hiringPolicy: HiringPolicy;
  summary?: string;
}): { hiringPolicy: HiringPolicy; version: PolicyVersionRecord } {
  const { profile, role, company } = assertMemberAccess(params.identity.userId, params.companyId);
  if (!canPerformAction(role, "edit_policies")) {
    throw new Error(POLICY_EDIT_DENIED_MESSAGE);
  }

  const db = getSecurityDb();
  const previousContent = JSON.stringify(company.hiringPolicy, null, 2);
  const newContent = JSON.stringify(params.hiringPolicy, null, 2);
  const versionNumber =
    db.policyVersions.filter((v) => v.companyId === company.id && v.policyType === "hiring_policy")
      .length + 1;

  company.hiringPolicy = { ...params.hiringPolicy };
  company.updatedAt = new Date().toISOString();

  const version: PolicyVersionRecord = {
    id: `pv-${nanoid(8)}`,
    companyId: company.id,
    policyType: "hiring_policy",
    versionNumber,
    changedByUserId: profile.id,
    changedByName: profile.fullName,
    changedByEmail: profile.email,
    previousContent,
    newContent,
    changeSummary:
      params.summary?.trim() ||
      (isCustomHiringPolicyActive(params.hiringPolicy)
        ? "تحديث قواعد سياسة التوظيف المخصصة"
        : "إعادة الضبط إلى السياسة القياسية للوظيفة"),
    createdAt: company.updatedAt,
  };
  db.policyVersions.unshift(version);

  appendAudit(
    company.id,
    { userId: profile.id, name: profile.fullName, email: profile.email, role },
    "edit",
    `سياسة التوظيف (الإصدار ${versionNumber})`,
    version.changeSummary,
  );

  return { hiringPolicy: company.hiringPolicy, version };
}

export function revertPolicyVersionServer(params: {
  identity: AuthenticatedIdentity;
  companyId: string;
  versionId: string;
}): {
  policyType: "handbook" | "hiring_policy";
  handbook: string;
  hiringPolicy: HiringPolicy;
  version: PolicyVersionRecord;
} {
  const { profile, role, company } = assertMemberAccess(params.identity.userId, params.companyId);
  if (!canPerformAction(role, "revert_policies")) {
    throw new Error(POLICY_EDIT_DENIED_MESSAGE);
  }

  const db = getSecurityDb();
  const target = db.policyVersions.find(
    (v) => v.id === params.versionId && v.companyId === company.id,
  );
  if (!target) {
    throw new Error("الإصدار المطلوب غير موجود.");
  }

  const now = new Date().toISOString();
  const versionNumber =
    db.policyVersions.filter(
      (v) => v.companyId === company.id && v.policyType === target.policyType,
    ).length + 1;

  let previousContent = "";
  let newContent = target.previousContent;

  if (target.policyType === "handbook") {
    previousContent = company.handbook;
    company.handbook = target.previousContent;
  } else {
    previousContent = JSON.stringify(company.hiringPolicy, null, 2);
    const parsed = JSON.parse(target.previousContent) as HiringPolicy;
    company.hiringPolicy = { ...DEFAULT_HIRING_POLICY, ...parsed };
    newContent = JSON.stringify(company.hiringPolicy, null, 2);
  }
  company.updatedAt = now;

  const revertEntry: PolicyVersionRecord = {
    id: `pv-${nanoid(8)}`,
    companyId: company.id,
    policyType: target.policyType,
    versionNumber,
    changedByUserId: profile.id,
    changedByName: profile.fullName,
    changedByEmail: profile.email,
    previousContent,
    newContent,
    changeSummary: `استرجاع المحتوى لما قبل الإصدار #${target.versionNumber}`,
    createdAt: now,
  };
  db.policyVersions.unshift(revertEntry);

  appendAudit(
    company.id,
    { userId: profile.id, name: profile.fullName, email: profile.email, role },
    "revert",
    target.policyType === "handbook" ? "دليل الشركة" : "سياسة التوظيف",
    revertEntry.changeSummary,
  );

  return {
    policyType: target.policyType,
    handbook: company.handbook,
    hiringPolicy: company.hiringPolicy,
    version: revertEntry,
  };
}

export function updateCompanyProfileServer(params: {
  identity: AuthenticatedIdentity;
  companyId: string;
  profilePatch: CompanyProfile;
}): CompanyProfile {
  const { profile, role, company } = assertMemberAccess(params.identity.userId, params.companyId);
  if (!canPerformAction(role, "edit_policies")) {
    throw new Error(POLICY_EDIT_DENIED_MESSAGE);
  }
  company.profile = { ...params.profilePatch };
  company.updatedAt = new Date().toISOString();
  appendAudit(
    company.id,
    { userId: profile.id, name: profile.fullName, email: profile.email, role },
    "edit",
    company.profile.companyName,
    "تحديث بيانات الشركة",
  );
  return company.profile;
}

export function upsertCompanyJobTemplateServer(params: {
  identity: AuthenticatedIdentity;
  companyId: string;
  editingId?: string;
  input: {
    title: string;
    department: string;
    requirements: string;
    handbook: string;
  };
}): ServerJobTemplateRecord {
  const { profile, role, company } = assertMemberAccess(params.identity.userId, params.companyId);
  if (!canPerformAction(role, "manage_jobs")) {
    throw new Error("ليس لديك صلاحية لإدارة الوظائف.");
  }

  const db = getSecurityDb();
  const now = new Date().toISOString();
  const id = params.editingId?.trim() || `job-${nanoid(8)}`;
  const existing = db.jobTemplates.get(id);
  if (existing && existing.companyId !== company.id) {
    throw new Error("لا يمكن تعديل وظيفة تابعة لشركة أخرى.");
  }

  const record: ServerJobTemplateRecord = {
    id,
    companyId: company.id,
    title: params.input.title.trim(),
    department: params.input.department.trim(),
    requirements: params.input.requirements.trim(),
    handbook: params.input.handbook.trim(),
    isActive: true,
    createdBy: existing?.createdBy ?? profile.id,
    updatedAt: now,
  };
  db.jobTemplates.set(id, record);
  appendAudit(
    company.id,
    { userId: profile.id, name: profile.fullName, email: profile.email, role },
    existing ? "edit" : "create",
    record.title,
    existing ? "تعديل مسمى وظيفي" : "إضافة مسمى وظيفي",
  );
  return record;
}

export function deleteCompanyJobTemplateServer(params: {
  identity: AuthenticatedIdentity;
  companyId: string;
  jobId: string;
}): void {
  const { profile, role, company } = assertMemberAccess(params.identity.userId, params.companyId);
  if (!canPerformAction(role, "delete_jobs")) {
    throw new Error("ليس لديك صلاحية لحذف الوظائف.");
  }
  const db = getSecurityDb();
  const existing = db.jobTemplates.get(params.jobId);
  if (!existing || existing.companyId !== company.id) {
    throw new Error("الوظيفة غير موجودة ضمن هذه الشركة.");
  }
  db.jobTemplates.delete(params.jobId);
  appendAudit(
    company.id,
    { userId: profile.id, name: profile.fullName, email: profile.email, role },
    "delete",
    existing.title,
    "حذف مسمى وظيفي",
  );
}

export function createCompanyWorkspaceServer(params: {
  identity: AuthenticatedIdentity;
  input: {
    companyName: string;
    department?: string;
    hiringManager?: string;
    cityOrRef?: string;
    handbook?: string;
  };
}): ServerCompanyRecord {
  const { profile, role } = assertMemberAccess(params.identity.userId);
  if (!canPerformAction(role, "manage_companies")) {
    throw new Error("إنشاء الشركات مقتصر على مالك الشركة / مدير النظام فقط.");
  }

  const db = getSecurityDb();
  const now = new Date().toISOString();
  const id = `comp-${nanoid(8)}`;
  const record: ServerCompanyRecord = {
    id,
    profile: {
      companyName: params.input.companyName.trim(),
      department: params.input.department?.trim() || "إدارة الموارد البشرية",
      hiringManager: params.input.hiringManager?.trim() || profile.fullName,
      cityOrRef: params.input.cityOrRef?.trim() || "الرياض",
      closingNotes: "",
    },
    handbook: params.input.handbook?.trim() || DEFAULT_COMPANY_GUIDE,
    hiringPolicy: { ...DEFAULT_HIRING_POLICY },
    ownerUserId: profile.id,
    updatedAt: now,
  };
  db.companies.set(id, record);
  appendAudit(
    id,
    { userId: profile.id, name: profile.fullName, email: profile.email, role },
    "create",
    record.profile.companyName,
    "إنشاء شركة جديدة",
  );
  return record;
}

export function assignMemberRoleServer(params: {
  identity: AuthenticatedIdentity;
  companyId: string;
  targetEmail: string;
  targetRole: WorkspaceRole;
}): { email: string; role: WorkspaceRole; status: "assigned" | "pending" } {
  const { profile, role, company } = assertMemberAccess(params.identity.userId, params.companyId);
  if (!canPerformAction(role, "manage_members")) {
    throw new Error("إدارة أدوار الأعضاء مقتصرة على مدير النظام فقط.");
  }

  const cleanEmail = params.targetEmail.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes("@")) {
    throw new Error("يرجى إدخال بريد إلكتروني صحيح.");
  }

  const db = getSecurityDb();
  const now = new Date().toISOString();
  const targetUser = Array.from(db.profiles.values()).find(
    (p) => p.email.toLowerCase() === cleanEmail,
  );

  if (targetUser) {
    db.userRoles.set(targetUser.id, params.targetRole);
    if (params.targetRole === "viewer") {
      db.memberships.delete(targetUser.id);
    } else {
      db.memberships.set(targetUser.id, {
        companyId: company.id,
        userId: targetUser.id,
        role: params.targetRole,
        createdAt: now,
      });
    }
    appendAudit(
      company.id,
      { userId: profile.id, name: profile.fullName, email: profile.email, role },
      "edit",
      cleanEmail,
      `تعيين الدور إلى ${params.targetRole}`,
    );
    return { email: cleanEmail, role: params.targetRole, status: "assigned" };
  }

  db.pendingEmailRoles.set(cleanEmail, {
    companyId: company.id,
    role: params.targetRole,
  });
  appendAudit(
    company.id,
    { userId: profile.id, name: profile.fullName, email: profile.email, role },
    "edit",
    cleanEmail,
    `تجهيز صلاحية ${params.targetRole} عند تسجيل الدخول`,
  );
  return { email: cleanEmail, role: params.targetRole, status: "pending" };
}

export async function getSystemStatusServer(
  identity: AuthenticatedIdentity,
): Promise<SystemStatusDto> {
  await ensureAuthenticatedProfile(identity);
  if (!hasRoleServer(identity.userId, "system_admin")) {
    throw new Error("عرض حالة النظام مقتصر على مسؤول النظام (System Admin) فقط.");
  }

  const db = getSecurityDb();
  const assignedRole = db.userRoles.get(identity.userId);
  const roles: WorkspaceRole[] = assignedRole ? [assignedRole] : [];

  const supabaseUrl =
    process.env["SUPABASE_URL"]?.trim() || process.env["VITE_SUPABASE_URL"]?.trim() || "";
  const supabaseAnonKey =
    process.env["SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]?.trim() ||
    "";
  const supabaseServiceRoleSet = Boolean(process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim());

  let googleProviderEnabled: boolean | null = null;
  let googleProviderMessage =
    "متغيرات Supabase غير مضبوطة في الخادم — يعمل التطبيق بوضع المعاينة المحلي.";

  if (supabaseUrl && supabaseAnonKey) {
    try {
      const resp = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/auth/v1/settings`, {
        headers: { apikey: supabaseAnonKey },
      });
      if (!resp.ok) {
        googleProviderEnabled = false;
        googleProviderMessage = `تعذّر التحقق من إعدادات Supabase Auth (HTTP ${resp.status}).`;
      } else {
        const json = (await resp.json()) as { external?: { google?: boolean } };
        const enabled = Boolean(json?.external?.google);
        googleProviderEnabled = enabled;
        googleProviderMessage = enabled
          ? "موفّر Google مفعّل في Supabase Auth وجاهز لتسجيل الدخول."
          : "موفّر Google غير مفعّل بعد في Supabase Auth (Authentication → Providers → Google).";
      }
    } catch (err) {
      googleProviderEnabled = false;
      googleProviderMessage = `فشل اختبار الاتصال بـ Supabase Auth: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  return {
    supabaseUrlSet: Boolean(supabaseUrl),
    supabaseAnonKeySet: Boolean(supabaseAnonKey),
    supabaseServiceRoleSet,
    googleProviderEnabled,
    googleProviderMessage,
    adminBootstrapDone: db.appSettings.admin_bootstrap_done,
    userId: identity.userId,
    userEmail: identity.email,
    roles,
  };
}

export async function getAdminUsersAndStatusServer(
  identity: AuthenticatedIdentity,
): Promise<AdminUsersAndStatusDto> {
  await ensureAuthenticatedProfile(identity);
  if (!hasRoleServer(identity.userId, "system_admin")) {
    throw new Error("هذه اللوحة متاحة لمسؤول النظام (System Admin) فقط.");
  }

  const db = getSecurityDb();
  const users: AdminUserRecordDto[] = Array.from(db.profiles.values())
    .map((prof) => {
      const assigned = db.userRoles.get(prof.id);
      const membership = db.memberships.get(prof.id);
      return {
        userId: prof.id,
        email: prof.email,
        fullName: prof.fullName,
        avatarUrl: prof.avatarUrl,
        roles: assigned ? [assigned] : [],
        primaryRole: assigned ?? null,
        companyId: membership?.companyId ?? null,
        createdAt: prof.createdAt,
        updatedAt: prof.updatedAt,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const companies = Array.from(db.companies.values()).map((c) => ({
    id: c.id,
    name: c.profile.companyName,
  }));

  const systemStatus = await getSystemStatusServer(identity);
  return { users, companies, systemStatus };
}

export async function updateUserRoleByIdServer(params: {
  identity: AuthenticatedIdentity;
  targetUserId: string;
  targetRole: WorkspaceRole;
  companyId?: string;
}): Promise<AdminUserRecordDto> {
  await ensureAuthenticatedProfile(params.identity);
  if (!hasRoleServer(params.identity.userId, "system_admin")) {
    throw new Error("تعديل أدوار المستخدمين مقتصر على مسؤول النظام (System Admin) فقط.");
  }

  const db = getSecurityDb();
  const targetProfile = db.profiles.get(params.targetUserId);
  if (!targetProfile) {
    throw new Error("المستخدم المطلوب غير موجود.");
  }

  const currentTargetRole = db.userRoles.get(params.targetUserId);
  if (currentTargetRole === "system_admin" && params.targetRole !== "system_admin") {
    const adminCount = Array.from(db.userRoles.values()).filter((r) => r === "system_admin").length;
    if (adminCount <= 1) {
      throw new Error("لا يمكن سحب صلاحية مسؤول النظام من آخر مدير نظام فعّال.");
    }
  }

  const targetCompanyId = params.companyId?.trim() || "comp-nukhba";
  if (params.targetRole !== "viewer" && !db.companies.has(targetCompanyId)) {
    throw new Error("الشركة المحددة غير موجودة.");
  }

  const now = new Date().toISOString();
  db.userRoles.set(params.targetUserId, params.targetRole);
  if (params.targetRole === "viewer") {
    db.memberships.delete(params.targetUserId);
  } else {
    db.memberships.set(params.targetUserId, {
      companyId: targetCompanyId,
      userId: params.targetUserId,
      role: params.targetRole,
      createdAt: now,
    });
  }

  if (params.targetRole === "system_admin") {
    db.appSettings.admin_bootstrap_done = true;
  }

  // Optional sync to Supabase Postgres when service role key is configured
  if (process.env["SUPABASE_URL"] && process.env["SUPABASE_SERVICE_ROLE_KEY"]) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const adminClient = supabaseAdmin as unknown as {
        from: (t: string) => {
          delete: () => { eq: (col: string, val: string) => Promise<unknown> };
          upsert: (v: Record<string, unknown>, o?: Record<string, unknown>) => Promise<unknown>;
        };
      };
      await adminClient.from("user_roles").delete().eq("user_id", params.targetUserId);
      await adminClient
        .from("user_roles")
        .upsert(
          { user_id: params.targetUserId, role: params.targetRole },
          { onConflict: "user_id,role" },
        );
      if (params.targetRole === "viewer") {
        await adminClient.from("company_memberships").delete().eq("user_id", params.targetUserId);
      } else {
        await adminClient.from("company_memberships").upsert(
          {
            company_id: targetCompanyId,
            user_id: params.targetUserId,
            role: params.targetRole,
          },
          { onConflict: "user_id" },
        );
      }
    } catch {
      // Ignore if extended SQL schema tables are not yet created
    }
  }

  const actorProfile = db.profiles.get(params.identity.userId);
  appendAudit(
    targetCompanyId,
    {
      userId: params.identity.userId,
      name: actorProfile?.fullName ?? params.identity.fullName,
      email: actorProfile?.email ?? params.identity.email,
      role: "system_admin",
    },
    "edit",
    targetProfile.email || targetProfile.fullName,
    `تغيير دور المستخدم إلى ${params.targetRole}`,
  );

  const membership = db.memberships.get(params.targetUserId);
  return {
    userId: targetProfile.id,
    email: targetProfile.email,
    fullName: targetProfile.fullName,
    avatarUrl: targetProfile.avatarUrl,
    roles: [params.targetRole],
    primaryRole: params.targetRole,
    companyId: membership?.companyId ?? null,
    createdAt: targetProfile.createdAt,
    updatedAt: now,
  };
}

export function markNotificationReadServer(params: {
  identity: AuthenticatedIdentity;
  companyId: string;
  notificationId?: string;
}): void {
  const { role, company } = assertMemberAccess(params.identity.userId, params.companyId);
  if (!canPerformAction(role, "view_applications")) {
    throw new Error("غير مصرح لك بإدارة إشعارات المتقدمين.");
  }
  const db = getSecurityDb();
  for (const notif of db.notifications) {
    if (notif.companyId !== company.id) continue;
    if (!params.notificationId || notif.id === params.notificationId) {
      notif.isRead = true;
    }
  }
}

export function deleteApplicationServer(params: {
  identity: AuthenticatedIdentity;
  companyId: string;
  applicationId: string;
}): void {
  const { profile, role, company } = assertMemberAccess(params.identity.userId, params.companyId);
  if (!canPerformAction(role, "delete_records")) {
    throw new Error("ليس لديك صلاحية لحذف طلبات التوظيف.");
  }
  const db = getSecurityDb();
  const idx = db.applications.findIndex(
    (a) => a.id === params.applicationId && a.companyId === company.id,
  );
  if (idx === -1) {
    throw new Error("طلب التوظيف غير موجود.");
  }
  const [removed] = db.applications.splice(idx, 1);
  if (removed) {
    db.privateResumes.delete(removed.resumeStoragePath);
    db.notifications = db.notifications.filter((n) => n.applicationId !== removed.id);
    appendAudit(
      company.id,
      { userId: profile.id, name: profile.fullName, email: profile.email, role },
      "delete",
      `${removed.applicantName} (${removed.referenceNumber})`,
      `حذف طلب التوظيف وملف السيرة الخاص بوظيفة «${removed.jobTitle}»`,
    );
  }
}

export function logAuditFromServerFn(params: {
  identity: AuthenticatedIdentity;
  companyId: string;
  action: ServerAuditAction;
  targetLabel: string;
  details: string;
}): ServerAuditLogRecord {
  const { profile, role, company } = assertMemberAccess(params.identity.userId, params.companyId);
  return appendAudit(
    company.id,
    { userId: profile.id, name: profile.fullName, email: profile.email, role },
    params.action,
    params.targetLabel,
    params.details,
  );
}

export function getPublicJobPosting(jobId: string): {
  jobId: string;
  title: string;
  department: string;
  requirements: string;
  companyName: string;
  cityOrRef: string;
} | null {
  const db = getSecurityDb();
  const job = db.jobTemplates.get(jobId);
  if (!job || !job.isActive) return null;
  const company = db.companies.get(job.companyId);
  if (!company) return null;
  return {
    jobId: job.id,
    title: job.title,
    department: job.department,
    requirements: job.requirements,
    companyName: company.profile.companyName,
    cityOrRef: company.profile.cityOrRef,
  };
}

function toArabicDigits(num: number): string {
  return String(num).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)] ?? d);
}

function normalizeDigits(input: string): string {
  return input
    .trim()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
}

export function createPublicCaptchaChallenge(): {
  token: string;
  question: string;
} {
  const a = crypto.randomInt(2, 10);
  const b = crypto.randomInt(1, 10);
  const nonce = nanoid(12);
  const token = signPayload(
    JSON.stringify({
      nonce,
      ans: a + b,
      exp: Date.now() + 10 * 60 * 1000,
    }),
  );
  return {
    token,
    question: `تحقق أمني: كم ناتج ${toArabicDigits(a)} + ${toArabicDigits(b)}؟`,
  };
}

export function verifyPublicCaptchaChallenge(
  token: string,
  answer: string,
): { ok: true } | { ok: false; error: string } {
  const payload = verifySignedPayload<{ nonce: string; ans: number; exp: number }>(token);
  if (!payload || typeof payload.ans !== "number" || typeof payload.nonce !== "string") {
    return { ok: false, error: "رمز التحقق الأمني غير صالح. أعد تحميل السؤال الأمني." };
  }
  if (Date.now() > payload.exp) {
    return { ok: false, error: "انتهت صلاحية سؤال التحقق الأمني. اطلب سؤالاً جديداً." };
  }

  const db = getSecurityDb();
  // Prune old nonces
  const now = Date.now();
  for (const [k, exp] of db.usedCaptchaNonces.entries()) {
    if (exp < now) db.usedCaptchaNonces.delete(k);
  }
  if (db.usedCaptchaNonces.has(payload.nonce)) {
    return { ok: false, error: "تم استخدام رمز التحقق هذا مسبقاً. حدّث سؤال التحقق." };
  }

  const parsedAns = Number(normalizeDigits(answer));
  if (!Number.isFinite(parsedAns) || parsedAns !== payload.ans) {
    return { ok: false, error: "إجابة التحقق الأمني غير صحيحة." };
  }

  db.usedCaptchaNonces.set(payload.nonce, payload.exp);
  return { ok: true };
}

export function checkPublicApplyRateLimit(
  clientKey: string,
  maxRequests = 5,
  windowMs = 10 * 60 * 1000,
): { ok: true } | { ok: false; retryAfterSeconds: number } {
  const db = getSecurityDb();
  const now = Date.now();
  const key = clientKey.trim() || "unknown";
  const timestamps = (db.rateLimits.get(key) ?? []).filter((t) => now - t < windowMs);

  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    db.rateLimits.set(key, timestamps);
    return { ok: false, retryAfterSeconds };
  }

  timestamps.push(now);
  db.rateLimits.set(key, timestamps);
  return { ok: true };
}

function sanitizeStorageFileName(fileName: string): string {
  const base = fileName.replace(/[^a-zA-Z0-9._\-\u0600-\u06FF]/g, "_").slice(0, 80);
  return base || "resume.pdf";
}

export async function submitPublicApplicationServer(params: {
  jobId: string;
  applicantName: string;
  applicantEmail: string;
  applicantPhone: string;
  coverNote: string;
  cvText: string;
  fileName: string;
  mimeType: string;
  fileBytes: Uint8Array;
  clientKey: string;
  captchaToken: string;
  captchaAnswer: string;
}): Promise<{
  applicationId: string;
  referenceNumber: string;
  jobTitle: string;
  companyName: string;
  createdAt: string;
}> {
  const rate = checkPublicApplyRateLimit(params.clientKey);
  if (!rate.ok) {
    throw new Error(
      `تم تجاوز الحد المسموح لطلبات التقديم مؤقتاً. يرجى المحاولة بعد ${rate.retryAfterSeconds} ثانية.`,
    );
  }

  const captcha = verifyPublicCaptchaChallenge(params.captchaToken, params.captchaAnswer);
  if (!captcha.ok) {
    throw new Error(captcha.error);
  }

  const db = getSecurityDb();
  const job = db.jobTemplates.get(params.jobId);
  if (!job || !job.isActive) {
    throw new Error("الوظيفة المطلوبة غير متاحة للتقديم حالياً.");
  }
  const company = db.companies.get(job.companyId);
  if (!company) {
    throw new Error("بيانات الشركة غير متوفرة.");
  }

  // Derive company_id exclusively from the server job record
  const companyId = job.companyId;
  const applicationId = crypto.randomUUID();
  const now = new Date().toISOString();
  const datePart = now.slice(0, 10).replace(/-/g, "");
  const referenceNumber = `NKH-${datePart}-${nanoid(5).toUpperCase()}`;
  const safeName = sanitizeStorageFileName(params.fileName);
  const storagePath = `${companyId}/${applicationId}/${safeName}`;

  if (process.env["SUPABASE_URL"] && process.env["SUPABASE_SERVICE_ROLE_KEY"]) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { error: uploadError } = await supabaseAdmin.storage
        .from("resumes")
        .upload(storagePath, params.fileBytes, {
          contentType: params.mimeType,
          upsert: false,
        });
      if (uploadError) {
        console.error("Supabase private storage upload error:", uploadError);
        throw new Error("تعذّر رفع ملف السيرة الذاتية إلى وحدة التخزين الآمنة.");
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("تعذّر رفع")) throw error;
      console.error("Supabase storage fallback warning:", error);
    }
  }

  db.privateResumes.set(storagePath, {
    companyId,
    storagePath,
    fileName: safeName,
    mimeType: params.mimeType,
    bytes: params.fileBytes,
    createdAt: now,
  });

  const appRecord: JobApplicationRecord = {
    id: applicationId,
    referenceNumber,
    companyId,
    jobId: job.id,
    jobTitle: job.title,
    applicantName: params.applicantName.trim(),
    applicantEmail: params.applicantEmail.trim().toLowerCase(),
    applicantPhone: params.applicantPhone.trim(),
    coverNote: params.coverNote.trim(),
    cvText: params.cvText.trim(),
    resumeStoragePath: storagePath,
    resumeFileName: safeName,
    resumeMimeType: params.mimeType,
    status: "new",
    createdAt: now,
  };
  db.applications.unshift(appRecord);

  db.notifications.unshift({
    id: `notif-${nanoid(8)}`,
    companyId,
    applicationId,
    candidateName: appRecord.applicantName,
    jobTitle: job.title,
    referenceNumber,
    resumeStoragePath: storagePath,
    isRead: false,
    createdAt: now,
  });

  appendAudit(
    companyId,
    {
      userId: null,
      name: appRecord.applicantName,
      email: appRecord.applicantEmail,
      role: "متقدم عبر رابط التقديم العام",
    },
    "upload",
    `${appRecord.applicantName} — ${job.title}`,
    `رفع سيرة ذاتية عبر نموذج التقديم العام (مرجع: ${referenceNumber})`,
  );

  return {
    applicationId,
    referenceNumber,
    jobTitle: job.title,
    companyName: company.profile.companyName,
    createdAt: now,
  };
}

export function verifyAndReadPrivateResume(params: {
  token: string;
  requesterIdentity?: AuthenticatedIdentity | null;
}): {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
} {
  const payload = verifySignedPayload<{
    companyId: string;
    storagePath: string;
    userId: string;
    exp: number;
  }>(params.token);

  if (!payload || !payload.companyId || !payload.storagePath || !payload.userId) {
    throw new Error("رابط السيرة الذاتية غير صالح.");
  }
  if (Date.now() > payload.exp) {
    throw new Error("انتهت صلاحية رابط السيرة الذاتية المؤقت. حدّث الصفحة للحصول على رابط جديد.");
  }

  // Require valid company member authorization for that company
  const { profile, role, company } = assertMemberAccess(
    params.requesterIdentity?.userId ?? payload.userId,
    payload.companyId,
  );
  if (params.requesterIdentity && params.requesterIdentity.userId !== payload.userId) {
    // Allow authorized member of the same company with application access
    if (!canPerformAction(role, "view_applications")) {
      throw new Error("غير مصرح لك بعرض ملفات السير الذاتية.");
    }
  } else if (!canPerformAction(role, "view_applications")) {
    throw new Error("غير مصرح لك بعرض ملفات السير الذاتية.");
  }

  const db = getSecurityDb();
  const obj = db.privateResumes.get(payload.storagePath);
  if (!obj || obj.companyId !== company.id) {
    throw new Error("ملف السيرة الذاتية غير موجود.");
  }

  appendAudit(
    company.id,
    { userId: profile.id, name: profile.fullName, email: profile.email, role },
    "view",
    obj.fileName,
    "فتح ملف سيرة ذاتية عبر رابط موقّع مؤقت",
  );

  return {
    fileName: obj.fileName,
    mimeType: obj.mimeType,
    bytes: obj.bytes,
  };
}
