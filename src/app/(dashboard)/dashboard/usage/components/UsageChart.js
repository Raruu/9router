"use client";

import { useState, useEffect, useCallback, useMemo, useRef, startTransition } from "react";
import PropTypes from "prop-types";
import { buildLatencyData } from "./latencyUtils.js";
import LatencyModelFilter from "./LatencyModelFilter.js";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import Card from "@/shared/components/Card";
import Toggle from "@/shared/components/Toggle";
import ProviderBarChart from "./ProviderBarChart";
import TopModelsChart from "./TopModelsChart";
import { fmtCompactTokens } from "./tokenDisplay";

const fmtCost = (n) => `$${(n || 0).toFixed(4)}`;
const fmtRequests = (n) => String(n || 0);

const VIEW_MODES = [
  { value: "tokens", label: "Tokens" },
  { value: "requests", label: "Requests" },
  { value: "cost", label: "Cost" },
  { value: "latency", label: "Latency" },
  { value: "breakdown", label: "Breakdown" },
];

const VIEW_CONFIG = {
  tokens:   { dataKey: "tokens",   color: "#6366f1", gradId: "gradTokens",   formatter: fmtCompactTokens, label: "Tokens" },
  requests: { dataKey: "requests", color: "#14b8a6", gradId: "gradRequests", formatter: fmtRequests, label: "Requests" },
  cost:     { dataKey: "cost",     color: "#f59e0b", gradId: "gradCost",     formatter: fmtCost,     label: "Cost" },
};

const HIDDEN_MODELS_STORAGE_KEY = "usage-chart:hidden-latency-models";

// Hidden keys are what gets persisted, not visible ones: a model seen for the
// first time after the preference was saved then defaults to visible, and a key
// that drops out on a period switch lingers harmlessly and re-applies if it
// comes back.
const readHiddenModels = () => {
  if (typeof window === "undefined") return new Set();
  try {
    const saved = localStorage.getItem(HIDDEN_MODELS_STORAGE_KEY);
    return saved ? new Set(JSON.parse(saved)) : new Set();
  } catch {
    return new Set();
  }
};

const fmtLatencyLabel = (v) => {
  const ms = Math.round(Math.pow(10, v));
  return ms >= 1000 ? `${ms / 1000}s` : `${ms}ms`;
};

const RangeShape = (props) => {
  const { x, y, width, height, payload } = props;
  const { p50Frac } = payload;
  if (width <= 0 || height <= 0 || p50Frac <= 0) return null;
  const x0 = x + width * p50Frac;
  const visWidth = Math.max(0, x + width - x0);
  if (visWidth <= 0) return null;
  return (
    <>
      <rect
        x={x0}
        y={y}
        width={visWidth}
        height={height}
        rx={4}
        ry={4}
        fill="#93c5fd"
      />
      <circle
        cx={x + width}
        cy={y + height / 2}
        r={3.5}
        fill="#1e40af"
      />
    </>
  );
};

RangeShape.propTypes = {
  x: PropTypes.number.isRequired,
  y: PropTypes.number.isRequired,
  width: PropTypes.number.isRequired,
  height: PropTypes.number.isRequired,
  payload: PropTypes.object,
};

const CustomTooltip = ({ active, payload, label, metric = "total" }) => {
  if (!active || !payload || !payload.length) return null;
  const entry = payload[0].payload;
  const p50 = metric === "ttft" ? entry.p50Ttft : entry.p50Total;
  const p95 = metric === "ttft" ? entry.p95Ttft : entry.p95Total;
  return (
    <div className="rounded-lg border border-border bg-bg px-3 py-2 shadow-lg text-xs">
      <p className="font-medium mb-1">{entry.label ?? label}</p>
      <div className="flex items-baseline gap-2">
        <span className="text-text-muted">P50</span>
        <span className="font-mono">{p50}ms</span>
        <span className="text-text-muted">→</span>
        <span className="font-mono">{p95}ms</span>
        <span className="text-text-muted">({entry.count})</span>
      </div>
      <div className="mt-1 pt-1 border-t border-border/50">
        <div className="flex items-baseline gap-2">
          <span className="text-text-muted">TTFT P50</span>
          <span className="font-mono">{entry.p50Ttft}ms</span>
          <span className="text-text-muted">P95</span>
          <span className="font-mono">{entry.p95Ttft}ms</span>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-text-muted">Total P50</span>
          <span className="font-mono">{entry.p50Total}ms</span>
          <span className="text-text-muted">P95</span>
          <span className="font-mono">{entry.p95Total}ms</span>
        </div>
      </div>
    </div>
  );
};

CustomTooltip.propTypes = {
  active: PropTypes.bool,
  payload: PropTypes.array,
  label: PropTypes.string,
  metric: PropTypes.string,
};

export default function UsageChart({
  period = "7d",
  tableView = "model",
  stats,
  refreshKey = 0,
  live = true,
  onToggleLive,
  onRefresh,
  refreshing = false,
}) {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState("tokens");
  const [latencyMetric, setLatencyMetric] = useState("total");
  // Lazy initializer, not an effect: `react-hooks/set-state-in-effect` is on,
  // and reading during render is safe here because UsageStats only mounts this
  // chart after its first fetch resolves, so it is never in the SSR markup.
  const [hiddenModels, setHiddenModels] = useState(readHiddenModels);
  // Only the very first fetch may unmount the chart. Later refetches keep it
  // mounted so recharts can interpolate from the last painted frame instead of
  // replaying its entrance animation from the baseline.
  const hasLoadedRef = useRef(false);

  const fetchData = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const res = await fetch(`/api/usage/chart?period=${period}`);
      if (res.ok) {
        const json = await res.json();
        startTransition(() => setData(json));
      }
    } catch (e) {
      console.error("Failed to fetch chart data:", e);
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    const id = setTimeout(() => fetchData(), 0);
    return () => clearTimeout(id);
  }, [fetchData, refreshKey]);

  const latency = useMemo(
    () => buildLatencyData(stats?.latencyByModel, latencyMetric, hiddenModels),
    [stats, latencyMetric, hiddenModels],
  );

  const changeHiddenModels = useCallback((next) => {
    setHiddenModels(next);
    try {
      localStorage.setItem(HIDDEN_MODELS_STORAGE_KEY, JSON.stringify([...next]));
    } catch (e) {
      console.error(`Failed to save ${HIDDEN_MODELS_STORAGE_KEY}:`, e);
    }
  }, []);

  // Bars stay keyed by the raw model key — node prefixes aren't enforced unique,
  // so two nodes sharing one would otherwise collapse into a single bar. Only
  // the axis tick is rewritten to the readable label.
  const latencyTickLabel = useMemo(() => {
    const byKey = new Map(latency.data.map((d) => [d.key, d.label]));
    return (key) => byKey.get(key) ?? key;
  }, [latency.data]);

  const cfg = VIEW_CONFIG[viewMode] || VIEW_CONFIG.tokens;
  const hasData = data.some((d) => d.tokens > 0 || d.cost > 0);
  const chartHeight = latency.data.length > 0
    ? Math.max(140, latency.data.length * 22 + 50)
    : 140;

  return (
    <Card className="flex min-w-0 flex-col gap-3 p-3 sm:p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div
          className="flex w-full items-center gap-1 overflow-x-auto rounded-full lg-inset p-1 sm:w-auto"
        >
          {VIEW_MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              aria-pressed={viewMode === m.value}
              onClick={() => setViewMode(m.value)}
              className={`shrink-0 px-3 py-1 rounded-full text-sm font-medium transition-colors ${viewMode === m.value ? "bg-[#e56a4a] text-white shadow-sm" : "text-text-muted hover:text-text-main hover:bg-surface-2"}`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          {viewMode === "latency" && latency.all.length > 0 && (
            <LatencyModelFilter
              entries={latency.all}
              hidden={hiddenModels}
              onChange={changeHiddenModels}
            />
          )}
          <span className="text-xs font-medium text-text-muted">Live</span>
          <Toggle
            size="sm"
            checked={live}
            onChange={onToggleLive}
            disabled={!onToggleLive}
            title={live ? "Pause realtime updates" : "Resume realtime updates"}
          />
          <button
            onClick={onRefresh}
            disabled={!onRefresh || refreshing}
            className="rounded-lg p-1.5 text-text-muted transition-colors hover:bg-bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-50"
            title="Refresh now"
            aria-label="Refresh now"
          >
            <span className={`material-symbols-outlined text-[18px] ${refreshing ? "animate-spin" : ""}`}>refresh</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="h-48 flex items-center justify-center text-text-muted text-sm">Loading...</div>
      ) : viewMode === "latency" ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-text-muted">
                Latency distribution
              </span>
              <div className="flex rounded-md border border-border overflow-hidden">
                <button
                  onClick={() => setLatencyMetric("total")}
                  className={`px-2 py-1 text-xs font-medium transition-colors ${
                    latencyMetric === "total"
                      ? "bg-primary text-white"
                      : "text-text-muted hover:text-text hover:bg-bg-hover"
                  }`}
                >
                  Total
                </button>
                <button
                  onClick={() => setLatencyMetric("ttft")}
                  className={`px-2 py-1 text-xs font-medium transition-colors ${
                    latencyMetric === "ttft"
                      ? "bg-primary text-white"
                      : "text-text-muted hover:text-text hover:bg-bg-hover"
                  }`}
                >
                  TTFT
                </button>
              </div>
            </div>
            {latency.data.length > 0 ? (
              <div className="flex items-center gap-4 text-xs text-text-muted">
                <span className="flex items-center gap-1">
                  <span className="inline-block w-3 h-3 rounded-sm bg-[#93c5fd]"></span>
                  P50–P95
                </span>
                <span className="flex items-center gap-1">
                  <span className="inline-block w-2 h-2 rounded-full bg-[#1e40af]"></span>
                  P95
                </span>
                <span className="ml-auto text-text-muted">
                  Sorted by {latencyMetric === "ttft" ? "TTFT" : "Total"} P95
                </span>
              </div>
            ) : (
              <div className="h-10 flex items-center text-text-muted text-xs">
                {latency.all.length > 0
                  ? "All models hidden — use the model filter to show some"
                  : "No latency data for this period"}
              </div>
            )}
            <div
              role="img"
              aria-label={`Latency range chart showing P50 to P95 per model, sorted by worst tail latency first. Showing ${latency.data.length} of ${latency.all.length} models above threshold.`}
            >
              <ResponsiveContainer key={period} width="100%" height={chartHeight}>
                <BarChart
                  data={latency.data}
                  layout="vertical"
                  margin={{ top: 4, right: 8, left: 0, bottom: 4 }}
                  barSize={18}
                >
                  <defs>
                    <linearGradient id="latencyGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#bfdbfe" />
                      <stop offset="80%" stopColor="#60a5fa" />
                      <stop offset="100%" stopColor="#1e40af" />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    strokeOpacity={0.1}
                    horizontal={false}
                  />
                  <XAxis
                    type="number"
                    domain={latency.domain}
                    ticks={latency.ticks}
                    tickFormatter={fmtLatencyLabel}
                    tick={{ fontSize: 10, fill: "currentColor", fillOpacity: 0.6 }}
                    axisLine={false}
                    tickLine={false}
                    width={48}
                  />
                  <YAxis
                    type="category"
                    dataKey="key"
                    tickFormatter={latencyTickLabel}
                    tick={{ fontSize: 10, fill: "currentColor", fillOpacity: 0.8 }}
                    axisLine={false}
                    tickLine={false}
                    width={150}
                  />
                  <Tooltip
                    content={<CustomTooltip metric={latencyMetric} />}
                    cursor={{ fill: "transparent" }}
                  />
                  <Bar
                    dataKey="p95Log"
                    fill="url(#latencyGrad)"
                    shape={<RangeShape />}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          {latency.excluded > 0 && (
            <div className="rounded-lg border border-border overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border">
                    <th className="px-3 py-1 text-left text-text-muted font-medium">
                      Model
                    </th>
                    <th className="px-3 py-1 text-right text-text-muted font-medium">
                      Requests
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {latency.noisy.map((e) => (
                    <tr
                      key={e.key}
                      className="border-b border-border/50 last:border-0 hover:bg-bg-hover/50"
                    >
                      <td className="px-3 py-1 truncate max-w-[200px]" title={e.label}>
                        {e.label}
                      </td>
                      <td className="px-3 py-1 text-right text-text-muted">
                        {e.count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="px-3 py-1 text-text-muted text-xs bg-bg-subtle">
                {latency.excluded} low-volume models excluded (below 10 requests)
              </div>
            </div>
          )}
        </div>
      ) : viewMode === "breakdown" ? (
        <div className="flex flex-col gap-4">
          <ProviderBarChart byProvider={stats?.byProvider} />
          <TopModelsChart byModel={stats?.byModel} />
        </div>
      ) : !hasData ? (
        <div className="h-48 flex items-center justify-center text-text-muted text-sm">
          No data for this period
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={220}>
          <AreaChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="gradTokens" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#6366f1" stopOpacity={0.25} />
                <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="gradRequests" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#14b8a6" stopOpacity={0.25} />
                <stop offset="95%" stopColor="#14b8a6" stopOpacity={0} />
              </linearGradient>
              <linearGradient id="gradCost" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.25} />
                <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" strokeOpacity={0.6} />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 10, fill: "currentColor", fillOpacity: 0.5 }}
              tickLine={false}
              axisLine={false}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 10, fill: "currentColor", fillOpacity: 0.5 }}
              tickLine={false}
              axisLine={false}
              tickFormatter={cfg.formatter}
              width={50}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "var(--color-surface)",
                border: "1px solid var(--color-border)",
                borderRadius: "12px",
                boxShadow: "var(--lg-shadow)",
                fontSize: "12px",
                color: "var(--color-text-main)",
              }}
              itemStyle={{ color: "var(--color-text-main)" }}
              labelStyle={{ color: "var(--color-text-muted)" }}
              formatter={(value) => [cfg.formatter(value), cfg.label]}
            />
            <Area
              type="monotone"
              dataKey={cfg.dataKey}
              stroke={cfg.color}
              strokeWidth={2}
              fill={`url(#${cfg.gradId})`}
              dot={false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      )}
    </Card>
  );
}

UsageChart.propTypes = {
  period: PropTypes.string,
  tableView: PropTypes.string,
  stats: PropTypes.object,
  refreshKey: PropTypes.number,
  live: PropTypes.bool,
  onToggleLive: PropTypes.func,
  onRefresh: PropTypes.func,
  refreshing: PropTypes.bool,
};
