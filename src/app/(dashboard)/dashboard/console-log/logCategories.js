// Pure client-side classifiers for dashboard/console-log tabs.
// Console logs arrive as { line, level } entries (legacy string lines are
// tolerated), so filtering is regex/text based on the line. Predicates are
// intentionally independent: one line may match multiple tabs.
const entryLine = (entry) => (typeof entry === "string" ? entry : entry?.line ?? "");
const REQUEST_RE = /📥|📤|💥|▶|📊|✗|FMT:|🌊 \[STREAM\]|BLOCKED|ABORTED|⚙/;
// `❌` is the shared subsystem-error glyph (log.error in sse/utils/logger.js),
// not a request marker — token-refresh and auth failures use it too. Only the
// provider account-lock line is request-scoped, so match that shape explicitly.
const REQUEST_LOCK_RE = /❌ .+ \[\d{3}\]:/;
const TOKEN_REFRESH_RE = /TOKEN_REFRESH|BG_TOKEN_REFRESH|\bTOKEN\b|🔑 TOKEN REFRESHED|refresh.*token|token.*refresh|successfully refreshed|refreshing provider credentials/i;
const ERROR_RE = /❌|✗|⚠️|ERROR|Error|failed|FAIL|WARN|BLOCKED|ABORTED|aborted/;

export const LOG_CATEGORIES = [
  { id: "all", label: "All", match: () => true },
  { id: "requests", label: "Requests", match: (entry) => { const line = entryLine(entry); return REQUEST_RE.test(line) || REQUEST_LOCK_RE.test(line); } },
  { id: "refresh", label: "Token refresh", match: (entry) => TOKEN_REFRESH_RE.test(entryLine(entry)) },
  { id: "errors", label: "Errors", match: (entry) => ERROR_RE.test(entryLine(entry)) },
];

function pad2(value) {
  return String(value).padStart(2, "0");
}

// Local-time timestamp for download filenames: YYYYMMDD-HHMMSS.
export function formatConsoleLogTimestamp(date = new Date()) {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
}

export function normalizeConsoleLogTabName(tab) {
  return String(tab || "all").trim().toLowerCase().replace(/\s+/g, "-") || "all";
}

export function buildConsoleLogFilename(tab, date = new Date()) {
  return `console-log-${normalizeConsoleLogTabName(tab)}-${formatConsoleLogTimestamp(date)}.txt`;
}

export function buildConsoleLogText(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return "";
  return `${lines.map(entryLine).join("\n")}\n`;
}
