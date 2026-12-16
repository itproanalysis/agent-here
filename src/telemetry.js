import { releaseVersion } from './version.js';

// Privacy-first, zero-PII in-memory & structured Cloud Logging telemetry.
// Never records IP addresses, user queries, headers, cookies, or request bodies.
export function createTelemetry({
  emitLogs = process.env.NODE_ENV === 'production',
  clock = Date.now,
} = {}) {
  const startedAt = clock();
  const mcpMethods = new Map();
  const mcpTools = new Map();
  const openOps = new Map();
  const discoveryPaths = new Map();
  let totalMcpRequests = 0;
  let totalOpenRequests = 0;

  function bump(map, key, durationMs = 0, isError = false, cap = 64) {
    if (!key) return;
    let entry = map.get(key);
    if (!entry) {
      if (map.size >= cap) return;
      entry = { calls: 0, errors: 0, totalMs: 0 };
      map.set(key, entry);
    }
    entry.calls++;
    if (isError) entry.errors++;
    if (Number.isFinite(durationMs) && durationMs >= 0) entry.totalMs += durationMs;
  }

  function formatMap(map) {
    return Object.fromEntries(
      [...map.entries()]
        .sort((a, b) => b[1].calls - a[1].calls)
        .map(([k, v]) => [
          k,
          {
            calls: v.calls,
            errors: v.errors,
            avgMs: v.calls ? Math.round(v.totalMs / v.calls) : 0,
          },
        ]),
    );
  }

  function recordMcp({ method, tool = null, status = 200, durationMs = 0 }) {
    totalMcpRequests++;
    const err = status >= 400;
    if (method) bump(mcpMethods, String(method).slice(0, 48), durationMs, err);
    if (tool) bump(mcpTools, String(tool).slice(0, 48), durationMs, err);
    if (emitLogs && (tool || err)) {
      console.log(
        JSON.stringify({
          severity: err ? 'WARNING' : 'INFO',
          event: 'mcp_rpc',
          method: method || 'unknown',
          ...(tool ? { tool } : {}),
          status,
          durationMs: Math.round(durationMs),
        }),
      );
    }
  }

  function recordOpen({ op, status = 200, durationMs = 0 }) {
    totalOpenRequests++;
    const err = status >= 400;
    if (op) bump(openOps, String(op).slice(0, 32), durationMs, err);
  }

  function recordDiscovery(path) {
    if (path) bump(discoveryPaths, String(path).slice(0, 64), 0, false);
  }

  function snapshot() {
    const now = clock();
    return {
      version: releaseVersion,
      notice:
        'Instance-level aggregate counters only (resets on cold start). Contains zero PII, IPs, cookies, or query payloads.',
      startedAt,
      uptimeSeconds: Math.max(0, Math.round((now - startedAt) / 1000)),
      totals: {
        mcpRequests: totalMcpRequests,
        openApiRequests: totalOpenRequests,
      },
      mcp: {
        methods: formatMap(mcpMethods),
        tools: formatMap(mcpTools),
      },
      openApi: formatMap(openOps),
      discovery: formatMap(discoveryPaths),
    };
  }

  return { recordMcp, recordOpen, recordDiscovery, snapshot };
}
