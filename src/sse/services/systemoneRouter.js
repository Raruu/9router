import { getModelInfo } from "../services/model.js";
import { getProviderCredentials } from "../services/auth.js";
import { checkAndRefreshToken } from "../services/tokenRefresh.js";
import { handleSystemoneCore } from "open-sse/handlers/systemoneCore.js";
import { getCombos, getSettings } from "@/lib/localDb";
import { getComboModelsFromData, getRotatedModels } from "open-sse/services/combo.js";
import {
  DEFAULT_SYSTEMONE_ROUTER_MODEL,
  DEFAULT_SYSTEMONE_TIMEOUT_MS,
  extractPromptState,
  buildChoiceCriteria,
  parseSystemOneRouteAnswer,
} from "open-sse/services/systemoneRouter.js";

/**
 * Dispatch an in-process System One decision evaluation for a combo request.
 * Resolves the configured router model's provider and credentials, sends the choice
 * query with a short timeout, and returns the parsed routing decision.
 *
 * A router model may be a System One combo name: it expands to its members
 * (fallback order, or rotated for round-robin combos) and each member is tried
 * within one shared timeout budget. A direct provider/model router keeps the
 * single-attempt path.
 *
 * Never throws: on missing credentials, timeout, or upstream failure, returns null
 * so combo dispatch fails open to standard model ordering.
 *
 * @param {object} opts
 * @param {object} opts.body - Client request body
 * @param {string[]} opts.models - Combo model candidate array
 * @param {string} [opts.routerModel] - System One router model or combo (defaults to oc/jev-1.13-free)
 * @param {object} [opts.log] - Logger
 * @param {number} [opts.timeoutMs=DEFAULT_SYSTEMONE_TIMEOUT_MS] - Hard ceiling for router evaluation
 * @returns {Promise<{ choice: string, confidence: number|null, probabilities: Record<string, number>|null } | null>}
 */
export async function resolveSmartChoice({
  body,
  models,
  routerModel = DEFAULT_SYSTEMONE_ROUTER_MODEL,
  log,
  timeoutMs = DEFAULT_SYSTEMONE_TIMEOUT_MS,
}) {
  if (!Array.isArray(models) || models.length <= 1) return null;

  const targetModel = (typeof routerModel === "string" && routerModel.trim())
    ? routerModel.trim()
    : DEFAULT_SYSTEMONE_ROUTER_MODEL;

  const state = extractPromptState(body);
  if (!state) {
    log?.debug?.("COMBO", "smart-router: empty prompt state, skipping classification");
    return null;
  }

  const criteria = buildChoiceCriteria(models);
  if (Object.keys(criteria).length === 0) return null;

  const budgetMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_SYSTEMONE_TIMEOUT_MS;
  const deadline = Date.now() + budgetMs;

  try {
    // A System One combo expands to its members (fallback order, or rotated for
    // round-robin combos); a provider/model router model stays a single target.
    let targets = [targetModel];
    if (!targetModel.includes("/")) {
      const combos = await getCombos().catch(() => []);
      const comboModels = getComboModelsFromData(targetModel, combos);
      if (comboModels) {
        const settings = await getSettings().catch(() => ({}));
        const comboStrategies = settings.comboStrategies || {};
        const comboStrategy = comboStrategies[targetModel]?.fallbackStrategy || settings.comboStrategy || "fallback";
        targets = getRotatedModels(comboModels, targetModel, comboStrategy, settings.comboStickyRoundRobinLimit);
        log?.debug?.("COMBO", `smart-router: router combo "${targetModel}" → [${targets.join(", ")}]`);
      }
    }

    for (const candidate of targets) {
      if (Date.now() >= deadline) {
        log?.warn?.("COMBO", `smart-router: timed out after ${budgetMs}ms before "${candidate}"`);
        return null;
      }

      try {
        const modelInfo = await getModelInfo(candidate);
        if (!modelInfo?.provider) {
          log?.warn?.("COMBO", `smart-router: unrecognized router model "${candidate}"`);
          continue;
        }

        const { provider, model } = modelInfo;
        const credentials = await getProviderCredentials(provider, new Set(), model);
        if (!credentials || credentials.allRateLimited) {
          log?.warn?.("COMBO", `smart-router: no credentials available for router provider "${provider}"`);
          continue;
        }

        const refreshedCredentials = await checkAndRefreshToken(provider, credentials);
        const systemoneBody = {
          model,
          state,
          questions: {
            route: {
              type: "choice",
              instructions: "Which of these configured models is the most appropriate for this request?",
              criteria,
            },
          },
        };

        const attemptBudget = Math.max(1, deadline - Date.now());
        let timeoutId;
        const timeoutPromise = new Promise((_, reject) => {
          timeoutId = setTimeout(() => {
            const timeoutError = new Error(`System One router timed out after ${budgetMs}ms`);
            timeoutError.code = "SMART_ROUTER_TIMEOUT";
            reject(timeoutError);
          }, attemptBudget);
        });

        const corePromise = handleSystemoneCore({
          body: systemoneBody,
          modelInfo: { provider, model },
          credentials: refreshedCredentials,
          log,
          onRequestSuccess: () => {},
          timeoutMs: attemptBudget,
        });

        let result;
        try {
          result = await Promise.race([corePromise, timeoutPromise]);
        } finally {
          clearTimeout(timeoutId);
        }

        if (!result?.success || !result.response) {
          log?.warn?.("COMBO", `smart-router: evaluation failed (${result?.status || "error"})`);
          continue;
        }

        const json = await result.response.json();
        const route = parseSystemOneRouteAnswer(json);
        if (!route || !route.choice) {
          log?.warn?.("COMBO", "smart-router: response missing valid route choice");
          continue;
        }

        return route;
      } catch (err) {
        // A timeout consumes the whole budget; other failures advance to the next member.
        if (err?.code === "SMART_ROUTER_TIMEOUT" || Date.now() >= deadline) {
          log?.warn?.("COMBO", `smart-router: evaluation timed out (${err?.message || String(err)})`);
          return null;
        }
        log?.warn?.("COMBO", `smart-router: candidate "${candidate}" failed (${err?.message || String(err)})`);
        continue;
      }
    }

    return null;
  } catch (err) {
    log?.warn?.("COMBO", `smart-router: evaluation aborted (${err?.message || String(err)})`);
    return null;
  }
}
