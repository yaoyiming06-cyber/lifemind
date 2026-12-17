"use client";

import { useEffect, useRef, useState, type ChangeEvent, type ComponentType, type DragEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import ArchiveRestore from "lucide-react/dist/esm/icons/archive-restore.mjs";
import CalendarClock from "lucide-react/dist/esm/icons/calendar-clock.mjs";
import CheckCircle2 from "lucide-react/dist/esm/icons/check-circle-2.mjs";
import Database from "lucide-react/dist/esm/icons/database.mjs";
import ExternalLink from "lucide-react/dist/esm/icons/external-link.mjs";
import FileInput from "lucide-react/dist/esm/icons/file-input.mjs";
import FileText from "lucide-react/dist/esm/icons/file-text.mjs";
import GitBranch from "lucide-react/dist/esm/icons/git-branch.mjs";
import KeyRound from "lucide-react/dist/esm/icons/key-round.mjs";
import Link2 from "lucide-react/dist/esm/icons/link-2.mjs";
import NotebookTabs from "lucide-react/dist/esm/icons/notebook-tabs.mjs";
import PanelLeft from "lucide-react/dist/esm/icons/panel-left.mjs";
import ScanLine from "lucide-react/dist/esm/icons/scan-line.mjs";
import Settings2 from "lucide-react/dist/esm/icons/settings-2.mjs";
import TriangleAlert from "lucide-react/dist/esm/icons/triangle-alert.mjs";
import UploadCloud from "lucide-react/dist/esm/icons/upload-cloud.mjs";
import WandSparkles from "lucide-react/dist/esm/icons/wand-sparkles.mjs";
import XCircle from "lucide-react/dist/esm/icons/x-circle.mjs";
import X from "lucide-react/dist/esm/icons/x.mjs";
import { IslandNavigation } from "@/components/ui/island-navigation";
import { LifemindMark } from "@/components/lifemind-mark";
import { StartupAnimation } from "@/components/startup-animation";
import { InputSourceReader } from "@/components/input-source-reader";
import { ReviewSettingsPanel } from "@/components/review-settings";
import { defaultReviewSettings, normalizeReviewSettings, readStoredReviewSettings, reviewSettingsStorageKey, type ReviewSettings } from "@/lib/lifemind-review-settings";
import { motion, AnimatePresence, useReducedMotion } from "@/lib/simple-motion";
import {
  buildBatchPreviewRoot,
  buildPreviewFiles,
  buildPdfAssetPreviewFiles,
  buildVaultMoveFiles,
  buildVaultWriteFiles,
  preparePdfExtractedContent,
  type BatchStatus,
  type IntakeSource,
  type IntakeSourceType,
  type PreviewFile,
  type ReviewBatch,
  type VaultKnowledgeContext,
} from "@/lib/lifemind-core";
import {
  getReviewModelProviderPreset,
  createDeepSeekLogicLinkModelRequest,
  reviewModelProviderPresets,
  runReviewSkill,
  testReviewSkillConnection,
  type OpenAICompatibleModelRequest,
  type ReviewModelInvocation,
  type ReviewSkillProvider,
  type ReviewUsageSummary,
} from "@/lib/lifemind-review-runner";
import {
  buildLogicLinkPayload,
  buildLogicLinkPreviewFiles,
  createLocalLogicLinkUpdateDraft,
  mergeLogicLinkModelOutput,
  parseLogicLinkModelOutput,
  type LogicLinkUpdateDraft,
  type LogicLinkUpdateRange,
} from "@/lib/lifemind-link-update";

const navItems = [
  { label: "入库", icon: FileInput },
  { label: "审理", icon: WandSparkles },
  { label: "扫描", icon: ScanLine },
  { label: "设置", icon: Settings2 },
] as const;

type NavLabel = "入库" | "审理" | "扫描" | "设置";
type WorkflowSidebarItem = {
  id: string;
  label: string;
  icon: ComponentType<{ size?: number | string; strokeWidth?: number | string; className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  tab: string;
};

const workflowItemsByPage: Record<NavLabel, readonly WorkflowSidebarItem[]> = {
  入库: [
    { id: "upload", label: "上传内容", icon: FileInput, tab: "上传内容" },
    { id: "review-settings", label: "审理设置", icon: Settings2, tab: "审理设置" },
  ],
  审理: [
    { id: "input", label: "输入文本", icon: FileText, tab: "输入文本" },
    { id: "review", label: "AI 审理", icon: WandSparkles, tab: "AI 结果" },
    { id: "preview", label: "Obsidian 预览", icon: NotebookTabs, tab: "Obsidian 预览" },
  ],
  扫描: [
    { id: "logic", label: "逻辑连接", icon: ScanLine, tab: "逻辑连接" },
    { id: "range", label: "扫描范围", icon: GitBranch, tab: "扫描范围" },
    { id: "scan-settings", label: "扫描设置", icon: Settings2, tab: "扫描设置" },
  ],
  设置: [
    { id: "vault", label: "Vault", icon: Database, tab: "Vault" },
    { id: "model", label: "模型与 API", icon: KeyRound, tab: "模型与 API" },
  ],
};

type PreviewState = "idle" | "opening" | "opened" | "failed";
type VaultCheckState = "idle" | "checking" | "checked" | "failed";

const previewVault = {
  name: "lifemindreview01",
  indexFile: "00-审理确认总览.md",
};

function createPreviewRootResolver() {
  let pending: Promise<string> | null = null;

  return () => {
    if (!isDesktopApp()) {
      return Promise.resolve("");
    }

    if (!pending) {
      pending = invoke<string>("get_preview_root").catch((error) => {
        pending = null;
        throw error;
      });
    }

    return pending;
  };
}

const resolvePreviewRoot = createPreviewRootResolver();

const vaultPathStorageKey = "lifemind.vaultPath";
const reviewProviderStorageKey = "lifemind.reviewProvider";
const modelBaseUrlStorageKey = "lifemind.modelBaseUrl";
const modelNameStorageKey = "lifemind.modelName";
const modelFallbackStorageKey = "lifemind.modelFallbackToLocal";
const pdfQualitySampleCountStorageKey = "lifemind.pdfQualitySampleCount";
const pdfQualityThresholdReminder = 10;

type TransactionState = "idle" | "writing" | "written" | "undoing" | "undone" | "failed";
type ReviewRunState = "idle" | "reviewing" | "failed";
type KeychainState = "idle" | "loading" | "saved" | "failed";
type ApiTestState = "idle" | "testing" | "passed" | "failed";

type VaultInspection = {
  path: string;
  exists: boolean;
  isDir: boolean;
  hasObsidianConfig: boolean;
  canWrite: boolean;
  message: string;
};

type BatchManifest = {
  batchId: string;
  status: string;
  committedAt: string;
  files: Array<{
    operation?: "write" | "move";
    path: string;
    fromPath?: string | null;
    backupPath: string | null;
    existedBefore: boolean;
    noteId: string;
    title: string;
    reason?: string | null;
  }>;
};

type BatchManifestSummary = {
  batchId: string;
  status: string;
  committedAt: string;
  fileCount: number;
  createdCount: number;
  overwrittenCount: number;
  movedCount?: number;
};

type VaultWritePlanFile = {
  path: string;
  title: string;
  noteId: string;
  exists: boolean;
  existingSize: number | null;
  existingPreview: string | null;
};

type VaultMovePlanFile = {
  fromPath: string;
  toPath: string;
  title: string;
  noteId: string;
  reason: string;
  sourceExists: boolean;
  targetExists: boolean;
};

type VaultWritePlan = {
  files: VaultWritePlanFile[];
  moves: VaultMovePlanFile[];
  newCount: number;
  overwriteCount: number;
  moveCount: number;
};

type ExtractedContent = {
  title: string;
  content: string;
  sourceType: IntakeSourceType;
  pdfEvidence?: IntakeSource["pdfEvidence"];
  pdfQualitySource?: string;
  pdfTextLayerLowQuality?: boolean;
};

type PendingFileItem = {
  id: string;
  title: string;
  type: IntakeSourceType;
  sizeLabel: string;
  origin: "desktop-path" | "browser-file";
  path?: string;
  file?: File;
};

type LogicLinkRangePreset = "1d" | "7d" | "30d" | "all";
type LogicLinkRunState = "idle" | "scanning" | "reviewing" | "ready" | "confirming" | "confirmed" | "failed";

export default function Home() {
  const container = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  const focusBeforeMobileSidebarRef = useRef<HTMLElement | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => typeof window === "undefined" || window.innerWidth > 760);
  const [compactViewport, setCompactViewport] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const sourcePathHandlerRef = useRef<(paths: string[]) => void>(() => undefined);
  const previewRequestRef = useRef(0);
  const [activeNav, setActiveNav] = useState<NavLabel>("入库");
  const [activeTab, setActiveTab] = useState("上传内容");
  const [batchStatus, setBatchStatus] = useState<BatchStatus>("draft");
  const [previewState, setPreviewState] = useState<PreviewState>("idle");
  const [previewError, setPreviewError] = useState("");
  const [previewRoot, setPreviewRoot] = useState("");
  const [pasteDraft, setPasteDraft] = useState("");
  const [webUrlDraft, setWebUrlDraft] = useState("");
  const [pendingFileItems, setPendingFileItems] = useState<PendingFileItem[]>([]);
  const [stackHint, setStackHint] = useState("");
  const [reviewSettings, setReviewSettings] = useState<ReviewSettings>(() => {
    try { return readStoredReviewSettings(typeof window === "undefined" ? null : window.localStorage.getItem(reviewSettingsStorageKey)); }
    catch { return { ...defaultReviewSettings }; }
  });
  const [reviewSettingsStorageMessage, setReviewSettingsStorageMessage] = useState("");
  const [intakeError, setIntakeError] = useState("");
  const [reviewBatch, setReviewBatch] = useState<ReviewBatch | null>(null);
  const [reviewInputSources, setReviewInputSources] = useState<IntakeSource[]>([]);
  const [previewFiles, setPreviewFiles] = useState<PreviewFile[]>([]);
  const [writePlan, setWritePlan] = useState<VaultWritePlan | null>(null);
  const [batchHistory, setBatchHistory] = useState<BatchManifestSummary[]>([]);
  const [vaultPath, setVaultPath] = useState(() =>
    typeof window === "undefined" ? "" : (window.localStorage.getItem(vaultPathStorageKey) ?? ""),
  );
  const [reviewProvider, setReviewProvider] = useState<ReviewSkillProvider>(() =>
    typeof window === "undefined"
      ? "deepseek"
      : readStoredReviewProvider(window.localStorage.getItem(reviewProviderStorageKey)),
  );
  const [modelBaseUrl, setModelBaseUrl] = useState(() =>
    typeof window === "undefined"
      ? getDefaultDeepSeekSetting("baseUrl")
      : readStoredDeepSeekSetting(
          window.localStorage.getItem(modelBaseUrlStorageKey),
          window.localStorage.getItem(reviewProviderStorageKey),
          "baseUrl",
        ),
  );
  const [modelName, setModelName] = useState(() =>
    typeof window === "undefined"
      ? getDefaultDeepSeekSetting("model")
      : readStoredDeepSeekSetting(
          window.localStorage.getItem(modelNameStorageKey),
          window.localStorage.getItem(reviewProviderStorageKey),
          "model",
        ),
  );
  const [fallbackToLocal, setFallbackToLocal] = useState(() =>
    typeof window === "undefined" ? true : window.localStorage.getItem(modelFallbackStorageKey) !== "false",
  );
  const [modelApiKey, setModelApiKey] = useState("");
  const [keychainState, setKeychainState] = useState<KeychainState>("idle");
  const [keychainMessage, setKeychainMessage] = useState("");
  const [apiTestState, setApiTestState] = useState<ApiTestState>("idle");
  const [apiTestMessage, setApiTestMessage] = useState("");
  const [vaultCheckState, setVaultCheckState] = useState<VaultCheckState>("idle");
  const [vaultInspection, setVaultInspection] = useState<VaultInspection | null>(null);
  const [reviewRunState, setReviewRunState] = useState<ReviewRunState>("idle");
  const [reviewEngineMessage, setReviewEngineMessage] = useState("");
  const [reviewUsage, setReviewUsage] = useState<ReviewUsageSummary | null>(null);
  const [transactionState, setTransactionState] = useState<TransactionState>("idle");
  const [transactionMessage, setTransactionMessage] = useState("");
  const [lastManifest, setLastManifest] = useState<BatchManifest | null>(null);
  const [logicLinkRangePreset, setLogicLinkRangePreset] = useState<LogicLinkRangePreset>("7d");
  const [logicLinkDraft, setLogicLinkDraft] = useState<LogicLinkUpdateDraft | null>(null);
  const [logicLinkRunState, setLogicLinkRunState] = useState<LogicLinkRunState>("idle");
  const [logicLinkMessage, setLogicLinkMessage] = useState("");
  const [logicLinkPreviewState, setLogicLinkPreviewState] = useState<PreviewState>("idle");
  const [logicLinkLastManifest, setLogicLinkLastManifest] = useState<BatchManifest | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;
  const batchSources = reviewBatch?.sources ?? [];
  const inputSources = reviewBatch ? reviewInputSources.length > 0 ? reviewInputSources : batchSources : [];
  const batchNotes = reviewBatch?.notes ?? [];
  const batchCorrections = reviewBatch?.corrections ?? [];
  const batchRelations = reviewBatch?.relations ?? [];
  const pendingTextCount = pasteDraft.trim() ? 1 : 0;
  const pendingInputCount = pendingTextCount + pendingFileItems.length;
  const vaultWriteFiles = reviewBatch ? buildVaultWriteFiles(reviewBatch) : [];
  const vaultMoveFiles = reviewBatch ? buildVaultMoveFiles(reviewBatch) : [];
  const batchPreviewRoot = reviewBatch && previewRoot ? buildBatchPreviewRoot(previewRoot, reviewBatch.id) : previewRoot;
  const currentPreviewRoot = batchPreviewRoot;
  const firstNote = batchNotes[0];
  const firstPathSegments = firstNote?.path.split("/").map((segment) => segment.trim()) ?? [];
  const logicLinkSuggestionCount = logicLinkDraft?.suggestions.length ?? 0;
  const reviewEngineLabel =
    reviewProvider === "local"
      ? "本地 fallback"
      : modelBaseUrl.trim() && modelName.trim() && modelApiKey.trim()
        ? `${getReviewProviderLabel(reviewProvider)} 已配置`
        : `${getReviewProviderLabel(reviewProvider)} 待补全`;
  const batchPanelTitle =
    !reviewBatch
      ? "等待批次"
      : batchStatus === "confirmed"
      ? "整批已确认"
      : batchStatus === "removed"
        ? "本批次已删除"
        : "整批确认";
  const batchStatusLabel =
    !reviewBatch
      ? "暂无审理批次"
      : batchStatus === "confirmed"
      ? `已确认批次 ${reviewBatch.id}`
      : batchStatus === "removed"
        ? `已删除批次 ${reviewBatch.id}`
        : `草稿批次 ${reviewBatch.id}`;
  const batchStatusCopy =
    !reviewBatch
      ? "上传或粘贴学习材料后，这里会生成可确认的审理批次。"
      : batchStatus === "confirmed"
      ? "已确认：本批次已写入真实 Obsidian Vault，可通过撤销写入恢复。"
      : batchStatus === "removed"
        ? "已删除：本批次已撤销，新增文件会被清理，覆盖文件会恢复旧内容。"
        : "等待确认：检查无误后可以整批写入真实 Vault，或删除本批次重新生成。";
  const previewStatusCopy =
    previewState === "opened"
      ? `由 LifeMind 桌面脚本写入并打开当前批次文件夹；预览目录：${currentPreviewRoot}`
      : previewState === "opening"
        ? "正在打开 Obsidian 临时预览，打开后 LifeMind 会自动回到审理确认页。"
        : previewState === "failed"
          ? `Obsidian 预览打开失败：${previewError || "请确认 Obsidian 已安装并已注册临时 Vault。"}`
          : "点击打开预览后，LifeMind 会调用桌面脚本打开 Obsidian，再回到这里等待确认。";
  const statusPillCopy =
    activeNav === "入库"
      ? reviewRunState === "reviewing"
        ? "正在审理"
        : pendingInputCount > 0
          ? `${pendingInputCount} 条待审理`
          : "等待上传文件"
      : activeNav === "扫描"
        ? logicLinkRunState === "scanning"
          ? "正在扫描"
          : logicLinkRunState === "reviewing"
            ? "正在审理"
            : logicLinkRunState === "ready"
          ? `${logicLinkSuggestionCount} 条连接建议待确认`
          : logicLinkRunState === "confirming"
            ? "正在写入连接"
            : "等待关系扫描"
        : activeNav === "设置"
          ? "本地配置"
          : batchStatusLabel;
  const islandStatus =
    activeNav === "入库" && reviewRunState === "reviewing"
      ? "正在审理"
      : activeNav === "扫描" && logicLinkRunState === "scanning"
        ? "正在扫描"
        : activeNav === "扫描" && logicLinkRunState === "reviewing"
          ? "正在审理"
          : activeNav === "扫描" && logicLinkRunState === "confirming"
            ? "正在写入"
            : undefined;
  const writePlanCopy = writePlan
    ? `${writePlan.newCount} 条新建 / ${writePlan.overwriteCount} 条覆盖 / ${writePlan.moveCount} 条迁移`
    : vaultPath.trim() && reviewBatch
      ? "等待检查"
      : "确认前检查";

  useEffect(() => {
    if (typeof window === "undefined") return;

    const storage = window.localStorage;
    const storedProvider = storage.getItem(reviewProviderStorageKey);
    const providerWasMigrated = storedProvider !== "deepseek";
    const storedModel = storage.getItem(modelNameStorageKey);
    const modelWasMigrated = isLegacyDeepSeekModel(storedModel);

    storage.setItem(reviewProviderStorageKey, "deepseek");

    if (providerWasMigrated || !storage.getItem(modelBaseUrlStorageKey)?.trim()) {
      storage.setItem(modelBaseUrlStorageKey, getDefaultDeepSeekSetting("baseUrl"));
    }

    if (providerWasMigrated || modelWasMigrated || !storedModel?.trim()) {
      storage.setItem(modelNameStorageKey, getDefaultDeepSeekSetting("model"));
    }
  }, []);

  useEffect(() => {
    if (reviewProvider === "local") {
      return;
    }

    if (!isDesktopApp()) {
      return;
    }

    let cancelled = false;

    void Promise.resolve()
      .then(async () => {
        if (cancelled) return;
        setKeychainState("loading");
        setKeychainMessage("正在从系统钥匙串读取 API Key...");
        const value = await invoke<string | null>("load_model_api_key", { provider: reviewProvider });
        if (cancelled) return;
        setModelApiKey(value ?? "");
        setKeychainState("idle");
        setKeychainMessage(value ? "已从系统钥匙串读取 API Key。" : "系统钥匙串中还没有该模型的 API Key。");
      })
      .catch((error) => {
        if (cancelled) return;
        setModelApiKey("");
        setKeychainState("failed");
        setKeychainMessage(error instanceof Error ? error.message : String(error));
      });

    return () => {
      cancelled = true;
    };
  }, [reviewProvider]);

  useEffect(() => {
    if (!isDesktopApp()) {
      return;
    }

    let cancelled = false;
    void resolvePreviewRoot()
      .then((root) => {
        if (!cancelled) {
          setPreviewRoot(root);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setPreviewError(error instanceof Error ? error.message : String(error));
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isDesktopApp()) {
      return;
    }

    let cancelled = false;
    let unlisten: (() => void) | null = null;

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === "drop") {
          sourcePathHandlerRef.current(event.payload.paths);
        }
      })
      .then((nextUnlisten) => {
        if (cancelled) {
          nextUnlisten();
          return;
        }

        unlisten = nextUnlisten;
      })
      .catch((error) => {
        if (!cancelled) {
          setIntakeError(error instanceof Error ? error.message : String(error));
        }
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  function handleNavChange(label: NavLabel) {
    setActiveNav(label);

    if (label === "入库") {
      setActiveTab("上传内容");
    }
    if (label === "审理") {
      setActiveTab("AI 结果");
    }
    if (label === "扫描") {
      setActiveTab("逻辑连接");
    }
    if (label === "设置") {
      setActiveTab("Vault");
    }
  }

  function handleVaultPathChange(value: string) {
    setVaultPath(value);
    window.localStorage.setItem(vaultPathStorageKey, value);
    setVaultCheckState("idle");
    setVaultInspection(null);
    setWritePlan(null);
    setBatchHistory([]);
  }

  function handleReviewProviderChange(value: ReviewSkillProvider) {
    setReviewProvider(value);
    window.localStorage.setItem(reviewProviderStorageKey, value);
    setApiTestState("idle");
    setApiTestMessage("");

    if (value === "local") {
      setModelApiKey("");
      setKeychainState("idle");
      setKeychainMessage("");
    } else if (!isDesktopApp()) {
      setKeychainState("idle");
      setKeychainMessage("API Key 只在桌面 App 中保存到系统钥匙串。");
    }
  }

  function handleModelBaseUrlChange(value: string) {
    setModelBaseUrl(value);
    window.localStorage.setItem(modelBaseUrlStorageKey, value);
    setApiTestState("idle");
    setApiTestMessage("");
  }

  function handleModelNameChange(value: string) {
    setModelName(value);
    window.localStorage.setItem(modelNameStorageKey, value);
    setApiTestState("idle");
    setApiTestMessage("");
  }

  function handleFallbackToLocalChange(value: boolean) {
    setFallbackToLocal(value);
    window.localStorage.setItem(modelFallbackStorageKey, value ? "true" : "false");
  }

  function handleLogicLinkRangePresetChange(value: LogicLinkRangePreset) {
    setLogicLinkRangePreset(value);

    if (logicLinkDraft) {
      void clearExistingLogicLinkDraftBeforeGenerate(`已切换到${logicLinkRangeLabel(value)}，请重新生成逻辑连接建议。`);
      return;
    }

    setLogicLinkPreviewState("idle");
    if (logicLinkRunState === "failed" || logicLinkRunState === "confirmed") {
      setLogicLinkRunState("idle");
      setLogicLinkMessage("");
    }
  }

  function handleModelApiKeyChange(value: string) {
    setModelApiKey(value);
    setKeychainState("idle");
    setKeychainMessage("Key 尚未保存到系统钥匙串。");
    setApiTestState("idle");
    setApiTestMessage("");
  }

  async function handleSaveModelApiKey() {
    if (reviewProvider === "local") return;

    if (!isDesktopApp()) {
      setKeychainState("failed");
      setKeychainMessage("API Key 只能在 LifeMind 桌面 App 中保存。");
      return;
    }

    setKeychainState("loading");
    setKeychainMessage("正在保存 API Key 到系统钥匙串...");

    try {
      await invoke("save_model_api_key", {
        provider: reviewProvider,
        apiKey: modelApiKey,
      });
      setKeychainState("saved");
      setKeychainMessage(modelApiKey.trim() ? "API Key 已保存到系统钥匙串。" : "已清除系统钥匙串中的 API Key。");
    } catch (error) {
      setKeychainState("failed");
      setKeychainMessage(error instanceof Error ? error.message : String(error));
    }
  }

  async function handleTestModelApiConnection() {
    if (reviewProvider === "local") {
      setApiTestState("failed");
      setApiTestMessage("请选择一个外部模型供应商后再测试 API 连接。");
      return;
    }

    if (!modelApiKey.trim()) {
      setApiTestState("failed");
      setApiTestMessage("请先填写 API Key。");
      return;
    }

    setApiTestState("testing");
    setApiTestMessage("正在用 lifemind.review.v2 最小样例测试连接...");

    try {
      const result = await testReviewSkillConnection({
        provider: reviewProvider,
        baseUrl: modelBaseUrl,
        apiKey: modelApiKey,
        model: modelName,
        modelInvoker: isDesktopApp() ? invokeReviewSkillModel : undefined,
      });
      setApiTestState("passed");
      setApiTestMessage(`连接成功：${getReviewProviderLabel(result.provider)} 返回已通过协议校验。`);
    } catch (error) {
      setApiTestState("failed");
      setApiTestMessage(error instanceof Error ? error.message : String(error));
    }
  }

  async function handleValidateVaultPath() {
    return validateVaultPath();
  }

  async function validateVaultPath() {
    const normalizedPath = vaultPath.trim();

    if (!normalizedPath) {
      const inspection: VaultInspection = {
        path: "",
        exists: false,
        isDir: false,
        hasObsidianConfig: false,
        canWrite: false,
        message: "请先填写真实 Obsidian Vault 路径。",
      };
      setVaultInspection(inspection);
      setVaultCheckState("failed");
      return inspection;
    }

    if (!("__TAURI_INTERNALS__" in window)) {
      const inspection: VaultInspection = {
        path: normalizedPath,
        exists: false,
        isDir: false,
        hasObsidianConfig: false,
        canWrite: false,
        message: "Vault 路径检查只能在 LifeMind 桌面 App 中执行。",
      };
      setVaultInspection(inspection);
      setVaultCheckState("failed");
      return inspection;
    }

    setVaultCheckState("checking");

    try {
      const inspection = await invoke<VaultInspection>("validate_vault_path", {
        vaultRoot: normalizedPath,
      });
      setVaultInspection(inspection);
      setVaultCheckState(inspection.canWrite && inspection.hasObsidianConfig ? "checked" : "failed");

      if (inspection.canWrite && inspection.hasObsidianConfig) {
        await refreshBatchHistory(normalizedPath);
        if (reviewBatch) {
          await inspectWritePlan(reviewBatch, normalizedPath);
        }
      }

      return inspection;
    } catch (error) {
      const inspection: VaultInspection = {
        path: normalizedPath,
        exists: false,
        isDir: false,
        hasObsidianConfig: false,
        canWrite: false,
        message: error instanceof Error ? error.message : String(error),
      };
      setVaultInspection(inspection);
      setVaultCheckState("failed");
      return inspection;
    }
  }

  async function inspectWritePlan(batch: ReviewBatch, root = vaultPath.trim()) {
    if (!root || !isDesktopApp()) {
      setWritePlan(null);
      return null;
    }

    try {
      const plan = await invoke<VaultWritePlan>("inspect_vault_write_plan", {
        vaultRoot: root,
        files: buildVaultWriteFiles(batch),
        moves: buildVaultMoveFiles(batch),
      });
      setWritePlan(plan);
      return plan;
    } catch (error) {
      setWritePlan(null);
      setTransactionMessage(error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  async function refreshBatchHistory(root = vaultPath.trim()) {
    if (!root || !isDesktopApp()) {
      setBatchHistory([]);
      return;
    }

    try {
      const history = await invoke<BatchManifestSummary[]>("list_review_batches", {
        vaultRoot: root,
      });
      setBatchHistory(history);
    } catch {
      setBatchHistory([]);
    }
  }

  function updateReviewSettings(next: ReviewSettings) {
    setReviewSettings(next);
    try {
      window.localStorage.setItem(reviewSettingsStorageKey, JSON.stringify(normalizeReviewSettings(next)));
      setReviewSettingsStorageMessage("");
    } catch {
      setReviewSettingsStorageMessage("本次选择已生效，但无法保存到本地；重启后需要重新设置。");
    }
  }

  async function commitReviewBatch(sources: IntakeSource[]) {
    const settingsSnapshot = normalizeReviewSettings(reviewSettings);
    const readableSources = sources.filter((source) => source.content.trim().length > 0);

    if (readableSources.length === 0) {
      setReviewRunState("failed");
      setReviewEngineMessage("");
      setIntakeError("没有可审理内容。请提供可提取的文本，或确保 PDF 页面能够成功渲染为图像。");
      return false;
    }

    const blockedPdfSources = readableSources.filter((source) => source.pdfQuality?.qualityStatus === "blocked");

    const unreviewableBlockedPdfs = blockedPdfSources.filter(
      (source) => !source.pdfEvidence?.pages.some((page) => page.imageReviewRequired && page.imageDataUrl),
    );

    if (unreviewableBlockedPdfs.length > 0) {
      setReviewRunState("failed");
      setReviewEngineMessage("");
      setIntakeError(
        `以下 PDF 的困难文字超过 50%，且没有可复核的原始页图像，已停止审理：${unreviewableBlockedPdfs.map((source) => source.title).join("、")}。请补充清晰材料或人工转录。`,
      );
      return false;
    }

    setReviewRunState("reviewing");
    setIntakeError("");
    setReviewEngineMessage("正在生成 Skill 请求并审理上传内容...");
    setReviewUsage(null);
    const loadingStartedAt = getInteractionTimeMs();
    await waitForNextPaint();

    try {
      const vaultKnowledge = await loadVaultKnowledgeContext();
      const result = await runReviewSkill(readableSources, {
        provider: reviewProvider,
        baseUrl: modelBaseUrl,
        apiKey: modelApiKey,
        model: modelName,
        fallbackToLocal,
        settings: settingsSnapshot,
        vaultContext: vaultKnowledge.context,
        modelInvoker: isDesktopApp() ? invokeReviewSkillModel : undefined,
        targetFolderInvoker: isDesktopApp() ? invokeReviewSkillModel : undefined,
        diagnosticLogger: isDesktopApp()
          ? async (event) => {
              try {
                await invoke("write_review_diagnostic_log", { event });
              } catch {
                // 本地诊断日志失败不能阻断审理流程。
              }
            }
          : undefined,
      });
      const nextBatch = result.batch;

      setReviewBatch(nextBatch);
      setReviewInputSources(nextBatch.sources);
      setReviewUsage(result.usage);
      setPreviewFiles(buildPreviewFiles(nextBatch));
      setBatchStatus("draft");
      setPreviewState("idle");
      setPreviewError("");
      setTransactionState("idle");
      setTransactionMessage("");
      setLastManifest(null);
      setWritePlan(null);
      await waitForMinimumLoading(loadingStartedAt);
      setReviewRunState("idle");
      const pdfQualityMessage = readableSources
        .filter((source) => source.pdfQuality && source.pdfQuality.qualityStatus !== "normal")
        .map(
          (source) =>
            `PDF“${source.title}”困难文字约 ${Math.round((source.pdfQuality?.difficultyRatio ?? 0) * 100)}%，结果需按${source.pdfQuality?.qualityStatus === "partial" ? "部分审理" : "风险提示"}复核。`,
        )
        .join(" ");
      const pdfQualityReminder = recordPdfQualitySamples(readableSources);
      setReviewEngineMessage(
        [
          result.message,
          vaultKnowledge.message,
          pdfQualityMessage,
          pdfQualityReminder,
        ].filter(Boolean).join(" "),
      );
      setActiveNav("审理");
      setActiveTab("AI 结果");

      void inspectWritePlan(nextBatch);
      void refreshBatchHistory();
      return true;
    } catch (error) {
      await waitForMinimumLoading(loadingStartedAt);
      setReviewRunState("failed");
      setReviewEngineMessage("");
      setIntakeError(formatReviewFailure(error));
      return false;
    }
  }

  async function loadVaultKnowledgeContext(): Promise<{ context: VaultKnowledgeContext | null; message: string }> {
    const root = vaultPath.trim();

    if (!root || !isDesktopApp()) {
      return { context: null, message: "" };
    }

    setReviewEngineMessage("正在读取真实 Vault 的既有知识结构...");

    try {
      const context = await invoke<VaultKnowledgeContext>("scan_vault_knowledge", {
        vaultRoot: root,
      });
      const message =
        context.roots.length > 0 || context.notes.length > 0
          ? `已参考 ${context.roots.length} 个技术栈 / ${context.notes.length} 篇既有笔记。`
          : "真实 Vault 目前没有可参考的 Markdown 索引。";
      return { context, message };
    } catch (error) {
      const message = `Vault 索引读取失败，已改用无索引审理：${error instanceof Error ? error.message : String(error)}`;

      return { context: null, message };
    }
  }

  async function handleStartReview() {
    const content = pasteDraft;

    if (!content.trim() && pendingFileItems.length === 0) {
      setIntakeError("请先粘贴学习材料，或上传一个待审理文件。");
      return;
    }

    setActiveNav("入库");
    setActiveTab("上传内容");
    setReviewRunState("reviewing");
    setIntakeError("");
    setReviewEngineMessage("正在解析待审理输入...");
    await waitForNextPaint();

    const textSources: IntakeSource[] = content.trim()
      ? [
          {
            id: "pasted-1",
            title: inferTitleFromText(content),
            type: "text",
            stackHint,
            content,
          },
        ]
      : [];
    const extracted = await Promise.allSettled(
      pendingFileItems.map((item, index) => extractPendingFileSource(item, index, stackHint)),
    );
    const fileSources = extracted.flatMap((item) => (item.status === "fulfilled" ? [item.value] : []));
    const extractionErrors = extracted.flatMap((item) =>
      item.status === "rejected" ? [item.reason instanceof Error ? item.reason.message : String(item.reason)] : [],
    );
    const committed = await commitReviewBatch([...textSources, ...fileSources]);

    if (!committed) return;

    setPasteDraft("");
    setPendingFileItems([]);

    if (extractionErrors.length > 0) {
      setReviewEngineMessage((current) =>
        [current, `已跳过 ${extractionErrors.length} 个暂不支持的文件：${extractionErrors.join("；")}`]
          .filter(Boolean)
          .join(" "),
      );
    }
  }

  function handleSourceFiles(files: FileList | File[]) {
    const selectedFiles = Array.from(files);

    if (selectedFiles.length === 0) return;

    setActiveNav("入库");
    setActiveTab("上传内容");
    setIntakeError("");
    setReviewEngineMessage(`已加入 ${selectedFiles.length} 个待审理文件，点击开始审理后再解析。`);
    enqueuePendingFiles(selectedFiles.map((file, index) => createPendingBrowserFileItem(file, index)));
  }

  function handleSourcePaths(paths: string[]) {
    const selectedPaths = paths.map((path) => path.trim()).filter(Boolean);

    if (selectedPaths.length === 0) return;

    if (reviewRunState === "reviewing") {
      setIntakeError("当前已有审理任务正在运行，请稍后再导入。");
      return;
    }

    setActiveNav("入库");
    setActiveTab("上传内容");
    setIntakeError("");
    setReviewEngineMessage(`已加入 ${selectedPaths.length} 个待审理文件，点击开始审理后再解析。`);
    enqueuePendingFiles(selectedPaths.map((path, index) => createPendingPathFileItem(path, index)));
  }

  async function handleWebUrlReview() {
    const url = webUrlDraft.trim();

    if (!url) {
      setIntakeError("请先填写网页链接。");
      return;
    }

    if (!isDesktopApp()) {
      setIntakeError("网页抓取只能在 LifeMind 桌面 App 中执行。");
      return;
    }

    setReviewRunState("reviewing");
    setIntakeError("");
    setReviewEngineMessage("正在抓取网页正文...");
    const loadingStartedAt = getInteractionTimeMs();
    await waitForNextPaint();

    try {
      const extracted = await invoke<ExtractedContent>("extract_webpage_text", { url });
      setReviewEngineMessage("网页正文已提取，正在进入 Skill 审理...");
      await commitReviewBatch([
        {
          id: "web-1",
          title: extracted.title || url,
          type: extracted.sourceType,
          stackHint,
          content: extracted.content,
        },
      ]);
    } catch (error) {
      await waitForMinimumLoading(loadingStartedAt);
      setReviewRunState("failed");
      setReviewEngineMessage("");
      setIntakeError(error instanceof Error ? error.message : String(error));
    }
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.currentTarget.files) {
      handleSourceFiles(event.currentTarget.files);
      event.currentTarget.value = "";
    }
  }

  async function handleSelectFiles() {
    if (!isDesktopApp()) {
      fileInputRef.current?.click();
      return;
    }

    try {
      const paths = await invoke<string[]>("select_intake_file_paths");
      handleSourcePaths(paths);
    } catch (error) {
      setReviewRunState("failed");
      setReviewEngineMessage("");
      setIntakeError(error instanceof Error ? error.message : String(error));
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    handleSourceFiles(event.dataTransfer.files);
  }

  function enqueuePendingFiles(items: PendingFileItem[]) {
    setPendingFileItems((current) => {
      const existingKeys = new Set(current.map(getPendingFileKey));
      const uniqueItems = items.filter((item) => {
        const key = getPendingFileKey(item);

        if (existingKeys.has(key)) return false;
        existingKeys.add(key);
        return true;
      });

      return [...current, ...uniqueItems];
    });
  }

  useEffect(() => {
    sourcePathHandlerRef.current = (paths: string[]) => {
      handleSourcePaths(paths);
    };
  });

  function removePendingFile(id: string) {
    setPendingFileItems((current) => current.filter((item) => item.id !== id));
  }

  function clearPendingFiles() {
    setPendingFileItems([]);
    setReviewEngineMessage("");
  }

  async function handleConfirmBatch() {
    if (!reviewBatch) return;

    if (!vaultPath.trim()) {
      setTransactionState("failed");
      setTransactionMessage("请先在设置页填写真实 Obsidian Vault 路径。");
      handleNavChange("设置");
      return;
    }

    const inspection = await validateVaultPath();

    if (!inspection.canWrite) {
      setTransactionState("failed");
      setTransactionMessage(inspection.message);
      handleNavChange("设置");
      return;
    }

    if (!inspection.hasObsidianConfig) {
      setTransactionState("failed");
      setTransactionMessage("未发现 .obsidian 配置目录，为避免误写入，已停止确认。");
      handleNavChange("设置");
      return;
    }

    setTransactionState("writing");
    setTransactionMessage("正在检查写入计划...");

    try {
      await inspectWritePlan(reviewBatch, vaultPath.trim());
      setTransactionMessage("正在写入真实 Obsidian Vault...");
      const manifest = await invoke<BatchManifest>("confirm_review_batch", {
        vaultRoot: vaultPath.trim(),
        batchId: reviewBatch.id,
        files: vaultWriteFiles,
        moves: vaultMoveFiles,
      });
      const confirmedPreviewRoot = buildBatchPreviewRoot(previewRoot, reviewBatch.id);
      let cleanupMessage = "临时预览已清理";

      if (isDesktopApp()) {
        try {
          await invoke("discard_review_preview", {
            previewRoot: confirmedPreviewRoot,
          });
        } catch (error) {
          cleanupMessage = `临时预览清理失败：${error instanceof Error ? error.message : String(error)}`;
        }
      }

      setLastManifest(manifest);
      setBatchStatus("confirmed");
      setReviewBatch((current) => (current ? { ...current, status: "confirmed" } : current));
      setPreviewFiles([]);
      setPreviewState("idle");
      setTransactionState("written");
      setTransactionMessage(
        `已写入 ${vaultWriteFiles.length} 条笔记，迁移 ${vaultMoveFiles.length} 条旧笔记，并创建批次事务记录；${cleanupMessage}。`,
      );
      void refreshBatchHistory();
    } catch (error) {
      setTransactionState("failed");
      setTransactionMessage(error instanceof Error ? error.message : String(error));
    }
  }

  async function handleRemoveBatch() {
    if (!reviewBatch) return;

    if (batchStatus !== "confirmed") {
      const removedBatchId = reviewBatch.id;
      const removedPreviewRoot = buildBatchPreviewRoot(previewRoot, reviewBatch.id);

      previewRequestRef.current += 1;
      setBatchStatus("draft");
      setReviewBatch(null);
      setReviewInputSources([]);
      setReviewUsage(null);
      setPreviewFiles([]);
      setWritePlan(null);
      setLastManifest(null);
      setPreviewState("idle");
      setPreviewError("");
      setTransactionState("idle");
      setTransactionMessage("");
      setReviewEngineMessage(`已删除未确认批次 ${removedBatchId}，没有写入真实 Vault。`);
      setActiveNav("入库");
      setActiveTab("上传内容");

      if (isDesktopApp()) {
        void invoke("discard_review_preview", {
          previewRoot: removedPreviewRoot,
        }).catch((error) => {
          setReviewEngineMessage(
            `已删除未确认批次 ${removedBatchId}，但临时预览目录清理失败：${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        });
      }
      return;
    }

    if (!vaultPath.trim()) {
      setTransactionState("failed");
      setTransactionMessage("缺少真实 Obsidian Vault 路径，无法撤销已确认批次。");
      handleNavChange("设置");
      return;
    }

    if (!isDesktopApp()) {
      setTransactionState("failed");
      setTransactionMessage("真实 Vault 撤销只能在 LifeMind 桌面 App 中执行。");
      return;
    }

    setTransactionState("undoing");
    setTransactionMessage("正在撤销本批次写入...");

    try {
      const manifest = await invoke<BatchManifest>("undo_review_batch", {
        vaultRoot: vaultPath.trim(),
        batchId: reviewBatch.id,
      });
      setLastManifest(manifest);
      setBatchStatus("removed");
      setReviewBatch((current) => (current ? { ...current, status: "removed" } : current));
      setTransactionState("undone");
      setTransactionMessage("已撤销本批次写入：新增文件已删除，覆盖文件已恢复。");
      setWritePlan(null);
      void refreshBatchHistory();
    } catch (error) {
      setTransactionState("failed");
      setTransactionMessage(error instanceof Error ? error.message : String(error));
    }
  }

  async function handleUndoHistoryBatch(batchId: string) {
    if (!vaultPath.trim()) {
      setTransactionState("failed");
      setTransactionMessage("缺少真实 Obsidian Vault 路径，无法撤销历史批次。");
      handleNavChange("设置");
      return;
    }

    if (!isDesktopApp()) {
      setTransactionState("failed");
      setTransactionMessage("历史批次撤销只能在 LifeMind 桌面 App 中执行。");
      return;
    }

    setTransactionState("undoing");
    setTransactionMessage(`正在撤销批次 ${batchId}...`);

    try {
      const manifest = await invoke<BatchManifest>("undo_review_batch", {
        vaultRoot: vaultPath.trim(),
        batchId,
      });
      setLastManifest(manifest);

      if (reviewBatch?.id === batchId) {
        setBatchStatus("removed");
        setReviewBatch((current) => (current ? { ...current, status: "removed" } : current));
        setWritePlan(null);
      }

      setTransactionState("undone");
      setTransactionMessage(`已撤销批次 ${batchId}。`);
      void refreshBatchHistory();
    } catch (error) {
      setTransactionState("failed");
      setTransactionMessage(error instanceof Error ? error.message : String(error));
    }
  }

  async function generateLogicLinkDraft() {
    if (!vaultPath.trim()) {
      setLogicLinkRunState("failed");
      setLogicLinkMessage("请先在设置页填写真实 Obsidian Vault 路径。");
      handleNavChange("设置");
      return;
    }

    if (!isDesktopApp()) {
      setLogicLinkRunState("failed");
      setLogicLinkMessage("逻辑连接更新只能在 LifeMind 桌面 App 中扫描真实 Vault。");
      return;
    }

    setLogicLinkRunState("scanning");
    setLogicLinkMessage("正在扫描真实 Vault 的笔记、目录和现有关系...");
    setLogicLinkPreviewState("idle");
    const loadingStartedAt = getInteractionTimeMs();
    await waitForNextPaint();
    const cleanupWarning = await clearExistingLogicLinkDraftBeforeGenerate(undefined, {
      resetRunState: false,
    });

    try {
      const inspection = await validateVaultPath();

      if (!inspection.canWrite || !inspection.hasObsidianConfig) {
        setLogicLinkRunState("failed");
        setLogicLinkMessage(inspection.hasObsidianConfig ? inspection.message : "未发现 .obsidian 配置目录，已停止扫描。");
        return;
      }

      const context = await invoke<VaultKnowledgeContext>("scan_vault_knowledge", {
        vaultRoot: vaultPath.trim(),
      });
      const localDraft = createLocalLogicLinkUpdateDraft(context, {
        range: logicLinkRangeToRequest(logicLinkRangePreset),
      });

      if (localDraft.suggestions.length === 0) {
        await waitForMinimumLoading(loadingStartedAt);
        setLogicLinkDraft(localDraft);
        setLogicLinkRunState("ready");
        setLogicLinkMessage(
          `已扫描 ${localDraft.scannedNoteCount} 篇笔记，本次范围内没有可补全的后续枝节候选。${cleanupWarning}`,
        );
        return;
      }

      if (reviewProvider === "local") {
        await waitForMinimumLoading(loadingStartedAt);
        setLogicLinkDraft(localDraft);
        setLogicLinkRunState("ready");
        setLogicLinkMessage(
          `已用本地时间排序脚本生成 ${localDraft.suggestions.length} 条候选；当前未调用外部模型复审。${cleanupWarning}`,
        );
        return;
      }

      setLogicLinkRunState("reviewing");
      setLogicLinkMessage("本地候选已生成，正在调用模型复审逻辑关系...");
      const reviewResult = await reviewLogicLinkDraftWithModel(localDraft);
      await waitForMinimumLoading(loadingStartedAt);
      setLogicLinkDraft(reviewResult.draft);
      setLogicLinkRunState("ready");
      if (reviewResult.usedFallback) {
        setLogicLinkMessage(
          `外部模型复审失败，已保留本地时间排序候选 ${reviewResult.draft.suggestions.length} 条：${reviewResult.fallbackReason}${cleanupWarning}`,
        );
      } else {
        setLogicLinkMessage(
          `模型复审完成：本地候选 ${localDraft.suggestions.length} 条，保留 ${reviewResult.draft.suggestions.length} 条可确认连接。${cleanupWarning}`,
        );
      }
    } catch (error) {
      await waitForMinimumLoading(loadingStartedAt);
      if (reviewProvider !== "local" && fallbackToLocal) {
        setLogicLinkRunState("failed");
        setLogicLinkMessage(`逻辑连接更新失败：${error instanceof Error ? error.message : String(error)}`);
        return;
      }

      setLogicLinkRunState("failed");
      setLogicLinkMessage(error instanceof Error ? error.message : String(error));
    }
  }

  async function clearExistingLogicLinkDraftBeforeGenerate(
    nextMessage?: string,
    options: { resetRunState?: boolean } = {},
  ) {
    const draftId = logicLinkDraft?.id;

    if (!draftId) {
      if (nextMessage !== undefined) {
        setLogicLinkMessage(nextMessage);
      }
      return "";
    }

    setLogicLinkDraft(null);
    setLogicLinkPreviewState("idle");
    if (options.resetRunState ?? true) {
      setLogicLinkRunState("idle");
    }

    let cleanupWarning = "";

    if (isDesktopApp()) {
      try {
        await invoke("discard_review_preview", {
          previewRoot: buildBatchPreviewRoot(previewRoot, draftId),
        });
      } catch (error) {
        cleanupWarning = ` 旧预览清理失败：${error instanceof Error ? error.message : String(error)}`;
      }
    }

    if (nextMessage !== undefined) {
      setLogicLinkMessage(`${nextMessage}${cleanupWarning}`);
    }

    return cleanupWarning;
  }

  async function reviewLogicLinkDraftWithModel(localDraft: LogicLinkUpdateDraft) {
    const preset = getReviewModelProviderPreset(reviewProvider);
    const baseUrl = (modelBaseUrl || preset?.baseUrl || "").trim();
    const apiKey = modelApiKey.trim();
    const model = (modelName || preset?.model || "").trim();

    if (!baseUrl || !apiKey || !model) {
      if (fallbackToLocal) {
        return {
          draft: localDraft,
          usedFallback: true,
          fallbackReason: "模型配置不完整",
        };
      }
      throw new Error("逻辑连接模型复审缺少 base URL、模型名称或 API Key。");
    }

    try {
      const modelInvocation = await invokeReviewSkillModel(
        createDeepSeekLogicLinkModelRequest({
          baseUrl,
          apiKey,
          model,
          draft: localDraft,
        }),
      );
      const rawOutput =
        typeof modelInvocation === "string" ? modelInvocation : modelInvocation.output;

      return {
        draft: mergeLogicLinkModelOutput(localDraft, parseLogicLinkModelOutput(rawOutput)),
        usedFallback: false,
      };
    } catch (error) {
      if (fallbackToLocal) {
        return {
          draft: localDraft,
          usedFallback: true,
          fallbackReason: error instanceof Error ? error.message : String(error),
        };
      }
      throw error;
    }
  }

  async function openLogicLinkPreviewInObsidian() {
    if (!logicLinkDraft) {
      setLogicLinkPreviewState("failed");
      setLogicLinkMessage("还没有可预览的逻辑连接更新草稿。");
      return;
    }

    if (logicLinkPreviewState === "opening" || previewState === "opening") {
      return;
    }

    setLogicLinkPreviewState("opening");
    setLogicLinkMessage("正在打开本次逻辑连接更新的独立 Obsidian 预览...");

    try {
      if (isDesktopApp() && !previewRoot.trim()) {
        throw new Error("正在准备桌面预览目录，请稍后重试。");
      }
      await invoke("open_obsidian_preview", {
        vault: previewVault.name,
        file: "00-逻辑连接更新总览.md",
        previewRoot: buildBatchPreviewRoot(previewRoot, logicLinkDraft.id),
        files: buildLogicLinkPreviewFiles(logicLinkDraft),
      });
      setLogicLinkPreviewState("opened");
      setLogicLinkMessage("预览已打开，确认写入后会删除本次临时预览文件。");
      handleNavChange("扫描");
    } catch (error) {
      setLogicLinkPreviewState("failed");
      setLogicLinkMessage(error instanceof Error ? error.message : String(error));
    }
  }

  async function confirmLogicLinkUpdates() {
    if (!logicLinkDraft) return;

    if (logicLinkDraft.suggestions.length === 0) {
      setLogicLinkRunState("failed");
      setLogicLinkMessage("本次没有可确认的后续枝节链接。");
      return;
    }

    if (!vaultPath.trim()) {
      setLogicLinkRunState("failed");
      setLogicLinkMessage("请先在设置页填写真实 Obsidian Vault 路径。");
      handleNavChange("设置");
      return;
    }

    setLogicLinkRunState("confirming");
    setLogicLinkMessage("正在把后续枝节链接写入真实 Vault...");

    try {
      const inspection = await validateVaultPath();

      if (!inspection.canWrite || !inspection.hasObsidianConfig) {
        setLogicLinkRunState("failed");
        setLogicLinkMessage(inspection.hasObsidianConfig ? inspection.message : "未发现 .obsidian 配置目录，已停止确认。");
        return;
      }

      const manifest = await invoke<BatchManifest>("confirm_logic_link_updates", {
        vaultRoot: vaultPath.trim(),
        batchId: logicLinkDraft.id,
        links: buildLogicLinkPayload(logicLinkDraft),
      });
      const confirmedPreviewRoot = buildBatchPreviewRoot(previewRoot, logicLinkDraft.id);
      let cleanupMessage = "临时预览已删除";

      try {
        await invoke("discard_review_preview", {
          previewRoot: confirmedPreviewRoot,
        });
      } catch (error) {
        cleanupMessage = `临时预览删除失败：${error instanceof Error ? error.message : String(error)}`;
      }

      setLogicLinkLastManifest(manifest);
      setLogicLinkDraft(null);
      setLogicLinkPreviewState("idle");
      setLogicLinkRunState("confirmed");
      setLogicLinkMessage(`已写入 ${manifest.files.length} 个父笔记的后续枝节链接；${cleanupMessage}。`);
      void refreshBatchHistory();
    } catch (error) {
      setLogicLinkRunState("failed");
      setLogicLinkMessage(error instanceof Error ? error.message : String(error));
    }
  }

  async function discardLogicLinkDraft() {
    const draftId = logicLinkDraft?.id;

    setLogicLinkDraft(null);
    setLogicLinkPreviewState("idle");
    setLogicLinkRunState("idle");
    setLogicLinkMessage(draftId ? `已放弃逻辑连接更新草稿 ${draftId}。` : "");

    if (draftId && isDesktopApp()) {
      await invoke("discard_review_preview", {
        previewRoot: buildBatchPreviewRoot(previewRoot, draftId),
      }).catch((error) => {
        setLogicLinkMessage(`已放弃草稿 ${draftId}，但临时预览删除失败：${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }

  async function openPreviewInObsidian() {
    if (!reviewBatch) {
      setPreviewState("failed");
      setPreviewError("还没有可预览的审理批次。");
      return;
    }

    if (previewState === "opening" || logicLinkPreviewState === "opening") {
      return;
    }

    const previewRequestId = previewRequestRef.current + 1;
    previewRequestRef.current = previewRequestId;
    setActiveNav("审理");
    setActiveTab("Obsidian 预览");
    setPreviewState("opening");
    setPreviewError("");

    try {
      if (isDesktopApp() && !previewRoot.trim()) {
        throw new Error("正在准备桌面预览目录，请稍后重试。");
      }
      const activePreviewFiles = previewFiles.length > 0 ? previewFiles : buildPreviewFiles(reviewBatch);

      if (isDesktopApp()) {
        await invoke("open_obsidian_preview", {
          vault: previewVault.name,
          file: previewVault.indexFile,
          previewRoot: batchPreviewRoot,
          files: [
            ...activePreviewFiles
              .filter((previewFile) => !previewFile.path.startsWith("附件/PDF页面/"))
              .map((previewFile) => ({ ...previewFile, binary: false })),
            ...buildPdfAssetPreviewFiles(reviewBatch).map((asset) => ({ ...asset, binary: true })),
          ],
        });
      }
      if (previewRequestRef.current !== previewRequestId) return;
      setPreviewFiles(activePreviewFiles);
      setPreviewState("opened");
      setActiveNav("审理");
      setActiveTab("AI 结果");
    } catch (error) {
      if (previewRequestRef.current !== previewRequestId) return;
      setPreviewState("failed");
      setPreviewError(error instanceof Error ? error.message : String(error));
    }
  }

  useEffect(() => {
    container.current?.classList.add("app-ready");
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const query = window.matchMedia("(max-width: 760px)");
    const updateViewport = () => {
      const isCompact = query.matches;
      setCompactViewport(isCompact);
      // A desktop-open drawer must not remain modal when the viewport crosses
      // into the mobile layout. Closing it also removes the mobile scrim.
      if (isCompact) setSidebarOpen(false);
    };
    updateViewport();
    query.addEventListener("change", updateViewport);
    return () => query.removeEventListener("change", updateViewport);
  }, []);

  useEffect(() => {
    workspaceRef.current?.scrollTo({ top: 0 });
  }, [activeNav, activeTab]);

  useEffect(() => {
    if (!compactViewport || !sidebarOpen) return;

    const focusableSelector = [
      "button:not([disabled])",
      "a[href]",
      "input:not([disabled])",
      "select:not([disabled])",
      "textarea:not([disabled])",
      "[tabindex]:not([tabindex=\"-1\"])",
    ].join(",");
    const handleMobileSidebarKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setSidebarOpen(false);
        requestAnimationFrame(() => sidebarToggleRef.current?.focus());
        return;
      }
      if (event.key !== "Tab" || !sidebarRef.current) return;
      const focusable = Array.from(sidebarRef.current.querySelectorAll<HTMLElement>(focusableSelector));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleMobileSidebarKeyDown);
    requestAnimationFrame(() => {
      const first = sidebarRef.current?.querySelector<HTMLElement>(focusableSelector);
      first?.focus();
    });
    return () => document.removeEventListener("keydown", handleMobileSidebarKeyDown);
  }, [compactViewport, sidebarOpen]);

  function closeSidebar() {
    setSidebarOpen(false);
    if (compactViewport) requestAnimationFrame(() => sidebarToggleRef.current?.focus());
  }

  function toggleSidebar() {
    if (sidebarOpen) {
      closeSidebar();
      return;
    }
    if (compactViewport) focusBeforeMobileSidebarRef.current = document.activeElement as HTMLElement | null;
    setSidebarOpen(true);
  }

  function selectWorkflowItem(item: WorkflowSidebarItem) {
    setActiveTab(item.tab);
    if (compactViewport) closeSidebar();
  }

  const workspaceTitle = activeTab === "AI 结果" ? "AI 审理" : activeTab;
  const workflowItems = workflowItemsByPage[activeNav];
  const activeSidebarId = workflowItems.find((item) => item.tab === activeTab)?.id;

  return (
    <>
      <StartupAnimation />
      <main ref={container} className="app-shell" data-sidebar-open={sidebarOpen}>
      <header className="app-chrome">
        <button
          ref={sidebarToggleRef}
          type="button"
          className="icon-button sidebar-toggle"
          aria-label={sidebarOpen ? "收起侧栏" : "展开侧栏"}
          aria-expanded={sidebarOpen}
          aria-controls="workflow-sidebar"
          title={sidebarOpen ? "收起侧栏" : "展开侧栏"}
          onClick={toggleSidebar}
        >
          <PanelLeft size={20} strokeWidth={1.6} />
        </button>
        <IslandNavigation
          items={navItems.map((item) => ({ ...item, id: item.label }))}
          active={activeNav}
          status={islandStatus}
          statusTone="busy"
          onNavigate={(id) => {
            handleNavChange(id as NavLabel);
            if (compactViewport) closeSidebar();
          }}
        />
        <div className="status-pill" role="status">
          <span className="status-dot" data-state={batchStatus} />
          {statusPillCopy}
        </div>
      </header>

      {(reviewRunState === "reviewing" ||
        logicLinkRunState === "scanning" ||
        logicLinkRunState === "reviewing" ||
        logicLinkRunState === "confirming") && (
        <motion.div
          className="lifemind-loading-overlay"
          aria-hidden="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          <motion.div
            className="lifemind-loading-logo"
            initial={prefersReducedMotion ? false : { scale: 0.94, y: 8 }}
            animate={prefersReducedMotion ? { scale: 1, y: 0 } : { scale: [0.94, 1.02, 0.98], y: [8, 0, 4] }}
            transition={prefersReducedMotion ? { duration: 0 } : { duration: 1.8, repeat: Infinity, repeatType: "mirror", ease: "easeInOut" }}
          >
            <span className="loading-ring loading-ring-one" />
            <span className="loading-ring loading-ring-two" />
            <LifemindMark />
          </motion.div>
        </motion.div>
      )}

      <section className="workspace-grid">
        {sidebarOpen && compactViewport && (
          <button
            type="button"
            className="sidebar-scrim"
            aria-label="关闭侧栏"
            onClick={() => setSidebarOpen(false)}
          />
        )}
        <aside
          ref={sidebarRef}
          id="workflow-sidebar"
          className="workflow-sidebar"
          aria-label="工作流程侧栏"
          inert={compactViewport && !sidebarOpen ? true : undefined}
        >
          <button type="button" className="workspace-brand" aria-label="LifeMind，上传内容" onClick={() => { handleNavChange("入库"); if (compactViewport) closeSidebar(); }}>
            <LifemindMark />
            <span className="brand-name" lang="en">LifeMind</span>
          </button>
          <nav className="workflow-nav" aria-label={`${activeNav}侧栏`} data-page={activeNav}>
            {workflowItems.map((item) => {
              const Icon = item.icon;
              const selected = activeSidebarId === item.id;
              return (
                <button
                  type="button"
                  key={item.label}
                  aria-current={selected ? "page" : undefined}
                  title={item.label}
                  onClick={() => selectWorkflowItem(item)}
                >
                  <Icon size={19} strokeWidth={1.6} aria-hidden="true" />
                  <span>{item.label}</span>
                  {selected && <span className="workflow-active-mark" aria-hidden="true" />}
                </button>
              );
            })}
          </nav>
          <div className="sidebar-vault">
            <Database size={16} strokeWidth={1.5} aria-hidden="true" />
            <div>
              <span>Obsidian Vault</span>
              <strong title={vaultPath}>{vaultPath.trim() ? vaultPath.split("/").filter(Boolean).at(-1) : "未连接"}</strong>
            </div>
          </div>
        </aside>
        <div ref={workspaceRef} className="main-panel workspace-panel" data-page={activeNav}>
          <div className="panel-head">
            <div>
              <h1>{workspaceTitle}</h1>
            </div>
            {(activeNav === "入库" || activeNav === "审理") && (
              <div className="panel-actions">
                <span className="workspace-count">{activeNav === "入库" ? `${pendingInputCount} 条待审理` : activeTab === "输入文本" ? `${inputSources.length} 份材料` : `${batchNotes.length} 篇笔记`}</span>
                {activeNav === "审理" && activeTab === "输入文本" && (
                  <button type="button" className="preview-open-button" onClick={() => setActiveTab("AI 结果")}>
                    <WandSparkles size={15} aria-hidden="true" />查看审理结果
                  </button>
                )}
                {activeNav === "审理" && activeTab !== "输入文本" && (
                  <button
                    type="button"
                    className="preview-open-button"
                    disabled={
                      previewState === "opening" ||
                      logicLinkPreviewState === "opening" ||
                      batchStatus !== "draft" ||
                      !reviewBatch
                    }
                    onClick={openPreviewInObsidian}
                  >
                    <ExternalLink size={15} />
                    {previewState === "opening" ? "正在打开" : "打开 Obsidian 预览"}
                  </button>
                )}
              </div>
            )}
          </div>

          <AnimatePresence mode="wait">
            {activeNav === "入库" && activeTab === "上传内容" && (
              <motion.div
                key="input"
                className="intake-workspace"
                data-drag-active={dragActive}
                onDragOver={(event) => { event.preventDefault(); setDragActive(true); }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragActive(false);
                }}
                onDrop={(event) => { setDragActive(false); handleDrop(event); }}
                initial={{ opacity: 1 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
              >
                <div className="intake-form">
                  <div className="intake-editor">
                    <label htmlFor="learning-material">学习材料</label>
                    <textarea
                      id="learning-material"
                      value={pasteDraft}
                      onChange={(event) => setPasteDraft(event.target.value)}
                      placeholder="在这里写下或粘贴你的学习内容…"
                      aria-label="粘贴学习材料"
                      disabled={reviewRunState === "reviewing"}
                    />
                    {!pasteDraft && pendingFileItems.length === 0 && (
                      <div className="editor-empty" aria-hidden="true">
                        <LifemindMark />
                        <span lang="en">Room for a new thought.</span>
                        <span className="editor-empty-caption">文本 · Markdown · PDF</span>
                      </div>
                    )}
                    {dragActive && <div className="drop-feedback"><UploadCloud size={28} /><span>放入学习材料</span></div>}
                  </div>
                  {pendingFileItems.length > 0 && (
                    <section className="pending-file-list" aria-label="待审理文件">
                      <div className="pending-file-list-head">
                        <strong>待审理文件</strong>
                        <button type="button" className="text-action" disabled={reviewRunState === "reviewing"} onClick={clearPendingFiles}>
                          清空文件
                        </button>
                      </div>
                      {pendingFileItems.map((item) => (
                        <article className="pending-file-row" key={item.id}>
                          <div>
                            <strong>{item.title}</strong>
                            <p>
                              {sourceTypeLabel(item.type)} / {item.sizeLabel} /{" "}
                              {item.origin === "desktop-path" ? "桌面路径" : "浏览器文件"}
                            </p>
                          </div>
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`移除 ${item.title}`}
                            title={`移除 ${item.title}`}
                            disabled={reviewRunState === "reviewing"}
                            onClick={() => removePendingFile(item.id)}
                          >
                            <X size={16} />
                          </button>
                        </article>
                      ))}
                    </section>
                  )}
                  {intakeError && <p className="intake-error" role="alert">{intakeError}</p>}
                  {reviewEngineMessage && <p className="intake-status" role="status">{reviewEngineMessage}</p>}
                  <details className="web-intake">
                    <summary><Link2 size={15} aria-hidden="true" />网页链接</summary>
                    <div className="web-intake-row">
                      <label className="sr-only" htmlFor="web-url">网页链接</label>
                      <input
                        id="web-url"
                        value={webUrlDraft}
                        onChange={(event) => setWebUrlDraft(event.target.value)}
                        placeholder="https://example.com/article"
                        aria-label="网页链接"
                        disabled={reviewRunState === "reviewing"}
                      />
                      <button type="button" className="secondary-action" disabled={reviewRunState === "reviewing"} onClick={handleWebUrlReview}>
                        <Link2 size={16} />抓取网页
                      </button>
                    </div>
                  </details>
                  <div className="intake-controls">
                    <div className="stack-hint-field">
                      <label htmlFor="stack-hint">技术栈提示<span>可选</span></label>
                      <input id="stack-hint" value={stackHint} onChange={(event) => setStackHint(event.target.value)} placeholder="例如 Java / Python / 数据库" aria-label="技术栈提示" disabled={reviewRunState === "reviewing"} />
                    </div>
                    <input ref={fileInputRef} className="hidden-file-input" type="file" multiple onChange={handleFileInputChange} />
                    <button type="button" className="secondary-action" disabled={reviewRunState === "reviewing"} onClick={() => void handleSelectFiles()}>
                      <FileInput size={16} />选取文件
                    </button>
                    <button type="button" className="primary-action" disabled={reviewRunState === "reviewing"} onClick={() => void handleStartReview()}>
                      <WandSparkles size={16} />{reviewRunState === "reviewing" ? "审理中" : "开始审理"}
                    </button>
                  </div>
                </div>
                <div className="upload-types" aria-label="支持的上传类型">
                  <span>文本</span>
                  <span>Markdown</span>
                  <span>文本型 PDF</span>
                  <span>网页链接</span>
                  <span>代码文件</span>
                  <span data-state="pending" title="截图 OCR 待接入">截图 OCR 待接入</span>
                </div>
              </motion.div>
            )}

            {activeNav === "入库" && activeTab === "审理设置" && (
              <motion.div key="review-settings" className="content-card settings-list" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <ReviewSettingsPanel settings={reviewSettings} onChange={updateReviewSettings}
                  onReset={() => updateReviewSettings({ ...defaultReviewSettings })} storageMessage={reviewSettingsStorageMessage} />
              </motion.div>
            )}

            {activeNav === "审理" && activeTab === "输入文本" && (
              <InputSourceReader key={reviewBatch?.id ?? "empty-input"} sources={inputSources} onReturnToIntake={() => handleNavChange("入库")} />
            )}

            {activeNav === "审理" && activeTab === "AI 结果" && reviewBatch && (
              <motion.div
                key="result"
                className="result-stack"
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
              >
                <div className="knowledge-map">
                  <div className="map-node map-node-large pulse-node">{firstPathSegments[0] ?? "知识库"}</div>
                  <div className="map-branch" />
                  <div className="map-node map-node-medium pulse-node">{firstPathSegments[1] ?? "待细分"}</div>
                  <div className="map-children">
                    {batchNotes.slice(0, 3).map((note) => (
                      <span className="pulse-node" key={note.id}>
                        {note.title}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="note-list">
                  {batchNotes.map((note, index) => (
                    <motion.article
                      key={note.title}
                      className="note-card"
                      whileHover={prefersReducedMotion ? undefined : { y: -4, scale: 1.006 }}
                      transition={{ type: "spring", stiffness: 260, damping: 22 }}
                    >
                      <div className="note-index">{String(index + 1).padStart(2, "0")}</div>
                      <div>
                        <h3>{note.title}</h3>
                        <p>{note.path}</p>
                      </div>
                      <div className="note-meta">
                        <span>{note.grain}</span>
                        <span>{note.status}</span>
                      </div>
                    </motion.article>
                  ))}
                </div>
              </motion.div>
            )}

            {activeNav === "审理" && activeTab === "AI 结果" && !reviewBatch && (
              <EmptyWorkspace
                key="empty-review-result"
                icon={<WandSparkles size={28} />}
                title="等待审理结果"
                text="生成批次后会显示纠错、分类路径和关系。"
              />
            )}

            {activeNav === "审理" && activeTab === "Obsidian 预览" && reviewBatch && (
              <motion.div
                key="preview"
                className="content-card preview-review"
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
              >
                <div className="preview-banner" data-state={previewState}>
                  <NotebookTabs size={20} />
                  <div>
                    <h3>{previewState === "failed" ? "Obsidian 预览需要重试" : "Obsidian 预览已打开"}</h3>
                    <p>{previewStatusCopy}</p>
                  </div>
                  <button
                    type="button"
                    className="preview-inline-action"
                    disabled={
                      previewState === "opening" ||
                      logicLinkPreviewState === "opening" ||
                      batchStatus !== "draft" ||
                      !reviewBatch
                    }
                    onClick={openPreviewInObsidian}
                  >
                    <ExternalLink size={15} />
                    {previewState === "opening" ? "打开中" : "重新打开"}
                  </button>
                </div>
                <div className="preview-note-list">
                  {batchNotes.map((note) => {
                    const writeFile = vaultWriteFiles.find((file) => file.noteId === note.id);

                    return (
                      <article className="preview-note-card" key={note.title}>
                        <p>{writeFile?.path ?? note.path}</p>
                        <h3>{note.title}</h3>
                        <span>
                          {note.status} / {note.grain}
                        </span>
                      </article>
                    );
                  })}
                </div>
                <section className="preview-confirmation-context" aria-label="预览确认上下文">
                  <div className="context-section-title">
                    <strong>预览确认上下文</strong>
                    <span>对照上传原文与 AI 审理结果后，在下方确认写入。</span>
                  </div>
                  <article className="context-card">
                    <div className="context-title">
                      <strong>上传原文</strong>
                      <span>{batchSources.length} 条输入</span>
                    </div>
                    <div className="source-list">
                      {batchSources.map((item, index) => (
                        <div className="source-row" key={item.id}>
                          <span>{String(index + 1).padStart(2, "0")}</span>
                          <div>
                            <strong>{item.title}</strong>
                            <p>{item.content}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </article>
                  <article className="context-card">
                    <div className="context-title">
                      <strong>AI 审理结果</strong>
                      <span>纠错 / 分类 / 链接</span>
                    </div>
                    <div className="review-context-list">
                      {batchNotes.map((note) => (
                        <div className="review-context-row" key={note.title}>
                          <strong>{note.title}</strong>
                          <p>{note.path}</p>
                        </div>
                      ))}
                    </div>
                  </article>
                </section>
              </motion.div>
            )}

            {activeNav === "审理" && activeTab === "Obsidian 预览" && !reviewBatch && (
              <EmptyWorkspace
                key="empty-review-preview"
                icon={<NotebookTabs size={28} />}
                title="等待 Obsidian 预览"
                text="生成审理批次后才能打开临时预览。"
              />
            )}

            {activeNav === "扫描" && activeTab !== "扫描设置" && (
              <LogicLinkUpdateWorkspace
                key="logic-link-update"
                view={activeTab === "扫描范围" ? "range" : "logic"}
                draft={logicLinkDraft}
                rangePreset={logicLinkRangePreset}
                runState={logicLinkRunState}
                message={logicLinkMessage}
                previewState={logicLinkPreviewState}
                otherPreviewState={previewState}
                onRangePresetChange={handleLogicLinkRangePresetChange}
                onGenerate={() => { setActiveTab("逻辑连接"); void generateLogicLinkDraft(); }}
                onOpenPreview={() => void openLogicLinkPreviewInObsidian()}
                onConfirm={() => void confirmLogicLinkUpdates()}
                onDiscard={() => void discardLogicLinkDraft()}
              />
            )}
            {activeNav === "扫描" && activeTab === "扫描设置" && (
              <motion.div key="scan-settings" className="content-card settings-list" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <article className="setting-row">
                  <Database size={19} />
                  <div><h3>扫描 Vault</h3><p>{vaultPath.trim() || "尚未配置 Vault。"}</p></div>
                  <button type="button" className="setting-action" onClick={() => handleNavChange("设置")}>配置 Vault</button>
                </article>
                <article className="setting-row">
                  <WandSparkles size={19} />
                  <div><h3>关系复审模型</h3><p>{reviewEngineLabel}。扫描与 AI 审理共用模型和 API 配置。</p></div>
                  <button type="button" className="setting-action" onClick={() => { handleNavChange("设置"); setActiveTab("模型与 API"); }}>配置模型与 API</button>
                </article>
                <article className="setting-row">
                  <GitBranch size={19} />
                  <div><h3>模型失败处理</h3><p>{reviewProvider === "local" ? "使用本地时间排序脚本生成连接候选。" : fallbackToLocal ? "模型复审失败时保留本地时间排序候选。" : "模型复审失败时停止生成并提示错误。"}</p></div>
                  <span className="setting-state">{reviewProvider === "local" ? "本地" : fallbackToLocal ? "本地 fallback" : "停止生成"}</span>
                </article>
              </motion.div>
            )}
            {activeNav === "设置" && (
              <SettingsWorkspace
                key="settings"
                section={activeTab === "模型与 API" ? "model" : "vault"}
                vaultPath={vaultPath}
                vaultCheckState={vaultCheckState}
                vaultInspection={vaultInspection}
                reviewProvider={reviewProvider}
                modelBaseUrl={modelBaseUrl}
                modelName={modelName}
                modelApiKey={modelApiKey}
                fallbackToLocal={fallbackToLocal}
                keychainState={keychainState}
                keychainMessage={keychainMessage}
                apiTestState={apiTestState}
                apiTestMessage={apiTestMessage}
                onVaultPathChange={handleVaultPathChange}
                onValidateVaultPath={handleValidateVaultPath}
                onReviewProviderChange={handleReviewProviderChange}
                onModelBaseUrlChange={handleModelBaseUrlChange}
                onModelNameChange={handleModelNameChange}
                onModelApiKeyChange={handleModelApiKeyChange}
                onFallbackToLocalChange={handleFallbackToLocalChange}
                onSaveModelApiKey={handleSaveModelApiKey}
                onTestModelApiConnection={handleTestModelApiConnection}
              />
            )}
          </AnimatePresence>
          {activeNav === "审理" && activeTab !== "输入文本" && (
            <section className="review-details" aria-label="审理与写入">
              <section className="batch-state-card" data-state={batchStatus}>
                <span>当前批次</span>
                <strong>{batchPanelTitle}</strong>
                <p>{batchStatusCopy}</p>
              </section>

              <section className="check-section side-summary">
                <div className="summary-row">
                  <span>真实 Vault</span>
                  <strong>{vaultPath.trim() || "未配置"}</strong>
                </div>
                <div className="summary-row" data-state={vaultCheckState}>
                  <span>Vault 检查</span>
                  <strong>{vaultInspection?.message ?? "确认前会自动检查"}</strong>
                </div>
                <div className="summary-row">
                  <span>待写入</span>
                  <strong>{vaultWriteFiles.length} 条 Markdown 更新 / {vaultMoveFiles.length} 条旧笔记迁移</strong>
                </div>
                <div className="summary-row" data-state={writePlan?.overwriteCount ? "failed" : "idle"}>
                  <span>写入计划</span>
                  <strong>{writePlanCopy}</strong>
                </div>
                <div className="summary-row">
                  <span>审理引擎</span>
                  <strong>{reviewEngineMessage || reviewEngineLabel}</strong>
                </div>
                <div className="summary-row" data-state={reviewUsage?.estimatedCostCny ? "checked" : "idle"}>
                  <span>本次 API 用量</span>
                  <strong>{formatReviewUsage(reviewUsage)}</strong>
                </div>
                {lastManifest && (
                  <div className="summary-row">
                    <span>事务记录</span>
                    <strong>{`.lifemind/batches/${lastManifest.batchId}/manifest.json`}</strong>
                  </div>
                )}
                {transactionMessage && (
                  <div className="summary-row" data-state={transactionState}>
                    <span>事务状态</span>
                    <strong>{transactionMessage}</strong>
                  </div>
                )}
              </section>

              <section className="check-section write-plan-section">
                <h3>
                  <NotebookTabs size={15} />
                  待写入文件
                </h3>
                {writePlan && (writePlan.moves.length > 0 || writePlan.files.length > 0) ? (
                  <div className="write-plan-list">
                    {writePlan.moves.map((move) => (
                      <div
                        className="write-plan-row"
                        data-state={move.sourceExists && !move.targetExists ? "move" : "overwrite"}
                        key={`${move.fromPath}->${move.toPath}`}
                      >
                        <span>迁移</span>
                        <div>
                          <strong>{move.title}</strong>
                          <p>{move.fromPath} → {move.toPath}</p>
                          <em>{move.reason}</em>
                        </div>
                      </div>
                    ))}
                    {writePlan.files.map((file) => (
                      <div className="write-plan-row" data-state={file.exists ? "overwrite" : "new"} key={file.path}>
                        <span>{file.exists ? "覆盖" : "新建"}</span>
                        <div>
                          <strong>{file.title}</strong>
                          <p>{file.path}</p>
                          {file.existingPreview && <em>旧内容：{file.existingPreview}</em>}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="empty-state">配置并检查真实 Vault 后，会显示新建/覆盖计划。</div>
                )}
              </section>

              <section className="check-section">
                <h3>
                  <TriangleAlert size={15} />
                  错误纠正
                </h3>
                {batchCorrections.length > 0 ? (
                  batchCorrections.map((item) => (
                    <div className="correction-card" key={`${item.sourceId}-${item.original}`}>
                      <p>
                        <span>原文</span>
                        <strong>{item.original}</strong>
                      </p>
                      <p>
                        <span>修正</span>
                        <strong>{item.fixed}</strong>
                      </p>
                      <p>
                        <span>理由</span>
                        <em>{item.reason}</em>
                      </p>
                    </div>
                  ))
                ) : (
                  <div className="empty-state">当前批次暂无明确错误纠正</div>
                )}
              </section>

              <section className="check-section inline-section">
                <h3>
                  <XCircle size={15} />
                  不确定内容
                </h3>
                <div className="empty-state">请在预览中核对需要进一步确认的内容。</div>
              </section>

              <section className="check-section relations-section">
                <h3>
                  <Link2 size={15} />
                  关系检查
                </h3>
                <div className="relation-list">
                  {batchRelations.length > 0 ? (
                    batchRelations.map((relation) => (
                      <div className="relation-row" key={`${relation.type}-${relation.source}-${relation.target}`}>
                        <span>{relation.type}</span>
                        <p>
                          {relation.source} → {relation.target}
                        </p>
                      </div>
                    ))
                  ) : (
                    <div className="empty-state">当前批次暂无新增关系</div>
                  )}
                </div>
              </section>

              <section className="check-section batch-history-section">
                <h3>
                  <ArchiveRestore size={15} />
                  最近写入
                </h3>
                {batchHistory.length > 0 ? (
                  <div className="batch-history-list">
                    {batchHistory.slice(0, 4).map((item) => (
                      <div className="batch-history-row" data-state={item.status} key={item.batchId}>
                        <div>
                          <strong>{item.batchId}</strong>
                          <p>
                            {formatTimestamp(item.committedAt)} / {item.fileCount} 条 / 新建 {item.createdCount} / 覆盖{" "}
                            {item.overwrittenCount} / 迁移 {item.movedCount ?? 0}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={item.status === "removed" || transactionState === "undoing"}
                          onClick={() => void handleUndoHistoryBatch(item.batchId)}
                        >
                          {item.status === "removed" ? "已撤销" : "撤销"}
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="empty-state">检查真实 Vault 后，会显示最近的 LifeMind 批次事务。</div>
                )}
              </section>

              <div className="action-panel">
                <motion.button
                  type="button"
                  className="secondary-action"
                  whileTap={{ scale: 0.98 }}
                  disabled={
                    !reviewBatch ||
                    batchStatus === "removed" ||
                    previewState === "opening" ||
                    transactionState === "writing" ||
                    transactionState === "undoing"
                  }
                  onClick={handleRemoveBatch}
                >
                  <ArchiveRestore size={16} />
                  {batchStatus === "confirmed" ? "撤销写入" : batchStatus === "removed" ? "已删除" : "删除本批次"}
                </motion.button>
                <motion.button
                  type="button"
                  className="primary-action"
                  whileTap={{ scale: 0.98 }}
                  disabled={batchStatus !== "draft" || !reviewBatch || transactionState === "writing" || transactionState === "undoing"}
                  onClick={handleConfirmBatch}
                >
                  <CheckCircle2 size={16} />
                  {transactionState === "writing" ? "写入中" : batchStatus === "confirmed" ? "已确认" : "整批确认"}
                </motion.button>
              </div>
            </section>
          )}
          {activeNav === "扫描" && logicLinkLastManifest && (
            <p className="transaction-receipt" role="status">最近写入：{logicLinkLastManifest.batchId} · {logicLinkLastManifest.files.length} 个父笔记</p>
          )}
        </div>
      </section>
      </main>
    </>
  );
}

function detectSourceType(file: File): IntakeSourceType {
  return detectSourceTypeFromName(file.name);
}

function detectSourceTypeFromName(fileName: string): IntakeSourceType {
  const name = fileName.toLowerCase();

  if (name.endsWith(".md") || name.endsWith(".markdown")) return "markdown";
  if (name.endsWith(".pdf")) return "pdf";
  if (/\.(png|jpe?g|gif|webp|heic)$/.test(name)) return "image";
  if (/\.(ts|tsx|js|jsx|py|java|cpp|cc|c|rs|go|sql|html|css|json)$/.test(name)) return "code";

  return "text";
}

function canReadAsText(type: IntakeSourceType) {
  return type === "text" || type === "markdown" || type === "code" || type === "web";
}

async function extractFileSource(file: File, index: number, stackHint: string): Promise<IntakeSource> {
  const type = detectSourceType(file);

  if (type === "image") {
    throw new Error(`${file.name} 是图片文件，截图 OCR 与思维导图/表格图片分析稍后接入。`);
  }

  if (type === "pdf") {
    throw new Error(`${file.name} 是 PDF，请使用 LifeMind 桌面 App 的“选择文件”按钮或直接拖入文件。`);
  }

  if (!canReadAsText(type)) {
    throw new Error(`${file.name} 当前版本暂不支持提取。`);
  }

  return {
    id: `file-${index + 1}-${safeSourceId(file.name)}`,
    title: stripExtension(file.name),
    type,
    stackHint,
    content: await file.text(),
  };
}

async function extractPathSource(path: string, index: number, stackHint: string): Promise<IntakeSource> {
  const fileName = fileNameFromPath(path);
  const type = detectSourceTypeFromName(fileName);

  if (type === "image") {
    throw new Error(`${fileName} 是图片文件，截图 OCR 与思维导图/表格图片分析稍后接入。`);
  }

  const command = type === "pdf" ? "extract_pdf_text_from_path" : "extract_text_file_from_path";
  const extracted = await invoke<ExtractedContent>(command, { path });
  const title = extracted.title || stripExtension(fileName);
  const prepared = extracted.sourceType === "pdf"
    ? preparePdfExtractedContent(
        title,
        extracted.content,
        extracted.pdfEvidence,
        extracted.pdfQualitySource,
        extracted.pdfTextLayerLowQuality,
      )
    : null;
  const content = prepared?.content ?? extracted.content;
  const sourceId = `file-${index + 1}-${safeSourceId(fileName)}`;
  const pdfEvidence = extracted.pdfEvidence
    ? {
        ...extracted.pdfEvidence,
        images: (extracted.pdfEvidence.images ?? []).map((image, imageIndex) => ({
          ...image,
          assetId: `pdf-image-${safeSourceId(sourceId)}-page-${image.page}-${imageIndex + 1}`,
        })),
      }
    : undefined;

  return {
    id: sourceId,
    title,
    type: extracted.sourceType,
    stackHint,
    content,
    ...(prepared ? { pdfQuality: prepared.quality } : {}),
    ...(pdfEvidence ? { pdfEvidence } : {}),
  };
}

async function extractPendingFileSource(item: PendingFileItem, index: number, stackHint: string): Promise<IntakeSource> {
  if (item.origin === "desktop-path") {
    if (!item.path) {
      throw new Error(`${item.title} 缺少文件路径。`);
    }

    return extractPathSource(item.path, index, stackHint);
  }

  if (!item.file) {
    throw new Error(`${item.title} 缺少浏览器文件对象。`);
  }

  return extractFileSource(item.file, index, stackHint);
}

function createPendingBrowserFileItem(file: File, index: number): PendingFileItem {
  const type = detectSourceType(file);

  return {
    id: `browser-${Date.now()}-${index}-${safeSourceId(file.name)}`,
    title: stripExtension(file.name),
    type,
    sizeLabel: formatByteSize(file.size),
    origin: "browser-file",
    file,
  };
}

function createPendingPathFileItem(path: string, index: number): PendingFileItem {
  const fileName = fileNameFromPath(path);

  return {
    id: `path-${Date.now()}-${index}-${safeSourceId(path)}`,
    title: stripExtension(fileName),
    type: detectSourceTypeFromName(fileName),
    sizeLabel: "本地路径",
    origin: "desktop-path",
    path,
  };
}

function getPendingFileKey(item: PendingFileItem) {
  return item.path ?? `${item.file?.name ?? item.title}:${item.file?.size ?? item.sizeLabel}`;
}

function isDesktopApp() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function fileNameFromPath(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

function safeSourceId(value: string) {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "source"
  );
}

function formatByteSize(size: number) {
  if (!Number.isFinite(size) || size <= 0) return "大小未知";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function recordPdfQualitySamples(sources: IntakeSource[]) {
  if (typeof window === "undefined") return "";

  const sampleCount = sources.filter((source) => source.type === "pdf" && source.pdfQuality).length;

  if (sampleCount === 0) return "";

  const previousCount = Number.parseInt(window.localStorage.getItem(pdfQualitySampleCountStorageKey) ?? "0", 10);
  const normalizedPreviousCount = Number.isFinite(previousCount) && previousCount >= 0 ? previousCount : 0;
  const nextCount = normalizedPreviousCount + sampleCount;
  window.localStorage.setItem(pdfQualitySampleCountStorageKey, String(nextCount));

  if (normalizedPreviousCount < pdfQualityThresholdReminder && nextCount >= pdfQualityThresholdReminder) {
    return `已累计 ${nextCount} 份 PDF 质量样本，后续可根据实测结果重新评估质量阀门。`;
  }

  return "";
}

function readStoredReviewProvider(value: string | null): ReviewSkillProvider {
  // 旧版本保存过的供应商全部迁移到当前唯一外部模型。
  void value;
  return "deepseek";
}

function getDefaultDeepSeekSetting(key: "baseUrl" | "model") {
  const preset = reviewModelProviderPresets[0];
  return key === "baseUrl" ? preset?.baseUrl ?? "https://api.deepseek.com" : preset?.model ?? "deepseek-flash";
}

function readStoredDeepSeekSetting(
  value: string | null,
  storedProvider: string | null,
  key: "baseUrl" | "model",
) {
  if (storedProvider !== "deepseek") return getDefaultDeepSeekSetting(key);
  if (key === "model" && isLegacyDeepSeekModel(value)) {
    return getDefaultDeepSeekSetting(key);
  }
  return value?.trim() || getDefaultDeepSeekSetting(key);
}

function isLegacyDeepSeekModel(value: string | null) {
  return (
    value === "deepseek-chat" ||
    value === "deepseek-reasoner" ||
    value === "deepseek-v4-pro" ||
    value === "deepseek-v4-flash" ||
    value === "deepseek-v4-flash-vision-exp"
  );
}

function getReviewProviderLabel(provider: ReviewSkillProvider) {
  if (provider === "local") return "本地 fallback";
  return getReviewModelProviderPreset(provider)?.label ?? "自定义模型";
}

async function invokeReviewSkillModel(payload: OpenAICompatibleModelRequest<unknown>) {
  const response = await invoke<unknown>("run_review_skill_model", { payload });

  if (typeof response !== "string") {
    return response as ReviewModelInvocation;
  }

  try {
    const parsed = JSON.parse(response) as { output?: unknown; usage?: unknown; finishReason?: string };

    if (typeof parsed.output === "string") {
      return {
        output: parsed.output,
        usage: parsed.usage as ReviewModelInvocation["usage"],
        finishReason: parsed.finishReason,
      };
    }
  } catch {
    // 兼容旧版桌面后端返回的原始工具参数字符串。
  }

  return response;
}

function formatReviewUsage(usage: ReviewUsageSummary | null) {
  if (!usage) return "本次模型未返回 usage";

  const availability = usage.usageAvailable ? "" : "，部分请求无 usage";
  return [
    `${usage.requestCount} 次请求`,
    `总 ${usage.totalTokens.toLocaleString("zh-CN")} tokens`,
    `输入 ${usage.promptTokens.toLocaleString("zh-CN")}`,
    `输出 ${usage.completionTokens.toLocaleString("zh-CN")}`,
    `思考 ${usage.reasoningTokens.toLocaleString("zh-CN")}`,
    `缓存命中 ${usage.promptCacheHitTokens.toLocaleString("zh-CN")}`,
    `约 ¥${usage.estimatedCostCny.toFixed(4)}`,
  ].join(" / ") + availability;
}

function formatReviewFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);

  if (/知识库 Skill v2 分析计划无效|模型输出经一次协议修复仍未通过 Skill 校验/u.test(message)) {
    return "AI 审理结果的结构格式不完整，LifeMind 已阻止写入。请再次点击开始审理，详细诊断已记录到本地日志。";
  }

  if (message.length > 240) {
    return `${message.slice(0, 240)}…（详细诊断已记录到本地日志）`;
  }

  return message;
}

function sourceTypeLabel(type: IntakeSourceType) {
  const labels: Record<IntakeSourceType, string> = {
    text: "文本",
    markdown: "Markdown",
    pdf: "PDF",
    image: "截图",
    web: "网页链接",
    code: "代码文件",
  };

  return labels[type];
}

function stripExtension(name: string) {
  return name.replace(/\.[^.]+$/, "");
}

function formatTimestamp(value: string) {
  const numeric = Number(value);
  const date = Number.isFinite(numeric) && numeric > 0 ? new Date(numeric * 1000) : new Date(value);

  if (Number.isNaN(date.getTime())) return value;

  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function inferTitleFromText(content: string) {
  const firstMeaningfulLine = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);

  if (!firstMeaningfulLine) return "粘贴文本";

  return firstMeaningfulLine.replace(/^#+\s*/, "").slice(0, 28);
}

function EmptyWorkspace({
  icon,
  title,
  text,
}: {
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <motion.div
      className="content-card input-drop"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
    >
      {icon}
      <h3>{title}</h3>
      <p>{text}</p>
    </motion.div>
  );
}

function LogicLinkUpdateWorkspace({
  view,
  draft,
  rangePreset,
  runState,
  message,
  previewState,
  otherPreviewState,
  onRangePresetChange,
  onGenerate,
  onOpenPreview,
  onConfirm,
  onDiscard,
}: {
  view: "logic" | "range";
  draft: LogicLinkUpdateDraft | null;
  rangePreset: LogicLinkRangePreset;
  runState: LogicLinkRunState;
  message: string;
  previewState: PreviewState;
  otherPreviewState: PreviewState;
  onRangePresetChange: (value: LogicLinkRangePreset) => void;
  onGenerate: () => void;
  onOpenPreview: () => void;
  onConfirm: () => void;
  onDiscard: () => void;
}) {
  const isBusy =
    runState === "scanning" ||
    runState === "reviewing" ||
    runState === "confirming" ||
    previewState === "opening" ||
    otherPreviewState === "opening";
  const suggestions = draft?.suggestions ?? [];

  return (
    <motion.div
      className="content-card scan-workspace logic-link-workspace"
      data-view={view}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
    >
      {view === "range" && <section className="scan-queue logic-link-control-panel" aria-label="逻辑连接更新时间范围">
        <div className="scan-section-head">
          <span>更新时间范围</span>
          <strong>{draft?.rangeLabel ?? "未扫描"}</strong>
        </div>
        <div className="logic-range-list">
          {logicLinkRangeOptions.map((option) => (
            <button
              type="button"
              className={rangePreset === option.value ? "logic-range-active" : ""}
              disabled={isBusy}
              aria-pressed={rangePreset === option.value}
              key={option.value}
              onClick={() => onRangePresetChange(option.value)}
            >
              <strong>{option.label}</strong>
              <span>{option.description}</span>
            </button>
          ))}
        </div>
        <div className="scan-diff-panel logic-link-status-card" data-state={runState}>
          <div>
            <span>处理状态</span>
            <strong>{logicLinkRunStateLabel(runState)}</strong>
          </div>
          <p>{message || "选择时间范围后生成建议。系统只生成草稿，确认前不会写入真实 Vault。"}</p>
        </div>
        <button type="button" className="primary-action logic-full-action" disabled={isBusy} onClick={onGenerate}>
          <ScanLine size={16} />
          {isBusy ? "处理中" : "生成逻辑连接建议"}
        </button>
      </section>}

      {view === "logic" && <section className="scan-review-main logic-link-main" aria-label="逻辑连接更新主面板">
        <div className="scan-review-hero">
          <span>后续枝节</span>
          <h3>{draft ? "本次逻辑连接草稿" : "等待生成关系建议"}</h3>
          <p>
            {draft
              ? `扫描 ${draft.scannedNoteCount} 篇笔记，范围内 ${draft.selectedNoteCount} 篇，生成 ${suggestions.length} 条待确认连接。`
              : "系统会先按文件时间找出新增或近期修改的笔记，再由模型复审是否真的构成父子枝节关系。"}
          </p>
        </div>

        <div className="scan-diff-panel logic-link-status-card" data-state={runState}>
          <div><span>处理状态</span><strong>{logicLinkRunStateLabel(runState)}</strong></div>
          <p>{message || "在扫描范围中选择需要检查的笔记，再生成关系建议。确认前不会写入真实 Vault。"}</p>
        </div>
        <button type="button" className="primary-action" disabled={isBusy} onClick={onGenerate}>
          <ScanLine size={16} />{isBusy ? "处理中" : "生成逻辑连接建议"}
        </button>

        <div className="scan-review-grid">
          <div>
            <span>扫描范围</span>
            <strong>{draft?.rangeLabel ?? logicLinkRangeLabel(rangePreset)}</strong>
          </div>
          <div>
            <span>候选数量</span>
            <strong>{suggestions.length} 条</strong>
          </div>
          <div>
            <span>预览状态</span>
            <strong>{logicLinkPreviewStateLabel(previewState)}</strong>
          </div>
          <div>
            <span>写入方式</span>
            <strong>确认后追加到父笔记</strong>
          </div>
        </div>

        {suggestions.length > 0 ? (
          <div className="logic-link-suggestion-list">
            {suggestions.map((suggestion, index) => (
              <article className="logic-link-suggestion-card" key={suggestion.id}>
                <span>{String(index + 1).padStart(2, "0")}</span>
                <div>
                  <h3>
                    {suggestion.parentTitle} → {suggestion.childTitle}
                  </h3>
                  <p>{suggestion.reason}</p>
                  <em>
                    {suggestion.parentPath} / {suggestion.source === "llm" ? "模型复审" : "时间排序脚本"}
                  </em>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="scan-diff-panel logic-empty-panel">
            <div>
              <span>当前草稿</span>
              <strong>{draft ? "没有可确认连接" : "尚未生成"}</strong>
            </div>
            <p>没有建议时不会写入 Vault。你可以扩大时间范围，或等新批次确认后再更新后续枝节。</p>
          </div>
        )}

        <div className="logic-link-inline-actions">
          <button type="button" className="secondary-action" disabled={!draft || isBusy} onClick={onDiscard}>
            <XCircle size={16} />
            放弃草稿
          </button>
          <button type="button" className="secondary-action" disabled={!draft || isBusy} onClick={onOpenPreview}>
            <ExternalLink size={16} />
            打开预览
          </button>
          <button type="button" className="primary-action" disabled={!draft || suggestions.length === 0 || isBusy} onClick={onConfirm}>
            <CheckCircle2 size={16} />
            确认写入
          </button>
        </div>
      </section>}
    </motion.div>
  );
}

const logicLinkRangeOptions: Array<{
  value: LogicLinkRangePreset;
  label: string;
  description: string;
}> = [
  { value: "1d", label: "最近 1 天", description: "只处理今天附近的新笔记" },
  { value: "7d", label: "最近 7 天", description: "适合每周整理一次" },
  { value: "30d", label: "最近 30 天", description: "适合阶段性补链" },
  { value: "all", label: "全库", description: "成本更高，适合首次维护" },
];

function logicLinkRangeToRequest(value: LogicLinkRangePreset): LogicLinkUpdateRange {
  if (value === "1d") return { kind: "recent", seconds: 86_400 };
  if (value === "7d") return { kind: "recent", seconds: 604_800 };
  if (value === "30d") return { kind: "recent", seconds: 2_592_000 };
  return { kind: "all" };
}

function logicLinkRangeLabel(value: LogicLinkRangePreset) {
  return logicLinkRangeOptions.find((option) => option.value === value)?.label ?? "最近 7 天";
}

function logicLinkRunStateLabel(state: LogicLinkRunState) {
  if (state === "scanning") return "扫描中";
  if (state === "reviewing") return "模型复审中";
  if (state === "ready") return "等待确认";
  if (state === "confirming") return "写入中";
  if (state === "confirmed") return "已确认";
  if (state === "failed") return "需要处理";
  return "未开始";
}

function logicLinkPreviewStateLabel(state: PreviewState) {
  if (state === "opening") return "打开中";
  if (state === "opened") return "已打开";
  if (state === "failed") return "打开失败";
  return "未打开";
}

function SettingsWorkspace({
  section,
  vaultPath,
  vaultCheckState,
  vaultInspection,
  reviewProvider,
  modelBaseUrl,
  modelName,
  modelApiKey,
  fallbackToLocal,
  keychainState,
  keychainMessage,
  apiTestState,
  apiTestMessage,
  onVaultPathChange,
  onValidateVaultPath,
  onReviewProviderChange,
  onModelBaseUrlChange,
  onModelNameChange,
  onModelApiKeyChange,
  onFallbackToLocalChange,
  onSaveModelApiKey,
  onTestModelApiConnection,
}: {
  section: "vault" | "model";
  vaultPath: string;
  vaultCheckState: VaultCheckState;
  vaultInspection: VaultInspection | null;
  reviewProvider: ReviewSkillProvider;
  modelBaseUrl: string;
  modelName: string;
  modelApiKey: string;
  fallbackToLocal: boolean;
  keychainState: KeychainState;
  keychainMessage: string;
  apiTestState: ApiTestState;
  apiTestMessage: string;
  onVaultPathChange: (value: string) => void;
  onValidateVaultPath: () => Promise<VaultInspection>;
  onReviewProviderChange: (value: ReviewSkillProvider) => void;
  onModelBaseUrlChange: (value: string) => void;
  onModelNameChange: (value: string) => void;
  onModelApiKeyChange: (value: string) => void;
  onFallbackToLocalChange: (value: boolean) => void;
  onSaveModelApiKey: () => Promise<void>;
  onTestModelApiConnection: () => Promise<void>;
}) {
  const modelConfigured = modelBaseUrl.trim() && modelName.trim() && modelApiKey.trim();

  return (
    <motion.div
      className="content-card settings-list"
      data-section={section}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
    >
      {section === "vault" && <>
      <article className="setting-row setting-row-input">
        <Database size={19} />
        <div>
          <h3>Obsidian Vault</h3>
          <p>真实写入只会操作这个文件夹，批次事务记录会写入该目录下的 .lifemind/batches。</p>
          <input
            value={vaultPath}
            onChange={(event) => onVaultPathChange(event.target.value)}
            placeholder="例如：C:\\Users\\你的用户名\\Documents\\ObsidianVault"
            aria-label="真实 Obsidian Vault 路径"
          />
        </div>
        <button type="button" className="setting-action" onClick={() => void onValidateVaultPath()}>
          {vaultCheckState === "checking" ? "检查中" : vaultInspection?.canWrite ? "重新检查" : "检查路径"}
        </button>
      </article>
      {vaultInspection && (
        <article className="setting-row setting-validation-row" data-state={vaultCheckState}>
          <CheckCircle2 size={19} />
          <div>
            <h3>Vault 路径检查</h3>
            <p>{vaultInspection.message}</p>
            <div className="validation-badges">
              <span>{vaultInspection.exists ? "路径存在" : "路径不存在"}</span>
              <span>{vaultInspection.isDir ? "文件夹" : "非文件夹"}</span>
              <span>{vaultInspection.hasObsidianConfig ? "发现 .obsidian" : "未发现 .obsidian"}</span>
              <span>{vaultInspection.canWrite ? "可写" : "不可写"}</span>
            </div>
          </div>
          <span className="setting-state">{vaultCheckState === "checked" ? "通过" : "需处理"}</span>
        </article>
      )}
      {[
        ["知识库审理 Skill", "固定 JSON 协议已接入，当前所有审理批次都会先经过本地校验器。", WandSparkles, "已启用"],
        ["批次事务", "确认写入后创建 manifest 与覆盖备份，支持按批次撤销。", GitBranch],
        ["日历计划", "后续版本同步学习计划到 Apple Calendar。", CalendarClock],
      ].map(([title, text, Icon, state]) => (
        <article className="setting-row" key={title as string}>
          <Icon size={19} />
          <div>
            <h3>{title as string}</h3>
            <p>{text as string}</p>
          </div>
          <span className="setting-state">{(state as string | undefined) ?? "后续"}</span>
        </article>
      ))}
      </>}
      {section === "model" && <article className="setting-row setting-row-input">
        <KeyRound size={19} />
        <div>
          <h3>审理引擎</h3>
          <p>外部模型只负责返回 lifemind.review.v2 结构分析计划；笔记编译、写入、预览和回滚仍由 LifeMind 本地执行。</p>
          <div className="provider-toggle provider-grid" aria-label="审理引擎选择">
            {reviewModelProviderPresets.map((preset) => (
              <button
                type="button"
                key={preset.provider}
                className={reviewProvider === preset.provider ? "provider-active" : ""}
                onClick={() => {
                  onReviewProviderChange(preset.provider);
                  if (preset.baseUrl) onModelBaseUrlChange(preset.baseUrl);
                  if (preset.model) onModelNameChange(preset.model);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
          {reviewProvider !== "local" && (
            <div className="setting-input-grid">
              <input
                value={modelBaseUrl}
                onChange={(event) => onModelBaseUrlChange(event.target.value)}
                placeholder="https://api.deepseek.com"
                aria-label="模型 API base URL"
              />
              <input
                value={modelName}
                onChange={(event) => onModelNameChange(event.target.value)}
                placeholder="deepseek-flash"
                aria-label="模型名称"
              />
              <input
                value={modelApiKey}
                onChange={(event) => onModelApiKeyChange(event.target.value)}
                placeholder="API Key，点击保存后进入系统钥匙串"
                aria-label="模型 API Key"
                type="password"
                autoComplete="off"
              />
              <div className="setting-button-row">
                <button
                  type="button"
                  className="setting-save-key"
                  disabled={keychainState === "loading"}
                  onClick={() => void onSaveModelApiKey()}
                >
                  {keychainState === "loading" ? "保存中" : "保存 Key"}
                </button>
                <button
                  type="button"
                  className="setting-test-api"
                  disabled={apiTestState === "testing" || keychainState === "loading"}
                  onClick={() => void onTestModelApiConnection()}
                >
                  {apiTestState === "testing" ? "测试中" : "测试 API 连接"}
                </button>
              </div>
              <label className="setting-switch-row">
                <input
                  type="checkbox"
                  checked={fallbackToLocal}
                  onChange={(event) => onFallbackToLocalChange(event.target.checked)}
                />
                <span>失败后使用本地 fallback</span>
              </label>
              {keychainMessage && <p className="keychain-message">{keychainMessage}</p>}
              {apiTestMessage && (
                <p className="api-test-message" data-state={apiTestState}>
                  {apiTestMessage}
                </p>
              )}
            </div>
          )}
        </div>
        <span className="setting-state">
          {reviewProvider === "local"
            ? "本地"
            : apiTestState === "passed"
              ? "已验证"
              : modelConfigured
                ? "已配置"
                : keychainState === "failed" || apiTestState === "failed"
                  ? "异常"
                  : "待补全"}
        </span>
      </article>}
    </motion.div>
  );
}

function waitForNextPaint() {
  if (typeof window === "undefined") return Promise.resolve();

  return new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

function waitForMinimumLoading(startedAt: number) {
  if (typeof window === "undefined") return Promise.resolve();

  const remainingMs = Math.max(0, 900 - (getInteractionTimeMs() - startedAt));

  if (remainingMs === 0) return Promise.resolve();

  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, remainingMs);
  });
}

function getInteractionTimeMs() {
  if (typeof performance !== "undefined") return performance.now();
  return Date.now();
}
