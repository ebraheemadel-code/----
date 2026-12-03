import { useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Archive,
  BookOpenCheck,
  Building2,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  History,
  KeyRound,
  Lock,
  LockOpen,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getHrDecisionLabel } from "@/lib/cv-decision";
import {
  AUDIT_ACTION_LABELS,
  partitionExpiredCandidates,
  RETENTION_PERIOD_OPTIONS,
  type AuditActionType,
  type AuditLogEntry,
  type PrivacySettings,
} from "@/lib/privacy-governance";
import type { ServerAuditLogDto } from "@/lib/workspace-security.types";
import {
  formatCandidatesAsCsv,
  formatRecordsAsTextReport,
  triggerFileDownload,
} from "@/lib/records-export";
import {
  bulkDeleteVaultCandidates,
  clearUnlockedVaultRecords,
  deleteVaultRecord,
  MIN_VAULT_PASSCODE_LENGTH,
  PREVIEW_DEFAULT_PASSCODE,
  replaceVaultCandidates,
  unlockEncryptedVault,
  updateVaultPasscode,
  VAULT_ROLE_LABELS,
  type UnlockedVaultSession,
  type VaultPayload,
  type VaultRole,
  type VaultStatusSummary,
} from "@/lib/records-vault";

type ProtectedRecordsVaultProps = {
  session: UnlockedVaultSession | null;
  vaultStatus: VaultStatusSummary;
  onUnlock: (session: UnlockedVaultSession) => void;
  onLock: () => void;
  onPayloadChange: (nextPayload: VaultPayload) => void;
  onStatusRefresh: () => void;
  canAccessRecords?: boolean;
  canDeleteRecords?: boolean;
  canManageRetention?: boolean;
  canViewAuditLog?: boolean;
  privacySettings?: PrivacySettings;
  onPrivacySettingsChange?: (next: PrivacySettings) => void;
  auditLogs?: AuditLogEntry[];
  serverAuditLogs?: ServerAuditLogDto[];
  onRecordAudit?: (action: AuditActionType, targetLabel: string, details: string) => void;
  anonymousMode?: boolean;
};

const EXTENDED_AUDIT_LABELS: Record<string, string> = {
  ...AUDIT_ACTION_LABELS,
  upload: "رفع سيرة ذاتية",
  create: "إضافة سجل",
  revert: "استرجاع إصدار سياسة",
};

function normalizeArabicSearch(text: string): string {
  return text.trim().toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
}

function formatArabicDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("ar", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function ProtectedRecordsVault({
  session,
  vaultStatus,
  onUnlock,
  onLock,
  onPayloadChange,
  onStatusRefresh,
  canAccessRecords = true,
  canDeleteRecords = true,
  canManageRetention = true,
  canViewAuditLog = true,
  privacySettings = { retentionDays: 90, anonymousReviewDefault: false },
  onPrivacySettingsChange,
  auditLogs = [],
  serverAuditLogs = [],
  onRecordAudit,
  anonymousMode = false,
}: ProtectedRecordsVaultProps) {
  const [selectedRole, setSelectedRole] = useState<VaultRole>("owner");
  const [passcode, setPasscode] = useState("");
  const [showPasscode, setShowPasscode] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [changeOpen, setChangeOpen] = useState(false);
  const [currentCodeInput, setCurrentCodeInput] = useState("");
  const [newCodeInput, setNewCodeInput] = useState("");
  const [confirmCodeInput, setConfirmCodeInput] = useState("");
  const [applyBothRoles, setApplyBothRoles] = useState(true);
  const [updatingCode, setUpdatingCode] = useState(false);
  const [codeUpdateError, setCodeUpdateError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<"candidates" | "simulator" | "audit">("candidates");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedCandidateId, setExpandedCandidateId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const isSelectedRoleDefault = vaultStatus.roleDefaults[selectedRole];

  const normalizedQuery = normalizeArabicSearch(searchQuery);

  const filteredCandidates = useMemo(() => {
    if (!session) return [];
    if (!normalizedQuery) return session.payload.candidates;
    return session.payload.candidates.filter(
      (c) =>
        normalizeArabicSearch(c.candidateName).includes(normalizedQuery) ||
        normalizeArabicSearch(c.jobTitle).includes(normalizedQuery),
    );
  }, [session, normalizedQuery]);

  const filteredSimulations = useMemo(() => {
    if (!session) return [];
    if (!normalizedQuery) return session.payload.simulatorEvaluations;
    return session.payload.simulatorEvaluations.filter(
      (s) =>
        normalizeArabicSearch(s.candidateName).includes(normalizedQuery) ||
        normalizeArabicSearch(s.jobTitle).includes(normalizedQuery),
    );
  }, [session, normalizedQuery]);

  const mergedAuditLogs = useMemo(() => {
    const serverEntries = serverAuditLogs.map((s) => ({
      id: s.id,
      timestamp: s.createdAt,
      actorName: s.actorName,
      actorRoleLabel: s.actorRole,
      action: s.action,
      targetLabel: s.targetLabel,
      details: s.details,
    }));
    const localEntries = auditLogs.map((l) => ({
      id: l.id,
      timestamp: l.timestamp,
      actorName: l.actorName,
      actorRoleLabel: l.actorRoleLabel,
      action: l.action,
      targetLabel: l.targetLabel,
      details: l.details,
    }));
    return [...serverEntries, ...localEntries].sort((a, b) =>
      b.timestamp.localeCompare(a.timestamp),
    );
  }, [serverAuditLogs, auditLogs]);

  const expiredSummary = useMemo(() => {
    if (!session) return { active: [], expiredCount: 0 };
    return partitionExpiredCandidates(session.payload.candidates, privacySettings.retentionDays);
  }, [session, privacySettings.retentionDays]);

  if (!canAccessRecords) {
    return (
      <section
        className="mx-auto max-w-2xl rounded-2xl border bg-card p-6 shadow-soft sm:p-8 text-center space-y-3"
        aria-labelledby="records-restricted-heading"
      >
        <ShieldAlert className="mx-auto size-10 text-destructive" />
        <h2 id="records-restricted-heading" className="font-display text-xl font-bold">
          وصول مقيّد — هذه الصفحة غير متاحة لدورك الحالي
        </h2>
        <p className="text-sm text-muted-foreground">
          الاطلاع على السجلات المحفوظة، إعدادات الاحتفاظ بالبيانات، وسجل التدقيق مقتصر على مسؤول
          الموارد البشرية (HR Admin) أو مدير النظام فقط.
        </p>
      </section>
    );
  }

  const handleUnlockSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (unlocking) return;
    setAuthError(null);
    setUnlocking(true);
    try {
      const res = await unlockEncryptedVault(selectedRole, passcode);
      if (res.ok) {
        setPasscode("");
        setAuthError(null);
        setChangeOpen(false);
        onUnlock(res.session);
        onStatusRefresh();
        onRecordAudit?.(
          "view",
          "السجلات المحفوظة",
          `فتح الأرشيف المشفر بصلاحية ${VAULT_ROLE_LABELS[selectedRole]}`,
        );
        toast.success(`تم فتح السجلات المحفوظة بصلاحية «${VAULT_ROLE_LABELS[selectedRole]}»`);
      } else {
        setAuthError(res.error);
      }
    } catch {
      setAuthError("تعذّر التحقق من رمز الدخول حالياً. حاول مجدداً.");
    } finally {
      setUnlocking(false);
    }
  };

  const handlePasscodeUpdate = async (e: FormEvent) => {
    e.preventDefault();
    if (updatingCode) return;
    setCodeUpdateError(null);

    const newCode = newCodeInput.trim();
    if (newCode.length < MIN_VAULT_PASSCODE_LENGTH) {
      setCodeUpdateError(
        `يجب ألا يقل رمز الدخول الجديد عن ${MIN_VAULT_PASSCODE_LENGTH.toLocaleString("ar")} أحرف أو أرقام.`,
      );
      return;
    }
    if (newCode !== confirmCodeInput.trim()) {
      setCodeUpdateError("تأكيد رمز الدخول الجديد غير متطابق.");
      return;
    }

    const targetRole = session ? session.role : selectedRole;
    const isDefaultForTarget = vaultStatus.roleDefaults[targetRole];
    const currentToVerify =
      currentCodeInput.trim() || (isDefaultForTarget ? PREVIEW_DEFAULT_PASSCODE : "");

    if (!currentToVerify) {
      setCodeUpdateError("يرجى إدخال رمز الدخول الحالي للتحقق.");
      return;
    }

    setUpdatingCode(true);
    try {
      const res = await updateVaultPasscode({
        role: targetRole,
        currentPasscode: currentToVerify,
        newPasscode: newCode,
        applyToBothRoles: applyBothRoles,
      });
      if (!res.ok) {
        setCodeUpdateError(res.error);
        return;
      }

      setCurrentCodeInput("");
      setNewCodeInput("");
      setConfirmCodeInput("");
      setChangeOpen(false);
      onStatusRefresh();
      toast.success(
        applyBothRoles
          ? "تم تحديث رمز الدخول وتشفير الصلاحيات لصاحب الشركة وموظف HR"
          : `تم تحديث رمز الدخول لصلاحية «${VAULT_ROLE_LABELS[targetRole]}»`,
      );
    } catch {
      setCodeUpdateError("حدث خطأ أثناء تحديث رمز الدخول.");
    } finally {
      setUpdatingCode(false);
    }
  };

  const handleLock = () => {
    setSearchQuery("");
    setExpandedCandidateId(null);
    setSelectedIds([]);
    setConfirmClearAll(false);
    setChangeOpen(false);
    onLock();
    onStatusRefresh();
    toast.success("تم قفل السجلات وإخفاء البيانات المشفرة");
  };

  const maskName = (rawName: string, index: number) =>
    anonymousMode ? `مرشح مجهول #${(index + 1).toLocaleString("ar")}` : rawName;

  const handleExportTxt = () => {
    if (!session) return;
    const { candidates, simulatorEvaluations } = session.payload;
    if (candidates.length === 0 && simulatorEvaluations.length === 0) {
      toast.warning("لا توجد سجلات محفوظة للتصدير بعد.");
      return;
    }

    const preparedCandidates = anonymousMode
      ? candidates.map((c, idx) => ({ ...c, candidateName: maskName(c.candidateName, idx) }))
      : candidates;

    const content = formatRecordsAsTextReport({
      role: session.role,
      candidates: preparedCandidates,
      simulatorEvaluations,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    const ok = triggerFileDownload({
      filename: `nukhba-records-${stamp}.txt`,
      content,
      mimeType: "text/plain;charset=utf-8",
    });
    if (ok) {
      onRecordAudit?.(
        "export",
        "أرشيف السجلات (.txt)",
        `تصدير ${candidates.length} سجل مرشح و${simulatorEvaluations.length} تقييم محاكاة`,
      );
      toast.success("تم تنزيل أرشيف السجلات بصيغة ملف نصي (.txt)");
    } else {
      toast.error("تعذّر تنزيل الملف النصي في هذا المتصفح.");
    }
  };

  const handleExportCsv = () => {
    if (!session) return;
    const { candidates } = session.payload;
    if (candidates.length === 0) {
      toast.warning("لا توجد سجلات مرشحين محفوظة لتصدير جدول Excel بعد.");
      return;
    }

    const preparedCandidates = anonymousMode
      ? candidates.map((c, idx) => ({ ...c, candidateName: maskName(c.candidateName, idx) }))
      : candidates;

    const content = formatCandidatesAsCsv(preparedCandidates);
    const stamp = new Date().toISOString().slice(0, 10);
    const ok = triggerFileDownload({
      filename: `nukhba-candidates-${stamp}.csv`,
      content,
      mimeType: "text/csv;charset=utf-8",
    });
    if (ok) {
      onRecordAudit?.("export", "جدول المرشحين (.csv)", `تصدير ${candidates.length} سجل مرشح`);
      toast.success("تم تصدير جدول المرشحين بصيغة Excel المتوافقة مع العربية (.csv)");
    } else {
      toast.error("تعذّر تصدير ملف CSV في هذا المتصفح.");
    }
  };

  const handleDeleteRecord = async (type: "candidate" | "simulator", id: string, label: string) => {
    if (!session || !canDeleteRecords) return;
    try {
      const next = await deleteVaultRecord({ session, type, id });
      onPayloadChange(next);
      setSelectedIds((prev) => prev.filter((item) => item !== id));
      if (expandedCandidateId === id) {
        setExpandedCandidateId(null);
      }
      onStatusRefresh();
      onRecordAudit?.(
        "delete",
        label,
        type === "candidate" ? "حذف سجل مرشح فردي" : "حذف تقييم محاكي تأهيل",
      );
      toast.success("تم حذف السجل من الأرشيف المشفر");
    } catch {
      toast.error("تعذّر حذف السجل.");
    }
  };

  const handleBulkDeleteSelected = async () => {
    if (!session || !canDeleteRecords || selectedIds.length === 0) return;
    try {
      const count = selectedIds.length;
      const next = await bulkDeleteVaultCandidates({ session, ids: selectedIds });
      onPayloadChange(next);
      if (expandedCandidateId && selectedIds.includes(expandedCandidateId)) {
        setExpandedCandidateId(null);
      }
      setSelectedIds([]);
      onStatusRefresh();
      onRecordAudit?.(
        "bulk_delete",
        `${count.toLocaleString("ar")} مرشح محدد`,
        `حذف جماعي لعدد ${count} سجلات مرشحين`,
      );
      toast.success(`تم حذف ${count.toLocaleString("ar")} سجلات محددة بنجاح`);
    } catch {
      toast.error("تعذّر تنفيذ الحذف الجماعي.");
    }
  };

  const handlePurgeExpired = async () => {
    if (!session || !canManageRetention || expiredSummary.expiredCount === 0) return;
    try {
      const next = await replaceVaultCandidates({
        session,
        candidates: expiredSummary.active,
      });
      onPayloadChange(next);
      setSelectedIds([]);
      onStatusRefresh();
      onRecordAudit?.(
        "purge_expired",
        "تطبيق سياسة الاحتفاظ بالبيانات",
        `حذف ${expiredSummary.expiredCount} سجل منتهي المدة (أكثر من ${privacySettings.retentionDays} يوماً)`,
      );
      toast.success(
        `تم حذف ${expiredSummary.expiredCount.toLocaleString("ar")} سجلات انتهت مدة الاحتفاظ بها`,
      );
    } catch {
      toast.error("تعذّر تنظيف السجلات المنتهية.");
    }
  };

  const handleClearAll = async () => {
    if (!session || !canDeleteRecords) return;
    try {
      const count = session.payload.candidates.length + session.payload.simulatorEvaluations.length;
      const next = await clearUnlockedVaultRecords(session);
      onPayloadChange(next);
      setConfirmClearAll(false);
      setExpandedCandidateId(null);
      setSelectedIds([]);
      onStatusRefresh();
      onRecordAudit?.("bulk_delete", "جميع السجلات", `مسح شامل لعدد ${count} سجل`);
      toast.success("تم مسح جميع السجلات المحفوظة");
    } catch {
      toast.error("تعذّر مسح السجلات.");
    }
  };

  const toggleSelectId = (id: string, checked: boolean) => {
    setSelectedIds((prev) =>
      checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id),
    );
  };

  const toggleSelectAllFiltered = (checked: boolean) => {
    if (checked) {
      setSelectedIds(filteredCandidates.map((c) => c.id));
    } else {
      setSelectedIds([]);
    }
  };

  if (!session) {
    return (
      <section
        className="mx-auto max-w-2xl rounded-2xl border bg-card p-6 shadow-soft sm:p-8 space-y-6"
        aria-labelledby="vault-gate-title"
      >
        <div className="flex items-start gap-3.5 border-b pb-5">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
            <Lock className="size-5" />
          </span>
          <div className="space-y-1">
            <h2 id="vault-gate-title" className="font-display text-xl font-bold text-foreground">
              وصول مقيّد — خاص بصاحب الشركة ومسؤول الموارد البشرية (HR)
            </h2>
            <p className="text-sm leading-6 text-muted-foreground">
              السجلات المحفوظة مشفرة محلياً ولا تُعرض بياناتها أو تُتاح للتصدير إلا بعد التحقق من الدور
              ورمز الدخول.
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              الحالة: السجلات مشفرة ومقفلة محلياً
              {vaultStatus.pendingCount > 0
                ? ` · ${vaultStatus.pendingCount.toLocaleString("ar")} سجل جديد مختوم بانتظار الفتح`
                : ""}
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleUnlockSubmit(e)} className="space-y-5">
          <div className="space-y-2">
            <Label>اختيار الدور المصرّح له</Label>
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-muted/60 p-1.5" role="radiogroup">
              {(["owner", "hr"] as const).map((role) => {
                const active = selectedRole === role;
                return (
                  <button
                    key={role}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setSelectedRole(role);
                      setAuthError(null);
                    }}
                    className={`flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {role === "owner" ? (
                      <Building2 className="size-4 shrink-0" />
                    ) : (
                      <UserCheck className="size-4 shrink-0" />
                    )}
                    <span>{VAULT_ROLE_LABELS[role]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="vault-passcode-input">رمز الدخول / كلمة المرور الخاصة بالصلاحية</Label>
            <div className="relative flex items-center">
              <Input
                id="vault-passcode-input"
                type={showPasscode ? "text" : "password"}
                value={passcode}
                onChange={(e) => {
                  setPasscode(e.target.value);
                  if (authError) setAuthError(null);
                }}
                placeholder="أدخل رمز الدخول لفك تشفير السجلات..."
                autoComplete="current-password"
                className="pe-10"
              />
              <button
                type="button"
                onClick={() => setShowPasscode((prev) => !prev)}
                className="absolute end-2.5 text-muted-foreground hover:text-foreground"
                aria-label={showPasscode ? "إخفاء الرمز" : "إظهار الرمز"}
              >
                {showPasscode ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
            {isSelectedRoleDefault ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                <span>
                  رمز المعاينة الافتراضي للاختبار:{" "}
                  <strong className="font-mono text-foreground">{PREVIEW_DEFAULT_PASSCODE}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setPasscode(PREVIEW_DEFAULT_PASSCODE);
                    setAuthError(null);
                  }}
                  className="font-medium text-primary hover:underline whitespace-nowrap"
                >
                  تعبئة رمز المعاينة
                </button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                هذا الدور محمي برمز دخول مخصص تم تعيينه مسبقاً.
              </p>
            )}
          </div>

          {authError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-destructive bg-destructive/10 p-3 text-sm font-medium text-destructive"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          <Button type="submit" size="lg" className="w-full whitespace-nowrap" disabled={unlocking}>
            <LockOpen className="size-4" />
            {unlocking ? "جارٍ فك تشفير السجلات..." : "فتح السجلات المحفوظة"}
          </Button>
        </form>

        <Collapsible open={changeOpen} onOpenChange={setChangeOpen} className="border-t pt-4">
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-between text-xs text-muted-foreground hover:text-foreground"
            >
              <span className="flex items-center gap-1.5">
                <KeyRound className="size-3.5" />
                {isSelectedRoleDefault
                  ? "تعيين رمز دخول مخصص لأول مرة أو تغييره"
                  : "تغيير رمز الدخول لهذا الدور"}
              </span>
              <ChevronDown
                className={`size-4 transition-transform ${changeOpen ? "rotate-180" : ""}`}
              />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-4">
            <form onSubmit={(e) => void handlePasscodeUpdate(e)} className="space-y-3">
              {!isSelectedRoleDefault && (
                <div className="space-y-1.5">
                  <Label htmlFor="gate-current-code">رمز الدخول الحالي</Label>
                  <Input
                    id="gate-current-code"
                    type="password"
                    value={currentCodeInput}
                    onChange={(e) => setCurrentCodeInput(e.target.value)}
                    placeholder="أدخل رمز الدخول الحالي"
                  />
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="gate-new-code">رمز الدخول الجديد</Label>
                  <Input
                    id="gate-new-code"
                    type="password"
                    value={newCodeInput}
                    onChange={(e) => setNewCodeInput(e.target.value)}
                    placeholder="4 أحرف أو أرقام على الأقل"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="gate-confirm-code">تأكيد الرمز الجديد</Label>
                  <Input
                    id="gate-confirm-code"
                    type="password"
                    value={confirmCodeInput}
                    onChange={(e) => setConfirmCodeInput(e.target.value)}
                    placeholder="أعد كتابة الرمز الجديد"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={applyBothRoles}
                  onChange={(e) => setApplyBothRoles(e.target.checked)}
                  className="size-4 rounded border-input accent-primary"
                />
                <span>تطبيق الرمز الجديد على صلاحيتي صاحب الشركة وموظف HR معاً</span>
              </label>
              {codeUpdateError && (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {codeUpdateError}
                </p>
              )}
              <Button type="submit" size="sm" variant="secondary" disabled={updatingCode}>
                {updatingCode ? "جارٍ التحديث..." : "حفظ رمز الدخول الجديد"}
              </Button>
            </form>
          </CollapsibleContent>
        </Collapsible>
      </section>
    );
  }

  const totalCandidates = session.payload.candidates.length;
  const totalSimulations = session.payload.simulatorEvaluations.length;
  const totalRecords = totalCandidates + totalSimulations;
  const allFilteredSelected =
    filteredCandidates.length > 0 && filteredCandidates.every((c) => selectedIds.includes(c.id));

  return (
    <section className="space-y-5" aria-labelledby="unlocked-vault-title">
      <div className="rounded-2xl border bg-card p-5 shadow-soft space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
              <ShieldCheck className="size-5" />
            </span>
            <div>
              <h2 id="unlocked-vault-title" className="font-display text-xl text-foreground">
                السجلات المحفوظة وحوكمة الخصوصية
              </h2>
              <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                الصلاحية النشطة:{" "}
                <strong className="text-foreground">{VAULT_ROLE_LABELS[session.role]}</strong>
                <span aria-hidden="true"> · </span>
                <span>{totalCandidates.toLocaleString("ar")} مرشح</span>
                <span aria-hidden="true"> · </span>
                <span>{totalSimulations.toLocaleString("ar")} تقييم محاكاة</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportTxt}
              className="whitespace-nowrap shrink-0"
            >
              <FileText className="size-3.5" /> حفظ كملف نصي (.txt)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportCsv}
              className="whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="size-3.5" /> تصدير جدول Excel (.csv)
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setChangeOpen((prev) => !prev)}
              className="whitespace-nowrap shrink-0"
            >
              <KeyRound className="size-3.5" /> تغيير رمز الدخول
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={handleLock}
              className="whitespace-nowrap shrink-0"
            >
              <Lock className="size-3.5" /> قفل السجلات / تسجيل خروج
            </Button>
          </div>
        </div>

        {canManageRetention && onPrivacySettingsChange && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <Clock className="size-4 text-primary shrink-0" />
              <Label htmlFor="retention-period-select" className="font-semibold">
                مدة الاحتفاظ بسجلات المرشحين:
              </Label>
              <select
                id="retention-period-select"
                value={privacySettings.retentionDays}
                onChange={(e) => {
                  const days = Number(e.target.value);
                  onPrivacySettingsChange({ ...privacySettings, retentionDays: days });
                  toast.success("تم تحديث سياسة مدة الاحتفاظ بالبيانات");
                }}
                className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
              >
                {RETENTION_PERIOD_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {expiredSummary.expiredCount > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={() => void handlePurgeExpired()}
                className="h-8 text-xs whitespace-nowrap"
              >
                <Trash2 className="size-3.5" /> حذف{" "}
                {expiredSummary.expiredCount.toLocaleString("ar")} سجلات منتهية الصلاحية
              </Button>
            ) : (
              <span className="text-[11px] text-muted-foreground">
                جميع السجلات ضمن مدة الاحتفاظ المعتمدة
              </span>
            )}
          </div>
        )}

        {changeOpen && (
          <form
            onSubmit={(e) => void handlePasscodeUpdate(e)}
            className="rounded-xl border bg-muted/35 p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold">
                تحديث رمز الدخول وتشفير السجلات
              </h3>
              <button
                type="button"
                onClick={() => setChangeOpen(false)}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                إغلاق
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="vault-cur-pass">الرمز الحالي</Label>
                <Input
                  id="vault-cur-pass"
                  type="password"
                  value={currentCodeInput}
                  onChange={(e) => setCurrentCodeInput(e.target.value)}
                  placeholder={
                    vaultStatus.roleDefaults[session.role]
                      ? `الافتراضي (${PREVIEW_DEFAULT_PASSCODE})`
                      : "أدخل الرمز الحالي"
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vault-new-pass">الرمز الجديد</Label>
                <Input
                  id="vault-new-pass"
                  type="password"
                  value={newCodeInput}
                  onChange={(e) => setNewCodeInput(e.target.value)}
                  placeholder="4 أحرف أو أرقام فأكثر"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vault-conf-pass">تأكيد الرمز</Label>
                <Input
                  id="vault-conf-pass"
                  type="password"
                  value={confirmCodeInput}
                  onChange={(e) => setConfirmCodeInput(e.target.value)}
                  placeholder="تأكيد الرمز الجديد"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={applyBothRoles}
                  onChange={(e) => setApplyBothRoles(e.target.checked)}
                  className="size-4 rounded border-input accent-primary"
                />
                <span>تطبيق الرمز الجديد على صاحب الشركة وموظف HR معاً</span>
              </label>
              <Button type="submit" size="sm" disabled={updatingCode}>
                {updatingCode ? "جارٍ التحديث..." : "حفظ الرمز الجديد"}
              </Button>
            </div>
            {codeUpdateError && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {codeUpdateError}
              </p>
            )}
          </form>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Label htmlFor="vault-search-input" className="sr-only">
              البحث في السجلات المحفوظة بالاسم أو المسمى الوظيفي
            </Label>
            <Input
              id="vault-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث عن مرشح بالاسم أو المسمى الوظيفي..."
              className="ps-9 pe-9"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute end-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label="مسح البحث"
              >
                <X className="size-4" />
              </button>
            )}
          </div>

          <div
            className="flex flex-wrap items-center gap-1 rounded-xl bg-muted/60 p-1"
            role="tablist"
            aria-label="تصنيف السجلات المحفوظة"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "candidates"}
              onClick={() => setActiveTab("candidates")}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap tabular-nums ${
                activeTab === "candidates"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              سجل المرشحين والمقارنة ({filteredCandidates.length.toLocaleString("ar")})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "simulator"}
              onClick={() => setActiveTab("simulator")}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap tabular-nums ${
                activeTab === "simulator"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              محاكي تأهيل الموظف الجديد ({filteredSimulations.length.toLocaleString("ar")})
            </button>
            {canViewAuditLog && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "audit"}
                onClick={() => setActiveTab("audit")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap tabular-nums ${
                  activeTab === "audit"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                سجل المراجعة والتدقيق ({mergedAuditLogs.length.toLocaleString("ar")})
              </button>
            )}
          </div>
        </div>

        {normalizedQuery && activeTab !== "audit" && (
          <p className="text-xs text-muted-foreground tabular-nums">
            نتائج البحث عن «{searchQuery.trim()}»: {filteredCandidates.length.toLocaleString("ar")}{" "}
            مرشح · {filteredSimulations.length.toLocaleString("ar")} تقييم محاكاة
          </p>
        )}
      </div>

      {activeTab === "audit" && canViewAuditLog ? (
        <div className="rounded-2xl border bg-card p-5 shadow-soft space-y-4">
          <div className="flex items-center gap-2 border-b pb-3">
            <History className="size-4 text-primary" />
            <h3 className="font-display text-base font-bold">
              سجل التدقيق والوصول إلى بيانات المرشحين والسياسات
            </h3>
          </div>
          {mergedAuditLogs.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              لا توجد عمليات مسجلة في سجل المراجعة حتى الآن.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-start">العملية</TableHead>
                  <TableHead className="text-start">المستخدم / الصلاحية</TableHead>
                  <TableHead className="text-start">السجل المعني</TableHead>
                  <TableHead className="text-start">التفاصيل</TableHead>
                  <TableHead className="text-end">التاريخ والوقت</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {mergedAuditLogs.slice(0, 80).map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell className="text-xs font-semibold text-primary whitespace-nowrap">
                      {EXTENDED_AUDIT_LABELS[entry.action] ?? entry.action}
                    </TableCell>
                    <TableCell className="text-xs">
                      <span className="font-medium text-foreground">{entry.actorName}</span>
                      <span className="block text-[11px] text-muted-foreground">
                        {entry.actorRoleLabel}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs font-medium">{entry.targetLabel}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{entry.details}</TableCell>
                    <TableCell className="text-end text-[11px] text-muted-foreground tabular-nums">
                      {formatArabicDateTime(entry.timestamp)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      ) : totalRecords === 0 ? (
        <div className="rounded-2xl border bg-card px-6 py-14 text-center shadow-soft space-y-2">
          <Archive className="mx-auto size-9 text-muted-foreground" />
          <h3 className="font-display text-lg text-foreground">لا توجد سجلات محفوظة بعد</h3>
          <p className="mx-auto max-w-md text-sm text-muted-foreground">
            عند إجراء فرز للسير الذاتية أو تقييم إجابة في محاكي التأهيل، تُحفظ النتائج وتُشفّر تلقائياً
            هنا لتكون متاحة لصاحب الشركة وموظف HR فقط.
          </p>
        </div>
      ) : activeTab === "candidates" ? (
        filteredCandidates.length === 0 ? (
          <div className="rounded-2xl border bg-card px-6 py-10 text-center shadow-soft space-y-3">
            <p className="text-sm text-muted-foreground">
              {normalizedQuery
                ? `لا توجد نتائج مطابقة للبحث «${searchQuery.trim()}» في سجل المرشحين.`
                : "لا توجد سجلات مرشحين محفوظة بعد."}
            </p>
            {normalizedQuery && (
              <Button type="button" variant="outline" size="sm" onClick={() => setSearchQuery("")}>
                مسح البحث وعرض الكل
              </Button>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border bg-card p-4 shadow-soft space-y-4">
            {canDeleteRecords && selectedIds.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-2.5 text-xs">
                <span className="font-semibold text-foreground tabular-nums">
                  تم تحديد {selectedIds.length.toLocaleString("ar")} سجل مرشح
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    onClick={() => void handleBulkDeleteSelected()}
                    className="h-7 text-xs"
                  >
                    <Trash2 className="size-3.5" /> حذف المحدد
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedIds([])}
                    className="h-7 text-xs"
                  >
                    إلغاء التحديد
                  </Button>
                </div>
              </div>
            )}

            <Table>
              <TableHeader>
                <TableRow>
                  {canDeleteRecords && (
                    <TableHead className="w-10 text-center">
                      <Checkbox
                        checked={allFilteredSelected}
                        onCheckedChange={(val) => toggleSelectAllFiltered(val === true)}
                        aria-label="تحديد جميع سجلات المرشحين"
                      />
                    </TableHead>
                  )}
                  <TableHead className="text-start">المرشح</TableHead>
                  <TableHead className="text-start">المسمى الوظيفي</TableHead>
                  <TableHead className="text-start">التطابق</TableHead>
                  <TableHead className="text-start">القرار والتوافق</TableHead>
                  <TableHead className="text-start">تاريخ الحفظ</TableHead>
                  <TableHead className="text-end">الإجراءات</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredCandidates.map((item, idx) => {
                  const isExpanded = expandedCandidateId === item.id;
                  const visibleName = maskName(item.candidateName, idx);
                  const checked = selectedIds.includes(item.id);
                  return (
                    <TableRow key={item.id}>
                      {canDeleteRecords && (
                        <TableCell className="text-center">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(val) => toggleSelectId(item.id, val === true)}
                            aria-label={`تحديد سجل ${visibleName}`}
                          />
                        </TableCell>
                      )}
                      <TableCell className="font-medium">
                        <div>{visibleName}</div>
                        {item.hrDecision && (
                          <span className="text-[11px] text-primary">
                            قرار HR: {getHrDecisionLabel(item.hrDecision)}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {item.jobTitle}
                      </TableCell>
                      <TableCell className="font-display font-bold tabular-nums">
                        {item.matchScore}%
                      </TableCell>
                      <TableCell className="text-xs">
                        <div className="font-medium text-foreground">{item.decisionLabel}</div>
                        <div className="text-muted-foreground">{item.policySummary}</div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground tabular-nums">
                        {formatArabicDateTime(item.savedAt)}
                      </TableCell>
                      <TableCell className="text-end">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant={isExpanded ? "default" : "outline"}
                            onClick={() => {
                              const nextOpen = isExpanded ? null : item.id;
                              setExpandedCandidateId(nextOpen);
                              if (nextOpen) {
                                onRecordAudit?.("view", visibleName, `عرض تفاصيل ملف المرشح`);
                              }
                            }}
                            className="text-xs whitespace-nowrap"
                          >
                            {isExpanded ? "إخفاء التفاصيل" : "عرض التفاصيل"}
                          </Button>
                          {canDeleteRecords && (
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              onClick={() =>
                                void handleDeleteRecord("candidate", item.id, visibleName)
                              }
                              aria-label={`حذف سجل ${visibleName}`}
                              className="size-8 text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            {expandedCandidateId &&
              (() => {
                const detailIdx = filteredCandidates.findIndex((c) => c.id === expandedCandidateId);
                const detail = detailIdx >= 0 ? filteredCandidates[detailIdx] : undefined;
                if (!detail) return null;
                const detailName = maskName(detail.candidateName, detailIdx);
                return (
                  <div className="border-t pt-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="font-display text-lg font-semibold">
                          {detailName} — {detail.jobTitle}
                        </h3>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          نسبة التطابق {detail.matchScore}% · {detail.decisionLabel}
                          {detail.hrNote ? ` · ملاحظة HR: ${detail.hrNote}` : ""}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setExpandedCandidateId(null)}
                      >
                        إغلاق التفاصيل
                      </Button>
                    </div>

                    {detail.criteriaBreakdown && detail.criteriaBreakdown.length > 0 && (
                      <div className="space-y-2 border-t pt-3">
                        <p className="font-semibold text-sm text-primary">
                          تفصيل الدرجات حسب معايير الوظيفة
                        </p>
                        <ul className="grid gap-2 md:grid-cols-2 text-xs">
                          {detail.criteriaBreakdown.map((item, idx) => (
                            <li key={idx} className="rounded-lg border bg-muted/25 p-3 space-y-1">
                              <div className="flex items-center justify-between font-semibold">
                                <span>{item.criterion}</span>
                                <span className="tabular-nums text-primary">{item.score}%</span>
                              </div>
                              <p className="text-muted-foreground">{item.justification}</p>
                              <p className="italic text-foreground/80">
                                دليل السيرة: &quot;{item.evidence_quote}&quot;
                              </p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="grid gap-4 md:grid-cols-2 text-sm">
                      <div className="space-y-1.5">
                        <p className="font-semibold text-success">نقاط القوة</p>
                        <ul className="list-disc space-y-1 ps-5 text-muted-foreground">
                          {detail.strengths.map((s, idx) => (
                            <li key={idx}>{s}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="space-y-1.5">
                        <p className="font-semibold text-destructive">نقاط النقص والفجوات</p>
                        <ul className="list-disc space-y-1 ps-5 text-muted-foreground">
                          {detail.gaps.map((g, idx) => (
                            <li key={idx}>{g}</li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <div className="grid gap-4 border-t pt-3 md:grid-cols-2 text-sm">
                      <div className="space-y-1.5">
                        <p className="font-semibold text-foreground">خطة التهيئة (الأيام 1–2)</p>
                        <ul className="list-disc space-y-1 ps-5 text-muted-foreground">
                          {detail.onboarding.days_1_2.map((d, idx) => (
                            <li key={idx}>{d}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="space-y-1.5">
                        <p className="font-semibold text-foreground">خطة التهيئة (الأيام 3–5)</p>
                        <ul className="list-disc space-y-1 ps-5 text-muted-foreground">
                          {detail.onboarding.days_3_5.map((d, idx) => (
                            <li key={idx}>{d}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                );
              })()}
          </div>
        )
      ) : filteredSimulations.length === 0 ? (
        <div className="rounded-2xl border bg-card px-6 py-10 text-center shadow-soft space-y-3">
          <BookOpenCheck className="mx-auto size-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            {normalizedQuery
              ? `لا توجد تقييمات محاكاة مطابقة للبحث «${searchQuery.trim()}».`
              : "لا توجد تقييمات محاكي تأهيل الموظف الجديد محفوظة بعد."}
          </p>
          {normalizedQuery && (
            <Button type="button" variant="outline" size="sm" onClick={() => setSearchQuery("")}>
              مسح البحث وعرض الكل
            </Button>
          )}
        </div>
      ) : (
        <div className="divide-y rounded-2xl border bg-card shadow-soft">
          {filteredSimulations.map((sim) => (
            <article key={sim.id} className="p-5 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
                    <span>{sim.candidateName}</span>
                    <span aria-hidden="true" className="text-muted-foreground">
                      ·
                    </span>
                    <span className="text-primary">{sim.jobTitle}</span>
                    <span aria-hidden="true" className="text-muted-foreground">
                      ·
                    </span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {sim.scenarioTitle}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                    {formatArabicDateTime(sim.evaluatedAt)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${
                      sim.status === "مطابق للدليل"
                        ? "text-success"
                        : sim.status === "مطابق جزئياً"
                          ? "text-accent-foreground"
                          : "text-destructive"
                    }`}
                  >
                    {sim.status === "مطابق للدليل" ? (
                      <CheckCircle2 className="size-3.5" />
                    ) : sim.status === "مطابق جزئياً" ? (
                      <CircleAlert className="size-3.5" />
                    ) : (
                      <XCircle className="size-3.5" />
                    )}
                    {sim.status} ({sim.score}%)
                  </span>
                  {canDeleteRecords && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() =>
                        void handleDeleteRecord("simulator", sim.id, sim.candidateName)
                      }
                      aria-label={`حذف تقييم ${sim.candidateName}`}
                      className="size-8 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              </div>
              <p className="text-sm text-foreground">{sim.scenarioQuestion}</p>
              <p className="text-xs leading-5 text-muted-foreground">
                <strong className="text-foreground">إجابة المرشح: </strong>
                {sim.candidateAnswer}
              </p>
              <p className="text-xs leading-5 text-muted-foreground">
                <strong className="text-foreground">التوجيه التصحيحي: </strong>
                {sim.correctiveGuidance}
              </p>
            </article>
          ))}
        </div>
      )}

      {totalRecords > 0 && canDeleteRecords && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Download className="size-3.5" />
            تُحفظ السجلات مشفرة في المتصفح وتُنزّل عبر أزرار التصدير أعلاه فقط بعد فتح الصلاحية.
          </span>
          {!confirmClearAll ? (
            <button
              type="button"
              onClick={() => setConfirmClearAll(true)}
              className="font-medium text-destructive hover:underline whitespace-nowrap"
            >
              مسح جميع السجلات
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span>تأكيد حذف كل السجلات؟</span>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={() => void handleClearAll()}
                className="h-7 text-xs"
              >
                نعم، احذف الكل
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setConfirmClearAll(false)}
                className="h-7 text-xs"
              >
                إلغاء
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
