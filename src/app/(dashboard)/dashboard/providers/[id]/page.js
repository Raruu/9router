"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { getProviderIconSrcForNode } from "@/shared/utils/providerIcon";
import { Card, Button, Badge, Input, Modal, CardSkeleton, OAuthModal, KiroOAuthWrapper, CursorAuthModal, ZedAuthModal, XiaomiMimoAuthModal, IFlowCookieModal, GitLabAuthModal, Toggle, Select, EditConnectionModal, NoAuthProxyCard, ConfirmModal, ProviderIcon, KIND_ENDPOINT_FIELDS } from "@/shared/components";
import { OAUTH_PROVIDERS, APIKEY_PROVIDERS, FREE_PROVIDERS, FREE_TIER_PROVIDERS, WEB_COOKIE_PROVIDERS, getProviderAlias, isOpenAICompatibleProvider, isAnthropicCompatibleProvider, AI_PROVIDERS } from "@/shared/constants/providers";
import { getModelsByProviderId, getModelKind } from "@/shared/constants/models";
import { getThinkingLevels } from "open-sse/providers/thinkingLevels.js";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { useModelCaps } from "@/shared/hooks/useModelCaps";
import { translate } from "@/i18n/runtime";
import { mergeCatalogModels, supportsLiveCatalog } from "@/shared/utils/selectableModels";
import { fetchSuggestedModels } from "@/shared/utils/providerModelsFetcher";
import { applyQoderModelNames, getProviderCustomModelRows, groupProviderModelsByKind } from "@/shared/utils/providerCustomModels";
import { filterCombosUsingModel, stripModelsFromComboMembers } from "@/shared/utils/comboMembers";
import { buildUsedFormSet, flattenReferenceMap, pricingTableForms, capacityAdapterForms, partitionRowsByUsage } from "@/shared/utils/modelUsage";
import { buildCatalogRuleBody, buildCatalogRuleBodyFromRaw, saveCatalogRule } from "@/shared/utils/importCatalogSnapshot";
import ModelRow from "./ModelRow";
import PassthroughModelsSection from "./PassthroughModelsSection";
import CompatibleModelsSection from "./CompatibleModelsSection";
import ConnectionRow from "./ConnectionRow";
import LockConnectionModal from "./LockConnectionModal";
import { persistPriorityOrder } from "../utils";
import AddApiKeyModal from "./AddApiKeyModal";
import EditCompatibleNodeModal from "./EditCompatibleNodeModal";
import AddCustomModelModal from "./AddCustomModelModal";
import ImportModelsDialog from "./ImportModelsDialog";
import BulkImportCodexModal from "./BulkImportCodexModal";
import BulkImportGrokCliModal from "./BulkImportGrokCliModal";
import CustomConfigCard from "./CustomConfigCard";
import AutoPingScheduleModal from "./AutoPingScheduleModal";
import WebLoginButton, { WEB_LOGIN_PROVIDERS } from "../components/WebLoginButton.js";
import MinimaxLeaseButton from "../components/MinimaxLeaseButton.js";
import { getScheduleSlotLabels } from "@/shared/services/quotaPingSchedule";

const ONE_BY_ONE_DELAY_MS = 1000;

const MCODE_LEASE_PROVIDERS = new Set(["minimax-code", "minimax-code-global"]);

const AUTO_PING_SETTINGS_KEYS = {
  claude: "claudeAutoPing",
  codex: "codexAutoPing",
};

// Per-provider chat timeout overrides (seconds in the UI, ms in settings).
// Empty = global default. Stall/first-token apply to streaming only.
const TIMEOUT_FIELDS = [
  { msKey: "connectMs", stateKey: "connect", label: "Connect", defaultSec: 60, hint: "Abort if the upstream sends no response headers within this time." },
  { msKey: "firstChunkMs", stateKey: "firstChunk", label: "First token", defaultSec: 200, hint: "Abort if the first streamed chunk takes longer (streaming only)." },
  { msKey: "stallMs", stateKey: "stall", label: "Stall", defaultSec: 360, hint: "Abort if no data arrives for this long mid-stream (streaming only)." },
  { msKey: "imageJobMs", stateKey: "imageJob", label: "Image job", defaultSec: 300, hint: "How long an async image job (custom nodes / SenseNova) may poll before failing." },
];

const TIMEOUT_MIN_SEC = 1;
const TIMEOUT_MAX_SEC = 3600;

const RETRY_MIN_TRIES = 1;
const RETRY_MAX_TRIES = 10;
const RETRY_DEFAULT_TRIES = 2;
const RETRY_MIN_BACKOFF_SEC = 1;
const RETRY_MAX_BACKOFF_SEC = 30;
const RETRY_DEFAULT_BACKOFF_SEC = 16;
const RETRY_MODE_MEMBER = "member";
const RETRY_MODE_PER_KEY = "per-key";
const RETRY_MODE_OPTIONS = [
  { value: RETRY_MODE_MEMBER, label: "Per member (all keys, then wait)" },
  { value: RETRY_MODE_PER_KEY, label: "Per key (each key on its own)" },
];
const RETRY_STATUS_ALL = "all";
const RETRY_STATUS_ONLY = "only";
const RETRY_STATUS_EXCEPT = "except";
const RETRY_STATUS_MODE_OPTIONS = [
  { value: RETRY_STATUS_ALL, label: "All transient errors" },
  { value: RETRY_STATUS_ONLY, label: "Only these errors" },
  { value: RETRY_STATUS_EXCEPT, label: "All except these" },
];

const IMAGE_HISTORY_OPTIONS = [
  { value: "all", label: "All images (default)" },
  { value: "latest", label: "Latest image only" },
  { value: "max-size", label: "Fit to max size (drop oldest images)" },
];
const IMAGE_HISTORY_DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

function parseRetryTries(raw) {
  if (raw === "" || raw == null) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(RETRY_MAX_TRIES, Math.max(RETRY_MIN_TRIES, Math.floor(n)));
}

// Parse a comma/space-separated list of HTTP status codes. Returns a sorted,
// deduped array; invalid entries are dropped (fail-open at resolve time).
function parseRetryStatusList(raw) {
  if (raw === "" || raw == null) return [];
  const codes = new Set();
  for (const part of String(raw).split(/[\s,]+/)) {
    if (part === "") continue;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 400 || n > 599) continue;
    codes.add(n);
  }
  return [...codes].sort((a, b) => a - b);
}

function formatRetryStatusList(list) {
  return Array.isArray(list) ? list.join(", ") : "";
}

function parseRetryBackoffSec(raw) {
  if (raw === "" || raw == null) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(RETRY_MAX_BACKOFF_SEC, Math.max(RETRY_MIN_BACKOFF_SEC, Math.floor(n)));
}

function parseTimeoutSec(raw) {
  if (raw === "" || raw == null) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < TIMEOUT_MIN_SEC) return undefined;
  return Math.min(TIMEOUT_MAX_SEC, Math.max(TIMEOUT_MIN_SEC, Math.round(n))) * 1000;
}

// Empty means "use the default" (null); invalid text returns undefined so the
// caller can keep the user's draft without saving. Valid values are whole MB
// bounds converted to bytes.
function parseImageHistoryMaxMb(raw) {
  if (raw === "" || raw == null) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.max(1, Math.round(n * 1024 * 1024));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const RECONNECT_UNSUPPORTED_PROVIDERS = new Set(["kiro", "cursor", "zed", "gitlab", "codex", "xai", "trae", "windsurf", "xiaomi-mimo"]);

export default function ProviderDetailPage() {
  const params = useParams();
  const router = useRouter();
  const providerId = params.id;
  const { getCaps, getLevels } = useModelCaps();
  const [connections, setConnections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [providerNode, setProviderNode] = useState(null);
  const [proxyPools, setProxyPools] = useState([]);
  const [showOAuthModal, setShowOAuthModal] = useState(false);
  const [reconnectConnectionId, setReconnectConnectionId] = useState(null);
  const [showXiaomiMimoModal, setShowXiaomiMimoModal] = useState(false);
  const [showIFlowCookieModal, setShowIFlowCookieModal] = useState(false);
  const [showAddApiKeyModal, setShowAddApiKeyModal] = useState(false);
  const [addConnectionError, setAddConnectionError] = useState("");
  const [showBulkImportCodex, setShowBulkImportCodex] = useState(false);
  const [showBulkImportGrokCli, setShowBulkImportGrokCli] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showEditNodeModal, setShowEditNodeModal] = useState(false);
  const [showBulkProxyModal, setShowBulkProxyModal] = useState(false);
  const [selectedConnection, setSelectedConnection] = useState(null);
  const [modelAliases, setModelAliases] = useState({});
  const [customModels, setCustomModels] = useState([]);
  const [modelTestResults, setModelTestResults] = useState({});
  const [modelsTestError, setModelsTestError] = useState("");
  const [testingModelIds, setTestingModelIds] = useState(() => new Set());
  const [showAddCustomModel, setShowAddCustomModel] = useState(false);
  const [editingCustomModel, setEditingCustomModel] = useState(null);
  const [importingCompatModels, setImportingCompatModels] = useState(false);
  const [showImportDialog, setShowImportDialog] = useState(false);
  const [importCandidates, setImportCandidates] = useState([]);
  const [importEntriesById, setImportEntriesById] = useState({});
  const [importExistingIds, setImportExistingIds] = useState([]);
  const [modelsListingSupported, setModelsListingSupported] = useState(false);
  const [clearingModels, setClearingModels] = useState(false);
  const [clearScope, setClearScope] = useState("all");
  const [clearInfo, setClearInfo] = useState(null);
  const clearScopeRef = useRef("all");
  const clearInfoRef = useRef(null);
  const [selectedConnectionIds, setSelectedConnectionIds] = useState([]);
  const [bulkProxyPoolId, setBulkProxyPoolId] = useState("__none__");
  const [bulkUpdatingProxy, setBulkUpdatingProxy] = useState(false);
  const [providerStrategy, setProviderStrategy] = useState(null);
  const [providerStickyLimit, setProviderStickyLimit] = useState("");
  const [thinkingMode, setThinkingMode] = useState("auto");
  const [timeoutInputs, setTimeoutInputs] = useState({ connect: "", firstChunk: "", stall: "", imageJob: "" });
  const [retryCfg, setRetryCfg] = useState({ enabled: false, tries: "", maxBackoffSeconds: "", mode: RETRY_MODE_MEMBER, statusMode: RETRY_STATUS_ALL, statusList: "" });
  const [imageHistoryMode, setImageHistoryMode] = useState("all");
  const [imageHistoryMaxMb, setImageHistoryMaxMb] = useState("");
  const [autoPing, setAutoPing] = useState({ enabled: false, connections: {}, schedules: {} });
  const [scheduleConnection, setScheduleConnection] = useState(null);
  const [suggestedModels, setSuggestedModels] = useState([]);
  const [liveModels, setLiveModels] = useState([]);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [lastModelSync, setLastModelSync] = useState(null);
  const catalogRequest = useRef(0);
  const [liveModelsError, setLiveModelsError] = useState(null);
  const [kiloFreeModels, setKiloFreeModels] = useState([]);
  const [disabledModelIds, setDisabledModelIds] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const [showLockModal, setShowLockModal] = useState(false);
  const [showAgRiskModal, setShowAgRiskModal] = useState(false);
  const [oneByOneRunning, setOneByOneRunning] = useState(false);
  const [oneByOneStopping, setOneByOneStopping] = useState(false);
  const [oneByOneCurrentConnectionId, setOneByOneCurrentConnectionId] = useState(null);
  const [oneByOneResults, setOneByOneResults] = useState({});
  const [oneByOneSummary, setOneByOneSummary] = useState(null);
  const stopOneByOneRef = useRef(false);
  const { copied, copy } = useCopyToClipboard();

  const AG_RISK_STORAGE_KEY = "ag_risk_confirmed";

  const openOAuthConnection = () => {
    setShowOAuthModal(true);
  };

  const triggerOAuthConnection = () => {
    if (providerId === "antigravity" && typeof window !== "undefined") {
      const confirmed = window.localStorage.getItem(AG_RISK_STORAGE_KEY) === "true";
      if (!confirmed) {
        setShowAgRiskModal(true);
        return;
      }
    }
    // Xiaomi Desktop: auto-import local credentials first, OAuth as fallback
    if (providerId === "xiaomi-mimo") {
      setShowXiaomiMimoModal(true);
      return;
    }
    if (isOAuth) {
      openOAuthConnection();
      return;
    }
    setAddConnectionError("");
    setShowAddApiKeyModal(true);
  };

  const triggerApiKeyConnection = () => {
    setAddConnectionError("");
    setShowAddApiKeyModal(true);
  };

  const triggerAddConnection = () => {
    if (isOAuth) {
      triggerOAuthConnection();
      return;
    }
    triggerApiKeyConnection();
  };

  const handleAgRiskConfirm = () => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(AG_RISK_STORAGE_KEY, "true");
    }
    setShowAgRiskModal(false);
    if (isOAuth) {
      openOAuthConnection();
      return;
    }
    triggerApiKeyConnection();
  };

  const providerInfo = providerNode
    ? {
        id: providerNode.id,
        name: providerNode.name || (providerNode.type === "anthropic-compatible" ? "Anthropic Compatible" : "OpenAI Compatible"),
        color: providerNode.type === "anthropic-compatible" ? "#D97757" : "#10A37F",
        textIcon: providerNode.type === "anthropic-compatible" ? "AC" : "OC",
        apiType: providerNode.apiType,
        baseUrl: providerNode.baseUrl,
        type: providerNode.type,
        iconVersion: providerNode.iconVersion,
      }
    : (OAUTH_PROVIDERS[providerId] || APIKEY_PROVIDERS[providerId] || FREE_PROVIDERS[providerId] || FREE_TIER_PROVIDERS[providerId] || WEB_COOKIE_PROVIDERS[providerId]);
  const authModes = providerInfo?.authModes || [];
  const isOAuth = !!OAUTH_PROVIDERS[providerId] || !!FREE_PROVIDERS[providerId] || authModes.includes("oauth");
  const supportsApiKeyAuth = !!APIKEY_PROVIDERS[providerId] || authModes.includes("apikey");
  // Reconnect reuses the generic OAuthModal → /exchange or /poll. Providers with their own
  // login modal or a server-side proxy that saves the connection itself are not wired yet.
  const supportsReconnect = isOAuth && !RECONNECT_UNSUPPORTED_PROVIDERS.has(providerId);
  const isFreeNoAuth = !!FREE_PROVIDERS[providerId]?.noAuth;
  const staticModels = getModelsByProviderId(providerId);
  const catalogConnection = connections.find((conn) => conn.provider === providerId && supportsLiveCatalog(conn));
  const catalogId = catalogConnection?.id;
  const catalogUpdatedAt = catalogConnection?.updatedAt;
  const models = applyQoderModelNames(
    catalogId && liveModels.length ? liveModels : staticModels, customModels, getProviderAlias(providerId)
  );
  const providerAlias = getProviderAlias(providerId);
  
  const isOpenAICompatible = isOpenAICompatibleProvider(providerId);
  const isAnthropicCompatible = isAnthropicCompatibleProvider(providerId);
  const isCompatible = isOpenAICompatible || isAnthropicCompatible;
  const hasDualAuthModes = !isCompatible && isOAuth && supportsApiKeyAuth;
  const oauthConnectionLabel =
    providerId === "xai" ? "Grok Build OAuth"
    : providerId === "grok-cli" ? "Grok CLI Device Login"
    : providerId === "kimi" ? "Kimi Coding OAuth"
    : (providerId === "opencode-go" || providerId === "opencode-zen") ? "OpenCode Console Sign-in"
    : providerId === "opendesign-go" ? "OpenDesign Sign-in"
    : "OAuth";
  const apiKeyConnectionLabel =
    providerId === "xai" ? "xAI API Key"
    : providerId === "kimi" ? "Kimi API Key"
    : (providerId === "qoder" || providerId === "qoder-cn") ? "PAT"
    : "API Key";
  // Thinking levels resolved server-side (which can see the model catalog);
  // the local getThinkingLevels runs in the browser where a user pattern is
  // invisible, so prefer the server value for compatible nodes and custom models.
  const serverThinkingLevels = (modelId) => getLevels(`${providerStorageAlias}/${modelId}`);
  // Resolve suffix "(level)" for a model when a thinking level is picked and the model supports it.
  const resolveThinkingSuffix = (modelId) => {
    if (!thinkingMode || thinkingMode === "auto") return null;
    const levels = serverThinkingLevels(modelId) || getThinkingLevels(providerId, modelId);
    return levels && levels.includes(thinkingMode) ? thinkingMode : null;
  };
  const providerStorageAlias = isCompatible ? providerId : providerAlias;
  // Union of levels across this provider's reasoning models — drives the level picker options.
  // Include custom models too (e.g. manually added gpt-5.6-sol → max).
  const providerThinkingLevels = (() => {
    const set = new Set();
    const seen = new Set();
    const addLevels = (modelId) => {
      if (!modelId || seen.has(modelId)) return;
      seen.add(modelId);
      const lv = serverThinkingLevels(modelId) || getThinkingLevels(providerId, modelId);
      if (lv) lv.forEach((l) => { if (l !== "none") set.add(l); });
    };
    for (const m of models) addLevels(m.id);
    for (const m of kiloFreeModels) addLevels(m.id);
    for (const entry of customModels) {
      if (entry.providerAlias !== providerStorageAlias) continue;
      if ((entry.kind || entry.type || "llm") !== "llm") continue;
      addLevels(entry.id);
    }
    return set.size ? ["auto", ...[...set]] : null;
  })();
  const providerDisplayAlias = isCompatible
    ? (providerNode?.prefix || providerId)
    : providerAlias;

  const fetchDisabledModels = useCallback(async () => {
    try {
      const res = await fetch(`/api/models/disabled?providerAlias=${encodeURIComponent(providerStorageAlias)}`, { cache: "no-store" });
      const data = await res.json();
      if (res.ok) setDisabledModelIds(data.ids || []);
    } catch (error) {
      console.log("Error fetching disabled models:", error);
    }
  }, [providerStorageAlias]);

  const handleDisableModel = async (modelId) => {
    try {
      const res = await fetch("/api/models/disabled", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerAlias: providerStorageAlias, ids: [modelId] }),
      });
      if (res.ok) await fetchDisabledModels();
    } catch (error) {
      console.log("Error disabling model:", error);
    }
  };

  const handleEnableModel = async (modelId) => {
    try {
      const res = await fetch(`/api/models/disabled?providerAlias=${encodeURIComponent(providerStorageAlias)}&id=${encodeURIComponent(modelId)}`, { method: "DELETE" });
      if (res.ok) await fetchDisabledModels();
    } catch (error) {
      console.log("Error enabling model:", error);
    }
  };

  const handleDisableAll = async (ids) => {
    if (!ids.length) return;
    setConfirmState({
      title: "Disable All Models",
      message: `Disable all ${ids.length} model(s)?`,
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch("/api/models/disabled", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ providerAlias: providerStorageAlias, ids }),
          });
          if (res.ok) await fetchDisabledModels();
        } catch (error) {
          console.log("Error disabling all models:", error);
        }
      }
    });
  };

  const handleEnableAll = async () => {
    try {
      const res = await fetch(`/api/models/disabled?providerAlias=${encodeURIComponent(providerStorageAlias)}`, { method: "DELETE" });
      if (res.ok) await fetchDisabledModels();
    } catch (error) {
      console.log("Error enabling all models:", error);
    }
  };

  // Define callbacks BEFORE the useEffect that uses them
  const fetchAliases = useCallback(async () => {
    try {
      const res = await fetch("/api/models/alias");
      const data = await res.json();
      if (res.ok) {
        setModelAliases(data.aliases || {});
      }
    } catch (error) {
      console.log("Error fetching aliases:", error);
    }
  }, []);

  const fetchCustomModels = useCallback(async () => {
    try {
      const res = await fetch("/api/models/custom", { cache: "no-store" });
      const data = await res.json();
      if (res.ok) {
        setCustomModels(data.models || []);
      }
    } catch (error) {
      console.log("Error fetching custom models:", error);
    }
  }, []);

  // Fetch free models from Kilo API for kilocode provider
  useEffect(() => {
    if (providerId !== "kilocode" || loading || catalogId) return;
    fetch("/api/providers/kilo/free-models")
      .then((res) => res.json())
      .then((data) => { if (data.models?.length) setKiloFreeModels(data.models); })
      .catch((error) => console.warn("Failed to load free models", error.name));
  }, [providerId, loading, catalogId]);

  const fetchConnections = useCallback(async () => {
    try {
      const [connectionsRes, nodesRes, proxyPoolsRes, settingsRes] = await Promise.all([
        fetch("/api/providers", { cache: "no-store" }),
        fetch("/api/provider-nodes", { cache: "no-store" }),
        fetch("/api/proxy-pools?isActive=true", { cache: "no-store" }),
        fetch("/api/settings", { cache: "no-store" }),
      ]);
      const connectionsData = await connectionsRes.json();
      const nodesData = await nodesRes.json();
      const proxyPoolsData = await proxyPoolsRes.json();
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};
      if (connectionsRes.ok) {
        const filtered = (connectionsData.connections || []).filter(c => c.provider === providerId);
        setConnections(filtered);
      }
      if (proxyPoolsRes.ok) {
        setProxyPools(proxyPoolsData.proxyPools || []);
      }
      // Load per-provider strategy override
      const override = (settingsData.providerStrategies || {})[providerId] || {};
      setProviderStrategy(override.fallbackStrategy || null);
      setProviderStickyLimit(override.stickyRoundRobinLimit != null ? String(override.stickyRoundRobinLimit) : "1");
      // Load per-provider thinking config
      const thinkingCfg = (settingsData.providerThinking || {})[providerId] || {};
      setThinkingMode(thinkingCfg.mode || "auto");
      // Load per-provider timeout overrides (ms → seconds inputs, empty = default)
      const timeoutCfg = (settingsData.providerTimeouts || {})[providerId] || {};
      setTimeoutInputs({
        connect: timeoutCfg.connectMs ? String(timeoutCfg.connectMs / 1000) : "",
        firstChunk: timeoutCfg.firstChunkMs ? String(timeoutCfg.firstChunkMs / 1000) : "",
        stall: timeoutCfg.stallMs ? String(timeoutCfg.stallMs / 1000) : "",
        imageJob: timeoutCfg.imageJobMs ? String(timeoutCfg.imageJobMs / 1000) : "",
      });
      // Load per-provider combo retry config (off unless explicitly enabled)
      const retryCfgRaw = (settingsData.providerRetries || {})[providerId] || {};
      setRetryCfg({
        enabled: retryCfgRaw.enabled === true,
        tries: retryCfgRaw.tries != null ? String(retryCfgRaw.tries) : "",
        maxBackoffSeconds: retryCfgRaw.maxBackoffSeconds != null ? String(retryCfgRaw.maxBackoffSeconds) : "",
        mode: retryCfgRaw.mode === RETRY_MODE_PER_KEY ? RETRY_MODE_PER_KEY : RETRY_MODE_MEMBER,
        statusMode: retryCfgRaw.statusMode === RETRY_STATUS_ONLY
          ? RETRY_STATUS_ONLY
          : retryCfgRaw.statusMode === RETRY_STATUS_EXCEPT ? RETRY_STATUS_EXCEPT : RETRY_STATUS_ALL,
        statusList: formatRetryStatusList(retryCfgRaw.statusList),
      });
      const imageHistoryRaw = (settingsData.providerImageHistory || {})[providerId] || {};
      setImageHistoryMode(IMAGE_HISTORY_OPTIONS.some((option) => option.value === imageHistoryRaw.mode) ? imageHistoryRaw.mode : "all");
      setImageHistoryMaxMb(
        Number.isFinite(imageHistoryRaw.maxBytes)
          ? String(Math.max(1, Math.round((imageHistoryRaw.maxBytes / (1024 * 1024)) * 10) / 10))
          : ""
      );
      const autoPingSettingsKey = AUTO_PING_SETTINGS_KEYS[providerId];
      const apCfg = autoPingSettingsKey ? settingsData[autoPingSettingsKey] || {} : {};
      setAutoPing({ enabled: apCfg.enabled === true, connections: apCfg.connections || {}, schedules: apCfg.schedules || {} });
      if (nodesRes.ok) {
        let node = (nodesData.nodes || []).find((entry) => entry.id === providerId) || null;

        // Newly created compatible nodes can be briefly unavailable on one worker.
        // Retry a few times before showing "Provider not found".
        if (!node && isCompatible) {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 150));
            const retryRes = await fetch("/api/provider-nodes", { cache: "no-store" });
            if (!retryRes.ok) continue;
            const retryData = await retryRes.json();
            node = (retryData.nodes || []).find((entry) => entry.id === providerId) || null;
            if (node) break;
          }
        }

        setProviderNode(node);
      }
    } catch (error) {
      console.log("Error fetching connections:", error);
    } finally {
      setLoading(false);
    }
  }, [providerId, isCompatible]);

  const handleUpdateNode = async ({ iconFile, removeIcon, ...formData }) => {
    try {
      const res = await fetch(`/api/provider-nodes/${providerId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });
      const data = await res.json();
      if (res.ok) {
        const nodeId = data.node?.id || providerId;
        if (removeIcon) {
          const iconRes = await fetch(`/api/provider-nodes/${nodeId}/icon`, { method: "DELETE" });
          if (!iconRes.ok) return { iconError: (await iconRes.json()).error || "Failed to remove icon" };
          data.node.iconVersion = null;
        }
        if (iconFile) {
          const iconForm = new FormData();
          iconForm.set("icon", iconFile);
          const iconRes = await fetch(`/api/provider-nodes/${nodeId}/icon`, { method: "PUT", body: iconForm });
          if (!iconRes.ok) return { iconError: (await iconRes.json()).error || "Failed to upload icon" };
          data.node.iconVersion = (await iconRes.json()).iconVersion;
        }
        // Switching provider type moves the node to a new id — follow it.
        if (data.converted && data.node?.id && data.node.id !== providerId) {
          router.push(`/dashboard/providers/${data.node.id}`);
          return;
        }
        setProviderNode(data.node);
        await fetchConnections();
        setShowEditNodeModal(false);
      }
    } catch (error) {
      console.log("Error updating provider node:", error);
      return { iconError: error?.message || "Failed to update provider" };
    }
  };

  const saveProviderStrategy = async (strategy, stickyLimit) => {
    try {
      const settingsRes = await fetch("/api/settings", { cache: "no-store" });
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};
      const current = settingsData.providerStrategies || {};

      // Build override: null strategy means remove override, use global
      const override = {};
      if (strategy) override.fallbackStrategy = strategy;
      if (strategy === "round-robin" && stickyLimit !== "") {
        override.stickyRoundRobinLimit = Number(stickyLimit) || 3;
      }

      const updated = { ...current };
      if (Object.keys(override).length === 0) {
        delete updated[providerId];
      } else {
        updated[providerId] = override;
      }

      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerStrategies: updated }),
      });
    } catch (error) {
      console.log("Error saving provider strategy:", error);
    }
  };

  const handleRoundRobinToggle = (enabled) => {
    const strategy = enabled ? "round-robin" : null;
    const sticky = enabled ? (providerStickyLimit || "1") : providerStickyLimit;
    if (enabled && !providerStickyLimit) setProviderStickyLimit("1");
    setProviderStrategy(strategy);
    saveProviderStrategy(strategy, sticky);
  };

  const handleStickyLimitChange = (value) => {
    setProviderStickyLimit(value);
    saveProviderStrategy("round-robin", value);
  };

  const saveThinkingConfig = async (mode) => {
    try {
      const settingsRes = await fetch("/api/settings", { cache: "no-store" });
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};
      const current = settingsData.providerThinking || {};
      const updated = { ...current };
      if (!mode || mode === "auto") {
        delete updated[providerId];
      } else {
        updated[providerId] = { mode };
      }
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerThinking: updated }),
      });
    } catch (error) {
      console.log("Error saving thinking config:", error);
    }
  };

  const handleThinkingModeChange = (mode) => {
    setThinkingMode(mode);
    saveThinkingConfig(mode);
  };

  const saveProviderTimeouts = async (overrides) => {
    try {
      const settingsRes = await fetch("/api/settings", { cache: "no-store" });
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};
      const current = settingsData.providerTimeouts || {};
      const updated = { ...current };
      if (Object.keys(overrides).length === 0) {
        delete updated[providerId];
      } else {
        updated[providerId] = overrides;
      }
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerTimeouts: updated }),
      });
    } catch (error) {
      console.log("Error saving provider timeouts:", error);
    }
  };

  const handleTimeoutChange = (field, raw) => {
    const merged = { ...timeoutInputs, [field.stateKey]: raw };
    setTimeoutInputs(merged);
    if (parseTimeoutSec(raw) === undefined) return;
    const overrides = {};
    for (const f of TIMEOUT_FIELDS) {
      const ms = parseTimeoutSec(merged[f.stateKey]);
      if (ms != null) overrides[f.msKey] = ms;
    }
    saveProviderTimeouts(overrides);
  };

  const saveProviderRetries = async (next) => {
    try {
      const settingsRes = await fetch("/api/settings", { cache: "no-store" });
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};
      const current = settingsData.providerRetries || {};
      const updated = { ...current };
      if (!next.enabled) {
        delete updated[providerId];
      } else {
        const statusMode = next.statusMode === RETRY_STATUS_ONLY
          ? RETRY_STATUS_ONLY
          : next.statusMode === RETRY_STATUS_EXCEPT ? RETRY_STATUS_EXCEPT : RETRY_STATUS_ALL;
        const entry = {
          enabled: true,
          tries: next.tries,
          maxBackoffSeconds: next.maxBackoffSeconds,
          mode: next.mode === RETRY_MODE_PER_KEY ? RETRY_MODE_PER_KEY : RETRY_MODE_MEMBER,
          statusMode,
        };
        // Only persist the scope list when it actually narrows the set; keep
        // "all" configs free of an empty/irrelevant array.
        if (statusMode !== RETRY_STATUS_ALL) entry.statusList = parseRetryStatusList(next.statusList);
        updated[providerId] = entry;
      }
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerRetries: updated }),
      });
    } catch (error) {
      console.log("Error saving provider retries:", error);
    }
  };

  const handleRetryToggle = (enabled) => {
    const tries = parseRetryTries(retryCfg.tries) ?? RETRY_DEFAULT_TRIES;
    const maxBackoffSeconds = parseRetryBackoffSec(retryCfg.maxBackoffSeconds) ?? RETRY_DEFAULT_BACKOFF_SEC;
    const next = {
      enabled,
      tries: enabled ? String(tries) : retryCfg.tries,
      maxBackoffSeconds: enabled ? String(maxBackoffSeconds) : retryCfg.maxBackoffSeconds,
      mode: retryCfg.mode,
      statusMode: retryCfg.statusMode,
      statusList: retryCfg.statusList,
    };
    setRetryCfg(next);
    saveProviderRetries({ enabled, tries: enabled ? tries : 0, maxBackoffSeconds, mode: retryCfg.mode, statusMode: retryCfg.statusMode, statusList: retryCfg.statusList });
  };

  const handleRetryTriesChange = (raw) => {
    setRetryCfg({ ...retryCfg, tries: raw });
    if (!retryCfg.enabled) return;
    const tries = parseRetryTries(raw);
    if (tries === undefined || tries === null) return;
    const maxBackoffSeconds = parseRetryBackoffSec(retryCfg.maxBackoffSeconds) ?? RETRY_DEFAULT_BACKOFF_SEC;
    saveProviderRetries({ enabled: true, tries, maxBackoffSeconds, mode: retryCfg.mode, statusMode: retryCfg.statusMode, statusList: retryCfg.statusList });
  };

  const handleRetryBackoffChange = (raw) => {
    setRetryCfg({ ...retryCfg, maxBackoffSeconds: raw });
    if (!retryCfg.enabled) return;
    const maxBackoffSeconds = parseRetryBackoffSec(raw);
    if (maxBackoffSeconds === undefined || maxBackoffSeconds === null) return;
    const tries = parseRetryTries(retryCfg.tries) ?? RETRY_DEFAULT_TRIES;
    saveProviderRetries({ enabled: true, tries, maxBackoffSeconds, mode: retryCfg.mode, statusMode: retryCfg.statusMode, statusList: retryCfg.statusList });
  };

  const handleRetryModeChange = (mode) => {
    setRetryCfg({ ...retryCfg, mode });
    if (!retryCfg.enabled) return;
    const tries = parseRetryTries(retryCfg.tries) ?? RETRY_DEFAULT_TRIES;
    const maxBackoffSeconds = parseRetryBackoffSec(retryCfg.maxBackoffSeconds) ?? RETRY_DEFAULT_BACKOFF_SEC;
    saveProviderRetries({ enabled: true, tries, maxBackoffSeconds, mode, statusMode: retryCfg.statusMode, statusList: retryCfg.statusList });
  };

  const handleRetryStatusModeChange = (statusMode) => {
    setRetryCfg({ ...retryCfg, statusMode });
    if (!retryCfg.enabled) return;
    const tries = parseRetryTries(retryCfg.tries) ?? RETRY_DEFAULT_TRIES;
    const maxBackoffSeconds = parseRetryBackoffSec(retryCfg.maxBackoffSeconds) ?? RETRY_DEFAULT_BACKOFF_SEC;
    saveProviderRetries({ enabled: true, tries, maxBackoffSeconds, mode: retryCfg.mode, statusMode, statusList: retryCfg.statusList });
  };

  const handleRetryStatusListChange = (raw) => {
    setRetryCfg({ ...retryCfg, statusList: raw });
    if (!retryCfg.enabled) return;
    const tries = parseRetryTries(retryCfg.tries) ?? RETRY_DEFAULT_TRIES;
    const maxBackoffSeconds = parseRetryBackoffSec(retryCfg.maxBackoffSeconds) ?? RETRY_DEFAULT_BACKOFF_SEC;
    saveProviderRetries({ enabled: true, tries, maxBackoffSeconds, mode: retryCfg.mode, statusMode: retryCfg.statusMode, statusList: raw });
  };

  const saveImageHistory = async (mode, maxBytes) => {
    try {
      const settingsRes = await fetch("/api/settings", { cache: "no-store" });
      const settingsData = settingsRes.ok ? await settingsRes.json() : {};
      const current = settingsData.providerImageHistory || {};
      const updated = { ...current };
      if (mode === "all") {
        delete updated[providerId];
      } else if (mode === "max-size") {
        updated[providerId] = { mode, maxBytes };
      } else {
        updated[providerId] = { mode };
      }
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerImageHistory: updated }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to save image history setting");
      }
    } catch (error) {
      console.log("Error saving image history setting:", error);
      throw error;
    }
  };

  const handleImageHistoryModeChange = async (mode) => {
    const previousMode = imageHistoryMode;
    const previousMax = imageHistoryMaxMb;
    setImageHistoryMode(mode);
    try {
      if (mode === "max-size") {
        const parsed = parseImageHistoryMaxMb(imageHistoryMaxMb);
        const maxBytes = parsed ?? IMAGE_HISTORY_DEFAULT_MAX_BYTES;
        if (parsed === undefined) {
          setImageHistoryMaxMb(String(maxBytes / (1024 * 1024)));
        }
        await saveImageHistory(mode, maxBytes);
      } else {
        await saveImageHistory(mode);
      }
    } catch (error) {
      setImageHistoryMode(previousMode);
      setImageHistoryMaxMb(previousMax);
    }
  };

  const handleImageHistoryMaxMbChange = async (raw) => {
    setImageHistoryMaxMb(raw);
    const bytes = parseImageHistoryMaxMb(raw);
    if (bytes === null || bytes === undefined) return;
    try {
      await saveImageHistory("max-size", bytes);
    } catch {
      // Keep the typed value visible; the next valid edit retries the save.
    }
  };

  const saveAutoPing = async (next) => {
    const autoPingSettingsKey = AUTO_PING_SETTINGS_KEYS[providerId];
    if (!autoPingSettingsKey) return;

    setAutoPing(next);
    try {
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [autoPingSettingsKey]: next }),
      });
    } catch (error) {
      console.log("Error saving auto-ping config:", error);
    }
  };

  const handleSaveAutoPing = (connectionId, { reactive, schedule }) => {
    saveAutoPing({
      ...autoPing,
      connections: { ...autoPing.connections, [connectionId]: reactive },
      schedules: { ...autoPing.schedules, [connectionId]: schedule },
    });
  };

  useEffect(() => {
    fetchConnections();
    fetchAliases();
    fetchCustomModels();
    fetchDisabledModels();
  }, [fetchConnections, fetchAliases, fetchCustomModels, fetchDisabledModels]);

  const loadCatalog = useCallback(async (force = false) => {
    const requestId = ++catalogRequest.current;
    setRefreshingModels(!!catalogId);
    setLiveModelsError(null);
    if (!force) {
      setLiveModels([]);
      setLastModelSync(null);
    }
    if (!catalogId) return;
    try {
      const response = await fetch(`/api/providers/${encodeURIComponent(catalogId)}/models`, {
        method: force ? "POST" : "GET", cache: "no-store",
      });
      const data = await response.json();
      if (requestId !== catalogRequest.current) return;
      if (!response.ok || data.provider !== providerId) throw new Error(data.error || "Could not load models");
      if (data.warning) setLiveModelsError(data.warning);
      if (data.syncedAt) setLastModelSync(data.syncedAt);
      if (!data.models?.length) return;
      const prefixed = ["nous", "qoder", "qoder-cn"].includes(providerId);
      const models = data.models.map((model) => prefixed && model.id.startsWith(`${providerId}/`)
        ? { ...model, id: model.id.slice(providerId.length + 1) }
        : model);
      setLiveModels(mergeCatalogModels(providerId, models));
    } catch (error) {
      if (requestId === catalogRequest.current) setLiveModelsError(error.message);
    } finally {
      if (requestId === catalogRequest.current) setRefreshingModels(false);
    }
  }, [catalogId, providerId]);

  useEffect(() => {
    loadCatalog();
    return () => { catalogRequest.current++; };
  }, [loadCatalog, catalogUpdatedAt]);

  // Fetch suggested models from provider's public API (if configured)
  useEffect(() => {
    const fetcher = (OAUTH_PROVIDERS[providerId] || APIKEY_PROVIDERS[providerId] || FREE_PROVIDERS[providerId] || FREE_TIER_PROVIDERS[providerId])?.modelsFetcher;
    setSuggestedModels([]);
    if (loading || !fetcher || catalogId) return;
    let cancelled = false;
    fetchSuggestedModels(fetcher).then((models) => {
      if (!cancelled) setSuggestedModels(models);
    });
    return () => { cancelled = true; };
  }, [providerId, loading, catalogId]);

  // Whether this built-in provider has a live /models listing backend.
  // Compatible nodes use the generic baseUrl+/models path instead.
  useEffect(() => {
    if (isCompatible) return;
    fetch(`/api/providers/models-support?provider=${encodeURIComponent(providerId)}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setModelsListingSupported(!!data?.supported))
      .catch(() => {});
  }, [providerId, isCompatible]);

  const handleSetAlias = async (modelId, alias, providerAliasOverride = providerAlias) => {
    const fullModel = `${providerAliasOverride}/${modelId}`;
    try {
      const res = await fetch("/api/models/alias", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: fullModel, alias }),
      });
      if (res.ok) {
        await fetchAliases();
      } else {
        const data = await res.json();
        alert(data.error || "Failed to set alias");
      }
    } catch (error) {
      console.log("Error setting alias:", error);
    }
  };

  const handleDeleteAlias = async (alias) => {
    try {
      const res = await fetch(`/api/models/alias?alias=${encodeURIComponent(alias)}`, {
        method: "DELETE",
      });
      return res.ok;
    } catch (error) {
      console.log("Error deleting alias:", error);
      return false;
    }
  };

  // Add (or move) a custom model. `type` is the service kind the model answers
  // (LLM/STT/image/video/…); `catalogRef` pins a provider-scoped capability
  // snapshot; `transport` is the STT realtime dispatch marker (shared whitelist
  // STT_TRANSPORT_META, honoured only on type "stt"); `previousType` moves the
  // record on a kind change instead of leaving a duplicate under the old key.
  const handleAddCustomModel = async (modelId, type = "llm", providerAliasOverride = providerStorageAlias, catalogRef, { name, quiet = false, skipRefresh = false, caps, transport, nativeImageEdit, previousType } = {}) => {
    try {
      const res = await fetch("/api/models/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerAlias: providerAliasOverride,
          id: modelId,
          type,
          catalogRef: catalogRef || null,
          ...(name ? { name } : {}),
          ...(caps ? { caps } : {}),
          // Always sent from the modal so a cleared marker clears; callers that
          // pass nothing leave the stored transport untouched.
          ...(transport !== undefined ? { transport } : {}),
          // Image-only opt-in; undefined keeps the stored value untouched.
          ...(nativeImageEdit !== undefined ? { nativeImageEdit } : {}),
          ...(previousType ? { previousType } : {}),
        }),
      });
      if (res.ok) {
        // Batch callers (model import) skip the per-add refetch and refresh once
        // at the end instead of pulling the whole list for every model.
        if (!skipRefresh) {
          await fetchCustomModels();
          if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("customModelChanged"));
        }
        return true;
      }
      const data = await res.json();
      if (!quiet) alert(data.error || "Failed to add custom model");
      return false;
    } catch (error) {
      console.log("Error adding custom model:", error);
      return false;
    }
  };

  const handleDeleteCustomModel = async (modelId, type = "llm", providerAliasOverride = providerStorageAlias) => {
    try {
      const params = new URLSearchParams({ providerAlias: providerAliasOverride, id: modelId, type });
      const res = await fetch(`/api/models/custom?${params}`, { method: "DELETE" });
      return res.ok;
    } catch (error) {
      console.log("Error deleting custom model:", error);
      return false;
    }
  };

  const fetchCombos = async () => {
    try {
      const res = await fetch("/api/combos", { cache: "no-store" });
      const data = await res.json();
      return res.ok && Array.isArray(data.combos) ? data.combos : [];
    } catch (error) {
      console.log("Error fetching combos:", error);
      return [];
    }
  };

  const refreshModelLists = async () => {
    await Promise.all([fetchCustomModels(), fetchAliases()]);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("customModelChanged"));
  };

  // Remove member forms from using combos (combos left with no members are kept).
  const stripFormsFromCombos = async (affected, forms) => {
    let stripped = 0;
    for (const combo of affected) {
      const next = stripModelsFromComboMembers(combo.models, forms);
      if (next.length === (combo.models || []).length) continue;
      try {
        const res = await fetch(`/api/combos/${combo.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ models: next }),
        });
        if (res.ok) stripped += 1;
      } catch (error) {
        console.log("Error stripping model from combo:", error);
      }
    }
    return stripped;
  };

  // Every model/alias row deletion runs through here: instant when no combo
  // references the model, otherwise confirm and strip combo members first.
  const handleRowDelete = async ({ forms, label, verb = "Delete", action }) => {
    const users = filterCombosUsingModel(await fetchCombos(), forms);
    if (users.length === 0) {
      if (!(await action())) alert("Failed to delete model");
      await refreshModelLists();
      return;
    }
    const names = users.map((c) => c.name).join(", ");
    setConfirmState({
      title: `${verb} Model`,
      message: `${label} is used in ${users.length} combo${users.length === 1 ? "" : "s"} (${names}). ${verb} it and remove it from ${users.length === 1 ? "that combo" : "those combos"}? Combos left with no members are kept.`,
      confirmText: verb,
      onConfirm: async () => {
        setConfirmState(null);
        if (!(await action())) {
          alert("Failed to delete model");
          return;
        }
        await stripFormsFromCombos(users, forms);
        await refreshModelLists();
      },
    });
  };

  const modelIdForms = (modelId) => {
    const forms = [`${providerStorageAlias}/${modelId}`];
    if (providerDisplayAlias && providerDisplayAlias !== providerStorageAlias) {
      forms.push(`${providerDisplayAlias}/${modelId}`);
    }
    return forms;
  };

  // `type` is the model's stored service kind — the KV key includes it, so a
  // non-LLM custom model must be deleted under its own type.
  const handleDeleteCustomModelRow = (modelId, type = "llm") =>
    handleRowDelete({
      forms: modelIdForms(modelId),
      label: `${providerDisplayAlias}/${modelId}`,
      action: () => handleDeleteCustomModel(modelId, type, providerStorageAlias),
    });

  const handleDeleteAliasRow = (alias) => {
    const target = modelAliases[alias];
    const forms = target ? [target] : [];
    if (target && providerDisplayAlias && target.startsWith(`${providerStorageAlias}/`)) {
      forms.push(`${providerDisplayAlias}${target.slice(providerStorageAlias.length)}`);
    }
    return handleRowDelete({
      forms,
      label: target ? `${alias} (${target})` : alias,
      verb: "Remove",
      action: () => handleDeleteAlias(alias),
    });
  };

  const handleToggleModelLock = async (modelId, locked, type = "llm") => {
    try {
      const res = await fetch("/api/models/custom", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerAlias: providerStorageAlias, id: modelId, type, locked }),
      });
      if (res.ok) {
        await fetchCustomModels();
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || "Failed to update lock");
      }
    } catch (error) {
      console.log("Error updating model lock:", error);
    }
  };

  const clearFormsForRows = (rows) => {
    const forms = new Set();
    for (const row of rows) {
      for (const form of modelIdForms(row.id)) forms.add(form);
    }
    return [...forms];
  };

  // Non-combo references for the "clear only unused" scope: mitmAlias
  // targets, user pricing overrides and capacity-adapter lists. Usage history
  // deliberately does not count — it would mark everything as used.
  const fetchModelReferences = async () => {
    const [mitmRes, pricingRes, settingsRes] = await Promise.all([
      fetch("/api/cli-tools/antigravity-mitm/alias", { cache: "no-store" }).catch(() => null),
      fetch("/api/pricing?userOnly=1", { cache: "no-store" }).catch(() => null),
      fetch("/api/settings", { cache: "no-store" }).catch(() => null),
    ]);
    let mitmTargets = [];
    let pricingForms = [];
    let capacityForms = [];
    try {
      const data = mitmRes && mitmRes.ok ? await mitmRes.json() : null;
      mitmTargets = flattenReferenceMap(data?.aliases);
    } catch {}
    try {
      const data = pricingRes && pricingRes.ok ? await pricingRes.json() : null;
      pricingForms = pricingTableForms(data);
    } catch {}
    try {
      const data = settingsRes && settingsRes.ok ? await settingsRes.json() : null;
      capacityForms = capacityAdapterForms(data?.capacityAdapter);
    } catch {}
    return { mitmTargets, pricingForms, capacityForms };
  };

  const clearDialogText = (scope, info) => {
    const comboNote = info.users.length
      ? `, and remove them from ${info.users.length} combo${info.users.length === 1 ? "" : "s"} (${info.users.map((c) => c.name).join(", ")})`
      : "";
    if (scope === "unused") {
      return {
        message: `Remove ${info.unusedCount} unused model${info.unusedCount === 1 ? "" : "s"} (keeps ${info.lockedCount} locked and ${info.usedCount} used)${comboNote}? This cannot be undone.`,
        confirmText: "Clear Unused",
      };
    }
    if (!info.allViaBulk) {
      return {
        message: `Remove ${info.deletableCount} custom model${info.deletableCount === 1 ? "" : "s"}${info.lockedCount ? ` (${info.lockedCount} locked kept)` : ""}${comboNote}? Registry models are never deleted. This cannot be undone.`,
        confirmText: "Clear Custom",
      };
    }
    return {
      message: `Remove ${info.customsCount} custom model${info.customsCount === 1 ? "" : "s"}${info.lockedCount ? ` (${info.lockedCount} locked kept)` : ""} and ${info.aliasCount} alias${info.aliasCount === 1 ? "" : "es"}${comboNote}? This cannot be undone.`,
      confirmText: "Clear All",
    };
  };

  const setClearScopeAndRefresh = (scope) => {
    clearScopeRef.current = scope;
    setClearScope(scope);
    const info = clearInfoRef.current;
    if (info) {
      setConfirmState((prev) => (prev ? { ...prev, ...clearDialogText(scope, info) } : prev));
    }
  };

  // rows: candidate model rows. options.allViaBulk (default true) uses the
  // bulk DELETE route for the "all" scope (also removes legacy aliases);
  // built-in providers pass false so "all" deletes custom overrides per id
  // and never touches registry models or user aliases.
  const openClearModelsConfirm = async (rows = compatModelRows, options = {}) => {
    // Guard: React passes the click event when a handler is wired directly as
    // onClick={openClearModelsConfirm} — fall back to this provider's rows.
    if (!Array.isArray(rows)) rows = compatModelRows;
    const { allViaBulk = true, title = "Clear Models" } = options;
    const customs = rows.filter((m) => m.source === "custom");
    const aliasRows = allViaBulk ? rows.filter((m) => m.source !== "custom") : [];
    const lockedCount = customs.filter((m) => m.locked).length;
    if (rows.length === 0) return;
    const [combos, refs] = await Promise.all([fetchCombos(), fetchModelReferences()]);
    const users = filterCombosUsingModel(combos, clearFormsForRows(rows));
    // A candidate alias must not protect itself: exclude candidate rows' own
    // alias mappings so an otherwise-unreferenced alias reads as unused.
    const candidateAliasNames = new Set(rows.filter((r) => r.alias).map((r) => r.alias));
    const aliasTargets = Object.entries(modelAliases)
      .filter(([name]) => !candidateAliasNames.has(name))
      .map(([, target]) => target);
    const usedSet = buildUsedFormSet({
      combos,
      aliasTargets,
      mitmTargets: refs.mitmTargets,
      pricingForms: refs.pricingForms,
      capacityForms: refs.capacityForms,
      disabledForms: disabledModelIds.flatMap((id) => modelIdForms(id)),
    });
    const deletable = [...customs.filter((m) => !m.locked), ...aliasRows];
    const { used, unused } = partitionRowsByUsage(deletable, (row) => clearFormsForRows([row]), usedSet);
    const info = {
      rows,
      allViaBulk,
      customsCount: customs.length,
      aliasCount: aliasRows.length,
      lockedCount,
      deletableCount: deletable.length,
      users,
      usedCount: used.length,
      unusedCount: unused.length,
      unusedRows: unused,
      unlockedRows: deletable,
    };
    clearInfoRef.current = info;
    setClearInfo(info);
    clearScopeRef.current = "all";
    setClearScope("all");
    setConfirmState({
      title,
      ...clearDialogText("all", info),
      scopeSelect: true,
      onConfirm: handleClearModels,
    });
  };

  const handleClearRowsPerId = async (rows, info, noun) => {
    setClearingModels(true);
    try {
      let deletedModels = 0;
      let deletedAliases = 0;
      for (const row of rows) {
        if (row.source === "custom") {
          if (await handleDeleteCustomModel(row.id, row.type || "llm", providerStorageAlias)) deletedModels += 1;
        } else if (row.alias) {
          if (await handleDeleteAlias(row.alias)) deletedAliases += 1;
        }
      }
      const forms = clearFormsForRows(rows);
      const users = filterCombosUsingModel(await fetchCombos(), forms);
      const stripped = await stripFormsFromCombos(users, forms);
      await refreshModelLists();
      alert(`Cleared ${deletedModels} ${noun}${deletedModels === 1 ? "" : "s"}${deletedAliases ? ` and ${deletedAliases} alias${deletedAliases === 1 ? "" : "es"}` : ""}${info.lockedCount ? `, kept ${info.lockedCount} locked` : ""}${info.usedCount ? `, kept ${info.usedCount} used` : ""}${stripped ? `, updated ${stripped} combo${stripped === 1 ? "" : "s"}` : ""}.`);
    } catch (error) {
      console.log("Error clearing models:", error);
    } finally {
      setClearingModels(false);
    }
  };

  const handleClearModels = async () => {
    const info = clearInfoRef.current;
    const scope = clearScopeRef.current;
    setConfirmState(null);
    setClearInfo(null);
    if (!info) return;
    if (scope === "unused") {
      await handleClearRowsPerId(info.unusedRows, info, "unused model");
      return;
    }
    if (!info.allViaBulk) {
      await handleClearRowsPerId(info.unlockedRows, info, "custom model");
      return;
    }
    setClearingModels(true);
    try {
      const params = new URLSearchParams({ providerAlias: providerStorageAlias });
      const res = await fetch(`/api/models/custom?${params}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(data.error || "Failed to clear models");
        return;
      }
      const users = filterCombosUsingModel(await fetchCombos(), clearFormsForRows(compatModelRows));
      const stripped = await stripFormsFromCombos(users, clearFormsForRows(compatModelRows));
      await refreshModelLists();
      alert(`Cleared ${data.deleted} model${data.deleted === 1 ? "" : "s"} and ${data.aliasesDeleted} alias${data.aliasesDeleted === 1 ? "" : "es"}${data.skippedLocked ? `, kept ${data.skippedLocked} locked` : ""}${stripped ? `, updated ${stripped} combo${stripped === 1 ? "" : "s"}` : ""}.`);
    } catch (error) {
      console.log("Error clearing models:", error);
    } finally {
      setClearingModels(false);
    }
  };

  // Rows for OpenAI/Anthropic compatible nodes (no built-in models). Every
  // kind is included so a custom STT/image model is listed and Clear covers it.
  const compatModelRows = getProviderCustomModelRows({
    customModels,
    modelAliases,
    providerAlias: providerStorageAlias,
    type: null,
  });
  const canImportCompatModels = connections.some((conn) => conn.isActive !== false);

  // Custom overrides on built-in providers (registry models are never deleted).
  const builtinCustomRows = getProviderCustomModelRows({
    customModels,
    modelAliases,
    providerAlias: providerStorageAlias,
    builtInModels: models,
    type: "llm",
  }).filter((row) => row.source === "custom");

  const openCompatModelModal = (existing = null) => {
    setEditingCustomModel(existing);
    setShowAddCustomModel(true);
  };

  const handleSaveCompatModel = async (modelId, catalogRef, type, transport, nativeImageEdit) => {
    if (!editingCustomModel && compatModelRows.some((model) => model.id === modelId)) {
      alert("Model already exists for this provider.");
      return;
    }
    await handleAddCustomModel(modelId, type || "llm", providerStorageAlias, catalogRef, {
      transport,
      nativeImageEdit,
      previousType: editingCustomModel?.type || null,
    });
    setShowAddCustomModel(false);
    setEditingCustomModel(null);
  };

  const fetchImportCandidates = async () => {
    if (importingCompatModels) return null;
    const activeConnection = connections.find((conn) => conn.isActive !== false);
    if (!activeConnection) return null;

    setImportingCompatModels(true);
    try {
      const res = await fetch(`/api/providers/${activeConnection.id}/models`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "Failed to import models");
        return null;
      }
      const fetched = data.models || [];
      if (fetched.length === 0) {
        alert("No models returned from /models.");
        return null;
      }
      const ids = [];
      const entriesById = {};
      for (const model of fetched) {
        const rawId = model.id || model.name || model.model;
        if (!rawId) continue;
        // Qoder's live catalog ids may carry the provider prefix; stored custom
        // models use the bare id.
        const modelId = (providerId === "qoder" || providerId === "qoder-cn")
          ? rawId.replace(/^(qoder-cn|qoder)\//, "")
          : rawId;
        if (!modelId || ids.includes(modelId)) continue;
        ids.push(modelId);
        if (model && typeof model === "object") entriesById[modelId] = model;
      }
      if (ids.length === 0) {
        alert("No models returned from /models.");
        return null;
      }
      return { ids, entriesById };
    } catch (error) {
      console.log("Error importing models:", error);
      return null;
    } finally {
      setImportingCompatModels(false);
    }
  };

  const handleImportCompatModels = async () => {
    const result = await fetchImportCandidates();
    if (!result) return;
    setImportCandidates(result.ids);
    setImportEntriesById(result.entriesById);
    setImportExistingIds(compatModelRows.map((row) => row.id));
    setShowImportDialog(true);
  };

  // Built-ins import into custom overrides, so registry models also count as
  // "already added" alongside existing overrides.
  const handleImportBuiltinModels = async () => {
    const result = await fetchImportCandidates();
    if (!result) return;
    const existing = new Set([
      ...builtinCustomRows.map((row) => row.id),
      ...models.filter((m) => { const k = getModelKind(m); return !k || k === "llm"; }).map((m) => m.id),
    ]);
    setImportCandidates(result.ids);
    setImportEntriesById(result.entriesById);
    setImportExistingIds([...existing]);
    setShowImportDialog(true);
  };

  const handleClearBuiltinOverrides = () => {
    openClearModelsConfirm(builtinCustomRows, { allViaBulk: false, title: "Clear Custom Models" });
  };

  // Snapshot one model's resolved detail into a provider-scoped user catalog
  // rule and return the catalogRef to pin the imported row to. When the import
  // dialog supplied a field mapping for the raw /models entry, that mapping
  // wins; unmapped models fall back to the resolved /api/models/detail path.
  // Best-effort: null on any failure, so the caller imports the model unpinned.
  const saveModelCatalogRule = async (modelId, rawMapping = null) => {
    try {
      const provider = providerStorageAlias.toLowerCase();
      const catalogRef = { source: "user", provider, pattern: modelId };
      if (rawMapping?.raw) {
        const body = buildCatalogRuleBodyFromRaw({
          provider,
          pattern: modelId,
          raw: rawMapping.raw,
          mapping: rawMapping.mapping,
          currencyRate: rawMapping.currencyRate,
        });
        if (body && await saveCatalogRule(body)) return catalogRef;
      }

      const prefixes = [providerStorageAlias];
      if (providerDisplayAlias && providerDisplayAlias !== providerStorageAlias) prefixes.push(providerDisplayAlias);
      let detail = null;
      for (const prefix of prefixes) {
        const res = await fetch(`/api/models/detail?id=${encodeURIComponent(`${prefix}/${modelId}`)}`);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.capabilities) {
          detail = data;
          break;
        }
      }
      if (!detail) return null;
      const body = buildCatalogRuleBody({ provider, pattern: modelId, detail });
      if (!body) return null;
      return (await saveCatalogRule(body)) ? catalogRef : null;
    } catch (error) {
      console.log("Error saving model capabilities to catalog:", error);
      return null;
    }
  };

  const handleConfirmImport = async ({ ids, fetchCapabilities, mapping, currencyRate }) => {
    setShowImportDialog(false);
    if (!ids.length) return;
    setImportingCompatModels(true);
    try {
      let importedCount = 0;
      let catalogCount = 0;
      for (const modelId of ids) {
        // Save the catalog rule first so the model can be added once, already
        // pinned, instead of adding then re-adding to attach catalogRef.
        const catalogRef = fetchCapabilities
          ? await saveModelCatalogRule(modelId, { raw: importEntriesById[modelId], mapping, currencyRate })
          : null;
        // Qoder's live catalog supplies human display names; the dialog flow
        // otherwise imports only the bare id.
        const displayName = (providerId === "qoder" || providerId === "qoder-cn")
          ? importEntriesById[modelId]?.name
          : undefined;
        const added = await handleAddCustomModel(modelId, "llm", providerStorageAlias, catalogRef, {
          quiet: true,
          skipRefresh: true,
          ...(displayName ? { name: displayName } : {}),
        });
        if (!added) continue;
        importedCount += 1;
        if (catalogRef) catalogCount += 1;
      }
      await refreshModelLists();
      if (importedCount === 0) {
        alert("No new models were added.");
      } else if (fetchCapabilities) {
        alert(`Imported ${importedCount} model${importedCount === 1 ? "" : "s"}, saved ${catalogCount} to the model catalog.`);
      }
    } catch (error) {
      console.log("Error importing models:", error);
    } finally {
      setImportingCompatModels(false);
    }
  };

  const handleRunOneByOneTest = async () => {
    if (oneByOneRunning || connections.length === 0) return;

    const queuedState = Object.fromEntries(
      connections.map((connection) => [connection.id, { state: "queued", error: null }]),
    );

    stopOneByOneRef.current = false;
    setOneByOneRunning(true);
    setOneByOneStopping(false);
    setOneByOneCurrentConnectionId(null);
    setOneByOneResults(queuedState);
    setOneByOneSummary({ total: connections.length, completed: 0, passed: 0, failed: 0, stopped: false });

    let passed = 0;
    let failed = 0;

    try {
      for (let index = 0; index < connections.length; index += 1) {
        if (stopOneByOneRef.current) {
          setOneByOneSummary({
            total: connections.length,
            completed: index,
            passed,
            failed,
            stopped: true,
          });
          break;
        }

        const connection = connections[index];
        setOneByOneCurrentConnectionId(connection.id);
        setOneByOneResults((prev) => ({
          ...prev,
          [connection.id]: { state: "testing", error: null },
        }));

        try {
          const res = await fetch(`/api/providers/${connection.id}/test`, { method: "POST" });
          const data = await res.json();
          const valid = !!data.valid;

          if (valid) {
            passed += 1;
          } else {
            failed += 1;
          }

          setOneByOneResults((prev) => ({
            ...prev,
            [connection.id]: {
              state: valid ? "success" : "failed",
              error: valid ? null : (data.error || null),
            },
          }));
        } catch (error) {
          failed += 1;
          setOneByOneResults((prev) => ({
            ...prev,
            [connection.id]: {
              state: "failed",
              error: error.message || "Test failed",
            },
          }));
        }

        setOneByOneSummary({
          total: connections.length,
          completed: index + 1,
          passed,
          failed,
          stopped: false,
        });

        if (index < connections.length - 1) {
          await sleep(ONE_BY_ONE_DELAY_MS);
        }
      }
    } finally {
      setOneByOneCurrentConnectionId(null);
      setOneByOneRunning(false);
      setOneByOneStopping(false);
      stopOneByOneRef.current = false;
    }
  };

  const handleStopOneByOneTest = () => {
    if (!oneByOneRunning) return;
    stopOneByOneRef.current = true;
    setOneByOneStopping(true);
  };

  const handleDelete = async (id) => {
    setConfirmState({
      title: "Delete Connection",
      message: "Delete this connection?",
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/providers/${id}`, { method: "DELETE" });
          if (res.ok) {
            setConnections(prev => prev.filter(c => c.id !== id));
          }
        } catch (error) {
          console.log("Error deleting connection:", error);
        }
      }
    });
  };

  const handleBulkDelete = () => {
    const count = selectedConnectionIds.length;
    if (count === 0) return;
    setConfirmState({
      title: `Delete ${count} Connection${count > 1 ? "s" : ""}`,
      message: `Delete ${count} connection${count > 1 ? "s" : ""}? This cannot be undone.`,
      onConfirm: async () => {
        setConfirmState(null);
        let failed = 0;
        const idsToDelete = [...selectedConnectionIds];
        for (const id of idsToDelete) {
          try {
            const res = await fetch(`/api/providers/${id}`, { method: "DELETE" });
            if (!res.ok) failed += 1;
          } catch (error) {
            console.log("Error deleting connection:", error);
            failed += 1;
          }
        }
        setConnections(prev => prev.filter(c => !idsToDelete.includes(c.id)));
        setSelectedConnectionIds([]);
        if (failed > 0) alert(`Deleted ${idsToDelete.length - failed} connection(s), ${failed} failed.`);
      }
    });
  };

  const handleOAuthSuccess = () => {
    fetchConnections();
    setShowOAuthModal(false);
    setReconnectConnectionId(null);
  };

  const closeOAuthModal = () => {
    setShowOAuthModal(false);
    setReconnectConnectionId(null);
  };

  const handleReconnect = (connection) => {
    setShowEditModal(false);
    setReconnectConnectionId(connection.id);
    setShowOAuthModal(true);
  };

  const handleIFlowCookieSuccess = () => {
    fetchConnections();
    setShowIFlowCookieModal(false);
  };

  const handleSaveApiKey = async (formData) => {
    setAddConnectionError("");
    try {
      const res = await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: providerId, ...formData }),
      });

      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (res.ok) {
        await fetchConnections();
        setShowAddApiKeyModal(false);
        return;
      }

      setAddConnectionError(data?.error || "Failed to save connection");
    } catch (error) {
      console.log("Error saving connection:", error);
      setAddConnectionError("Failed to save connection");
    }
  };

  const handleUpdateConnection = async (formData) => {
    try {
      const res = await fetch(`/api/providers/${selectedConnection.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });
      if (res.ok) {
        await fetchConnections();
        setShowEditModal(false);
      }
    } catch (error) {
      console.log("Error updating connection:", error);
    }
  };

  const handleUpdateConnectionStatus = async (id, isActive) => {
    try {
      const res = await fetch(`/api/providers/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      if (res.ok) {
        setConnections(prev => prev.map(c => c.id === id ? { ...c, isActive } : c));
      }
    } catch (error) {
      console.log("Error updating connection status:", error);
    }
  };

  const handleLockConnection = (conn) => {
    setSelectedConnection(conn);
    setShowLockModal(true);
  };

  const handleLockConfirm = async (durationMs) => {
    if (!selectedConnection) return;
    try {
      const res = await fetch(`/api/providers/${selectedConnection.id}/lock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "lock", durationMs }),
      });
      if (res.ok) {
        setShowLockModal(false);
        await fetchConnections();
      }
    } catch (error) {
      console.log("Error locking connection:", error);
    }
  };

  const handleUnlockConnection = (conn) => {
    setConfirmState({
      title: "Unlock Connection",
      message: `Unlock this connection? Every model lock on it will be cleared and it can serve requests again.`,
      confirmText: "Unlock",
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/providers/${conn.id}/lock`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "unlock" }),
          });
          if (res.ok) await fetchConnections();
        } catch (error) {
          console.log("Error unlocking connection:", error);
        }
      },
    });
  };

  const moveQueueRef = useRef(Promise.resolve());
  // Blocks new moves while a failure-path refetch restores a trustworthy base.
  const connectionsResyncingRef = useRef(false);

  // Mirror of connections for the move queue: queued moves run between
  // renders, so each move must read the latest optimistic order rather than
  // the snapshot captured when its click was queued.
  const connectionsRef = useRef(connections);
  useEffect(() => {
    connectionsRef.current = connections;
  }, [connections]);

  // Persist a single move: optimistic re-order, then sequential PUTs that
  // write every row's final 1-based position.
  //
  // Sequential ascending writes are load-bearing: the server renumbers the
  // provider's rows 1..N after every PUT (connectionsRepo.reorderInTx) and
  // breaks priority ties by most-recently-updated. Ascending order keeps each
  // write's target position valid in every intermediate state, so the final
  // order always matches the request for single moves with distinct stored
  // priorities. Writing every row (not just moved ones) additionally covers
  // stored duplicate priorities, where the server tiebreak would otherwise
  // drift skipped rows. Parallel writes have neither guarantee.
  const persistConnectionMove = async (fromIndex, toIndex) => {
    const current = connectionsRef.current;
    if (fromIndex < 0 || toIndex < 0 || toIndex >= current.length) return;
    const movedRow = current[fromIndex];
    const targetRow = current[toIndex];

    // Optimistic update — the UI must reflect the requested final order.
    const next = [...current];
    next.splice(fromIndex, 1);
    next.splice(toIndex, 0, movedRow);
    connectionsRef.current = next;
    setConnections(next);

    // Guard against a delete/refresh landing between queueing and running:
    // both endpoint rows must still be the ones the click was made on.
    if (next[toIndex] !== movedRow || current[toIndex] !== targetRow) {
      await fetchConnections();
      return;
    }

    try {
      // Shared write path (sequential ascending PUTs, one per row's final
      // 1-based position, each response checked).
      const finalized = await persistPriorityOrder(next);
      // Persist the new priorities into local state as well — the next move
      // diffs against them.
      connectionsRef.current = finalized;
      setConnections(finalized);
    } catch (error) {
      console.log("Error swapping priority:", error);
      // Roll back: block queued moves until the server refetch lands, so a
      // queued click never reorders a phantom base, then re-sync.
      connectionsResyncingRef.current = true;
      try {
        await fetchConnections();
      } finally {
        connectionsResyncingRef.current = false;
      }
    }
  };

  const moveConnection = (fromIndex, toIndex) => {
    if (fromIndex === toIndex) return;
    if (connectionsResyncingRef.current) return;
    // Serialize moves — rapid clicks must not interleave PUT sequences,
    // each queued move builds on the optimistic state of the previous one.
    moveQueueRef.current = moveQueueRef.current
      .then(() => persistConnectionMove(fromIndex, toIndex))
      .catch((error) => console.log("Error swapping priority:", error));
  };

  const handleSwapPriority = moveConnection;

  const selectedConnections = connections.filter((conn) => selectedConnectionIds.includes(conn.id));
  const allSelected = connections.length > 0 && selectedConnectionIds.length === connections.length;

  const toggleSelectConnection = (connectionId) => {
    setSelectedConnectionIds((prev) => (
      prev.includes(connectionId)
        ? prev.filter((id) => id !== connectionId)
        : [...prev, connectionId]
    ));
  };

  const toggleSelectAllConnections = () => {
    if (allSelected) {
      setSelectedConnectionIds([]);
      return;
    }
    setSelectedConnectionIds(connections.map((conn) => conn.id));
  };

  const clearSelection = () => {
    setSelectedConnectionIds([]);
    setBulkProxyPoolId("__none__");
  };

  useEffect(() => {
    setSelectedConnectionIds((prev) => prev.filter((id) => connections.some((conn) => conn.id === id)));
  }, [connections]);

  const selectedProxySummary = (() => {
    if (selectedConnections.length === 0) return "";
    const poolIds = new Set(selectedConnections.map((conn) => conn.providerSpecificData?.proxyPoolId || "__none__"));
    if (poolIds.size === 1) {
      const onlyId = [...poolIds][0];
      if (onlyId === "__none__") return "All selected currently unbound";
      const pool = proxyPools.find((p) => p.id === onlyId);
      return `All selected currently bound to ${pool?.name || onlyId}`;
    }
    return "Selected connections have mixed proxy bindings";
  })();

  const openBulkProxyModal = () => {
    if (selectedConnections.length === 0) return;
    const uniquePoolIds = [...new Set(selectedConnections.map((conn) => conn.providerSpecificData?.proxyPoolId || "__none__"))];
    setBulkProxyPoolId(uniquePoolIds.length === 1 ? uniquePoolIds[0] : "__none__");
    setShowBulkProxyModal(true);
  };

  const closeBulkProxyModal = () => {
    if (bulkUpdatingProxy) return;
    setShowBulkProxyModal(false);
  };

  const applyProxyAssignments = async (assignments) => {
    setBulkUpdatingProxy(true);
    try {
      let failed = 0;
      for (const { connectionId, proxyPoolId } of assignments) {
        try {
          const res = await fetch(`/api/providers/${connectionId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ proxyPoolId }),
          });
          if (!res.ok) failed += 1;
        } catch (e) {
          console.log("Error applying proxy for", connectionId, e);
          failed += 1;
        }
      }
      if (failed > 0) alert(`Updated with ${failed} failed request(s).`);
      await fetchConnections();
      setShowBulkProxyModal(false);
    } finally {
      setBulkUpdatingProxy(false);
    }
  };

  const handleApplySinglePool = (proxyPoolId) => {
    const targets = connections.map((c) => ({ connectionId: c.id, proxyPoolId }));
    return applyProxyAssignments(targets);
  };

  const handleApplyOneToOne = () => {
    const activePools = proxyPools.filter((p) => p.isActive === true);
    if (activePools.length === 0) {
      alert("No active proxy pools available.");
      return;
    }
    const targets = connections.map((c, i) => ({
      connectionId: c.id,
      proxyPoolId: activePools[i % activePools.length].id,
    }));
    return applyProxyAssignments(targets);
  };


  const isSelected = (connectionId) => selectedConnectionIds.includes(connectionId);

  const connectionsList = (
    <div className="flex min-w-0 flex-col divide-y divide-black/[0.03] dark:divide-white/[0.03] max-h-[500px] overflow-y-auto pr-1">
      {connections
        .map((conn, index) => (
          <div key={conn.id} className="flex min-w-0 items-stretch">
            <div className="flex shrink-0 items-start pl-1 pt-3 sm:items-center sm:pl-2 sm:pt-0">
              <input
                type="checkbox"
                checked={isSelected(conn.id)}
                onChange={() => toggleSelectConnection(conn.id)}
                className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
              />
            </div>
            <div className="flex-1 min-w-0">
              <ConnectionRow
                connection={conn}
                proxyPools={proxyPools}
                isOAuth={isOAuth}
                isFirst={index === 0}
                isLast={index === connections.length - 1}
                onMoveUp={() => handleSwapPriority(index, index - 1)}
                onMoveDown={() => handleSwapPriority(index, index + 1)}
                onToggleActive={(isActive) => handleUpdateConnectionStatus(conn.id, isActive)}
                onLock={() => handleLockConnection(conn)}
                onUnlock={() => handleUnlockConnection(conn)}
                autoPing={AUTO_PING_SETTINGS_KEYS[providerId] && conn.authType === "oauth" ? {
                  isActive: autoPing.connections[conn.id] === true || autoPing.schedules?.[conn.id]?.enabled === true,
                  reactiveOn: autoPing.connections[conn.id] === true,
                  provider: providerId,
                  scheduleOn: autoPing.schedules?.[conn.id]?.enabled === true,
                  scheduleSummary: getScheduleSlotLabels(autoPing.schedules?.[conn.id]).join(" / "),
                  onConfigure: () => setScheduleConnection(conn),
                } : null}
                onUpdateProxy={async (proxyPoolId) => {
                  try {
                    const res = await fetch(`/api/providers/${conn.id}`, {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ proxyPoolId: proxyPoolId || null }),
                    });
                    if (res.ok) {
                      setConnections(prev => prev.map(c =>
                        c.id === conn.id
                          ? { ...c, providerSpecificData: { ...c.providerSpecificData, proxyPoolId: proxyPoolId || null } }
                          : c
                      ));
                    }
                  } catch (error) {
                    console.log("Error updating proxy:", error);
                  }
                }}
                onEdit={() => {
                  setSelectedConnection(conn);
                  setShowEditModal(true);
                }}
                onDelete={() => handleDelete(conn.id)}
                oneByOneStatus={oneByOneResults[conn.id] || null}
              />
            </div>
          </div>
        ))}
    </div>
  );

  const activePools = proxyPools.filter((p) => p.isActive === true);

  const bulkActionModal = (
    <Modal
      isOpen={showBulkProxyModal}
      onClose={closeBulkProxyModal}
      title={`Apply Proxy (${connections.length} connections)`}
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col">
          <button
            onClick={handleApplyOneToOne}
            disabled={bulkUpdatingProxy || activePools.length === 0}
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-text-muted text-[18px]">sync_alt</span>
            <span className="text-sm text-text-main">One-to-one (rotate)</span>
          </button>
          <button
            onClick={() => handleApplySinglePool(null)}
            disabled={bulkUpdatingProxy}
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-text-muted text-[18px]">link_off</span>
            <span className="text-sm text-text-main">None (unbind all)</span>
          </button>
          {proxyPools.map((pool) => (
            <button
              key={pool.id}
              onClick={() => handleApplySinglePool(pool.id)}
              disabled={bulkUpdatingProxy || pool.isActive !== true}
              className="flex items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-text-muted text-[18px]">lan</span>
              <span className="truncate text-sm text-text-main">{pool.name}</span>
              {pool.isActive !== true && (
                <span className="text-[10px] text-text-muted">(inactive)</span>
              )}
            </button>
          ))}
        </div>

        {bulkUpdatingProxy && <p className="text-xs text-text-muted">Applying...</p>}

        <Button onClick={closeBulkProxyModal} variant="ghost" fullWidth disabled={bulkUpdatingProxy}>
          Cancel
        </Button>
      </div>
    </Modal>
  );

  const handleTestModel = async (modelId, kind = "llm") => {
    if (testingModelIds.has(modelId)) return;
    setTestingModelIds((prev) => new Set(prev).add(modelId));
    try {
      const res = await fetch("/api/models/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${providerStorageAlias}/${modelId}`, kind }),
      });
      const data = await res.json();
      setModelTestResults((prev) => ({ ...prev, [modelId]: data.ok ? "ok" : "error" }));
      setModelsTestError(data.ok ? "" : (data.error || "Model not reachable"));
    } catch {
      setModelTestResults((prev) => ({ ...prev, [modelId]: "error" }));
      setModelsTestError("Network error");
    } finally {
      setTestingModelIds((prev) => { const n = new Set(prev); n.delete(modelId); return n; });
    }
  };

  const renderModelsSection = () => {
    if (isCompatible) {
      return (
        <CompatibleModelsSection
          providerStorageAlias={providerStorageAlias}
          providerDisplayAlias={providerDisplayAlias}
          modelAliases={modelAliases}
          customModels={customModels}
          copied={copied}
          onCopy={copy}
          onDeleteAlias={(alias) => handleDeleteAliasRow(alias)}
          onEditModel={(entry) => openCompatModelModal(entry)}
          // Each row carries its own service kind — the KV key includes it, so a
          // non-LLM custom model must be deleted/locked under its own type.
          onDeleteCustomModel={(modelId, type) => handleDeleteCustomModelRow(modelId, type)}
          onToggleLock={(modelId, locked, type) => handleToggleModelLock(modelId, locked, type)}
          getModelCaps={getCaps}
          connections={connections}
          isAnthropic={isAnthropicCompatible}
        />
      );
    }
    // Combine hardcoded models with Kilo free models (deduplicated)
    // Built-in registry models of every kind (LLM, image, stt, …) plus the
    // Kilo free models; grouped per kind below so a provider's media models are
    // visible here too, not only on the media-providers pages.
    const allModels = [
      ...models,
      ...kiloFreeModels.filter((fm) => !models.some((m) => m.id === fm.id)),
    ];
    const disabledSet = new Set(disabledModelIds);
    const customModelRows = getProviderCustomModelRows({
      customModels,
      modelAliases,
      providerAlias: providerStorageAlias,
      builtInModels: models,
      type: null,
    });
    // Built-ins already covered by a custom row are skipped there, so the two
    // lists never double-render the same id.
    const customIds = new Set(customModelRows.map((row) => row.id));
    const groups = groupProviderModelsByKind({
      customRows: customModelRows,
      builtInModels: allModels.filter((m) => !customIds.has(m.id)),
    });
    const showHeaders = groups.length > 1;
    // Disabled built-ins are restorable from the footer strip below.
    const disabledDisplayModels = allModels.filter((m) => disabledSet.has(m.id));

    const renderCustomRow = (model) => (
      <ModelRow
        key={`${model.source}-${model.fullModel}`}
        model={{ id: model.id, name: model.name }}
        fullModel={`${providerDisplayAlias}/${model.id}`}
        alias={model.alias}
        copied={copied}
        onCopy={copy}
        onSetAlias={() => {}}
        onDeleteAlias={() => {
          if (model.source === "custom") {
            handleDeleteCustomModelRow(model.id, model.type);
          } else {
            handleDeleteAliasRow(model.alias);
          }
        }}
        onEdit={model.source === "custom" ? () => {
          setEditingCustomModel(model);
          setShowAddCustomModel(true);
        } : undefined}
        // Lock guards the bulk Clear ("keep on bulk clear") — same control the
        // compatible-provider list shows.
        onToggleLock={model.source === "custom" ? () => handleToggleModelLock(model.id, !model.locked, model.type) : undefined}
        locked={model.locked}
        removeTitle={model.source === "custom" ? undefined : "Remove alias"}
        testStatus={modelTestResults[model.id]}
        onTest={connections.length > 0 || isFreeNoAuth ? () => handleTestModel(model.id, model.type) : undefined}
        isTesting={testingModelIds.has(model.id)}
        isCustom
        isFree={false}
        caps={getCaps(`${providerId}/${model.id}`)}
        thinkingSuffix={resolveThinkingSuffix(model.id)}
      />
    );

    const renderBuiltInRow = (model, kind) => {
      const fullModel = `${providerStorageAlias}/${model.id}`;
      const oldFormatModel = `${providerId}/${model.id}`;
      const existingAlias = Object.entries(modelAliases).find(
        ([, m]) => m === fullModel || m === oldFormatModel
      )?.[0];
      const disabled = disabledSet.has(model.id);
      if (disabled) return null;
      return (
        <ModelRow
          key={model.id}
          model={model}
          fullModel={`${providerDisplayAlias}/${model.id}`}
          alias={existingAlias}
          copied={copied}
          onCopy={copy}
          onSetAlias={(alias) => handleSetAlias(model.id, alias, providerStorageAlias)}
          onDeleteAlias={() => handleRowDelete({
            forms: modelIdForms(model.id),
            label: `${providerDisplayAlias}/${model.id}`,
            verb: "Remove",
            action: () => handleDeleteAlias(existingAlias),
          })}
          testStatus={modelTestResults[model.id]}
          onTest={connections.length > 0 || isFreeNoAuth ? () => handleTestModel(model.id, kind) : undefined}
          isTesting={testingModelIds.has(model.id)}
          isFree={model.isFree}
          onDisable={() => handleDisableModel(model.id)}
          caps={getCaps(`${providerId}/${model.id}`)}
          thinkingSuffix={resolveThinkingSuffix(model.id)}
        />
      );
    };

    return (
      <div className="flex flex-col gap-4">
        {groups.map((group) => (
          <div key={group.id} className="flex flex-col gap-2">
            {showHeaders && (
              <p className="text-xs font-medium text-text-muted">
                {group.label} ({group.count})
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              {group.customRows.map(renderCustomRow)}
              {group.builtInModels.map((model) => renderBuiltInRow(model, group.id))}
            </div>
          </div>
        ))}

        {/* Suggested models from provider API — show only models not yet added */}
        {suggestedModels.length > 0 && (() => {
          const addedFullModels = new Set([
            ...Object.values(modelAliases),
            ...customModelRows.map((model) => model.fullModel),
          ]);
          const hardcodedIds = new Set(models.map((m) => m.id));
          const notAdded = suggestedModels.filter(
            (m) => !addedFullModels.has(`${providerStorageAlias}/${m.id}`) && !hardcodedIds.has(m.id)
          );
          if (notAdded.length === 0) return null;
          return (
            <div className="w-full mt-2">
              <p className="text-xs text-text-muted mb-2">Suggested free models (≥200k context):</p>
              <div className="flex flex-wrap gap-2">
                {notAdded.map((m) => (
                  <button
                    key={m.id}
                    onClick={async () => {
                      await handleAddCustomModel(m.id, "llm", providerStorageAlias);
                    }}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-black/10 dark:border-white/10 text-xs text-text-muted hover:text-primary hover:border-primary/40 hover:bg-primary/5 transition-colors"
                    title={`${m.name} · ${(m.contextLength / 1000).toFixed(0)}k ctx`}
                  >
                    <span className="material-symbols-outlined text-[13px]">add</span>
                    {m.id.split("/").pop()}
                  </button>
                ))}
              </div>
            </div>
          );
        })()}

        {/* Disabled models — restorable */}
        {disabledDisplayModels.length > 0 && (
          <div className="w-full mt-2">
            <p className="text-xs text-text-muted mb-2">Disabled models ({disabledDisplayModels.length}):</p>
            <div className="flex flex-wrap gap-2">
              {disabledDisplayModels.map((m) => (
                <button
                  key={m.id}
                  onClick={() => handleEnableModel(m.id)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-dashed border-black/10 dark:border-white/10 text-xs text-text-muted hover:text-primary hover:border-primary/40 hover:bg-primary/5 transition-colors"
                  title="Restore model"
                >
                  <span className="material-symbols-outlined text-[13px]">add</span>
                  {m.id}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex flex-col gap-8">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
}

  if (!providerInfo) {
    return (
      <div className="text-center py-20">
        <p className="text-text-muted">Provider not found</p>
        <Link href="/dashboard/providers" className="text-primary mt-4 inline-block">
          Back to Providers
        </Link>
      </div>
    );
  }

  // Determine icon path: OpenAI Compatible providers use specialized icons
  const getHeaderIconPath = () => getProviderIconSrcForNode(providerInfo.id, providerInfo.iconVersion, providerInfo.apiType);

  return (
    <div className="flex min-w-0 flex-col gap-6 px-1 sm:gap-8 sm:px-0">
      {/* Header */}
      <div className="min-w-0">
        <Link
          href="/dashboard/providers"
          className="inline-flex items-center gap-1 text-sm text-text-muted hover:text-primary transition-colors mb-4"
        >
          <span className="material-symbols-outlined text-lg">arrow_back</span>
          Back to Providers
        </Link>
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          <div
            className="flex size-12 shrink-0 items-center justify-center rounded-lg"
            style={{ backgroundColor: `${providerInfo.color}15` }}
          >
            <ProviderIcon
              src={getHeaderIconPath()}
              alt={providerInfo.name}
              size={48}
              className="max-h-12 max-w-12 rounded-lg object-contain"
              fallbackText={providerInfo.textIcon || providerInfo.id.slice(0, 2).toUpperCase()}
              fallbackColor={providerInfo.color}
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="truncate text-2xl font-semibold tracking-tight sm:text-3xl">{providerInfo.name}</h1>
              {(providerInfo.notice?.apiKeyUrl || providerInfo.notice?.signupUrl || providerInfo.website) && (
                <a
                  href={providerInfo.notice?.apiKeyUrl || providerInfo.notice?.signupUrl || providerInfo.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-primary hover:underline inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-sm">open_in_new</span>
                  {providerInfo.notice?.apiKeyUrl ? "Get API Key" : "Sign up / Learn more"}
                </a>
              )}
            </div>
            <p className="text-text-muted">
              {connections.length} connection{connections.length === 1 ? "" : "s"}
            </p>
          </div>
        </div>
      </div>

      {providerInfo.deprecated && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-yellow-500/10 border border-yellow-500/30">
          <span className="material-symbols-outlined text-[16px] text-yellow-500 mt-0.5 shrink-0">warning</span>
          <p className="text-xs text-red-600 dark:text-yellow-400 leading-relaxed">{providerInfo.deprecationNotice}</p>
        </div>
      )}

      {providerInfo.notice?.text && !providerInfo.deprecated && (
        <div className="flex flex-col gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 sm:flex-row sm:items-center">
          <span className="material-symbols-outlined text-[16px] text-blue-500 shrink-0">info</span>
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-blue-600 dark:text-blue-400">{providerInfo.notice.text}</p>
          {providerInfo.notice.apiKeyUrl && (
            <a
              href={providerInfo.notice.apiKeyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex justify-center rounded bg-blue-600 px-2 py-1 text-xs font-medium text-white transition-colors hover:bg-blue-700 sm:py-0.5"
            >
              Get API Key →
            </a>
          )}
        </div>
      )}

      {isCompatible && providerNode && (
        <Card>
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold">{isAnthropicCompatible ? "Anthropic Compatible Details" : "OpenAI Compatible Details"}</h2>
              <p className="break-all text-sm text-text-muted">
                {isAnthropicCompatible ? "Messages API" : (providerNode.apiType === "responses" ? "Responses API" : "Chat Completions")} · {(providerNode.baseUrl || "").replace(/\/$/, "")}/
                {isAnthropicCompatible ? "messages" : (providerNode.apiType === "responses" ? "responses" : "chat/completions")}
              </p>
              {providerNode.kindBaseUrls && Object.keys(providerNode.kindBaseUrls).length > 0 && (
                <div className="mt-2 flex flex-col gap-0.5">
                  {KIND_ENDPOINT_FIELDS
                    .filter((field) => (providerNode.kindBaseUrls[field.id] || "").trim())
                    .map((field) => (
                      <p key={field.id} className="break-all text-xs text-text-muted">
                        {field.label}: {(providerNode.kindBaseUrls[field.id] || "").replace(/\/$/, "")}{field.path}
                      </p>
                    ))}
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:flex sm:items-center">
              <Button
                size="sm"
                icon="add"
                onClick={() => {
                  setAddConnectionError("");
                  setShowAddApiKeyModal(true);
                }}
                className="w-full sm:w-auto"
              >
                Add API Key
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon="edit"
                onClick={() => setShowEditNodeModal(true)}
                className="w-full sm:w-auto"
              >
                Edit
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon="delete"
                onClick={async () => {
                  setConfirmState({
                    title: "Delete Compatible Node",
                    message: `Delete this ${isAnthropicCompatible ? "Anthropic" : "OpenAI"} Compatible node?`,
                    onConfirm: async () => {
                      setConfirmState(null);
                      try {
                        const res = await fetch(`/api/provider-nodes/${providerId}`, { method: "DELETE" });
                        if (res.ok) {
                          router.push("/dashboard/providers");
                        }
                      } catch (error) {
                        console.log("Error deleting provider node:", error);
                      }
                    }
                  });
                }}
                className="w-full sm:w-auto"
              >
                Delete
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Connections */}
      {isFreeNoAuth ? (
        <NoAuthProxyCard providerId={providerId} />
      ) : (
        <Card>
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-lg font-semibold">Connections</h2>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-2">
              {connections.length > 0 && proxyPools.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon="lan"
                  onClick={() => setShowBulkProxyModal(true)}
                >
                  Apply Proxy
                </Button>
              )}
              {connections.length > 0 && (
                <>
                  {selectedConnectionIds.length > 0 && (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon="delete"
                      onClick={handleBulkDelete}
                      style={{ color: "var(--color-danger)" }}
                    >
                      Delete Selected ({selectedConnectionIds.length})
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="sync"
                    onClick={handleRunOneByOneTest}
                    disabled={oneByOneRunning}
                  >
                    {oneByOneRunning ? "Testing One-by-One..." : "Test One-by-One"}
                  </Button>
                  {oneByOneRunning && (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="stop"
                      onClick={handleStopOneByOneTest}
                      disabled={oneByOneStopping}
                    >
                      {oneByOneStopping ? "Stopping..." : "Stop"}
                    </Button>
                  )}
                </>
              )}
              {/* Round Robin toggle */}
              <div className="flex h-9 flex-wrap items-center gap-2">
                <span className="text-[11px] text-text-muted font-medium">Round Robin</span>
                <Toggle
                  checked={providerStrategy === "round-robin"}
                  onChange={handleRoundRobinToggle}
                />
                {providerStrategy === "round-robin" && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-text-muted">Sticky:</span>
                    <input
                      type="number"
                      min={1}
                      value={providerStickyLimit}
                      onChange={(e) => handleStickyLimitChange(e.target.value)}
                      placeholder="1"
                      className="h-8 w-14 rounded-full px-3 text-xs text-text-main lg-inset focus:outline-none focus:border-brand-500/40"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          {connections.length === 0 ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <div className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-primary/10 text-primary shrink-0">
                  <span className="material-symbols-outlined text-[18px]">{isOAuth ? "lock" : "key"}</span>
                </div>
                <div className="min-w-0">
                  <p className="text-sm text-text-muted">No connections yet</p>
                  {hasDualAuthModes && (
                    <p className="text-xs text-text-muted">
                      Choose {oauthConnectionLabel} or {apiKeyConnectionLabel}.
                    </p>
                  )}
                </div>
              </div>
              <div className="flex gap-2">
                {hasDualAuthModes ? (
                  <>
                    <Button size="sm" icon="lock" variant="secondary" onClick={triggerOAuthConnection}>
                      {oauthConnectionLabel}
                    </Button>
                    <Button size="sm" icon="key" onClick={triggerApiKeyConnection}>
                      {apiKeyConnectionLabel}
                    </Button>
                  </>
                ) : (
                  <>
                    {!isCompatible && WEB_LOGIN_PROVIDERS.has(providerId) && (
                      <WebLoginButton providerId={providerId} onConnected={fetchConnections} />
                    )}
                    {!isCompatible && MCODE_LEASE_PROVIDERS.has(providerId) && (
                      <MinimaxLeaseButton providerId={providerId} onConnected={fetchConnections} />
                    )}
                    {!isCompatible && providerId === "iflow" && (
                      <Button size="sm" icon="cookie" variant="secondary" onClick={() => setShowIFlowCookieModal(true)}>
                        Cookie
                      </Button>
                    )}
                    {providerId === "codex" && (
                      <Button size="sm" icon="playlist_add" variant="secondary" onClick={() => setShowBulkImportCodex(true)}>
                        {translate("Bulk Add")}
                      </Button>
                    )}
                    {providerId === "grok-cli" && (
                      <Button size="sm" icon="playlist_add" variant="secondary" onClick={() => setShowBulkImportGrokCli(true)}>
                        {translate("Bulk Add")}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      icon="add"
                      onClick={triggerAddConnection}
                    >
                      {isCompatible ? "Add API Key" : (providerId === "iflow" ? "OAuth" : "Add Connection")}
                    </Button>
                  </>
                )}
              </div>
            </div>
          ) : (
            <>
              {oneByOneSummary && (
                <div className="mb-4 rounded-lg border border-black/10 bg-black/[0.02] px-3 py-2 text-xs text-text-muted dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="flex flex-wrap items-center gap-3">
                    <span>Total: {oneByOneSummary.total}</span>
                    <span>Completed: {oneByOneSummary.completed}</span>
                    <span>Passed: {oneByOneSummary.passed}</span>
                    <span>Failed: {oneByOneSummary.failed}</span>
                    {oneByOneSummary.stopped && (
                      <span className="text-amber-600 dark:text-amber-400">Stopped</span>
                    )}
                    {oneByOneRunning && oneByOneCurrentConnectionId && (
                      <span>Running: {connections.find((conn) => conn.id === oneByOneCurrentConnectionId)?.name || oneByOneCurrentConnectionId}</span>
                    )}
                  </div>
                </div>
              )}
              {connections.length > 0 && (
                <div className="mb-3 flex items-center gap-2 border-b border-black/[0.03] pb-2 dark:border-white/[0.03]">
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-text-muted hover:text-primary">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleSelectAllConnections}
                      className="h-3.5 w-3.5 rounded border-gray-300 text-primary focus:ring-primary"
                    />
                    Select All
                  </label>
                </div>
              )}
              {connectionsList}
              {!isCompatible && (
                <div className="mt-4 grid grid-cols-1 gap-2 sm:flex">
                  {WEB_LOGIN_PROVIDERS.has(providerId) && (
                    <WebLoginButton providerId={providerId} onConnected={fetchConnections} />
                  )}
                  {MCODE_LEASE_PROVIDERS.has(providerId) && (
                    <MinimaxLeaseButton providerId={providerId} onConnected={fetchConnections} />
                  )}
                  {providerId === "iflow" && (
                    <Button
                      size="sm"
                      icon="cookie"
                      variant="secondary"
                      onClick={() => setShowIFlowCookieModal(true)}
                      title="Add connection using browser cookie"
                      className="w-full sm:w-auto"
                    >
                      Cookie
                    </Button>
                  )}
                  {providerId === "codex" && (
                    <Button
                      size="sm"
                      icon="playlist_add"
                      variant="secondary"
                      onClick={() => setShowBulkImportCodex(true)}
                      title={translate("Bulk import codex accounts from JSON")}
                      className="w-full sm:w-auto"
                    >
                      {translate("Bulk Add")}
                    </Button>
                  )}
                  {providerId === "grok-cli" && (
                    <Button
                      size="sm"
                      icon="playlist_add"
                      variant="secondary"
                      onClick={() => setShowBulkImportGrokCli(true)}
                      title={translate("Bulk import Grok CLI accounts from JSON")}
                      className="w-full sm:w-auto"
                    >
                      {translate("Bulk Add")}
                    </Button>
                  )}
                  {hasDualAuthModes ? (
                    <>
                      <Button
                        size="sm"
                        icon="lock"
                        variant="secondary"
                        onClick={triggerOAuthConnection}
                        className="w-full sm:w-auto"
                      >
                        {oauthConnectionLabel}
                      </Button>
                      <Button
                        size="sm"
                        icon="key"
                        onClick={triggerApiKeyConnection}
                        className="w-full sm:w-auto"
                      >
                        {apiKeyConnectionLabel}
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      icon="add"
                      onClick={triggerAddConnection}
                      className="w-full sm:w-auto"
                    >
                      Add
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </Card>
      )}

      {/* Timeouts */}
      <Card>
        <div className="mb-3 flex flex-col gap-1">
          <h2 className="text-lg font-semibold">Timeouts</h2>
          <p className="text-sm text-text-muted">
            Per-provider timeouts in seconds. Empty uses the global default.
            Applies to combo members served by this provider. First-token and stall apply to streaming only;
            the image job timeout applies to async image jobs (custom nodes / SenseNova).
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {TIMEOUT_FIELDS.map((field) => (
            <Input
              key={field.stateKey}
              label={field.label}
              type="number"
              min={TIMEOUT_MIN_SEC}
              max={TIMEOUT_MAX_SEC}
              placeholder={`Default: ${field.defaultSec}s`}
              value={timeoutInputs[field.stateKey]}
              onChange={(e) => handleTimeoutChange(field, e.target.value)}
              hint={field.hint}
            />
          ))}
        </div>
      </Card>

      {/* Combo retries */}
      <Card>
        <div className="mb-3 flex flex-col gap-1">
          <h2 className="text-lg font-semibold">Combo Retries</h2>
          <p className="text-sm text-text-muted">
            When this provider fails inside a combo with a transient error (rate limit, overloaded, network),
            retry before moving to the next provider. Off by default. The account lock is capped to the
            max backoff so the retry can fire; genuine provider reset times beyond the cap still skip to
            the next member.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-text-muted">Enabled</span>
            <Toggle
              checked={retryCfg.enabled}
              onChange={handleRetryToggle}
            />
          </div>
          {retryCfg.enabled && (
            <>
              <Select
                label="Retry behaviour"
                value={retryCfg.mode}
                onChange={(e) => handleRetryModeChange(e.target.value)}
                options={RETRY_MODE_OPTIONS}
                className="flex-1 min-w-48"
                selectClassName="min-w-56"
                hint={retryCfg.mode === RETRY_MODE_PER_KEY
                  ? "Each key gets its own extra tries before the next key; once all keys are exhausted the combo moves on."
                  : "Every key is tried first, then the whole member is retried after the wait."
                }
              />
              <Input
                label="Extra tries"
                type="number"
                className="flex-1 min-w-48"
                min={RETRY_MIN_TRIES}
                max={RETRY_MAX_TRIES}
                placeholder={`Default: ${RETRY_DEFAULT_TRIES}`}
                value={retryCfg.tries}
                onChange={(e) => handleRetryTriesChange(e.target.value)}
                hint={retryCfg.mode === RETRY_MODE_PER_KEY
                  ? "Extra attempts per key after its first failure (1–10)."
                  : "Same-member attempts after the first failure (1–10)."
                }
              />
              <Input
                label="Max backoff"
                type="number"
                className="flex-1 min-w-48"
                min={RETRY_MIN_BACKOFF_SEC}
                max={RETRY_MAX_BACKOFF_SEC}
                placeholder={`Default: ${RETRY_DEFAULT_BACKOFF_SEC}s`}
                value={retryCfg.maxBackoffSeconds}
                onChange={(e) => handleRetryBackoffChange(e.target.value)}
                hint="Maximum local wait per retry in seconds (1–30)."
              />
              <Select
                label="Retry which errors"
                value={retryCfg.statusMode}
                onChange={(e) => handleRetryStatusModeChange(e.target.value)}
                options={RETRY_STATUS_MODE_OPTIONS}
                className="flex-1 min-w-48"
                selectClassName="min-w-56"
                hint={retryCfg.statusMode === RETRY_STATUS_ONLY
                  ? "Retry only the listed status codes; everything else skips to the next member."
                  : retryCfg.statusMode === RETRY_STATUS_EXCEPT
                    ? "Retry the usual transient errors except the listed status codes."
                    : "Retry any transient error (rate limit, overloaded, network)."
                }
              />
              {retryCfg.statusMode !== RETRY_STATUS_ALL && (
                <Input
                  label="Status codes"
                  type="text"
                  className="flex-1 min-w-48"
                  placeholder="502, 503, 504"
                  value={retryCfg.statusList}
                  onChange={(e) => handleRetryStatusListChange(e.target.value)}
                  hint="Comma-separated HTTP error codes (400–599)."
                />
              )}
            </>
          )}
        </div>
      </Card>

      {/* Request history images */}
      <Card>
        <div className="mb-3 flex flex-col gap-1">
          <h2 className="text-lg font-semibold">Request History</h2>
          <p className="text-sm text-text-muted">
            Control older images resent in conversation history. Claude clients resend the whole history on every turn,
            so old base64 images can push the request above an upstream body limit. Applies to this provider only.
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-4">
          <Select
            label="Image history"
            value={imageHistoryMode}
            onChange={(e) => handleImageHistoryModeChange(e.target.value)}
            options={IMAGE_HISTORY_OPTIONS}
            className="min-w-64"
            selectClassName="min-w-72"
            hint={imageHistoryMode === "all"
              ? "Keep every image in the conversation."
              : imageHistoryMode === "latest"
                ? "Keep only the newest image and replace older ones with a text placeholder."
                : "Drop images from oldest to newest until the serialized request fits the size below. The newest image is always kept."}
          />
          {imageHistoryMode === "max-size" && (
            <Input
              label="Max request size (MB)"
              type="number"
              min={1}
              step={1}
              placeholder={`Default: ${IMAGE_HISTORY_DEFAULT_MAX_BYTES / (1024 * 1024)}`}
              value={imageHistoryMaxMb}
              onChange={(e) => handleImageHistoryMaxMbChange(e.target.value)}
              onBlur={() => {
                if (parseImageHistoryMaxMb(imageHistoryMaxMb) === undefined) setImageHistoryMaxMb("");
              }}
              className="w-44"
              hint="Measured on the JSON body before translation. Set it slightly below the provider's hard limit."
            />
          )}
        </div>
      </Card>

      {/* Per-provider user overrides (custom headers / connect timeout) */}
      <CustomConfigCard providerId={providerId} alwaysVisible={isCompatible} />

      {/* Models */}
      <Card>
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <h2 className="flex h-9 items-center text-lg font-semibold">
              {"Available Models"}
            </h2>
            {providerThinkingLevels && (
              <div className="relative">
                <select
                  value={thinkingMode}
                  onChange={(e) => handleThinkingModeChange(e.target.value)}
                  title="Appends (level) suffix to copied model names"
                  className="h-9 cursor-pointer appearance-none rounded-[14px] lg-inset pl-3 pr-8 text-sm text-text-main focus:outline-none"
                >
                  {providerThinkingLevels.map((opt) => (
                    <option key={opt} value={opt}>{`Thinking: ${opt.charAt(0).toUpperCase() + opt.slice(1)}`}</option>
                  ))}
                </select>
                <span
                  aria-hidden="true"
                  className="material-symbols-outlined pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[18px] text-text-muted"
                >
                  expand_more
                </span>
              </div>
            )}
          </div>
          {isCompatible ? (
            <div className="flex gap-2">
              <Button
                size="sm"
                icon="add"
                onClick={() => openCompatModelModal()}
                className="w-full sm:w-auto"
              >
                Add Model
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon="download"
                onClick={handleImportCompatModels}
                disabled={!canImportCompatModels || importingCompatModels}
                className="w-full sm:w-auto"
              >
                {importingCompatModels ? "Importing..." : "Import from /models"}
              </Button>
              <Button
                size="sm"
                variant="danger"
                icon="delete_sweep"
                onClick={() => openClearModelsConfirm()}
                disabled={compatModelRows.length === 0 || clearingModels}
                className="w-full sm:w-auto"
              >
                {clearingModels ? "Clearing..." : "Clear"}
              </Button>
            </div>
          ) : (() => {
            const allIds = [
              ...models,
              ...kiloFreeModels.filter((fm) => !models.some((m) => m.id === fm.id)),
            ].filter((m) => { const k = getModelKind(m); return !k || k === "llm"; }).map((m) => m.id);
            const activeIds = allIds.filter((id) => !disabledModelIds.includes(id));
            return (
              <div className="flex flex-wrap items-center gap-2">
                {catalogId && (
                  <>
                    {lastModelSync && (
                      <span className="text-xs text-text-muted">
                        {translate("Last sync")} {new Date(lastModelSync).toLocaleString()}
                      </span>
                    )}
                    <Button size="sm" variant="secondary" icon="refresh" disabled={refreshingModels} onClick={() => loadCatalog(true)}>
                      {refreshingModels ? translate("Syncing...") : translate("Refresh")}
                    </Button>
                  </>
                )}
                <Button
                  size="sm"
                  icon="add"
                  onClick={() => openCompatModelModal()}
                  className="w-full sm:w-auto"
                >
                  Add Model
                </Button>
                {modelsListingSupported && (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="download"
                    onClick={handleImportBuiltinModels}
                    disabled={!canImportCompatModels || importingCompatModels}
                    className="w-full sm:w-auto"
                  >
                    {importingCompatModels ? "Importing..." : "Import from /models"}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="danger"
                  icon="delete_sweep"
                  onClick={handleClearBuiltinOverrides}
                  disabled={builtinCustomRows.length === 0 || clearingModels}
                  className="w-full sm:w-auto"
                >
                  {clearingModels ? "Clearing..." : "Clear Custom"}
                </Button>
                {disabledModelIds.length > 0 && (
                  <Button size="sm" variant="secondary" icon="restart_alt" onClick={handleEnableAll}>
                    Active All
                  </Button>
                )}
                {activeIds.length > 0 && (
                  <Button size="sm" variant="secondary" icon="block" onClick={() => handleDisableAll(activeIds)}>
                    Disable All
                  </Button>
                )}
              </div>
            );
          })()}
        </div>
        {!!modelsTestError && (
          <div className="mb-3">
            <p className="text-xs text-red-500 break-words">{modelsTestError}</p>
            {/RegionError|hosted in China|regionNotAllowed/i.test(modelsTestError) && (() => {
              const str = typeof modelsTestError === "string" ? modelsTestError : JSON.stringify(modelsTestError);
              const linkMatch = str.match(/https:\/\/opencode\.ai\/workspace\/[^\s"')]+/);
              const wrkMatch = str.match(/wrk_[0-9A-Za-z]+/);
              const targetUrl = linkMatch
                ? (linkMatch[0].endsWith("/go") ? linkMatch[0] : `${linkMatch[0]}/go`)
                : wrkMatch
                  ? `https://opencode.ai/workspace/${wrkMatch[0]}/go`
                  : "https://opencode.ai";

              return (
                <div className="mt-1.5">
                  <a
                    href={targetUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-600 hover:bg-amber-500/20 dark:text-amber-400 transition-colors"
                  >
                    <span>Allow China-hosted models</span>
                    <span className="material-symbols-outlined text-[13px]">open_in_new</span>
                  </a>
                </div>
              );
            })()}
          </div>
        )}
        {!!liveModelsError && (
          <p className="text-xs text-red-500 mb-3 break-words">{liveModelsError}</p>
        )}
        {renderModelsSection()}
      </Card>

      {bulkActionModal}

      {/* Modals */}
      {providerId === "kiro" ? (
        <KiroOAuthWrapper
          isOpen={showOAuthModal}
          providerInfo={providerInfo}
          onSuccess={handleOAuthSuccess}
          onClose={() => setShowOAuthModal(false)}
        />
      ) : providerId === "cursor" ? (
        <CursorAuthModal
          isOpen={showOAuthModal}
          onSuccess={handleOAuthSuccess}
          onClose={() => setShowOAuthModal(false)}
        />
      ) : providerId === "zed" ? (
        <ZedAuthModal
          isOpen={showOAuthModal}
          providerInfo={providerInfo}
          onSuccess={handleOAuthSuccess}
          onClose={() => setShowOAuthModal(false)}
        />
      ) : providerId === "gitlab" ? (
        <GitLabAuthModal
          isOpen={showOAuthModal}
          providerInfo={providerInfo}
          onSuccess={handleOAuthSuccess}
          onClose={() => setShowOAuthModal(false)}
        />
      ) : (
        <OAuthModal
          isOpen={showOAuthModal}
          provider={providerId}
          providerInfo={providerInfo}
          reconnectConnectionId={reconnectConnectionId}
          onSuccess={handleOAuthSuccess}
          onClose={closeOAuthModal}
        />
      )}

      {/* Xiaomi Desktop: auto-import local credentials modal */}
      <XiaomiMimoAuthModal
        isOpen={showXiaomiMimoModal}
        onSuccess={handleOAuthSuccess}
        onClose={() => setShowXiaomiMimoModal(false)}
      />
      {providerId === "iflow" && (
        <IFlowCookieModal
          isOpen={showIFlowCookieModal}
          onSuccess={handleIFlowCookieSuccess}
          onClose={() => setShowIFlowCookieModal(false)}
        />
      )}
      <AddApiKeyModal
        isOpen={showAddApiKeyModal}
        provider={providerId}
        providerName={providerInfo.name}
        isCompatible={isCompatible}
        isAnthropic={isAnthropicCompatible}
        authType={providerInfo?.authType}
        authHint={providerInfo?.authHint}
        website={providerInfo?.website}
        proxyPools={proxyPools}
        error={addConnectionError}
        existingNames={connections.map((c) => c.name).filter(Boolean)}
        onSave={handleSaveApiKey}
        onBulkDone={fetchConnections}
        onClose={() => {
          setAddConnectionError("");
          setShowAddApiKeyModal(false);
        }}
      />
      <EditConnectionModal
        isOpen={showEditModal}
        connection={selectedConnection}
        proxyPools={proxyPools}
        onSave={handleUpdateConnection}
        onReconnect={supportsReconnect ? handleReconnect : undefined}
        onClose={() => setShowEditModal(false)}
      />
      {isCompatible && (
        <EditCompatibleNodeModal
          isOpen={showEditNodeModal}
          node={providerNode}
          onSave={handleUpdateNode}
          onClose={() => setShowEditNodeModal(false)}
        />
      )}
      <AddCustomModelModal
        key={editingCustomModel?.id || "add"}
        isOpen={showAddCustomModel}
        providerAlias={providerStorageAlias}
        existingModel={editingCustomModel}
        onSave={async (modelId, catalogRef, type, transport, previousType, nativeImageEdit) => {
          if (isCompatible) {
            await handleSaveCompatModel(modelId, catalogRef, type, transport, nativeImageEdit);
            return;
          }
          await handleAddCustomModel(modelId, type || "llm", providerStorageAlias, catalogRef, {
            transport,
            nativeImageEdit,
            previousType,
          });
          setShowAddCustomModel(false);
          setEditingCustomModel(null);
        }}
        onClose={() => {
          setShowAddCustomModel(false);
          setEditingCustomModel(null);
        }}
      />
      <ImportModelsDialog
        isOpen={showImportDialog}
        models={importCandidates}
        entriesById={importEntriesById}
        existingIds={importExistingIds}
        importing={importingCompatModels}
        onConfirm={handleConfirmImport}
        onClose={() => {
          if (importingCompatModels) return;
          setShowImportDialog(false);
        }}
      />

      {providerId === "codex" && (
        <BulkImportCodexModal
          isOpen={showBulkImportCodex}
          onClose={() => setShowBulkImportCodex(false)}
          onSuccess={fetchConnections}
        />
      )}

      {providerId === "grok-cli" && (
        <BulkImportGrokCliModal
          isOpen={showBulkImportGrokCli}
          onClose={() => setShowBulkImportGrokCli(false)}
          onSuccess={fetchConnections}
        />
      )}

      {scheduleConnection && (
        <AutoPingScheduleModal
          isOpen={!!scheduleConnection}
          onClose={() => setScheduleConnection(null)}
          connection={scheduleConnection}
          reactive={autoPing.connections[scheduleConnection.id] === true}
          schedule={autoPing.schedules?.[scheduleConnection.id] || null}
          onSave={(result) => handleSaveAutoPing(scheduleConnection.id, result)}
        />
      )}

      {/* AG Risk Confirmation Modal */}
      <ConfirmModal
        isOpen={showAgRiskModal}
        onClose={() => setShowAgRiskModal(false)}
        onConfirm={handleAgRiskConfirm}
        title="Risk Notice"
        message={providerInfo?.deprecationNotice}
        confirmText="I Understand, Continue"
        cancelText="Cancel"
        variant="danger"
      />

      {/* Lock Connection Modal */}
      <LockConnectionModal
        isOpen={showLockModal}
        connection={selectedConnection}
        onConfirm={handleLockConfirm}
        onClose={() => setShowLockModal(false)}
      />

      {/* Confirm Modal */}
      <ConfirmModal
        isOpen={!!confirmState}
        onClose={() => setConfirmState(null)}
        onConfirm={confirmState?.onConfirm}
        title={confirmState?.title || "Confirm"}
        message={confirmState?.message}
        confirmText={confirmState?.confirmText || "Confirm"}
        variant="danger"
      >
        {confirmState?.scopeSelect && clearInfo && (
          <div className="mt-3 flex flex-col gap-2 rounded-lg border border-border bg-bg-subtle p-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="clear-scope"
                checked={clearScope === "all"}
                onChange={() => setClearScopeAndRefresh("all")}
                className="size-3.5 shrink-0"
              />
              <span>All models ({clearInfo.deletableCount})</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="clear-scope"
                checked={clearScope === "unused"}
                onChange={() => setClearScopeAndRefresh("unused")}
                className="size-3.5 shrink-0"
              />
              <span>Only unused ({clearInfo.unusedCount} unused, {clearInfo.usedCount + clearInfo.lockedCount} kept)</span>
            </label>
          </div>
        )}
      </ConfirmModal>
    </div>
  );
}
