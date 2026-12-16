export const USAGE_VALUE_COLUMNS = {
  tokens: [
    { field: "promptTokens", label: "Input" },
    { field: "cachedTokens", label: "Cached" },
    { field: "completionTokens", label: "Output" },
    { field: "totalTokens", label: "Total" },
  ],
  costs: [
    { field: "inputCost", label: "Input" },
    { field: "cachedCost", label: "Cached" },
    { field: "outputCost", label: "Output" },
    { field: "cost", label: "Total" },
  ],
};

// Latency columns are nested under `item.latency` (aggregated per model by the
// usage repo), so they sort through that object instead of a top-level field.
export const LATENCY_SORT_FIELDS = [
  "avgTtft", "p50Ttft", "p95Ttft", "maxTtft", "minTtft",
  "avgTotal", "p50Total", "p95Total", "maxTotal", "minTotal",
];

export function sortData(dataMap, pendingMap = {}, sortBy, sortOrder, latencyMap = null) {
  const isLatencyField = LATENCY_SORT_FIELDS.includes(sortBy);
  return Object.entries(dataMap || {})
    .map(([key, data]) => {
      const totalTokens = (data.promptTokens || 0) + (data.completionTokens || 0);
      const totalCost = data.cost || 0;
      // The usage repo computes the cost split server-side at each component's
      // own rate; only fall back to the token-share allocation when it is
      // absent (e.g. fixtures and older snapshots). `cachedTokens` is a subset
      // of prompt, so peel it out of the input share.
      const cachedTokens = data.cachedTokens || 0;
      const nonCachedInput = Math.max(0, (data.promptTokens || 0) - cachedTokens);
      const share = totalTokens > 0 ? totalCost / totalTokens : 0;
      const inputCost = data.inputCost ?? nonCachedInput * share;
      const cachedCost = data.cachedCost ?? cachedTokens * share;
      const cacheWriteCost = data.cacheWriteCost || 0;
      const outputCost = data.outputCost ?? (data.completionTokens || 0) * share;
      const latency = data.latency || latencyMap?.[key] || {};
      return {
        ...data,
        key,
        totalTokens,
        totalCost,
        inputCost,
        cachedCost,
        cacheWriteCost,
        outputCost,
        latency,
        pending: pendingMap[key] || 0,
      };
    })
    .sort((a, b) => {
      if (isLatencyField) {
        // Models with no latency data stay pinned at the bottom in both directions.
        const aHasLatency = (a.latency || {}).count > 0;
        const bHasLatency = (b.latency || {}).count > 0;
        if (!aHasLatency && bHasLatency) return 1;
        if (aHasLatency && !bHasLatency) return -1;
        return compareValues((a.latency || {})[sortBy], (b.latency || {})[sortBy], sortOrder, "end");
      }
      return compareValues(a[sortBy], b[sortBy], sortOrder);
    });
}

export function getGroupKey(item, keyField) {
  switch (keyField) {
    case "rawModel": return item.rawModel || "Unknown Model";
    case "accountName": return item.accountName || `Account ${item.connectionId?.slice(0, 8)}...` || "Unknown Account";
    case "keyName": return item.apiKeyMasked ? `${item.keyName} (${item.apiKeyMasked})` : item.keyName || "Unknown Key";
    case "endpoint": return item.endpoint || "Unknown Endpoint";
    default: return item[keyField] || "Unknown";
  }
}

export function groupDataByKey(data, keyField) {
  if (!Array.isArray(data)) return [];
  const groups = {};
  data.forEach((item) => {
    const gk = getGroupKey(item, keyField);
    if (!groups[gk]) {
      groups[gk] = {
        groupKey: gk,
        summary: { requests: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, totalTokens: 0, cost: 0, inputCost: 0, cachedCost: 0, cacheWriteCost: 0, outputCost: 0, lastUsed: null, pending: 0 },
        items: [],
      };
    }
    const s = groups[gk].summary;
    s.requests += item.requests || 0;
    s.promptTokens += item.promptTokens || 0;
    s.completionTokens += item.completionTokens || 0;
    s.cachedTokens += item.cachedTokens || 0;
    s.totalTokens += item.totalTokens || 0;
    s.cost += item.cost || 0;
    s.inputCost += item.inputCost || 0;
    s.cachedCost += item.cachedCost || 0;
    s.cacheWriteCost += item.cacheWriteCost || 0;
    s.outputCost += item.outputCost || 0;
    s.pending += item.pending || 0;
    if (item.lastUsed && (!s.lastUsed || new Date(item.lastUsed) > new Date(s.lastUsed))) {
      s.lastUsed = item.lastUsed;
    }
    // Aggregate latency stats for the group summary.
    const lat = item.latency || {};
    if (lat.count) {
      s.latencySumTtft = (s.latencySumTtft || 0) + (lat.avgTtft || 0) * (item.requests || 1);
      s.latencySumTotal = (s.latencySumTotal || 0) + (lat.avgTotal || 0) * (item.requests || 1);
      s.latencyMaxTtft = Math.max(s.latencyMaxTtft || 0, lat.maxTtft || 0);
      s.latencyMinTtft = s.latencyMinTtft === undefined ? lat.minTtft : Math.min(s.latencyMinTtft, lat.minTtft || Infinity);
      s.latencyMaxTotal = Math.max(s.latencyMaxTotal || 0, lat.maxTotal || 0);
      s.latencyMinTotal = s.latencyMinTotal === undefined ? lat.minTotal : Math.min(s.latencyMinTotal, lat.minTotal || Infinity);
      if (lat.p50Ttft !== undefined) (s.latencyP50TtftValues ||= []).push(lat.p50Ttft);
      if (lat.p95Ttft !== undefined) (s.latencyP95TtftValues ||= []).push(lat.p95Ttft);
      if (lat.p50Total !== undefined) (s.latencyP50TotalValues ||= []).push(lat.p50Total);
      if (lat.p95Total !== undefined) (s.latencyP95TotalValues ||= []).push(lat.p95Total);
      s.latencyCount = (s.latencyCount || 0) + (item.requests || 1);
    }
    groups[gk].items.push(item);
  });

  // Compute the latency summary for each group.
  Object.values(groups).forEach((g) => {
    const s = g.summary;
    if (s.latencyCount) {
      const p50TtftVals = (s.latencyP50TtftValues || []).filter((v) => v > 0);
      const p95TtftVals = (s.latencyP95TtftValues || []).filter((v) => v > 0);
      const p50TotalVals = (s.latencyP50TotalValues || []).filter((v) => v > 0);
      const p95TotalVals = (s.latencyP95TotalValues || []).filter((v) => v > 0);
      s.latency = {
        avgTtft: Math.round(s.latencySumTtft / s.latencyCount),
        maxTtft: s.latencyMaxTtft || 0,
        minTtft: s.latencyMinTtft || 0,
        p50Ttft: p50TtftVals.length ? Math.round(p50TtftVals.reduce((a, b) => a + b, 0) / p50TtftVals.length) : 0,
        p95Ttft: p95TtftVals.length ? Math.round(p95TtftVals.reduce((a, b) => a + b, 0) / p95TtftVals.length) : 0,
        avgTotal: Math.round(s.latencySumTotal / s.latencyCount),
        maxTotal: s.latencyMaxTotal || 0,
        minTotal: s.latencyMinTotal || 0,
        p50Total: p50TotalVals.length ? Math.round(p50TotalVals.reduce((a, b) => a + b, 0) / p50TotalVals.length) : 0,
        p95Total: p95TotalVals.length ? Math.round(p95TotalVals.reduce((a, b) => a + b, 0) / p95TotalVals.length) : 0,
        count: s.latencyCount,
      };
    }
  });
  return Object.values(groups);
}

/**
 * Compare two sort values. `missing` controls where null/undefined values go:
 * "start" keeps upstream's default (missing before present when ascending);
 * "end" pins them after present values in both directions (latency rows).
 */
function compareValues(valA, valB, sortOrder, missing = "start") {
  const missA = valA === null || valA === undefined;
  const missB = valB === null || valB === undefined;
  if (missA || missB) {
    if (missA && missB) return 0;
    if (missing === "end") return missA ? 1 : -1;
    return (missA ? -1 : 1) * (sortOrder === "asc" ? 1 : -1);
  }
  if (typeof valA === "string") valA = valA.toLowerCase();
  if (typeof valB === "string") valB = valB.toLowerCase();
  if (valA < valB) return sortOrder === "asc" ? -1 : 1;
  if (valA > valB) return sortOrder === "asc" ? 1 : -1;
  return 0;
}

export function buildUsageGroups(dataMap, pendingMap, sortBy, sortOrder, keyField, latencyMap = null) {
  const groups = groupDataByKey(sortData(dataMap, pendingMap, sortBy, sortOrder, latencyMap), keyField);
  if (sortBy === keyField) {
    return groups.sort((a, b) => compareValues(a.groupKey, b.groupKey, sortOrder));
  }
  if (LATENCY_SORT_FIELDS.includes(sortBy)) {
    return groups.sort((a, b) =>
      compareValues((a.summary.latency || {})[sortBy], (b.summary.latency || {})[sortBy], sortOrder, "end"));
  }
  if (groups.length && Object.hasOwn(groups[0].summary, sortBy)) {
    return groups.sort((a, b) => compareValues(a.summary[sortBy], b.summary[sortBy], sortOrder));
  }
  return groups;
}
