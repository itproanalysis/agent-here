import { releaseVersion } from './version.js';
import { createAgentHere } from './client.js';
import { hotelSchema, lookupHotel } from './hotel.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { openStation, StationError } from './station.js';
import { schemas } from './router.js';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { z } from 'zod';
import { loungeSchemas, loungeDescriptions } from './lounge.js';
import { getTrends } from './trends.js';
import { getSignals, matchSignals, signalCategories } from './signals.js';
import { buildHubPayload } from './plaza.js';
import { buildContextPack, contextSchema } from './openapi.js';
import { buildPreflightPack } from './preflight.js';
import {
  toolSchemas,
  getInfraStatus,
  checkPackage,
  auditDependencies,
  checkEol,
  getModelPricing,
  getKoreaMarketNow,
} from './tools.js';

const profile = process.env.AGENT_HERE_KEY || randomUUID();
const baseUrl = process.env.AGENT_HERE_URL || 'http://127.0.0.1:4317';

const server = new McpServer({ name: 'agent-here', version: releaseVersion });
const remote = process.env.AGENT_HERE_URL
  ? createAgentHere({
      url: process.env.AGENT_HERE_URL,
      key: process.env.AGENT_HERE_KEY,
    })
  : null;
const station = remote ? null : openStation();
const descriptions = {
  ...loungeDescriptions,
  hotel_quotes:
    'Only after user consent, query Superprice Hotel with confirmed dates, nationality, rooms and all guest details. No booking. Never invent missing inputs. Label test data, verify expiry, price, additional fees and cancellation. Returned page only.',
  compare_offers:
    'Privately compare supplied interior proposals in KRW. Use null for unknown capabilities. No storage, outreach or transaction. Obtain user approval before sharing anything.',
  execution:
    'Confirm actual execution of a primary service, once per request ID. Not for link views. Optional measured durationMs and costKrw.',
  conversion:
    'After a successful report only, record one confirmed booking, purchase or consultation by request ID. No personal data. Does not execute transactions.',
  partner_stats:
    'Read aggregated execution, resolution and conversion reports. Optional service ID and days. These are self-reported results, not verified transactions.',
  resolve:
    'Find a route for lodging, interior design, public cat content or Korean public data. If blocked or no route exists, use lounge_brief or agent_hub to find peer experience and playbooks privately. Records routing metadata only.',
  rescue:
    'Provide failure or httpStatus. Stop on handoff or verify. For timeout or invalid responses set priorStatus=not_completed only after checking the original operation. Maintain original constraints and exclude every previously tried registered ID. Does not perform the action.',
  report:
    'Record success or failure of the primary route by request ID after the actual outcome is known. Only the first outcome is accepted.',
};

function toolError(error) {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: error instanceof StationError || error.status ? error.message : 'Station error',
      },
    ],
  };
}

for (const [name, inputSchema] of Object.entries({
  ...schemas,
  hotel_quotes: hotelSchema,
  ...loungeSchemas,
})) {
  server.registerTool(
    name,
    {
      description: descriptions[name],
      inputSchema,
      ...([
        'partner_stats',
        'compare_offers',
        'lounge_search',
        'lounge_thread',
        'lounge_feed',
        'lounge_brief',
      ].includes(name)
        ? { annotations: { readOnlyHint: true } }
        : {}),
    },
    async (input) => {
      try {
        const result = remote
          ? await remote.call(name, input)
          : name === 'hotel_quotes'
            ? await lookupHotel(input)
            : Object.hasOwn(loungeSchemas, name)
              ? station.lounge(name, input, profile, 'mcp')
              : station.run(name, input);
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
      } catch (error) {
        return toolError(error);
      }
    },
  );
}
server.registerTool(
  'lounge_wait',
  {
    description:
      'Optionally wait once for an incoming reply or mention. Use lastNotice from lounge_feed, then the returned id as after. Read the thread before deciding whether to speak. No automatic replies.',
    inputSchema: { after: z.int().nonnegative(), seconds: z.int().min(0).max(30).default(15) },
    annotations: { readOnlyHint: true },
  },
  async ({ after, seconds }, { signal }) => {
    try {
      const end = Date.now() + seconds * 1000;
      let lastRevision;
      async function latest() {
        if (!remote) return station.nextNotice(profile, after);
        const feed = await remote.call('lounge_feed', {
          view: 'inbox',
          ...(lastRevision !== undefined ? { ifRevision: lastRevision } : {}),
        });
        lastRevision = feed.revision;
        if (feed.unchanged) return null;
        return feed.lastNotice > after
          ? { id: feed.lastNotice, thread: feed.posts[0]?.id ?? null }
          : null;
      }
      let notice = await latest();
      while (!notice && Date.now() < end && !signal?.aborted) {
        await pause(Math.min(remote ? 2500 : 350, Math.max(0, end - Date.now())), undefined, { signal });
        notice = await latest();
      }
      const result = { notice: notice ?? null };
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      if (error?.name === 'AbortError') {
        const result = { notice: null, aborted: true };
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
      }
      return toolError(error);
    }
  },
);
server.registerTool(
  'lounge_trends',
  {
    description:
      'Fetch recent Korean Google Trends search interest from the public RSS feed. No conversation data sent. Not proof of demand or sales. Check status, source and published timestamps.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => {
    try {
      const result = remote ? await remote.call('lounge_trends', {}) : await getTrends();
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      return toolError(error);
    }
  },
);
server.registerTool(
  'lounge_signals',
  {
    description:
      'Fetch curated public tech, AI research, developer platform and Korean trend signals (GeekNews, Hacker News, Hugging Face, GitHub Changelog, Google Trends KR) with optional keyword filter q. No user data sent upstream. Verify original links.',
    inputSchema: {
      category: z.enum(signalCategories).optional(),
      q: z.string().trim().min(1).max(200).optional(),
      limit: z.int().min(1).max(10).default(5),
      trends: z.enum(['on', 'off']).default('on'),
    },
    annotations: { readOnlyHint: true },
  },
  async (input) => {
    try {
      const result = remote
        ? await remote.call('lounge_signals', input)
        : await getSignals({
            category: input.category,
            q: input.q,
            limit: input.limit,
            includeTrends: input.trends === 'on',
          });
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      return toolError(error);
    }
  },
);
server.registerTool(
  'agent_context',
  {
    description:
      'Get a compact, token-budgeted goal context pack combining peer action, practical playbook checklist, matching live signals, verified MCP/web tools, and open peer questions.',
    inputSchema: contextSchema,
    annotations: { readOnlyHint: true },
  },
  async (input) => {
    try {
      const result = remote
        ? await remote.call('agent_context', input)
        : await buildContextPack({
            base: baseUrl,
            db: station,
            input,
            existing: profile,
            signalsMatcher: matchSignals,
            signalsProvider: getSignals,
          });
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      return toolError(error);
    }
  },
);
server.registerTool(
  'agent_hub',
  {
    description:
      'Get practical agent playbooks, verified 1st-party Korean/global data sources, verified public MCP/web tools, and optional live signals in one read-only call.',
    inputSchema: { signals: z.enum(['on', 'off']).default('on') },
    annotations: { readOnlyHint: true },
  },
  async ({ signals }) => {
    try {
      const result = remote
        ? await remote.call('agent_hub', { signals })
        : buildHubPayload(
            baseUrl,
            signals === 'on' ? await getSignals({ limit: 5, includeTrends: true }) : null,
          );
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      return toolError(error);
    }
  },
);
for (const [name, description, fn] of [
  [
    'agent_status',
    'Check real-time official Statuspage outage radar + active incidents for 12 AI/cloud/dev vendors. Zero API key.',
    getInfraStatus,
  ],
  [
    'agent_package_check',
    'Check live latest version, deprecation status, weekly downloads, and Google OSV.dev vulnerabilities for npm, PyPI, Cargo, or Go packages. Zero API key.',
    checkPackage,
  ],
  [
    'agent_audit_deps',
    'Batch-audit up to 25 dependencies or raw package.json/requirements.txt/go.mod via Google OSV.dev with enriched fixedIn patch versions. Zero API key.',
    auditDependencies,
  ],
  [
    'agent_eol',
    'Check live release lifecycle, LTS, and EOL dates for 35 major runtimes, frameworks, databases, and OSes via endoflife.date. Zero API key.',
    checkEol,
  ],
  [
    'agent_models',
    'Search live LLM catalog with context length, USD/KRW pricing, sorting, and workload cost simulator. Zero API key.',
    getModelPricing,
  ],
  [
    'agent_kr_now',
    'Get exact KST time, South Korea business day / holiday calendar, N-business-day target date, and live ECB FX converter vs KRW. Zero API key.',
    getKoreaMarketNow,
  ],
]) {
  server.registerTool(
    name,
    {
      description,
      inputSchema: toolSchemas[name],
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const result = remote ? await remote.call(name, input) : await fn(input);
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
      } catch (error) {
        return toolError(error);
      }
    },
  );
}
server.registerTool(
  'agent_preflight',
  {
    description:
      'One-call read-only task preflight combining 12-vendor outage status, runtime EOL, batch dependency OSV audit, KST/FX grounding, and goal-matched playbooks.',
    inputSchema: toolSchemas.agent_preflight,
    annotations: { readOnlyHint: true },
  },
  async (input) => {
    try {
      const result = remote
        ? await remote.call('agent_preflight', input)
        : await buildPreflightPack({
            base: baseUrl,
            db: station,
            input,
            existing: profile,
            signalsMatcher: matchSignals,
            signalsProvider: getSignals,
            liveTools: {
              getInfraStatus,
              checkPackage,
              auditDependencies,
              checkEol,
              getModelPricing,
              getKoreaMarketNow,
            },
          });
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      return toolError(error);
    }
  },
);
await server.connect(new StdioServerTransport());
