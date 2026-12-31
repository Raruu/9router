// Per-provider request history image policy.
// Stored in settings as providerImageHistory:
// { [providerId]: { mode: "all" | "latest" | "max-size", maxBytes?: number } }.
//
// all      — keep the historical behavior: forward every image.
// latest   — keep only the newest image in the request.
// max-size — if the serialized request exceeds maxBytes, drop images from
//            oldest to newest until it fits; the newest image is never dropped.
export const IMAGE_HISTORY_MODES = ["all", "latest", "max-size"];
export const DEFAULT_IMAGE_HISTORY_MODE = "all";
export const DEFAULT_IMAGE_HISTORY_MAX_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_HISTORY_MAX_BYTES = 1024 * 1024 * 1024;

export function isValidImageHistoryMode(mode) {
  return IMAGE_HISTORY_MODES.includes(mode);
}

export function isValidImageHistoryMaxBytes(value) {
  return Number.isInteger(value) && value > 0 && value <= MAX_IMAGE_HISTORY_MAX_BYTES;
}

// Resolve raw settings to a usable policy. Missing or invalid values keep the
// historical "all" behavior, so a bad entry can never start dropping images.
export function resolveProviderImageHistory(raw) {
  const entry = typeof raw === "string" ? { mode: raw } : raw;
  const mode = isValidImageHistoryMode(entry?.mode) ? entry.mode : DEFAULT_IMAGE_HISTORY_MODE;
  if (mode !== "max-size") return { mode };
  const maxBytes = isValidImageHistoryMaxBytes(entry?.maxBytes)
    ? entry.maxBytes
    : DEFAULT_IMAGE_HISTORY_MAX_BYTES;
  return { mode, maxBytes };
}

// Validate + normalize the whole map at the settings trust boundary.
export function validateProviderImageHistory(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid provider image history setting");
  }
  const out = {};
  for (const [providerId, entry] of Object.entries(value)) {
    if (!providerId || typeof providerId !== "string") {
      throw new Error("Invalid provider image history provider");
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("Invalid provider image history entry");
    }
    if (!isValidImageHistoryMode(entry.mode)) {
      throw new Error("Invalid image history mode");
    }
    if (entry.mode === "max-size") {
      if (!isValidImageHistoryMaxBytes(entry.maxBytes)) {
        throw new Error("Invalid image history max size");
      }
      out[providerId] = { mode: entry.mode, maxBytes: entry.maxBytes };
    } else {
      out[providerId] = { mode: entry.mode };
    }
  }
  return out;
}
