import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Component, useEffect, useState, type ChangeEvent, type ReactNode } from "react";
import { nanoid } from "nanoid";
import {
  analyzeCvBatch,
  type AnalysisResult,
  type BatchCandidateResult,
  type CriterionBreakdownItem,
  type PolicyComplianceItem,
} from "@/lib/analyze.functions";
import { extractCvText, ocrPdfPageImages } from "@/lib/cv-file.functions";
import {
  CV_FILE_ACCEPT,
  getCvFileExtension,
  isLikelyUnreadablePdfText,
  MAX_CV_FILE_BYTES,
  MAX_CV_TEXT_LENGTH,
  normalizeCvText,
  readFileAsBase64,
  SCANNED_PDF_ERROR_MESSAGE,
} from "@/lib/cv-file";
import { extractScannedPdfWithOcr } from "@/lib/pdf-ocr";
import {
  buildRecommendationSummary,
  copyTextSafely,
  formatCandidateReport,
  getAutoDecision,
  getHrDecisionLabel,
  HR_DECISION_OPTIONS,
  MIN_CV_LENGTH,
  MIN_REQUIREMENTS_LENGTH,
  validateCandidateNameForSave,
  validateScreeningInputs,
  type HrDecisionStatus,
  type ScreeningValidationResult,
} from "@/lib/cv-decision";
import { redactCandidatePiiForModel } from "@/lib/pii-redaction";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { OnboardingAssistant } from "@/components/onboarding-assistant";
import { Week1OnboardingChecklist } from "@/components/week1-onboarding-checklist";
import { JobTemplatesAdmin } from "@/components/job-templates-admin";
import { HiringPolicyPanel } from "@/components/hiring-policy-panel";
import { CandidateAnswerSimulator } from "@/components/candidate-answer-simulator";
import { CandidateComparisonPanel } from "@/components/candidate-comparison-panel";
import { PdfExportDialog } from "@/components/pdf-export-dialog";
import { ProtectedRecordsVault } from "@/components/protected-records-vault";
import { GoogleAuthGate } from "@/components/google-auth-gate";
import { CompanyAdminPanel } from "@/components/company-admin-panel";
import { NotificationsPanel } from "@/components/notifications-panel";
import { PolicyVersionsPanel } from "@/components/policy-versions-panel";
import { supabase } from "@/integrations/supabase/client";
import { upsertUserProfileFromUser } from "@/lib/supabase-profile-sync";
import { saveCompanyProfile, type CompanyProfile } from "@/lib/company-profile";
import {
  DEFAULT_HIRING_POLICY,
  isCustomHiringPolicyActive,
  saveHiringPolicy,
  type HiringPolicy,
} from "@/lib/hiring-policy";
import {
  DEFAULT_JOB_TEMPLATES,
  type JobTemplate,
  type JobTemplateInput,
} from "@/lib/job-templates";
import {
  appendAuditLog,
  DEFAULT_PRIVACY_SETTINGS,
  loadAuditLogs,
  loadPrivacySettings,
  savePrivacySettings,
  type AuditActionType,
  type AuditLogEntry,
  type PrivacySettings,
} from "@/lib/privacy-governance";
import {
  buildVaultCandidateRecord,
  getVaultStatusSummary,
  saveEncryptedRecordsDelta,
  type UnlockedVaultSession,
  type VaultSimulatorRecord,
  type VaultStatusSummary,
} from "@/lib/records-vault";
import {
  canAccessModule,
  canPerformAction,
  POLICY_EDIT_DENIED_MESSAGE,
  WORKSPACE_ROLE_META,
  type WorkspaceModuleId,
} from "@/lib/workspace-auth";
import {
  assignCompanyMemberRoleAction,
  createCompanyWorkspaceAction,
  deleteCompanyApplicationAction,
  deleteCompanyJobTemplateAction,
  getAuthenticatedWorkspace,
  logCompanyAuditAction,
  markNotificationReadAction,
  revertPolicyVersion,
  saveCompanyProfileAction,
  updateCompanyHandbook,
  updateCompanyHiringPolicy,
  upsertCompanyJobTemplateAction,
} from "@/lib/workspace-security.functions";
import type { ApplicationDto, WorkspaceSnapshotDto } from "@/lib/workspace-security.types";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  AlertTriangle,
  Archive,
  Bell,
  BookOpenCheck,
  BriefcaseBusiness,
  Building2,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Columns3,
  Copy,
  EyeOff,
  FileDown,
  FileSearch,
  Loader2,
  Lock,
  LogOut,
  Plus,
  Quote,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserRoundCheck,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { saveCandidateAnalysis } from "@/lib/records.functions";
import { AccountControls } from "@/components/account-controls";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "نخبة — منصة فرز السير الذاتية وتأهيل الموظفين" },
      {
        name: "description",
        content:
          "حلّل السير الذاتية وفق معايير الوظيفة وسياسة التوظيف للشركة، قارن المرشحين واحفظ النتائج بأمان، وأدر تأهيل الموظفين الجدد باللغة العربية.",
      },
      { property: "og:title", content: "نخبة — فرز السير الذاتية وتأهيل الموظفين" },
      {
        property: "og:description",
        content:
          "منصة عربية متكاملة لفرز السير الذاتية، المقارنة المجهولة، إدارة الشركات المتعددة، وتهيئة الموظفين الجدد.",
      },
      { property: "og:type", content: "website" },
      { property: "og:image", content: "/og-image.jpg" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: "/og-image.jpg" },
    ],
  }),
  component: IndexWithBoundary,
});

type QueuedCandidate = {
  id: string;
  candidateName: string;
  cv: string;
};

type AcceptedCandidate = {
  candidateName: string;
  jobTitle: string;
  matchScore: number;
  onboarding: AnalysisResult["onboarding"];
};

class ScreeningErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; errorMessage: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      errorMessage:
        error instanceof Error && error.message
          ? error.message
          : "حدث عطل غير متوقع أثناء عرض الواجهة.",
    };
  }

  override componentDidCatch(error: unknown) {
    console.error("ScreeningErrorBoundary caught error", error);
  }

  override render() {
    if (this.state.hasError) {
      return (
        <main className="min-h-screen bg-background px-5 py-16">
          <div className="mx-auto max-w-xl rounded-2xl border bg-card p-6 shadow-soft text-center space-y-4">
            <AlertTriangle className="mx-auto size-10 text-destructive" />
            <h1 className="font-display text-2xl text-foreground">تعذّر عرض جزء من الصفحة</h1>
            <p className="text-sm text-muted-foreground">{this.state.errorMessage}</p>
            <Button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: "" })}
            >
              <RotateCcw className="size-4" /> إعادة المحاولة
            </Button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

function IndexWithBoundary() {
  return (
    <ScreeningErrorBoundary>
      <Index />
    </ScreeningErrorBoundary>
  );
}

const SAMPLE = {
  candidateName: "عمر حسن",
  title: DEFAULT_JOB_TEMPLATES[0]?.title ?? "محاسب مالي أول",
  requirements:
    DEFAULT_JOB_TEMPLATES[0]?.requirements ??
    `- بكالوريوس محاسبة أو مالية\n- خبرة لا تقل عن 5 سنوات في المحاسبة العامة والإقفال الشهري\n- إتقان برنامج SAP أو Oracle وExcel المتقدم\n- معرفة بمعايير IFRS وضريبة القيمة المضافة\n- شهادة SOCPA أو CMA ميزة إضافية\n- مهارات تواصل وإعداد تقارير للإدارة`,
  cv: `عمر حسن\nمحاسب | الرياض\n\nالخبرات:\n- محاسب عام، شركة الأفق التجارية (2019 - الآن): إعداد القيود اليومية، الإقفال الشهري، تسويات البنوك، إعداد إقرارات ضريبة القيمة المضافة.\n- محاسب مبتدئ، مكتب الدقة للمراجعة (2017 - 2019): المساعدة في أعمال المراجعة الخارجية للعملاء.\n\nالتعليم:\n- بكالوريوس محاسبة، جامعة الملك سعود، 2017\n\nالمهارات:\n- Oracle Financials، Excel متقدم (Pivot, Power Query)\n- معرفة جيدة بمعايير IFRS\n- اللغة الإنجليزية: جيد جداً`,
  handbook: DEFAULT_JOB_TEMPLATES[0]?.handbook ?? "",
};

const SAMPLE_BATCH_CANDIDATES: QueuedCandidate[] = [
  {
    id: "sample-1",
    candidateName: "عمر حسن",
    cv: SAMPLE.cv,
  },
  {
    id: "sample-2",
    candidateName: "سارة المنصور",
    cv: `سارة المنصور\nأخصائية محاسبة | جدة\n\nالخبرات:\n- محاسبة مالية، مؤسسة النماء للتجارة (2022 - الآن): إدخال الفواتير، متابعة الموردين، إعداد تقارير المصروفات.\n\nالتعليم:\n- بكالوريوس إدارة أعمال، 2021\n\nالمهارات:\n- Excel، برامج محاسبية محلية\n- اللغة العربية: اللغة الأم\n- اللغة الإنجليزية: مبتدئ`,
  },
  {
    id: "sample-3",
    candidateName: "خالد العتيبي",
    cv: `خالد العتيبي\nمحاسب إداري | الدمام\n\nالخبرات:\n- محاسب تكاليف، شركة المدار الصناعية (2020 - الآن): إعداد قيود الإقفال الشهري، مطابقة الحسابات البنكية، تقارير ضريبة القيمة المضافة.\n\nالتعليم:\n- بكالوريوس مالية، 2019\n- شهادة CMA (الجزء الأول)\n\nالمهارات:\n- SAP، Excel المتقدم، معايير IFRS\n- اللغة الإنجليزية: جيد`,
  },
];

function inferCandidateName(cvText: string, fallbackIndex: number): string {
  const firstLine = cvText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length >= 2 && line.length <= 60);
  return firstLine || `مرشح ${fallbackIndex}`;
}

function Index() {
  const [authChecked, setAuthChecked] = useState(false);
  const [hasAuthSession, setHasAuthSession] = useState(false);
  const [workspaceSnapshot, setWorkspaceSnapshot] = useState<WorkspaceSnapshotDto | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [activeModule, setActiveModule] = useState<WorkspaceModuleId>("cv");
  const [requestedCompanyId, setRequestedCompanyId] = useState<string | undefined>(undefined);
  const [draftHiringPolicy, setDraftHiringPolicy] = useState<HiringPolicy>(DEFAULT_HIRING_POLICY);

  const analyzeBatch = useServerFn(analyzeCvBatch);
  const extractText = useServerFn(extractCvText);
  const runServerPdfOcr = useServerFn(ocrPdfPageImages);
  const saveAnalysis = useServerFn(saveCandidateAnalysis);

  const fetchWorkspaceFn = useServerFn(getAuthenticatedWorkspace);
  const updateHandbookFn = useServerFn(updateCompanyHandbook);
  const updateHiringPolicyFn = useServerFn(updateCompanyHiringPolicy);
  const revertPolicyFn = useServerFn(revertPolicyVersion);
  const saveCompanyProfileFn = useServerFn(saveCompanyProfileAction);
  const upsertJobFn = useServerFn(upsertCompanyJobTemplateAction);
  const deleteJobFn = useServerFn(deleteCompanyJobTemplateAction);
  const createCompanyFn = useServerFn(createCompanyWorkspaceAction);
  const assignMemberRoleFn = useServerFn(assignCompanyMemberRoleAction);
  const markNotifReadFn = useServerFn(markNotificationReadAction);
  const deleteApplicationFn = useServerFn(deleteCompanyApplicationAction);
  const logAuditFn = useServerFn(logCompanyAuditAction);

  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(
    DEFAULT_JOB_TEMPLATES[0]?.id ?? null,
  );
  const [handbookOpen, setHandbookOpen] = useState(false);

  const [vaultSession, setVaultSession] = useState<UnlockedVaultSession | null>(null);
  const [vaultStatus, setVaultStatus] = useState<VaultStatusSummary>({
    initialized: false,
    roleDefaults: { owner: true, hr: true },
    pendingCount: 0,
    hasEncryptedData: false,
  });
  const [vaultRecordIdMap, setVaultRecordIdMap] = useState<Record<string, string>>({});

  const [privacySettings, setPrivacySettings] = useState<PrivacySettings>(DEFAULT_PRIVACY_SETTINGS);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [anonymousMode, setAnonymousMode] = useState(false);
  const [uploadConsentAccepted, setUploadConsentAccepted] = useState(false);

  const [f, setF] = useState(() => {
    const initial = DEFAULT_JOB_TEMPLATES[0];
    return {
      candidateName: "",
      title: initial?.title ?? "محاسب مالي أول",
      requirements: initial?.requirements ?? "",
      cv: "",
      handbook: initial?.handbook ?? "",
    };
  });

  const [candidateQueue, setCandidateQueue] = useState<QueuedCandidate[]>([]);
  const [validationError, setValidationError] = useState<Extract<
    ScreeningValidationResult,
    { ok: false }
  > | null>(null);
  const [loading, setLoading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [extractStatus, setExtractStatus] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<BatchCandidateResult[]>([]);
  const [selectedResultId, setSelectedResultId] = useState<string | null>(null);
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [showAllDetails, setShowAllDetails] = useState(false);
  const [simulatorCandidateId, setSimulatorCandidateId] = useState<string | null>(null);
  const [hrDecisions, setHrDecisions] = useState<Record<string, HrDecisionStatus>>({});
  const [hrNotes, setHrNotes] = useState<Record<string, string>>({});
  const [hrFilter, setHrFilter] = useState<"all" | HrDecisionStatus>("all");
  const [pdfDialogOpen, setPdfDialogOpen] = useState(false);
  const [pdfTargetCandidateId, setPdfTargetCandidateId] = useState<string | null>(null);
  const [savingMap, setSavingMap] = useState<Record<string, boolean>>({});
  const [savedMap, setSavedMap] = useState<Record<string, string>>({});
  const [saveErrorMap, setSaveErrorMap] = useState<Record<string, string>>({});
  const [acceptedCandidate, setAcceptedCandidate] = useState<AcceptedCandidate | null>(null);

  const activeCompany = workspaceSnapshot?.activeCompany ?? null;
  const companies = workspaceSnapshot?.companies ?? [];
  const templates: JobTemplate[] = activeCompany?.jobTemplates ?? [];
  const hiringPolicy = draftHiringPolicy;
  const companyProfile: CompanyProfile = activeCompany?.profile ?? {
    companyName: "نخبة",
    department: "إدارة الموارد البشرية",
    hiringManager: "مسؤول التوظيف",
    cityOrRef: "الرياض",
    closingNotes: "",
  };

  const refreshVaultStatus = () => {
    setVaultStatus(getVaultStatusSummary());
  };

  const refreshWorkspace = async (companyIdOverride?: string) => {
    const targetCompanyId = companyIdOverride ?? requestedCompanyId;
    setWorkspaceLoading(true);
    setWorkspaceError(null);
    try {
      const snapshot = await fetchWorkspaceFn({
        data: targetCompanyId ? { companyId: targetCompanyId } : undefined,
      });
      setWorkspaceSnapshot(snapshot);
      if (snapshot.activeCompany) {
        setDraftHiringPolicy(snapshot.activeCompany.hiringPolicy);
        const firstTpl = snapshot.activeCompany.jobTemplates[0];
        setSelectedTemplateId((prev) => {
          const stillExists =
            prev && snapshot.activeCompany?.jobTemplates.some((item) => item.id === prev);
          return stillExists ? prev : (firstTpl?.id ?? null);
        });
        if (firstTpl) {
          setF((prev) =>
            prev.requirements.trim()
              ? prev
              : {
                  ...prev,
                  title: firstTpl.title,
                  requirements: firstTpl.requirements,
                  handbook: firstTpl.handbook,
                },
          );
        }
      }
      if (!canAccessModule(snapshot.role, activeModule)) {
        setActiveModule(canAccessModule(snapshot.role, "cv") ? "cv" : "onboarding");
      }
    } catch (err) {
      console.error("[Nukhba Workspace Sync Error]", err);
      setWorkspaceError(
        err instanceof Error ? err.message : "تعذّر تحميل مساحة العمل والتحقق من الصلاحيات.",
      );
    } finally {
      setWorkspaceLoading(false);
    }
  };

  const recordAudit = (action: AuditActionType, targetLabel: string, details: string) => {
    if (!workspaceSnapshot || !activeCompany) return;
    const actorName = workspaceSnapshot.profile.fullName || "مستخدم النظام";
    const actorRoleLabel = WORKSPACE_ROLE_META[workspaceSnapshot.role].shortLabel;
    const updated = appendAuditLog({
      actorName,
      actorRoleLabel,
      companyId: activeCompany.id,
      action,
      targetLabel,
      details,
    });
    setAuditLogs(updated);
    void logAuditFn({
      data: {
        companyId: activeCompany.id,
        action,
        targetLabel,
        details,
      },
    })
      .then((serverEntry) => {
        setWorkspaceSnapshot((prev) =>
          prev
            ? {
                ...prev,
                auditLogs: [serverEntry, ...prev.auditLogs].slice(0, 200),
              }
            : prev,
        );
      })
      .catch(() => {
        // Ignore transient audit log sync errors
      });
  };

  useEffect(() => {
    try {
      const loadedPrivacy = loadPrivacySettings();
      setPrivacySettings(loadedPrivacy);
      setAnonymousMode(loadedPrivacy.anonymousReviewDefault);
      setAuditLogs(loadAuditLogs());
      setVaultStatus(getVaultStatusSummary());
    } catch {
      // Safe fallback to defaults if browser storage is restricted
    }

    let active = true;
    void supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        const loggedIn = Boolean(data.session);
        setHasAuthSession(loggedIn);
        setAuthChecked(true);
        if (loggedIn && data.session) {
          void upsertUserProfileFromUser(data.session.user)
            .catch(() => undefined)
            .then(() => refreshWorkspace());
        }
      })
      .catch(() => {
        if (active) setAuthChecked(true);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      const loggedIn = Boolean(session);
      setHasAuthSession(loggedIn);
      setAuthChecked(true);
      if (loggedIn && session) {
        void upsertUserProfileFromUser(session.user).then(() => refreshWorkspace());
      } else {
        setWorkspaceSnapshot(null);
        setVaultSession(null);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const switchActiveCompany = (companyId: string) => {
    const target = companies.find((c) => c.id === companyId);
    if (!target) return;
    setRequestedCompanyId(companyId);
    saveCompanyProfile(target.profile);
    saveHiringPolicy(target.hiringPolicy);
    setDraftHiringPolicy(target.hiringPolicy);

    const firstTpl = target.jobTemplates[0];
    setSelectedTemplateId(firstTpl?.id ?? null);
    setF({
      candidateName: "",
      title: firstTpl?.title ?? "",
      requirements: firstTpl?.requirements ?? "",
      cv: "",
      handbook: firstTpl?.handbook ?? "",
    });
    setCandidateQueue([]);
    setResults([]);
    setSelectedCompareIds([]);
    setAcceptedCandidate(null);
    void refreshWorkspace(companyId);
    toast.success(`تم التبديل إلى شركة «${target.profile.companyName}»`);
  };

  const applyTemplate = (template: JobTemplate) => {
    setSelectedTemplateId(template.id);
    setF((prev) => ({
      ...prev,
      title: template.title,
      requirements: template.requirements,
      handbook: template.handbook || prev.handbook,
    }));
    setValidationError(null);
  };

  const handleTemplateSelect = (value: string) => {
    if (value === "__custom__") {
      setSelectedTemplateId(null);
      return;
    }
    const found = templates.find((item) => item.id === value);
    if (found) {
      applyTemplate(found);
    }
  };

  const handleSaveTemplate = async (
    input: JobTemplateInput,
    editingId?: string,
  ): Promise<JobTemplate> => {
    if (!activeCompany) {
      throw new Error("لا توجد شركة نشطة لحفظ الوظيفة.");
    }
    const saved = await upsertJobFn({
      data: {
        companyId: activeCompany.id,
        ...(editingId ? { editingId } : {}),
        input,
      },
    });
    await refreshWorkspace(activeCompany.id);
    if (selectedTemplateId === saved.id) {
      setF((prev) => ({
        ...prev,
        title: saved.title,
        requirements: saved.requirements,
        handbook: saved.handbook || prev.handbook,
      }));
    }
    return saved;
  };

  const handleDeleteTemplate = async (id: string) => {
    if (!activeCompany) return;
    await deleteJobFn({ data: { companyId: activeCompany.id, jobId: id } });
    if (selectedTemplateId === id) {
      setSelectedTemplateId(null);
    }
    await refreshWorkspace(activeCompany.id);
  };

  const handleResetTemplates = async () => {
    if (!activeCompany) return;
    for (const tpl of DEFAULT_JOB_TEMPLATES) {
      await upsertJobFn({
        data: {
          companyId: activeCompany.id,
          editingId: tpl.id,
          input: {
            title: tpl.title,
            department: tpl.department,
            requirements: tpl.requirements,
            handbook: tpl.handbook,
          },
        },
      });
    }
    await refreshWorkspace(activeCompany.id);
    if (DEFAULT_JOB_TEMPLATES[0]) {
      applyTemplate(DEFAULT_JOB_TEMPLATES[0]);
    }
  };

  const handleSaveCompanyPolicy = async (nextPolicy: HiringPolicy) => {
    if (!activeCompany) throw new Error(POLICY_EDIT_DENIED_MESSAGE);
    const res = await updateHiringPolicyFn({
      data: {
        companyId: activeCompany.id,
        hiringPolicy: nextPolicy,
      },
    });
    setDraftHiringPolicy(res.hiringPolicy);
    saveHiringPolicy(res.hiringPolicy);
    await refreshWorkspace(activeCompany.id);
  };

  const handleResetCompanyPolicy = async () => {
    await handleSaveCompanyPolicy({ ...DEFAULT_HIRING_POLICY });
  };

  const handleCompanyProfileChange = async (nextProfile: CompanyProfile) => {
    if (!activeCompany) return;
    await saveCompanyProfileFn({
      data: {
        companyId: activeCompany.id,
        profile: nextProfile,
      },
    });
    saveCompanyProfile(nextProfile);
    await refreshWorkspace(activeCompany.id);
  };

  const handleCompanyHandbookChange = async (nextGuide: string) => {
    if (!activeCompany) throw new Error(POLICY_EDIT_DENIED_MESSAGE);
    await updateHandbookFn({
      data: {
        companyId: activeCompany.id,
        handbook: nextGuide,
      },
    });
    await refreshWorkspace(activeCompany.id);
  };

  const handleRevertPolicyVersion = async (versionId: string) => {
    if (!activeCompany) throw new Error(POLICY_EDIT_DENIED_MESSAGE);
    const res = await revertPolicyFn({
      data: {
        companyId: activeCompany.id,
        versionId,
      },
    });
    setDraftHiringPolicy(res.hiringPolicy);
    await refreshWorkspace(activeCompany.id);
  };

  const handleCreateCompany = async (input: {
    companyName: string;
    department: string;
    hiringManager: string;
    cityOrRef: string;
  }) => {
    const created = await createCompanyFn({ data: input });
    setRequestedCompanyId(created.id);
    setSelectedTemplateId(null);
    setF({ candidateName: "", title: "", requirements: "", cv: "", handbook: "" });
    await refreshWorkspace(created.id);
  };

  const handleAssignMemberRole = async (input: {
    targetEmail: string;
    targetRole: WorkspaceSnapshotDto["role"];
  }) => {
    if (!activeCompany) {
      throw new Error("لا توجد شركة نشطة لتعيين الدور.");
    }
    const res = await assignMemberRoleFn({
      data: {
        companyId: activeCompany.id,
        targetEmail: input.targetEmail,
        targetRole: input.targetRole,
      },
    });
    await refreshWorkspace(activeCompany.id);
    return { status: res.status };
  };

  const handleMarkNotificationRead = async (notificationId?: string) => {
    if (!activeCompany) return;
    await markNotifReadFn({
      data: {
        companyId: activeCompany.id,
        ...(notificationId ? { notificationId } : {}),
      },
    });
    await refreshWorkspace(activeCompany.id);
  };

  const handleDeleteApplication = async (applicationId: string) => {
    if (!activeCompany) return;
    await deleteApplicationFn({
      data: {
        companyId: activeCompany.id,
        applicationId,
      },
    });
    await refreshWorkspace(activeCompany.id);
  };

  const handleScreenApplication = (app: ApplicationDto) => {
    const matchedTemplate = templates.find((t) => t.id === app.jobId);
    if (matchedTemplate) {
      setSelectedTemplateId(matchedTemplate.id);
    }
    setF({
      candidateName: app.applicantName,
      title: matchedTemplate?.title || app.jobTitle,
      requirements: matchedTemplate?.requirements || f.requirements,
      cv: app.cvText,
      handbook: matchedTemplate?.handbook || f.handbook,
    });
    setCandidateQueue([]);
    setActiveModule("cv");
    toast.success(`تم تحميل بيانات المتقدم «${app.applicantName}» في شاشة الفرز`);
  };

  const handlePrivacySettingsChange = (next: PrivacySettings) => {
    const saved = savePrivacySettings(next);
    setPrivacySettings(saved);
  };

  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (k === "title" || k === "requirements") {
      setSelectedTemplateId(null);
    }
    setF({ ...f, [k]: e.target.value });
    if (validationError) setValidationError(null);
  };

  const addCurrentCandidateToQueue = () => {
    const cvText = f.cv.trim();
    if (!cvText) {
      setFileError("أدخل نص السيرة الذاتية أو ارفع ملفاً قبل الإضافة للقائمة.");
      return;
    }
    if (cvText.length < MIN_CV_LENGTH) {
      setFileError(
        `نص السيرة الذاتية قصير جداً (${cvText.length.toLocaleString("ar")} حرف)؛ الحد الأدنى ${MIN_CV_LENGTH.toLocaleString("ar")} حرفاً قبل الإضافة لقائمة الفرز.`,
      );
      return;
    }
    const name = f.candidateName.trim() || inferCandidateName(cvText, candidateQueue.length + 1);
    setCandidateQueue((prev) => [...prev, { id: nanoid(8), candidateName: name, cv: cvText }]);
    setF((prev) => ({ ...prev, candidateName: "", cv: "" }));
    setFileError(null);
    setValidationError(null);
    setFileNotice(`تمت إضافة «${name}» إلى قائمة الفرز.`);
  };

  const removeQueuedCandidate = (id: string) => {
    setCandidateQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length === 0) return;

    if (!uploadConsentAccepted) {
      setFileError(
        "يرجى تحديد مربع الموافقة على إقرار الخصوصية ومعالجة البيانات قبل رفع ملفات السير الذاتية.",
      );
      return;
    }

    setFileError(null);
    setFileNotice(null);
    setExtractStatus(null);
    setExtracting(true);

    try {
      const extractedItems: QueuedCandidate[] = [];
      let ocrUsedCount = 0;

      for (const file of files) {
        const extension = getCvFileExtension(file.name);
        if (!extension) {
          setFileError("صيغة غير مدعومة. اختر ملف PDF أو Word بصيغة DOCX أو ملفاً نصياً.");
          return;
        }
        if (file.size === 0) {
          setFileError(`الملف «${file.name}» فارغ.`);
          return;
        }
        if (file.size > MAX_CV_FILE_BYTES) {
          setFileError(`حجم الملف «${file.name}» يتجاوز 8 ميجابايت.`);
          return;
        }

        let text = "";
        if (extension === "txt" || extension === "md") {
          setExtractStatus(`جارٍ قراءة الملف النصي «${file.name}»...`);
          text = normalizeCvText(await file.text());
        } else if (extension === "docx") {
          setExtractStatus(`جارٍ استخراج النص من ملف Word «${file.name}»...`);
          const { extractDocxText } = await import("@/lib/docx-text");
          text = await extractDocxText(file);
        } else {
          setExtractStatus(`جارٍ فحص واستخراج النص من ملف PDF «${file.name}»...`);
          const base64 = await readFileAsBase64(file);
          const response = await extractText({ data: { fileName: file.name, base64 } });
          if (response.ok) {
            text = response.text;
          } else if (response.code === "SCANNED_PDF") {
            const ocrRes = await extractScannedPdfWithOcr({
              file,
              serverOcr: runServerPdfOcr,
              onProgress: (msg) => setExtractStatus(msg),
            });
            if (!ocrRes.ok) {
              setFileError(ocrRes.error);
              return;
            }
            text = ocrRes.text;
            ocrUsedCount += 1;
          } else {
            setFileError(response.error);
            return;
          }
        }

        if (!text) {
          setFileError(
            extension === "pdf"
              ? SCANNED_PDF_ERROR_MESSAGE
              : `لم نعثر على نص داخل «${file.name}». الصق نص السيرة في الحقل بدلاً منه.`,
          );
          return;
        }
        if (extension === "pdf" && isLikelyUnreadablePdfText(text)) {
          setFileError(SCANNED_PDF_ERROR_MESSAGE);
          return;
        }
        if (text.length < MIN_CV_LENGTH) {
          setFileError(
            `النص المستخرج من «${file.name}» قصير جداً (${text.length.toLocaleString("ar")} حرف)؛ الحد الأدنى ${MIN_CV_LENGTH.toLocaleString("ar")} حرفاً.`,
          );
          return;
        }
        if (text.length > MAX_CV_TEXT_LENGTH) {
          setFileError(`نص «${file.name}» أطول من 20,000 حرف. اختصره ثم أعد المحاولة.`);
          return;
        }

        const baseName = file.name.replace(/\.[^.]+$/, "").trim();
        extractedItems.push({
          id: nanoid(8),
          candidateName: baseName || inferCandidateName(text, candidateQueue.length + 1),
          cv: text,
        });
      }

      if (files.length === 1 && candidateQueue.length === 0 && extractedItems[0]) {
        const single = extractedItems[0];
        setF((previous) => ({
          ...previous,
          cv: single.cv,
          candidateName: previous.candidateName.trim() || single.candidateName,
        }));
        setValidationError(null);
        setFileNotice(
          ocrUsedCount > 0
            ? `تمت قراءة ملف PDF المصوّر «${files[0]!.name}» بنجاح عبر التعرف الضوئي (OCR).`
            : `تم استخراج النص من «${files[0]!.name}». يمكنك مراجعته أو بدء التحليل مباشرة.`,
        );
      } else {
        setCandidateQueue((prev) => [...prev, ...extractedItems]);
        setValidationError(null);
        setFileNotice(
          ocrUsedCount > 0
            ? `تمت إضافة ${extractedItems.length.toLocaleString("ar")} سيرة ذاتية إلى قائمة الفرز (شملت معالجة ${ocrUsedCount.toLocaleString("ar")} ملف مصوّر عبر OCR).`
            : `تمت إضافة ${extractedItems.length.toLocaleString("ar")} سيرة ذاتية إلى قائمة الفرز.`,
        );
      }
    } catch {
      setFileError("تعذّرت قراءة الملف. تأكد أنه صالح ثم أعد المحاولة.");
    } finally {
      setExtracting(false);
      setExtractStatus(null);
    }
  };

  const run = async () => {
    if (extracting || loading) return;

    const candidatesToEvaluate: QueuedCandidate[] = [...candidateQueue];
    if (f.cv.trim()) {
      candidatesToEvaluate.push({
        id: "active-cv",
        candidateName: f.candidateName.trim() || "مرشح بدون اسم",
        cv: f.cv.trim(),
      });
    }

    const validation = validateScreeningInputs({
      title: f.title,
      requirements: f.requirements,
      candidates: candidatesToEvaluate,
      activeCvDraft: f.cv,
    });

    if (!validation.ok) {
      setValidationError(validation);
      setError(null);
      return;
    }

    setValidationError(null);
    setError(null);
    setLoading(true);
    setResults([]);
    setSelectedResultId(null);
    setSelectedCompareIds([]);
    setShowAllDetails(false);
    setHrDecisions({});
    setHrNotes({});
    setHrFilter("all");
    setSavedMap({});
    setSaveErrorMap({});

    try {
      const sanitizedForModel = candidatesToEvaluate.map((c) => {
        const redacted = redactCandidatePiiForModel({
          cvText: c.cv,
          candidateName: c.candidateName,
        });
        return {
          id: c.id,
          candidateName: c.candidateName,
          cv: redacted.sanitizedText.trim() || c.cv.trim(),
        };
      });

      const response = await analyzeBatch({
        data: {
          title: f.title.trim(),
          requirements: f.requirements.trim(),
          handbook: f.handbook.trim(),
          hiringPolicy,
          candidates: sanitizedForModel,
        },
      });
      if (response && response.ok) {
        setResults(response.results);
        setSelectedResultId(response.results[0]?.id ?? null);
        setSimulatorCandidateId(response.results[0]?.id ?? null);
        if (response.results.length >= 2) {
          setSelectedCompareIds(response.results.slice(0, 3).map((r) => r.id));
        }

        const nextIdMap: Record<string, string> = {};
        const batchRunId = nanoid(6);
        const vaultCandidates = response.results.map((item) => {
          const vaultId = `cand-${batchRunId}-${item.id}`;
          nextIdMap[item.id] = vaultId;
          return buildVaultCandidateRecord({
            id: vaultId,
            candidateName: item.candidateName,
            jobTitle: f.title.trim(),
            result: item.result,
          });
        });
        setVaultRecordIdMap(nextIdMap);
        recordAudit(
          "create",
          f.title.trim(),
          `تحليل وحفظ ${response.results.length} مرشحاً مع تجريد البيانات الشخصية الحساسة`,
        );

        try {
          const nextPayload = await saveEncryptedRecordsDelta(
            { candidates: vaultCandidates },
            vaultSession,
          );
          if (nextPayload) {
            setVaultSession((prev) => (prev ? { ...prev, payload: nextPayload } : null));
          }
          refreshVaultStatus();
        } catch (vaultErr) {
          console.error("saveEncryptedRecordsDelta failed", vaultErr);
        }
      } else {
        setError(response?.error ?? "تعذّر إكمال التحليل حالياً. يمكنك إعادة المحاولة.");
      }
    } catch {
      setError("تعذّر الاتصال بخدمة التحليل أو حدث خطأ غير متوقع. يرجى إعادة المحاولة.");
    } finally {
      setLoading(false);
    }
  };

  const openPdfExport = (candidateId: string | null = null) => {
    setPdfTargetCandidateId(candidateId);
    setPdfDialogOpen(true);
  };

  const screenAnotherCandidate = () => {
    setF((prev) => ({
      ...prev,
      candidateName: "",
      cv: "",
    }));
    setCandidateQueue([]);
    setResults([]);
    setSelectedCompareIds([]);
    setHrDecisions({});
    setHrNotes({});
    setHrFilter("all");
    setSavedMap({});
    setSaveErrorMap({});
    setError(null);
    setFileError(null);
    setFileNotice(null);
    setValidationError(null);
    toast.success("تم تفريغ السيرة الذاتية والنتائج مع الإبقاء على الوظيفة والدليل");
  };

  const fillSingleSample = () => {
    setF({ ...SAMPLE });
    setCandidateQueue([]);
    setSelectedTemplateId(null);
    setValidationError(null);
    setError(null);
    setFileError(null);
    setFileNotice("تمت تعبئة بيانات تجريبية كاملة وجاهزة للتحليل مباشرة.");
  };

  const fillBatchSample = () => {
    setF({ ...SAMPLE, candidateName: "", cv: "" });
    setCandidateQueue(SAMPLE_BATCH_CANDIDATES);
    setSelectedTemplateId(null);
    setValidationError(null);
    setError(null);
    setFileError(null);
    setFileNotice("تمت تعبئة الوظيفة و3 سير ذاتية تجريبية جاهزة للفرز والترتيب.");
  };

  const getVisibleCandidateName = (item: BatchCandidateResult, rankIndex: number) =>
    anonymousMode
      ? `مرشح مجهول الهوية #${(rankIndex + 1).toLocaleString("ar")}`
      : item.candidateName;

  const handleCopyReport = async (item: BatchCandidateResult, rankIndex: number) => {
    try {
      const displayName = getVisibleCandidateName(item, rankIndex);
      const report = formatCandidateReport({
        candidateName: displayName,
        jobTitle: f.title.trim() || "الوظيفة المحددة",
        result: item.result,
        ...(hrDecisions[item.id] ? { hrDecision: hrDecisions[item.id]! } : {}),
      });
      const copied = await copyTextSafely(report);
      if (copied) {
        recordAudit("export", displayName, "نسخ تقرير المرشح التفصيلي");
        toast.success("تم نسخ التقرير");
      } else {
        toast.error("تعذّر النسخ التلقائي إلى الحافظة. جرّب تحديد النص ونسخه يدوياً.");
      }
    } catch {
      toast.error("حدث خطأ أثناء تحضير التقرير للنسخ.");
    }
  };

  const syncCandidateVaultMetadata = async (
    candidateId: string,
    overrideDecision?: HrDecisionStatus,
    overrideNote?: string,
  ) => {
    const item = results.find((r) => r.id === candidateId);
    const vaultId = vaultRecordIdMap[candidateId];
    if (!item || !vaultId) return;
    const hrDecision = overrideDecision ?? hrDecisions[candidateId];
    const hrNote = overrideNote !== undefined ? overrideNote : hrNotes[candidateId];
    const record = buildVaultCandidateRecord({
      id: vaultId,
      candidateName: item.candidateName,
      jobTitle: f.title.trim(),
      result: item.result,
      ...(hrDecision ? { hrDecision } : {}),
      ...(hrNote ? { hrNote } : {}),
    });
    try {
      const nextPayload = await saveEncryptedRecordsDelta({ candidates: [record] }, vaultSession);
      if (nextPayload) {
        setVaultSession((prev) => (prev ? { ...prev, payload: nextPayload } : null));
      }
      refreshVaultStatus();
    } catch {
      // Ignore vault metadata update failures silently
    }
  };

  const handleSetHrDecision = (
    candidateId: string,
    candidateName: string,
    status: HrDecisionStatus,
  ) => {
    if (!canPerformAction(workspaceSnapshot?.role ?? null, "set_hr_decision")) {
      toast.error("دورك الحالي لا يملك صلاحية تسجيل قرار التوظيف.");
      return;
    }
    setHrDecisions((prev) => ({
      ...prev,
      [candidateId]: status,
    }));
    void syncCandidateVaultMetadata(candidateId, status);
    recordAudit("edit", candidateName, `تسجيل قرار مسؤول التوظيف: ${getHrDecisionLabel(status)}`);
    toast.success(`تم تسجيل قرار «${getHrDecisionLabel(status)}» للمرشح ${candidateName}`);
  };

  const handleResultNameEdit = (candidateId: string, nextName: string) => {
    setResults((prev) =>
      prev.map((item) => (item.id === candidateId ? { ...item, candidateName: nextName } : item)),
    );
    setSaveErrorMap((prev) => {
      if (!prev[candidateId]) return prev;
      const next = { ...prev };
      delete next[candidateId];
      return next;
    });
  };

  const handleSimulatorEvaluationSaved = (simRecord: VaultSimulatorRecord) => {
    void saveEncryptedRecordsDelta({ simulatorEvaluations: [simRecord] }, vaultSession)
      .then((nextPayload) => {
        if (nextPayload) {
          setVaultSession((prev) => (prev ? { ...prev, payload: nextPayload } : null));
        }
        refreshVaultStatus();
      })
      .catch(() => {
        // Ignore vault storage errors
      });
  };

  const saveRecord = async (item: BatchCandidateResult) => {
    const nameError = validateCandidateNameForSave(item.candidateName);
    if (nameError) {
      setSaveErrorMap((prev) => ({
        ...prev,
        [item.id]: nameError,
      }));
      return;
    }

    const candidateName = item.candidateName.trim();
    setSavingMap((prev) => ({ ...prev, [item.id]: true }));
    setSaveErrorMap((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    try {
      const saved = await saveAnalysis({
        data: {
          candidateName,
          title: f.title,
          requirements: f.requirements,
          cv: item.cv,
          handbook: f.handbook,
          result: item.result,
        },
      });
      setSavedMap((prev) => ({ ...prev, [item.id]: saved.candidateId }));
      recordAudit("create", candidateName, `حفظ ملف المرشح للوظيفة «${f.title.trim()}»`);
      toast.success(`تم حفظ سجل «${candidateName}» وخطة تهيئته`);
    } catch {
      setSaveErrorMap((prev) => ({
        ...prev,
        [item.id]:
          "تعذّر الحفظ في الحساب. سجّل الدخول أولاً، أو استخدم زر نسخ التقرير دون تسجيل دخول.",
      }));
    } finally {
      setSavingMap((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const acceptCandidateForOnboarding = (item: BatchCandidateResult, rankIndex: number) => {
    const displayName = getVisibleCandidateName(item, rankIndex);
    setAcceptedCandidate({
      candidateName: displayName,
      jobTitle: f.title,
      matchScore: item.result.match_score,
      onboarding: item.result.onboarding,
    });
    setActiveModule("onboarding");
    toast.success(`تم قبول «${displayName}» والانتقال إلى خطة التهيئة`);
  };

  const toggleCompareCandidate = (candidateId: string, checked: boolean) => {
    if (checked) {
      if (selectedCompareIds.includes(candidateId)) return;
      if (selectedCompareIds.length >= 3) {
        toast.warning("يمكن مقارنة 3 مرشحين كحد أقصى جنباً إلى جنب.");
        return;
      }
      setSelectedCompareIds((prev) => [...prev, candidateId]);
    } else {
      setSelectedCompareIds((prev) => prev.filter((id) => id !== candidateId));
    }
  };

  const handleWorkspaceSignOut = async () => {
    await supabase.auth.signOut();
    setWorkspaceSnapshot(null);
    setVaultSession(null);
    setHasAuthSession(false);
    setActiveModule("cv");
    toast.success("تم تسجيل الخروج بنجاح");
  };

  if (!authChecked) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6" dir="rtl">
        <div className="flex items-center gap-3 rounded-2xl border bg-card px-6 py-4 shadow-soft text-sm font-medium">
          <Loader2 className="size-5 animate-spin text-primary" />
          <span>جارٍ التحقق من الجلسة والصلاحيات...</span>
        </div>
      </main>
    );
  }

  if (!hasAuthSession) {
    return <GoogleAuthGate destination="/" onAuthenticated={() => refreshWorkspace()} />;
  }

  if (workspaceLoading && !workspaceSnapshot) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6" dir="rtl">
        <div className="flex items-center gap-3 rounded-2xl border bg-card px-6 py-4 shadow-soft text-sm font-medium">
          <Loader2 className="size-5 animate-spin text-primary" />
          <span>جارٍ تحميل مساحة عمل الشركة...</span>
        </div>
      </main>
    );
  }

  if (workspaceError && !workspaceSnapshot) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6" dir="rtl">
        <div className="mx-auto max-w-md rounded-2xl border bg-card p-6 text-center shadow-soft space-y-4">
          <AlertTriangle className="mx-auto size-9 text-destructive" />
          <h1 className="font-display text-xl font-bold">تعذّر تحميل بيانات الحساب</h1>
          <p className="text-sm text-muted-foreground">{workspaceError}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" onClick={() => void refreshWorkspace()}>
              <RotateCcw className="size-4" /> إعادة المحاولة
            </Button>
            <Button type="button" variant="outline" onClick={() => void handleWorkspaceSignOut()}>
              <LogOut className="size-4" /> تسجيل الخروج
            </Button>
          </div>
        </div>
      </main>
    );
  }

  if (
    workspaceSnapshot &&
    (!workspaceSnapshot.hasCompanyMembership ||
      workspaceSnapshot.role === "viewer" ||
      !activeCompany)
  ) {
    return (
      <main className="min-h-screen bg-background pb-16" dir="rtl">
        <header className="bg-hero text-primary-foreground">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-4 px-5 py-9">
            <div>
              <h1 className="font-display text-4xl font-bold">نخبة</h1>
              <p className="mt-2 text-sm opacity-90">
                منصة فرز السير الذاتية وتأهيل الموظفين الجدد
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="rounded-xl bg-primary-foreground/10 px-3 py-1.5 text-xs">
                <strong>{workspaceSnapshot.profile.fullName}</strong> (
                <span dir="ltr">{workspaceSnapshot.profile.email}</span>) ·{" "}
                {WORKSPACE_ROLE_META[workspaceSnapshot.role].shortLabel}
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleWorkspaceSignOut()}
              >
                <LogOut className="size-3.5" /> تسجيل الخروج
              </Button>
            </div>
          </div>
        </header>

        <div className="mx-auto -mt-6 max-w-3xl px-5">
          <section className="rounded-2xl border bg-card p-6 shadow-soft sm:p-8 space-y-4">
            <div className="flex items-start gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600">
                <ShieldAlert className="size-6" />
              </span>
              <div className="space-y-1.5">
                <h2 className="font-display text-xl font-bold text-foreground">
                  حسابك مسجّل بدون عضوية شركة مفعّلة حالياً
                </h2>
                <p className="text-sm leading-6 text-muted-foreground">
                  بيانات الشركات، السير الذاتية، الإشعارات، وإدارة السياسات محمية ومقيّدة بأعضاء كل
                  شركة فقط. لا يمكن للزوار الخارجيين أو الحسابات غير المرتبطة بشركة الوصول إلى ملفات
                  المتقدمين أو رفع السير الذاتية داخل لوحة الإدارة.
                </p>
              </div>
            </div>

            {!workspaceSnapshot.hasAssignedRole && (
              <div
                role="status"
                className="rounded-xl border border-amber-500/50 bg-amber-500/15 p-4 text-sm font-semibold text-foreground"
              >
                حسابك بانتظار تفعيل الصلاحيات من مسؤول النظام
              </div>
            )}

            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs font-medium text-foreground">
              {POLICY_EDIT_DENIED_MESSAGE} — اطلب من مالك الشركة إضافتك عبر بريدك الإلكتروني{" "}
              <strong dir="ltr">{workspaceSnapshot.profile.email}</strong> أو استخدم رابط التقديم
              العام المخصص للوظيفة إن كنت مرشحاً.
            </div>
          </section>
        </div>
      </main>
    );
  }

  const currentRole = workspaceSnapshot?.role ?? null;
  const canAccessRecords = canAccessModule(currentRole, "records");
  const canAccessJobs = canAccessModule(currentRole, "jobs");
  const canAccessNotifications = canAccessModule(currentRole, "notifications");
  const canAccessCompanies = canAccessModule(currentRole, "companies");
  const canEditHandbook = canPerformAction(currentRole, "edit_handbook");
  const canEditPolicies = canPerformAction(currentRole, "edit_policies");
  const canRevertPolicies = canPerformAction(currentRole, "revert_policies");
  const canDeleteRecords = canPerformAction(currentRole, "delete_records");
  const canManageRetention = canPerformAction(currentRole, "manage_retention");
  const canViewAuditLog = canPerformAction(currentRole, "view_audit_log");
  const canManageJobs = canPerformAction(currentRole, "manage_jobs");
  const canDeleteJobs = canPerformAction(currentRole, "delete_jobs");
  const canSetHrDecision = canPerformAction(currentRole, "set_hr_decision");
  const canManageOnboardingTasks = canPerformAction(currentRole, "manage_onboarding_tasks");
  const unreadNotificationsCount = workspaceSnapshot?.unreadCount ?? 0;

  const policyActive = isCustomHiringPolicyActive(hiringPolicy);
  const totalCandidatesToAnalyze = candidateQueue.length + (f.cv.trim() ? 1 : 0);
  const filteredResults =
    hrFilter === "all" ? results : results.filter((item) => hrDecisions[item.id] === hrFilter);
  const activeDetailedResults = showAllDetails
    ? filteredResults
    : filteredResults.filter((item) => item.id === (selectedResultId ?? filteredResults[0]?.id));
  const displayedDetailedResults =
    activeDetailedResults.length > 0 ? activeDetailedResults : filteredResults.slice(0, 1);

  const comparedCandidates = selectedCompareIds
    .map((id) => results.find((r) => r.id === id))
    .filter((item): item is BatchCandidateResult => Boolean(item));

  const primaryCandidateName =
    results.find((item) => item.id === simulatorCandidateId)?.candidateName ||
    results[0]?.candidateName ||
    f.candidateName;

  const redactedCategoriesPreview = f.cv.trim()
    ? redactCandidatePiiForModel({ cvText: f.cv, candidateName: f.candidateName }).removedCategories
    : [];

  return (
    <main className="min-h-screen pb-16">
      <header className="bg-hero text-primary-foreground">
        <div className="mx-auto max-w-6xl px-5 py-9">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="font-display text-4xl font-bold">نخبة</h1>
                <span className="rounded-lg bg-primary-foreground/15 px-3 py-1 text-xs font-medium">
                  {companyProfile.companyName}
                </span>
              </div>
              <p className="mt-2 opacity-90">
                فرز السير الذاتية وتأهيل الموظفين الجدد بالذكاء الاصطناعي
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {companies.length > 0 && activeCompany && (
                <div className="flex items-center gap-2 rounded-xl bg-primary-foreground/10 px-3 py-1.5">
                  <Building2 className="size-4 shrink-0 opacity-85" />
                  <Label htmlFor="header-company-switcher" className="sr-only">
                    تبديل الشركة النشطة
                  </Label>
                  <Select value={activeCompany.id} onValueChange={switchActiveCompany}>
                    <SelectTrigger
                      id="header-company-switcher"
                      className="h-8 min-w-[180px] border-primary-foreground/25 bg-background/95 text-xs text-foreground"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {companies.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.profile.companyName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {workspaceSnapshot && (
                <div className="flex items-center gap-2 rounded-xl bg-primary-foreground/10 px-3 py-1.5 text-xs">
                  <span>
                    <strong>{workspaceSnapshot.profile.fullName}</strong> ·{" "}
                    {WORKSPACE_ROLE_META[workspaceSnapshot.role].shortLabel}
                  </span>
                  {workspaceSnapshot.roles.includes("system_admin") && (
                    <Button asChild size="sm" variant="secondary" className="h-7 px-2.5 text-xs">
                      <Link to="/admin">
                        <ShieldCheck className="size-3.5" /> لوحة الإدارة
                      </Link>
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleWorkspaceSignOut()}
                    className="h-7 px-2 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground"
                    title="تسجيل الخروج"
                  >
                    <LogOut className="size-3.5" /> خروج
                  </Button>
                </div>
              )}

              <AccountControls />
            </div>
          </div>

          <nav className="mt-7 flex flex-wrap gap-2" aria-label="أقسام نخبة">
            <Button
              type="button"
              variant="ghost"
              className={`whitespace-nowrap shrink-0 ${
                activeModule === "cv"
                  ? "bg-background text-foreground shadow-soft hover:bg-background"
                  : "text-primary-foreground/85 hover:bg-primary-foreground/10 hover:text-primary-foreground"
              }`}
              aria-pressed={activeModule === "cv"}
              onClick={() => setActiveModule("cv")}
            >
              <FileSearch /> فرز السير الذاتية
            </Button>
            <Button
              type="button"
              variant="ghost"
              className={`whitespace-nowrap shrink-0 ${
                activeModule === "simulator"
                  ? "bg-background text-foreground shadow-soft hover:bg-background"
                  : "text-primary-foreground/85 hover:bg-primary-foreground/10 hover:text-primary-foreground"
              }`}
              aria-pressed={activeModule === "simulator"}
              onClick={() => setActiveModule("simulator")}
            >
              <BookOpenCheck /> محاكي تأهيل الموظف الجديد
            </Button>
            {canAccessNotifications && (
              <Button
                type="button"
                variant="ghost"
                className={`whitespace-nowrap shrink-0 ${
                  activeModule === "notifications"
                    ? "bg-background text-foreground shadow-soft hover:bg-background"
                    : "text-primary-foreground/85 hover:bg-primary-foreground/10 hover:text-primary-foreground"
                }`}
                aria-pressed={activeModule === "notifications"}
                onClick={() => setActiveModule("notifications")}
              >
                <Bell /> الإشعارات
                {unreadNotificationsCount > 0 && (
                  <Badge
                    variant="destructive"
                    className="ms-1 px-1.5 py-0 text-[10px] tabular-nums"
                  >
                    {unreadNotificationsCount.toLocaleString("ar")}
                  </Badge>
                )}
              </Button>
            )}
            {canAccessRecords && (
              <Button
                type="button"
                variant="ghost"
                className={`whitespace-nowrap shrink-0 ${
                  activeModule === "records"
                    ? "bg-background text-foreground shadow-soft hover:bg-background"
                    : "text-primary-foreground/85 hover:bg-primary-foreground/10 hover:text-primary-foreground"
                }`}
                aria-pressed={activeModule === "records"}
                onClick={() => setActiveModule("records")}
              >
                {vaultSession ? <ShieldCheck /> : <Lock />} السجلات المحفوظة والخصوصية
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              className={`whitespace-nowrap shrink-0 ${
                activeModule === "onboarding"
                  ? "bg-background text-foreground shadow-soft hover:bg-background"
                  : "text-primary-foreground/85 hover:bg-primary-foreground/10 hover:text-primary-foreground"
              }`}
              aria-pressed={activeModule === "onboarding"}
              onClick={() => setActiveModule("onboarding")}
            >
              <UserRoundCheck /> التهيئة ودليل الشركة
            </Button>
            {canAccessJobs && (
              <Button
                type="button"
                variant="ghost"
                className={`whitespace-nowrap shrink-0 ${
                  activeModule === "jobs"
                    ? "bg-background text-foreground shadow-soft hover:bg-background"
                    : "text-primary-foreground/85 hover:bg-primary-foreground/10 hover:text-primary-foreground"
                }`}
                aria-pressed={activeModule === "jobs"}
                onClick={() => setActiveModule("jobs")}
              >
                <BriefcaseBusiness /> إدارة الوظائف
              </Button>
            )}
            {canAccessCompanies && (
              <Button
                type="button"
                variant="ghost"
                className={`whitespace-nowrap shrink-0 ${
                  activeModule === "companies"
                    ? "bg-background text-foreground shadow-soft hover:bg-background"
                    : "text-primary-foreground/85 hover:bg-primary-foreground/10 hover:text-primary-foreground"
                }`}
                aria-pressed={activeModule === "companies"}
                onClick={() => setActiveModule("companies")}
              >
                <Building2 /> إدارة الشركات والأدوار
              </Button>
            )}
          </nav>
        </div>
      </header>

      <div className="mx-auto max-w-5xl space-y-8 px-5 -mt-6" hidden={activeModule !== "cv"}>
        <section className="rounded-2xl border bg-card p-6 shadow-soft space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl">بيانات التحليل</h2>
            <div className="flex flex-wrap items-center gap-2">
              {canAccessJobs && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setActiveModule("jobs")}
                >
                  <BriefcaseBusiness /> إدارة الوظائف
                </Button>
              )}
              {(f.cv.trim() || candidateQueue.length > 0 || results.length > 0) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={screenAnotherCandidate}
                  disabled={loading}
                >
                  <UserPlus className="size-3.5" /> فحص مرشح آخر لنفس الوظيفة
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" onClick={fillSingleSample}>
                تعبئة بيانات تجريبية
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={fillBatchSample}>
                تعبئة 3 مرشحين للمقارنة
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/35 px-4 py-3">
            <div className="flex items-start gap-2.5">
              <EyeOff className="mt-0.5 size-4 shrink-0 text-primary" />
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-foreground">
                  وضع المراجعة المجهولة وحماية الخصوصية التلقائية
                </p>
                <p className="text-[11px] leading-5 text-muted-foreground">
                  تتم إزالة الاسم، الصورة، الجنس، العمر، والحالة الاجتماعية من نص السيرة تلقائياً قبل
                  الإرسال لنموذج التحليل لمنع التحيز.
                  {redactedCategoriesPreview.length > 0
                    ? ` (الحقول المكتشفة والمجرّدة: ${redactedCategoriesPreview.join("، ")})`
                    : ""}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant={anonymousMode ? "default" : "outline"}
              aria-pressed={anonymousMode}
              onClick={() => {
                const nextVal = !anonymousMode;
                setAnonymousMode(nextVal);
                handlePrivacySettingsChange({
                  ...privacySettings,
                  anonymousReviewDefault: nextVal,
                });
                toast.success(
                  nextVal
                    ? "تم تفعيل وضع المراجعة المجهولة (إخفاء أسماء المرشحين في العرض والتصدير)"
                    : "تم إيقاف إخفاء أسماء المرشحين في العرض المحلي",
                );
              }}
              className="whitespace-nowrap shrink-0 text-xs"
            >
              <EyeOff className="size-3.5" />
              {anonymousMode ? "المراجعة المجهولة: مفعّلة" : "تفعيل المراجعة المجهولة"}
            </Button>
          </div>

          <div className="rounded-xl bg-muted/60 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="predefined-job-select" className="text-sm font-medium">
                اختيار مسمى وظيفي معرّف مسبقاً ({companyProfile.companyName})
              </Label>
              {canAccessJobs && (
                <button
                  type="button"
                  onClick={() => setActiveModule("jobs")}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  + تعريف أو تعديل الوظائف
                </button>
              )}
            </div>
            <Select value={selectedTemplateId ?? "__custom__"} onValueChange={handleTemplateSelect}>
              <SelectTrigger id="predefined-job-select" className="bg-background">
                <SelectValue placeholder="اختر وظيفة جاهزة لتعبئة المسمى والمتطلبات تلقائياً" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__custom__">إدخال يدوي مخصص</SelectItem>
                {templates.map((template) => (
                  <SelectItem key={template.id} value={template.id}>
                    {template.department
                      ? `${template.title} — ${template.department}`
                      : template.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedTemplateId && (
              <p className="text-xs text-muted-foreground">
                تمت تعبئة المسمى الوظيفي والمتطلبات تلقائياً من الوظيفة المحددة حالياً للتحليل.
              </p>
            )}
          </div>

          <HiringPolicyPanel
            policy={hiringPolicy}
            onChange={setDraftHiringPolicy}
            canEditPolicies={canEditPolicies}
            onSavePolicy={handleSaveCompanyPolicy}
            onResetPolicy={handleResetCompanyPolicy}
          />

          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="t">المسمى الوظيفي</Label>
              <Input
                id="t"
                value={f.title}
                onChange={set("title")}
                placeholder="محاسب مالي أول"
                aria-invalid={Boolean(validationError?.fieldErrors.title)}
              />
              {validationError?.fieldErrors.title && (
                <p className="text-xs font-medium text-destructive">
                  {validationError.fieldErrors.title}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="candidate-name">
                اسم المرشح <span className="text-xs text-muted-foreground">(مطلوب للحفظ)</span>
              </Label>
              <Input
                id="candidate-name"
                value={f.candidateName}
                onChange={set("candidateName")}
                placeholder="عمر حسن"
                maxLength={200}
              />
            </div>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="r">متطلبات الوظيفة (الوصف الوظيفي)</Label>
              <Textarea
                id="r"
                rows={8}
                value={f.requirements}
                onChange={set("requirements")}
                aria-invalid={Boolean(validationError?.fieldErrors.requirements)}
                placeholder="اكتب متطلبات الوظيفة والمهام الأساسية بحد أدنى 30 حرفاً..."
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                <span>
                  {f.requirements.trim().length.toLocaleString("ar")} حرف (الحد الأدنى{" "}
                  {MIN_REQUIREMENTS_LENGTH.toLocaleString("ar")} حرفاً)
                </span>
                {f.requirements.trim().length > 0 &&
                  f.requirements.trim().length < MIN_REQUIREMENTS_LENGTH && (
                    <span className="text-destructive">النص أقل من 30 حرفاً</span>
                  )}
              </div>
              {validationError?.fieldErrors.requirements && (
                <p className="text-xs font-medium text-destructive">
                  {validationError.fieldErrors.requirements}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="c">السيرة الذاتية</Label>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={addCurrentCandidateToQueue}
                    disabled={!f.cv.trim() || extracting}
                  >
                    <Plus className="size-3.5" /> إضافة لقائمة الفرز
                  </Button>
                  <label className="inline-flex min-h-8 cursor-pointer items-center justify-center rounded-md border border-input bg-background px-3 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-accent hover:text-accent-foreground">
                    {extracting ? "جارٍ المعالجة..." : "رفع PDF أو Word"}
                    <input
                      type="file"
                      accept={CV_FILE_ACCEPT}
                      multiple
                      className="sr-only"
                      onChange={onFile}
                      disabled={extracting}
                      aria-label="رفع ملفات السير الذاتية PDF أو Word أو نصية"
                    />
                  </label>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-lg border bg-muted/30 p-3">
                <Checkbox
                  id="cv-upload-consent"
                  checked={uploadConsentAccepted}
                  onCheckedChange={(checked) => {
                    const ok = checked === true;
                    setUploadConsentAccepted(ok);
                    if (ok && fileError?.includes("الموافقة على إقرار الخصوصية")) {
                      setFileError(null);
                    }
                  }}
                />
                <Label
                  htmlFor="cv-upload-consent"
                  className="text-xs font-normal leading-5 text-muted-foreground cursor-pointer"
                >
                  أوافق على معالجة بيانات السيرة الذاتية وتحليلها حصرياً لأغراض التوظيف والتقييم
                  الوظيفي وفق سياسة الخصوصية وحوكمة البيانات المعمول بها في المنصة (مع إمكانية الحذف
                  وتحديد مدة الاحتفاظ).
                </Label>
              </div>

              <Textarea
                id="c"
                rows={7}
                value={f.cv}
                onChange={set("cv")}
                placeholder="الصق نص السيرة هنا (30 حرفاً فأكثر) أو ارفع ملف PDF (نصي أو مصوّر OCR) أو DOCX"
                aria-describedby="cv-file-help"
                aria-invalid={Boolean(validationError?.fieldErrors.cv)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                <span>
                  {f.cv.trim().length.toLocaleString("ar")} حرف (الحد الأدنى{" "}
                  {MIN_CV_LENGTH.toLocaleString("ar")} حرفاً)
                </span>
                {f.cv.trim().length > 0 && f.cv.trim().length < MIN_CV_LENGTH && (
                  <span className="text-destructive">النص أقل من 30 حرفاً</span>
                )}
              </div>
              {validationError?.fieldErrors.cv && (
                <p className="text-xs font-medium text-destructive">
                  {validationError.fieldErrors.cv}
                </p>
              )}
              <p id="cv-file-help" className="text-xs leading-5 text-muted-foreground">
                يدعم PDF النصي والمصوّر بتقنية التعرف الضوئي (OCR)، وWord (‎.docx‎)، والنص (‎.txt‎
                و‎.md‎) بحد أقصى 8 ميجابايت للملف.
              </p>
              {extractStatus && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center gap-2 rounded-lg border bg-muted/50 p-3 text-xs font-medium text-foreground"
                >
                  <Loader2 className="size-4 animate-spin text-primary shrink-0" />
                  <span>{extractStatus}</span>
                </div>
              )}
              {fileError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-destructive bg-destructive/10 p-3.5 text-sm font-medium leading-6 text-destructive"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <span>{fileError}</span>
                </div>
              )}
              {fileNotice && (
                <p
                  role="status"
                  className="rounded-lg bg-secondary p-3 text-sm text-secondary-foreground"
                >
                  {fileNotice}
                </p>
              )}
            </div>
          </div>

          {candidateQueue.length > 0 && (
            <div className="rounded-xl border bg-muted/35 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold">
                  قائمة المرشحين الجاهزين للفرز ({candidateQueue.length.toLocaleString("ar")})
                </h3>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setCandidateQueue([])}
                  className="text-xs text-muted-foreground hover:text-destructive"
                >
                  تفريغ القائمة
                </Button>
              </div>
              <ul className="divide-y rounded-lg border bg-card">
                {candidateQueue.map((item, idx) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="text-xs font-bold text-muted-foreground tabular-nums">
                        {(idx + 1).toLocaleString("ar")}.
                      </span>
                      <span className="font-medium truncate">
                        {anonymousMode
                          ? `مرشح مجهول #${(idx + 1).toLocaleString("ar")}`
                          : item.candidateName}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        · {item.cv.length.toLocaleString("ar")} حرف
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeQueuedCandidate(item.id)}
                      aria-label={`إزالة ${item.candidateName}`}
                      className="size-8 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Collapsible
            open={handbookOpen}
            onOpenChange={setHandbookOpen}
            className="rounded-xl border bg-muted/30"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <Label htmlFor="h" className="text-sm font-semibold">
                  مقتطف دليل العمل الداخلي للتهيئة
                </Label>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {f.handbook.trim()
                    ? `متصل بدليل «${f.title || "الوظيفة الحالية"}» ويُستخدم لبناء خطة الأسبوع الأول ومحاكي التأهيل`
                    : "أضف بنود الأسبوع الأول لإنشاء خطة التهيئة ومواقف محاكي التأهيل"}
                </p>
              </div>
              <CollapsibleTrigger asChild>
                <Button type="button" variant="outline" size="sm" className="whitespace-nowrap">
                  {handbookOpen ? "إخفاء المقتطف" : "تعديل مقتطف الدليل"}
                  <ChevronDown
                    className={`size-4 transition-transform ${handbookOpen ? "rotate-180" : ""}`}
                  />
                </Button>
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent className="border-t px-4 pb-4 pt-3 space-y-2">
              <Textarea
                id="h"
                rows={4}
                value={f.handbook}
                onChange={set("handbook")}
                placeholder="ألصق بنود دليل العمل وسياسات التهيئة للأسبوع الأول؛ سيعتمد التحليل ومحاكي التدريب عليها حصرياً..."
                className="bg-background"
              />
              <p className="text-xs text-muted-foreground">
                منسجم مع «دليل الشركة وسياسات العمل» الأساسي في الأنظمة وخطوات الأسبوع الأول.
              </p>
            </CollapsibleContent>
          </Collapsible>

          {validationError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-destructive bg-destructive/10 p-3.5 text-sm font-medium text-destructive"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{validationError.message}</span>
            </div>
          )}

          {loading && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-3 rounded-xl border bg-muted/50 p-4 text-sm font-medium text-foreground"
            >
              <Loader2 className="size-5 animate-spin text-primary shrink-0" />
              <span>
                جاري التحقق من المدخلات وتجريد البيانات الشخصية وتحليل المعايير وبناء خطة التهيئة...
              </span>
            </div>
          )}

          <Button size="lg" className="w-full" disabled={loading || extracting} onClick={run}>
            {extracting ? (
              <>
                <Loader2 className="size-4 animate-spin" /> جارٍ استخراج نص السيرة...
              </>
            ) : loading ? (
              <>
                <Loader2 className="size-4 animate-spin" /> جاري التحقق والتحليل وبناء خطة
                التهيئة...
              </>
            ) : totalCandidatesToAnalyze > 1 ? (
              `تحليل وترتيب ${totalCandidatesToAnalyze.toLocaleString("ar")} مرشحين${policyActive ? " وفق سياسة الشركة" : ""}`
            ) : (
              `تحليل السيرة وتوليد خطة التهيئة${policyActive ? " وفق سياسة الشركة" : ""}`
            )}
          </Button>
        </section>

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive bg-destructive/10 p-4 text-destructive"
          >
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="size-5 shrink-0" />
              <span className="font-medium">{error}</span>
            </div>
            <Button variant="destructive" onClick={run} disabled={loading}>
              <RotateCcw className="size-4" /> إعادة المحاولة
            </Button>
          </div>
        )}

        {results.length > 0 && (
          <section className="space-y-6" aria-label="نتائج الفرز والترتيب">
            <div className="rounded-2xl border bg-card p-5 shadow-soft space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl">جدول المقارنة والترتيب</h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    مرتب تلقائياً من أعلى نسبة تطابق إلى أدنى نسبة
                    {policyActive ? " مع إبراز مدى الالتزام بسياسة التوظيف الخاصة بالشركة" : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={policyActive ? "default" : "secondary"}>
                    {policyActive
                      ? "تقييم مقيّد بسياسة الشركة"
                      : "تقييم وفق السياسة القياسية للوظيفة"}
                  </Badge>
                  {results.length >= 2 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setSelectedCompareIds(results.slice(0, 3).map((r) => r.id))}
                    >
                      <Columns3 className="size-3.5" /> مقارنة أعلى{" "}
                      {Math.min(3, results.length).toLocaleString("ar")} مرشحين
                    </Button>
                  )}
                  <Button type="button" size="sm" onClick={() => openPdfExport(null)}>
                    <FileDown className="size-3.5" /> تصدير التقرير النهائي PDF
                  </Button>
                  {canAccessRecords && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setActiveModule("records")}
                    >
                      <Archive className="size-3.5" /> السجلات المحفوظة
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setActiveModule("simulator")}
                  >
                    <BookOpenCheck className="size-3.5" /> محاكي التأهيل
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={screenAnotherCandidate}
                  >
                    <UserPlus className="size-3.5" /> فحص مرشح آخر لنفس الوظيفة
                  </Button>
                </div>
              </div>

              {results.length > 1 && (
                <div
                  className="flex flex-wrap items-center gap-1.5 rounded-xl bg-muted/60 p-1.5"
                  role="group"
                  aria-label="تصفية المرشحين حسب قرار مسؤول التوظيف"
                >
                  <button
                    type="button"
                    onClick={() => setHrFilter("all")}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      hrFilter === "all"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    الكل ({results.length.toLocaleString("ar")})
                  </button>
                  {HR_DECISION_OPTIONS.map((opt) => {
                    const count = results.filter((r) => hrDecisions[r.id] === opt.value).length;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setHrFilter(opt.value)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          hrFilter === opt.value
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {opt.label} ({count.toLocaleString("ar")})
                      </button>
                    );
                  })}
                </div>
              )}

              <Table>
                <TableHeader>
                  <TableRow>
                    {results.length >= 2 && (
                      <TableHead className="w-12 text-center">مقارنة</TableHead>
                    )}
                    <TableHead className="text-start">الترتيب</TableHead>
                    <TableHead className="text-start">المرشح</TableHead>
                    <TableHead className="text-start">نسبة التطابق</TableHead>
                    <TableHead className="text-start">القرار السريع</TableHead>
                    <TableHead className="text-start">توافق سياسة الشركة</TableHead>
                    <TableHead className="text-end">الإجراء</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {results.map((item, idx) => {
                    const compliance = item.result.policy_compliance;
                    const missingMandatory = compliance.filter(
                      (c) => c.status === "missing" && c.rule.startsWith("شرط إلزامي:"),
                    );
                    const missingAny = compliance.filter((c) => c.status === "missing");
                    const metCount = compliance.filter((c) => c.status === "met").length;
                    const hasMissedRequirement =
                      missingMandatory.length > 0 || missingAny.length > 0;
                    const auto = getAutoDecision(item.result);
                    const recordedHr = hrDecisions[item.id];
                    const visibleName = getVisibleCandidateName(item, idx);

                    const isSelectedRow =
                      !showAllDetails && (selectedResultId ?? filteredResults[0]?.id) === item.id;
                    const isCompared = selectedCompareIds.includes(item.id);

                    return (
                      <TableRow
                        key={item.id}
                        onClick={() => {
                          setSelectedResultId(item.id);
                          setShowAllDetails(false);
                          recordAudit("view", visibleName, "استعراض نتيجة تحليل المرشح");
                        }}
                        className={`cursor-pointer ${
                          isSelectedRow
                            ? "bg-primary/5 hover:bg-primary/10"
                            : hasMissedRequirement
                              ? "bg-destructive/5 hover:bg-destructive/10"
                              : ""
                        }`}
                      >
                        {results.length >= 2 && (
                          <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={isCompared}
                              onCheckedChange={(val) =>
                                toggleCompareCandidate(item.id, val === true)
                              }
                              aria-label={`تحديد ${visibleName} للمقارنة`}
                            />
                          </TableCell>
                        )}
                        <TableCell className="font-display font-bold tabular-nums">
                          #{(idx + 1).toLocaleString("ar")}
                        </TableCell>
                        <TableCell className="font-medium">
                          <div>{visibleName}</div>
                          {recordedHr && (
                            <span className="text-[11px] text-primary">
                              قرار HR: {getHrDecisionLabel(recordedHr)}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="font-display font-bold tabular-nums">
                          {item.result.match_score}%
                        </TableCell>
                        <TableCell>
                          <DecisionPill tier={auto.tier} label={auto.label} compact />
                        </TableCell>
                        <TableCell>
                          {compliance.length === 0 ? (
                            <span className="text-xs text-muted-foreground">
                              السياسة القياسية للوظيفة
                            </span>
                          ) : missingMandatory.length > 0 ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-destructive">
                              <AlertTriangle className="size-3.5 shrink-0" />
                              فشل شرطاً إلزامياً ({missingAny.length.toLocaleString("ar")} غير مستوفى)
                            </span>
                          ) : missingAny.length > 0 ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-destructive">
                              <XCircle className="size-3.5 shrink-0" />
                              لم يستوفِ {missingAny.length.toLocaleString("ar")} من معايير الشركة
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success">
                              <ShieldCheck className="size-3.5 shrink-0" />
                              مستوفٍ ({metCount.toLocaleString("ar")}/
                              {compliance.length.toLocaleString("ar")})
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-end" onClick={(e) => e.stopPropagation()}>
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => void handleCopyReport(item, idx)}
                            >
                              <Copy className="size-3.5" /> نسخ التقرير
                            </Button>
                            {savedMap[item.id] ? (
                              <Button asChild size="sm" variant="outline">
                                <Link to="/records">
                                  <CheckCircle2 /> محفوظ
                                </Link>
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => void saveRecord(item)}
                                disabled={Boolean(savingMap[item.id])}
                              >
                                <Save /> حفظ
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => acceptCandidateForOnboarding(item, idx)}
                            >
                              <UserCheck /> قبول المرشح وبدء التهيئة
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {comparedCandidates.length >= 2 && (
              <CandidateComparisonPanel
                candidates={comparedCandidates}
                jobTitle={f.title}
                companyProfile={companyProfile}
                hiringPolicy={hiringPolicy}
                hrDecisions={hrDecisions}
                hrNotes={hrNotes}
                anonymousMode={anonymousMode}
                onRemoveCandidate={(id) =>
                  setSelectedCompareIds((prev) => prev.filter((item) => item !== id))
                }
                onClearSelection={() => setSelectedCompareIds([])}
                onExportAudit={(details) =>
                  recordAudit("export", f.title.trim() || "مقارنة المرشحين", details)
                }
              />
            )}

            {filteredResults.length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-3.5 shadow-soft">
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  aria-label="اختيار المرشح لعرض التفاصيل"
                >
                  {filteredResults.map((item) => {
                    const rankIndex = results.findIndex((r) => r.id === item.id);
                    const active =
                      !showAllDetails && (selectedResultId ?? filteredResults[0]?.id) === item.id;
                    return (
                      <Button
                        key={item.id}
                        type="button"
                        size="sm"
                        variant={active ? "default" : "outline"}
                        onClick={() => {
                          setSelectedResultId(item.id);
                          setShowAllDetails(false);
                        }}
                        className="text-xs whitespace-nowrap tabular-nums"
                      >
                        #{((rankIndex >= 0 ? rankIndex : 0) + 1).toLocaleString("ar")}{" "}
                        {getVisibleCandidateName(item, rankIndex >= 0 ? rankIndex : 0)} (
                        {item.result.match_score}%)
                      </Button>
                    );
                  })}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={showAllDetails ? "secondary" : "ghost"}
                  onClick={() => setShowAllDetails((prev) => !prev)}
                  className="text-xs whitespace-nowrap"
                >
                  {showAllDetails ? "التركيز على مرشح واحد" : "عرض جميع التقارير"}
                </Button>
              </div>
            )}

            {filteredResults.length === 0 ? (
              <div className="rounded-2xl border bg-card p-6 text-center space-y-3">
                <p className="text-sm text-muted-foreground">
                  لا يوجد مرشحون مصنفون تحت هذا الفلتر حالياً.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setHrFilter("all")}
                >
                  عرض جميع المرشحين
                </Button>
              </div>
            ) : (
              displayedDetailedResults.map((item) => {
                const rankIndex = results.findIndex((r) => r.id === item.id);
                const selectedHr = hrDecisions[item.id];
                const summary = buildRecommendationSummary(item.result, selectedHr);
                const visibleName = getVisibleCandidateName(item, rankIndex >= 0 ? rankIndex : 0);

                return (
                  <div key={item.id} className="space-y-4">
                    <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card p-5 shadow-soft">
                      <div className="space-y-2 flex-1 min-w-[240px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-sm font-bold text-primary tabular-nums">
                            الترتيب #{((rankIndex >= 0 ? rankIndex : 0) + 1).toLocaleString("ar")}
                          </span>
                          <span aria-hidden="true" className="text-muted-foreground">
                            ·
                          </span>
                          <h3 className="font-display text-xl">{visibleName}</h3>
                        </div>
                        {!anonymousMode && (
                          <div className="flex flex-wrap items-center gap-2">
                            <Label
                              htmlFor={`save-name-${item.id}`}
                              className="text-xs text-muted-foreground whitespace-nowrap"
                            >
                              اسم المرشح للحفظ:
                            </Label>
                            <Input
                              id={`save-name-${item.id}`}
                              value={
                                item.candidateName === "مرشح بدون اسم" ? "" : item.candidateName
                              }
                              onChange={(e) => handleResultNameEdit(item.id, e.target.value)}
                              placeholder="أدخل اسم المرشح الكامل قبل الحفظ..."
                              className="h-8 max-w-xs text-xs"
                              aria-invalid={Boolean(saveErrorMap[item.id])}
                            />
                          </div>
                        )}
                        <p className="text-xs text-muted-foreground">
                          احفظ النتيجة في سجلاتك أو انسخ التقرير كاملاً أو ابدأ التهيئة فوراً.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => openPdfExport(item.id)}
                        >
                          <FileDown className="size-4" /> تصدير PDF
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            void handleCopyReport(item, rankIndex >= 0 ? rankIndex : 0)
                          }
                        >
                          <Copy className="size-4" /> نسخ التقرير كاملاً
                        </Button>
                        {savedMap[item.id] ? (
                          <Button asChild variant="outline">
                            <Link to="/records">
                              <CheckCircle2 /> عرض السجل المحفوظ
                            </Link>
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => void saveRecord(item)}
                            disabled={Boolean(savingMap[item.id])}
                          >
                            <Save /> {savingMap[item.id] ? "جارٍ الحفظ..." : "حفظ نتيجة المرشح"}
                          </Button>
                        )}
                        <Button
                          type="button"
                          onClick={() =>
                            acceptCandidateForOnboarding(item, rankIndex >= 0 ? rankIndex : 0)
                          }
                        >
                          <UserCheck /> قبول المرشح وبدء التهيئة
                        </Button>
                      </div>

                      {saveErrorMap[item.id] && (
                        <div
                          role="alert"
                          className="w-full rounded-lg border border-destructive bg-destructive/10 p-3 text-sm text-destructive"
                        >
                          {saveErrorMap[item.id]}{" "}
                          {!saveErrorMap[item.id]?.includes("اسم المرشح") && (
                            <Link to="/auth" search={{ next: "/" }} className="font-bold underline">
                              تسجيل الدخول
                            </Link>
                          )}
                        </div>
                      )}
                    </section>

                    <Results r={item.result} />

                    <section
                      className="rounded-2xl border bg-card p-6 space-y-4"
                      aria-label={`قرار التوظيف والتوصية للمرشح ${visibleName}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
                        <div>
                          <h4 className="font-display text-lg">قرار وتوصية مسؤول التوظيف</h4>
                          <p className="text-xs text-muted-foreground">
                            سجّل قرارك بضغطة واحدة مع ملخص مبرر مستند إلى نتائج الفرز.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {HR_DECISION_OPTIONS.map((opt) => {
                            const active = selectedHr === opt.value;
                            return (
                              <Button
                                key={opt.value}
                                type="button"
                                size="sm"
                                disabled={!canSetHrDecision}
                                variant={
                                  active
                                    ? opt.value === "rejected"
                                      ? "destructive"
                                      : "default"
                                    : "outline"
                                }
                                onClick={() => handleSetHrDecision(item.id, visibleName, opt.value)}
                                aria-pressed={active}
                              >
                                {opt.label}
                              </Button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid gap-4 md:grid-cols-3 text-sm">
                        <div className="rounded-xl border bg-muted/35 p-4 space-y-1.5">
                          <p className="font-display text-xs font-semibold text-success">
                            نقاط القوة الأساسية
                          </p>
                          <p className="leading-6 text-foreground">{summary.primaryStrength}</p>
                        </div>
                        <div className="rounded-xl border bg-muted/35 p-4 space-y-1.5">
                          <p className="font-display text-xs font-semibold text-destructive">
                            أبرز فجوة مرصودة
                          </p>
                          <p className="leading-6 text-foreground">{summary.topGap}</p>
                        </div>
                        <div className="rounded-xl border bg-muted/35 p-4 space-y-1.5">
                          <p className="font-display text-xs font-semibold text-primary">
                            خطوة المتابعة المقترحة
                          </p>
                          <p className="leading-6 text-foreground">{summary.nextStep}</p>
                        </div>
                      </div>
                    </section>
                  </div>
                );
              })
            )}
          </section>
        )}

        <PdfExportDialog
          open={pdfDialogOpen}
          onOpenChange={setPdfDialogOpen}
          results={results}
          initialCandidateId={pdfTargetCandidateId}
          jobTitle={f.title}
          companyProfile={companyProfile}
          onCompanyProfileChange={handleCompanyProfileChange}
          hiringPolicy={hiringPolicy}
          hrDecisions={hrDecisions}
          onHrDecisionChange={handleSetHrDecision}
          hrNotes={hrNotes}
          onHrNoteChange={(candidateId, note) => {
            setHrNotes((prev) => ({ ...prev, [candidateId]: note }));
            void syncCandidateVaultMetadata(candidateId, undefined, note);
          }}
          anonymousMode={anonymousMode}
          onExportAudit={(details) =>
            recordAudit("export", f.title.trim() || "تقرير المرشحين", details)
          }
        />
      </div>

      <div className="mx-auto max-w-5xl space-y-5 px-5 -mt-6" hidden={activeModule !== "simulator"}>
        <section className="rounded-2xl border bg-card px-5 py-4 shadow-soft flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="font-display text-base font-semibold text-foreground">
              الوظيفة المرتبطة: {f.title.trim() || "غير محددة"} ({companyProfile.companyName})
            </h2>
            <p className="text-xs text-muted-foreground">
              يُختبر المرشح أو الموظف الجديد وفق مقتطف دليل العمل الموحد دون عرض النص المرجعي مسبقاً.
            </p>
          </div>
          {results.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {results.map((item, idx) => (
                <Button
                  key={item.id}
                  type="button"
                  size="sm"
                  variant={
                    (simulatorCandidateId ?? results[0]?.id) === item.id ? "default" : "outline"
                  }
                  onClick={() => setSimulatorCandidateId(item.id)}
                  className="text-xs whitespace-nowrap"
                >
                  {getVisibleCandidateName(item, idx)}
                </Button>
              ))}
            </div>
          )}
        </section>

        {activeCompany && (
          <CandidateAnswerSimulator
            companyId={activeCompany.id}
            handbook={f.handbook || activeCompany.handbook}
            candidateName={primaryCandidateName}
            jobTitle={f.title.trim()}
            onEvaluationSaved={handleSimulatorEvaluationSaved}
          />
        )}

        <Collapsible className="rounded-2xl border bg-card shadow-soft">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            <span className="text-sm font-medium text-foreground">
              مقتطف دليل العمل المستخدم في محاكي تأهيل الموظف الجديد
            </span>
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-xs whitespace-nowrap"
              >
                عرض أو تعديل مقتطف الدليل
                <ChevronDown className="size-4" />
              </Button>
            </CollapsibleTrigger>
          </div>
          <CollapsibleContent className="border-t px-5 pb-4 pt-3">
            <Textarea
              rows={5}
              value={f.handbook}
              onChange={set("handbook")}
              placeholder="ألصق بنود دليل العمل وسياسات التهيئة للأسبوع الأول..."
            />
          </CollapsibleContent>
        </Collapsible>
      </div>

      <div className="mx-auto max-w-5xl px-5 -mt-6" hidden={activeModule !== "notifications"}>
        {canAccessNotifications && workspaceSnapshot && (
          <NotificationsPanel
            notifications={workspaceSnapshot.notifications}
            applications={workspaceSnapshot.applications}
            unreadCount={workspaceSnapshot.unreadCount}
            canDeleteApplications={canDeleteRecords}
            onMarkRead={handleMarkNotificationRead}
            onDeleteApplication={handleDeleteApplication}
            onSendToScreening={handleScreenApplication}
          />
        )}
      </div>

      <div className="mx-auto max-w-5xl px-5 -mt-6" hidden={activeModule !== "records"}>
        <ProtectedRecordsVault
          session={vaultSession}
          vaultStatus={vaultStatus}
          onUnlock={(nextSession) => setVaultSession(nextSession)}
          onLock={() => setVaultSession(null)}
          onPayloadChange={(nextPayload) =>
            setVaultSession((prev) => (prev ? { ...prev, payload: nextPayload } : null))
          }
          onStatusRefresh={refreshVaultStatus}
          canAccessRecords={canAccessRecords}
          canDeleteRecords={canDeleteRecords}
          canManageRetention={canManageRetention}
          canViewAuditLog={canViewAuditLog}
          privacySettings={privacySettings}
          onPrivacySettingsChange={handlePrivacySettingsChange}
          auditLogs={auditLogs}
          serverAuditLogs={workspaceSnapshot?.auditLogs ?? []}
          onRecordAudit={recordAudit}
          anonymousMode={anonymousMode}
        />
      </div>

      <div
        className="mx-auto max-w-7xl space-y-6 px-5 -mt-6"
        hidden={activeModule !== "onboarding"}
      >
        {acceptedCandidate && (
          <section
            className="rounded-2xl border bg-card p-5 shadow-soft"
            aria-label="خطة تهيئة المرشح المقبول"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
              <div>
                <h2 className="font-display text-xl">
                  تهيئة المرشح المقبول: {acceptedCandidate.candidateName}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                  {acceptedCandidate.jobTitle} · نسبة التطابق {acceptedCandidate.matchScore}%
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setAcceptedCandidate(null)}
              >
                إغلاق الملخص
              </Button>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <Phase title="اليوم 1-2" items={acceptedCandidate.onboarding.days_1_2} />
              <Phase title="اليوم 3-5" items={acceptedCandidate.onboarding.days_3_5} />
            </div>
          </section>
        )}

        {activeCompany && (
          <>
            <Week1OnboardingChecklist
              companyId={activeCompany.id}
              companyHandbook={activeCompany.handbook}
              {...(f.handbook.trim() ? { jobHandbook: f.handbook.trim() } : {})}
              {...(acceptedCandidate?.candidateName || primaryCandidateName.trim()
                ? {
                    employeeName: acceptedCandidate?.candidateName || primaryCandidateName.trim(),
                  }
                : {})}
              aiOnboarding={acceptedCandidate?.onboarding ?? null}
              canManageTasks={canManageOnboardingTasks}
            />

            <OnboardingAssistant
              companyName={companyProfile.companyName}
              companyHandbook={activeCompany.handbook}
              canEditHandbook={canEditHandbook}
              onHandbookUpdate={handleCompanyHandbookChange}
              {...(f.title.trim() ? { syncedHandbookTitle: f.title.trim() } : {})}
              {...(f.handbook.trim() ? { syncedHandbook: f.handbook.trim() } : {})}
            />

            <PolicyVersionsPanel
              versions={workspaceSnapshot?.policyVersions ?? []}
              canRevertPolicies={canRevertPolicies}
              onRevertVersion={handleRevertPolicyVersion}
            />
          </>
        )}
      </div>

      <div className="mx-auto max-w-6xl px-5 -mt-6" hidden={activeModule !== "jobs"}>
        <JobTemplatesAdmin
          templates={templates}
          selectedTemplateId={selectedTemplateId}
          onSaveTemplate={handleSaveTemplate}
          onDeleteTemplate={handleDeleteTemplate}
          onResetTemplates={handleResetTemplates}
          canManageJobs={canManageJobs}
          canDeleteJobs={canDeleteJobs}
          onUseTemplate={(template) => {
            applyTemplate(template);
            setActiveModule("cv");
            toast.success(`تم تطبيق متطلبات «${template.title}» في نموذج التحليل`);
          }}
        />
      </div>

      <div className="mx-auto max-w-6xl px-5 -mt-6" hidden={activeModule !== "companies"}>
        {canAccessCompanies && currentRole && activeCompany && (
          <CompanyAdminPanel
            companies={companies}
            activeCompanyId={activeCompany.id}
            actorRole={currentRole}
            members={workspaceSnapshot?.members ?? []}
            onSelectCompany={switchActiveCompany}
            onCreateCompany={handleCreateCompany}
            onUpdateActiveCompanyProfile={(patch) =>
              handleCompanyProfileChange({
                ...activeCompany.profile,
                ...patch,
              })
            }
            onAssignMemberRole={handleAssignMemberRole}
          />
        )}
      </div>
    </main>
  );
}

function DecisionPill({
  tier,
  label,
  compact = false,
}: {
  tier: "recommended" | "review" | "reject";
  label: string;
  compact?: boolean;
}) {
  const styles =
    tier === "recommended"
      ? "border-success/35 bg-success/12 text-success"
      : tier === "review"
        ? "border-accent/55 bg-accent/20 text-accent-foreground"
        : "border-destructive/35 bg-destructive/12 text-destructive";

  const Icon = tier === "recommended" ? CheckCircle2 : tier === "review" ? CircleAlert : XCircle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-semibold whitespace-nowrap ${
        compact ? "px-2.5 py-0.5 text-xs" : "px-3.5 py-1 text-sm"
      } ${styles}`}
    >
      <Icon className={compact ? "size-3.5 shrink-0" : "size-4 shrink-0"} />
      <span>{label}</span>
    </span>
  );
}

function Results({ r }: { r: AnalysisResult }) {
  const autoDecision = getAutoDecision(r);
  const tone =
    autoDecision.tier === "recommended"
      ? "text-success"
      : autoDecision.tier === "review"
        ? "text-accent-foreground"
        : "text-destructive";

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-6 rounded-2xl border bg-card p-6 shadow-soft">
        <div className={`font-display text-6xl font-bold tabular-nums ${tone}`}>
          {r.match_score}%
        </div>
        <div className="min-w-[220px] flex-1 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-display text-lg">نسبة التطابق</p>
            <DecisionPill tier={autoDecision.tier} label={autoDecision.label} />
          </div>
          <div className="h-3 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary" style={{ width: `${r.match_score}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">{autoDecision.reason}</p>
        </div>
      </div>

      {r.criteria_breakdown && r.criteria_breakdown.length > 0 && (
        <CriteriaBreakdownCard items={r.criteria_breakdown} />
      )}

      {r.policy_compliance.length > 0 && <PolicyComplianceCard items={r.policy_compliance} />}

      <div className="grid gap-5 md:grid-cols-2">
        <Card title="نقاط القوة" items={r.strengths} marker="✓" />
        <Card title="نقاط النقص والفجوات" items={r.gaps} marker="!" />
      </div>
      <Card
        title="أسئلة المقابلة الأولية (المستهدفة للفجوات)"
        items={r.interview_questions}
        numbered
      />
      <div className="rounded-2xl border bg-card p-6">
        <h3 className="font-display text-lg mb-4">خطة التهيئة للأسبوع الأول</h3>
        <div className="grid gap-5 md:grid-cols-2">
          <Phase title="اليوم 1-2" items={r.onboarding.days_1_2} />
          <Phase title="اليوم 3-5" items={r.onboarding.days_3_5} />
        </div>
      </div>
    </section>
  );
}

function CriteriaBreakdownCard({ items }: { items: CriterionBreakdownItem[] }) {
  return (
    <div className="rounded-2xl border bg-card p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div>
          <h3 className="font-display text-lg">تفصيل الدرجات حسب معايير الوظيفة</h3>
          <p className="text-xs text-muted-foreground">
            تقييم مستقل لكل بند من متطلبات الوظيفة مع المبرر العربي والاقتباس الدال من السيرة.
          </p>
        </div>
        <span className="text-xs font-medium text-muted-foreground tabular-nums">
          {items.length.toLocaleString("ar")} معايير مقيمة
        </span>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {items.map((item, idx) => {
          const isMet = item.status === "met";
          const isPartial = item.status === "partial";
          const barColor = isMet ? "bg-success" : isPartial ? "bg-accent" : "bg-destructive";
          const statusLabel = isMet ? "مستوفى" : isPartial ? "جزئي" : "غير مستوفى";
          const statusTone = isMet
            ? "text-success"
            : isPartial
              ? "text-accent-foreground"
              : "text-destructive";

          return (
            <article key={idx} className="rounded-xl border bg-muted/25 p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <h4 className="font-display text-sm font-bold text-foreground leading-5">
                  {item.criterion}
                </h4>
                <span className={`shrink-0 text-xs font-bold tabular-nums ${statusTone}`}>
                  {item.score}% · {statusLabel}
                </span>
              </div>

              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div className={`h-full ${barColor}`} style={{ width: `${item.score}%` }} />
              </div>

              <p className="text-xs leading-5 text-foreground">{item.justification}</p>

              <blockquote className="flex items-start gap-1.5 rounded-lg border bg-background px-2.5 py-2 text-[11px] leading-5 text-muted-foreground">
                <Quote className="mt-0.5 size-3.5 shrink-0 text-primary" />
                <span>{item.evidence_quote}</span>
              </blockquote>
            </article>
          );
        })}
      </div>
    </div>
  );
}

function PolicyComplianceCard({ items }: { items: PolicyComplianceItem[] }) {
  const metCount = items.filter((item) => item.status === "met").length;
  const missingCount = items.filter((item) => item.status === "missing").length;

  return (
    <div className="rounded-2xl border bg-card p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-5 text-primary" />
          <h3 className="font-display text-lg">توافق مع سياسة الشركة</h3>
        </div>
        <p className="text-xs text-muted-foreground tabular-nums">
          مستوفى {metCount.toLocaleString("ar")} من {items.length.toLocaleString("ar")}
          {missingCount > 0 ? ` · ${missingCount.toLocaleString("ar")} غير مستوفى` : ""}
        </p>
      </div>

      <ul className="divide-y">
        {items.map((item, idx) => {
          const isMet = item.status === "met";
          const isPartial = item.status === "partial";

          return (
            <li
              key={idx}
              className="flex items-start justify-between gap-3 py-3 first:pt-1 last:pb-0"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {isMet ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
                ) : isPartial ? (
                  <CircleAlert className="mt-0.5 size-4 shrink-0 text-accent-foreground" />
                ) : (
                  <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                )}
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{item.rule}</p>
                  <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{item.note}</p>
                </div>
              </div>
              <span
                className={`shrink-0 text-xs font-semibold ${
                  isMet ? "text-success" : isPartial ? "text-accent-foreground" : "text-destructive"
                }`}
              >
                {isMet ? "مستوفى" : isPartial ? "جزئي" : "غير مستوفى"}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Card({
  title,
  items,
  marker,
  numbered,
}: {
  title: string;
  items: string[];
  marker?: string;
  numbered?: boolean;
}) {
  return (
    <div className="rounded-2xl border bg-card p-6">
      <h3 className="font-display text-lg mb-3">{title}</h3>
      <ul className="space-y-2">
        {items.map((it, i) => (
          <li key={i} className="flex gap-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-bold text-secondary-foreground">
              {numbered ? i + 1 : marker}
            </span>
            <span>{it}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Phase({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="rounded-xl bg-muted p-4">
      <p className="mb-2 inline-block rounded-full bg-accent px-3 py-0.5 text-sm font-bold text-accent-foreground">
        {title.split(" ")[0]} <bdi dir="ltr">{title.split(" ")[1]}</bdi>
      </p>
      <ul className="list-disc space-y-1 ps-5">
        {items.map((it, i) => (
          <li key={i}>{it}</li>
        ))}
      </ul>
    </div>
  );
}
