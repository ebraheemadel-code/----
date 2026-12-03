import { beforeEach, describe, expect, it, vi } from "vitest";

// These tests exercise the in-process store with locally signed test tokens, not the live backend.
vi.stubEnv("SUPABASE_URL", "");
vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "");
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
import { createMockJwt } from "@/integrations/supabase/mock";
import { DEFAULT_HIRING_POLICY } from "@/lib/hiring-policy";
import {
  assignMemberRoleServer,
  createPublicCaptchaChallenge,
  deleteApplicationServer,
  getAdminUsersAndStatusServer,
  getAppAdminBootstrapDone,
  getAuthenticatedWorkspaceSnapshot,
  getPublicJobPosting,
  markNotificationReadServer,
  resetSecurityDbForTests,
  revertPolicyVersionServer,
  submitPublicApplicationServer,
  updateCompanyHandbookServer,
  updateCompanyHiringPolicyServer,
  updateUserRoleByIdServer,
  verifyAndReadPrivateResume,
  verifyBearerRequestUser,
  verifyPublicCaptchaChallenge,
  type AuthenticatedIdentity,
} from "@/lib/security-store.server";
import { POLICY_EDIT_DENIED_MESSAGE } from "@/lib/workspace-auth";

const OWNER: AuthenticatedIdentity = {
  userId: "google-owner-1",
  email: "owner@nukhba.sa",
  fullName: "إبراهيم المالك",
  avatarUrl: null,
};

const VISITOR: AuthenticatedIdentity = {
  userId: "google-visitor-2",
  email: "visitor.outside@gmail.com",
  fullName: "زائر خارجي",
  avatarUrl: null,
};

const HIRING_MGR: AuthenticatedIdentity = {
  userId: "google-hm-3",
  email: "hm@nukhba.sa",
  fullName: "سلمان مدير التوظيف",
  avatarUrl: null,
};

const HR_ADMIN: AuthenticatedIdentity = {
  userId: "google-hr-4",
  email: "hr@nukhba.sa",
  fullName: "نورة مسؤول الموارد",
  avatarUrl: null,
};

function solveArabicMathQuestion(question: string): string {
  const normalized = question
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
  const match = normalized.match(/(\d+)\s*\+\s*(\d+)/);
  if (!match) throw new Error(`Unexpected captcha question: ${question}`);
  return String(Number(match[1]) + Number(match[2]));
}

describe("Nukhba authentication, RBAC, policy versioning, and company ownership", () => {
  beforeEach(() => {
    resetSecurityDbForTests();
  });

  it("rejects unauthenticated Bearer requests and validates valid tokens", async () => {
    await expect(
      verifyBearerRequestUser(
        new Request("http://localhost/api/onboarding-chat", { method: "POST" }),
      ),
    ).rejects.toThrow("Unauthorized");

    await expect(
      verifyBearerRequestUser(
        new Request("http://localhost/api/onboarding-chat", {
          method: "POST",
          headers: { Authorization: "Bearer invalid-token" },
        }),
      ),
    ).rejects.toThrow("Unauthorized");

    const jwt = createMockJwt({
      sub: OWNER.userId,
      email: OWNER.email,
      fullName: OWNER.fullName,
    });
    const verified = await verifyBearerRequestUser(
      new Request("http://localhost/api/onboarding-chat", {
        method: "POST",
        headers: { Authorization: `Bearer ${jwt}` },
      }),
    );
    expect(verified.userId).toBe(OWNER.userId);
    expect(verified.email).toBe(OWNER.email);
  });

  it("isolates company data between the owner Google account and an outside visitor Google account", async () => {
    const ownerSnap = await getAuthenticatedWorkspaceSnapshot(OWNER);
    expect(ownerSnap.hasCompanyMembership).toBe(true);
    expect(ownerSnap.role).toBe("system_admin");
    expect(ownerSnap.activeCompany?.id).toBe("comp-nukhba");
    expect(ownerSnap.companies.length).toBeGreaterThanOrEqual(1);

    const visitorSnap = await getAuthenticatedWorkspaceSnapshot(VISITOR);
    expect(visitorSnap.hasCompanyMembership).toBe(false);
    expect(visitorSnap.hasAssignedRole).toBe(false);
    expect(visitorSnap.roles).toEqual([]);
    expect(visitorSnap.role).toBe("viewer");
    expect(visitorSnap.activeCompany).toBeNull();
    expect(visitorSnap.companies).toHaveLength(0);
    expect(visitorSnap.applications).toHaveLength(0);
    expect(visitorSnap.notifications).toHaveLength(0);
    expect(visitorSnap.auditLogs).toHaveLength(0);

    expect(() =>
      updateCompanyHandbookServer({
        identity: VISITOR,
        companyId: "comp-nukhba",
        handbook: "محاولة تعديل غير مصرح بها",
      }),
    ).toThrow();
  });

  it("bootstraps system_admin once, leaves second Google user without a role, and protects /admin actions", async () => {
    expect(getAppAdminBootstrapDone()).toBe(false);

    const firstSnap = await getAuthenticatedWorkspaceSnapshot(OWNER);
    expect(firstSnap.roles).toEqual(["system_admin"]);
    expect(firstSnap.hasAssignedRole).toBe(true);
    expect(firstSnap.adminBootstrapDone).toBe(true);
    expect(getAppAdminBootstrapDone()).toBe(true);

    // Second regular Google user (not marked visitor) gets NO role after bootstrap_done = true
    const secondUser: AuthenticatedIdentity = {
      userId: "google-second-user",
      email: "colleague@company.com",
      fullName: "موظف جديد",
      avatarUrl: null,
    };
    const secondSnap = await getAuthenticatedWorkspaceSnapshot(secondUser);
    expect(secondSnap.hasAssignedRole).toBe(false);
    expect(secondSnap.roles).toEqual([]);
    expect(secondSnap.hasCompanyMembership).toBe(false);
    expect(secondSnap.adminBootstrapDone).toBe(true);

    // Second user cannot open /admin endpoints or change roles
    await expect(getAdminUsersAndStatusServer(secondUser)).rejects.toThrow();
    await expect(
      updateUserRoleByIdServer({
        identity: secondUser,
        targetUserId: secondUser.userId,
        targetRole: "system_admin",
      }),
    ).rejects.toThrow();

    // First admin signs back in and manages roles via /admin functions
    const reLoginAdmin = await getAuthenticatedWorkspaceSnapshot(OWNER);
    expect(reLoginAdmin.roles).toEqual(["system_admin"]);

    const adminData = await getAdminUsersAndStatusServer(OWNER);
    expect(adminData.systemStatus.adminBootstrapDone).toBe(true);
    expect(adminData.systemStatus.userId).toBe(OWNER.userId);
    expect(
      adminData.users.some((u) => u.userId === secondUser.userId && u.primaryRole === null),
    ).toBe(true);

    const updatedSecond = await updateUserRoleByIdServer({
      identity: OWNER,
      targetUserId: secondUser.userId,
      targetRole: "hr_admin",
      companyId: "comp-nukhba",
    });
    expect(updatedSecond.roles).toEqual(["hr_admin"]);

    const secondAfterGrant = await getAuthenticatedWorkspaceSnapshot(secondUser);
    expect(secondAfterGrant.hasAssignedRole).toBe(true);
    expect(secondAfterGrant.roles).toEqual(["hr_admin"]);
    expect(secondAfterGrant.hasCompanyMembership).toBe(true);
  });

  it("restricts policy & handbook edits to hr_admin/system_admin and records/reverts policy_versions", async () => {
    await getAuthenticatedWorkspaceSnapshot(OWNER);
    assignMemberRoleServer({
      identity: OWNER,
      companyId: "comp-nukhba",
      targetEmail: HIRING_MGR.email,
      targetRole: "hiring_manager",
    });
    assignMemberRoleServer({
      identity: OWNER,
      companyId: "comp-nukhba",
      targetEmail: HR_ADMIN.email,
      targetRole: "hr_admin",
    });

    const hmSnap = await getAuthenticatedWorkspaceSnapshot(HIRING_MGR);
    expect(hmSnap.role).toBe("hiring_manager");
    expect(hmSnap.hasCompanyMembership).toBe(true);

    const hrSnap = await getAuthenticatedWorkspaceSnapshot(HR_ADMIN);
    expect(hrSnap.role).toBe("hr_admin");
    expect(hrSnap.hasCompanyMembership).toBe(true);

    // Hiring manager cannot edit handbook or hiring policies
    expect(() =>
      updateCompanyHandbookServer({
        identity: HIRING_MGR,
        companyId: "comp-nukhba",
        handbook: "تعديل مرفوض من مدير التوظيف",
      }),
    ).toThrow(POLICY_EDIT_DENIED_MESSAGE);

    expect(() =>
      updateCompanyHiringPolicyServer({
        identity: HIRING_MGR,
        companyId: "comp-nukhba",
        hiringPolicy: { ...DEFAULT_HIRING_POLICY, minYearsExperience: 10 },
      }),
    ).toThrow(POLICY_EDIT_DENIED_MESSAGE);

    // HR admin can edit handbook and create a tracked policy version
    const originalHandbook = hmSnap.activeCompany!.handbook;
    const edited = updateCompanyHandbookServer({
      identity: HR_ADMIN,
      companyId: "comp-nukhba",
      handbook: `${originalHandbook}\n\nالقسم 6: قاعدة إضافية من HR`,
      summary: "إضافة قاعدة الموارد البشرية",
    });
    expect(edited.version.changedByEmail).toBe(HR_ADMIN.email);
    expect(edited.version.previousContent).toBe(originalHandbook);

    // Hiring manager still cannot revert policy versions
    expect(() =>
      revertPolicyVersionServer({
        identity: HIRING_MGR,
        companyId: "comp-nukhba",
        versionId: edited.version.id,
      }),
    ).toThrow(POLICY_EDIT_DENIED_MESSAGE);

    // Owner/system_admin can revert back to previous content
    const reverted = revertPolicyVersionServer({
      identity: OWNER,
      companyId: "comp-nukhba",
      versionId: edited.version.id,
    });
    expect(reverted.handbook).toBe(originalHandbook);

    const ownerAfter = await getAuthenticatedWorkspaceSnapshot(OWNER);
    expect(ownerAfter.policyVersions.length).toBe(2);
    expect(ownerAfter.auditLogs.some((l) => l.action === "revert")).toBe(true);
  });

  it("handles per-job public applications with CAPTCHA, rate limiting, private signed URLs, owner notifications, and deletion", async () => {
    const ownerInitial = await getAuthenticatedWorkspaceSnapshot(OWNER);
    const firstJobId = ownerInitial.activeCompany!.jobTemplates[0]!.id;
    const posting = getPublicJobPosting(firstJobId);
    expect(posting).not.toBeNull();
    expect(posting!.jobId).toBe(firstJobId);

    // Bad CAPTCHA answer fails
    const badChallenge = createPublicCaptchaChallenge();
    const badCheck = verifyPublicCaptchaChallenge(badChallenge.token, "999");
    expect(badCheck.ok).toBe(false);

    // Valid CAPTCHA passes and submits application into the job's company
    const goodChallenge = createPublicCaptchaChallenge();
    const answer = solveArabicMathQuestion(goodChallenge.question);
    const cvBytes = new TextEncoder().encode("سيرة ذاتية لمرشح محاسبة خبرة ٦ سنوات في SAP");

    const submitted = await submitPublicApplicationServer({
      jobId: firstJobId,
      applicantName: "أحمد السبيعي",
      applicantEmail: "ahmed@applicant.com",
      applicantPhone: "+966501234567",
      coverNote: "خبرة 6 سنوات",
      cvText: "أحمد السبيعي — محاسب مالي بخبرة 6 سنوات في نظام SAP ومعايير IFRS.",
      fileName: "ahmed-cv.txt",
      mimeType: "text/plain",
      fileBytes: cvBytes,
      clientKey: "test-ip-1",
      captchaToken: goodChallenge.token,
      captchaAnswer: answer,
    });
    expect(submitted.referenceNumber).toMatch(/^NKH-/);

    // Replaying the same CAPTCHA token must fail
    const replayChallenge = createPublicCaptchaChallenge();
    const replayAns = solveArabicMathQuestion(replayChallenge.question);
    expect(verifyPublicCaptchaChallenge(replayChallenge.token, replayAns).ok).toBe(true);
    expect(verifyPublicCaptchaChallenge(replayChallenge.token, replayAns).ok).toBe(false);

    // Owner sees the notification & signed resume URL; outside visitor sees nothing
    const ownerSnap = await getAuthenticatedWorkspaceSnapshot(OWNER);
    expect(ownerSnap.unreadCount).toBe(1);
    expect(ownerSnap.applications).toHaveLength(1);
    const app = ownerSnap.applications[0]!;
    expect(app.companyId).toBe("comp-nukhba");
    expect(app.referenceNumber).toBe(submitted.referenceNumber);

    const tokenMatch = app.signedResumeUrl.match(/token=([^&]+)/);
    expect(tokenMatch?.[1]).toBeTruthy();
    const token = decodeURIComponent(tokenMatch![1]!);

    // Outside visitor cannot read the private signed resume URL
    await getAuthenticatedWorkspaceSnapshot(VISITOR);
    expect(() => verifyAndReadPrivateResume({ token, requesterIdentity: VISITOR })).toThrow();

    // Tampered token fails
    expect(() =>
      verifyAndReadPrivateResume({ token: `${token}tamper`, requesterIdentity: OWNER }),
    ).toThrow();

    // Owner reads the private signed resume URL and logs a 'view' audit event
    const downloaded = verifyAndReadPrivateResume({ token, requesterIdentity: OWNER });
    expect(downloaded.fileName).toBe("ahmed-cv.txt");
    expect(new TextDecoder().decode(downloaded.bytes)).toContain("سيرة ذاتية");

    const ownerAfterView = await getAuthenticatedWorkspaceSnapshot(OWNER);
    expect(ownerAfterView.auditLogs.some((a) => a.action === "upload")).toBe(true);
    expect(ownerAfterView.auditLogs.some((a) => a.action === "view")).toBe(true);

    // Mark notification read
    markNotificationReadServer({
      identity: OWNER,
      companyId: "comp-nukhba",
      notificationId: ownerAfterView.notifications[0]!.id,
    });
    const ownerAfterRead = await getAuthenticatedWorkspaceSnapshot(OWNER);
    expect(ownerAfterRead.unreadCount).toBe(0);

    // Delete application & verify audit log records deletion
    deleteApplicationServer({
      identity: OWNER,
      companyId: "comp-nukhba",
      applicationId: app.id,
    });
    const ownerAfterDelete = await getAuthenticatedWorkspaceSnapshot(OWNER);
    expect(ownerAfterDelete.applications).toHaveLength(0);
    expect(ownerAfterDelete.auditLogs.some((a) => a.action === "delete")).toBe(true);

    // Rate limit blocks excessive submissions from same client IP
    for (let i = 0; i < 4; i++) {
      const ch = createPublicCaptchaChallenge();
      await submitPublicApplicationServer({
        jobId: firstJobId,
        applicantName: `متقدم ${i}`,
        applicantEmail: `app${i}@example.com`,
        applicantPhone: "",
        coverNote: "",
        cvText: "خبرة محاسبية متكاملة في الإقفال الشهري وإعداد القوائم المالية.",
        fileName: "cv.txt",
        mimeType: "text/plain",
        fileBytes: cvBytes,
        clientKey: "test-ip-1",
        captchaToken: ch.token,
        captchaAnswer: solveArabicMathQuestion(ch.question),
      });
    }
    const ch6 = createPublicCaptchaChallenge();
    await expect(
      submitPublicApplicationServer({
        jobId: firstJobId,
        applicantName: "متقدم مكرر",
        applicantEmail: "spam@example.com",
        applicantPhone: "",
        coverNote: "",
        cvText: "نص سيرة تجريبي للتحقق من حد المعدل",
        fileName: "cv.txt",
        mimeType: "text/plain",
        fileBytes: cvBytes,
        clientKey: "test-ip-1",
        captchaToken: ch6.token,
        captchaAnswer: solveArabicMathQuestion(ch6.question),
      }),
    ).rejects.toThrow("تم تجاوز الحد المسموح");
  });
});
