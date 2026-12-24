import {
  isAnthropicCompatibleProvider,
  isOpenAICompatibleProvider,
} from "@/shared/constants/providers";

export const STATUS_FILTER_OPTIONS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "none", label: "No connection" },
];

// The API-family pill on a provider card ("OpenAI" / "Anthropic") only tells
// the user something for custom compatible nodes, whose family is chosen at
// creation time. On a built-in provider the name already says it (an "OpenAI"
// chip on the OpenAI card is noise), so those cards render no pill.
export function apiFamilyBadge(providerId) {
  if (isAnthropicCompatibleProvider(providerId)) return "anthropic";
  if (isOpenAICompatibleProvider(providerId)) return "openai";
  return null;
}

// noAuth providers (e.g. free proxies) are always usable even though they
// never have a stored connection record, so they never fall into "none".
export function getConnectionStatus(stats, isNoAuth = false) {
  if (isNoAuth) return "active";
  if (!stats || stats.total === 0) return "none";
  return stats.allDisabled ? "inactive" : "active";
}

export function matchesStatusFilter(statusFilter, stats, isNoAuth = false) {
  if (statusFilter === "all") return true;
  return getConnectionStatus(stats, isNoAuth) === statusFilter;
}

// Build the { id, priority } writes that persist `next` (the re-ordered
// list): every row gets its final 1-based position — the same meaning the
// server gives it (connectionsRepo orders by priority ASC and renumbers
// 1..N after every change).
//
// Every row must be written, not only the moved ones: if the stored
// priorities contain duplicates (bulk imports can create ties), the server
// re-breaks those ties by most-recently-updated on each PUT, so skipping a
// tied row lets it drift to a position the user did not ask for. Writing
// all positions keeps every write collision-free and converges regardless
// of what is already stored.
//
// The writes MUST be sent sequentially in ascending position order: the
// server renumbers 1..N after each PUT, and ascending order keeps every
// later write's target position valid in the intermediate state.
export function buildPriorityUpdates(next) {
  if (next.every((row, i) => row && row.id && row.priority === i + 1)) {
    return [];
  }
  return next
    .map((row, i) => ({ id: row.id, priority: i + 1 }))
    .filter((row) => Boolean(row.id));
}

// Persist the re-ordered list: sequential ascending PUTs, one per row's final
// 1-based position, each response checked. Returns `next` with the persisted
// priorities stamped in (so the caller's next diff sees a truthful base), or
// throws on the first failed write — the caller refetches to roll back.
//
// Shared by the provider detail page and the ConnectionsCard so both reorder
// surfaces write identically; the card previously wrote raw 0-based indices
// for only the swapped pair in parallel, which the server's renumber +
// updatedAt tiebreak resolved into a different order (#329).
export async function persistPriorityOrder(next, fetchImpl = fetch) {
  const updates = buildPriorityUpdates(next);
  for (const update of updates) {
    const res = await fetchImpl(`/api/providers/${update.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ priority: update.priority }),
    });
    if (!res.ok) throw new Error(`Update failed with status ${res.status}`);
  }
  const byId = new Map(updates.map((update) => [update.id, update.priority]));
  return next.map((row) => (byId.has(row.id) ? { ...row, priority: byId.get(row.id) } : row));
}

export function sortProviderCards(cards) {
  const isReady = ({ info, stats }) => !stats.allDisabled && Boolean(info.noAuth || stats.hasActiveConnection);
  return [...cards].sort((a, b) =>
    Number(isReady(b)) - Number(isReady(a)) ||
    (a.info.priority ?? 999) - (b.info.priority ?? 999) ||
    (a.info.name || "").localeCompare(b.info.name || ""),
  );
}
