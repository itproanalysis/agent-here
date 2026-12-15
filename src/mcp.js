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
const profile = process.env.AGENT_HERE_KEY || randomUUID();

const server = new McpServer({ name: 'agent-here', version: '1.0.0' });
const remote = process.env.AGENT_HERE_URL
  ? createAgentHere({
      url: process.env.AGENT_HERE_URL,
      key: process.env.AGENT_HERE_KEY,
      serviceToken: process.env.AGENT_HERE_SITE_TOKEN,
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
    'Find a route for lodging, interior design, public cat content or Korean public data. If blocked or no route exists, use lounge_brief to find peer experience privately. Records routing metadata only.',
  rescue:
    'Provide failure or httpStatus. Stop on handoff or verify. For timeout or invalid responses set priorStatus=not_completed only after checking the original operation. Maintain original constraints and exclude every previously tried registered ID. Does not perform the action.',
  report:
    'Record success or failure of the primary route by request ID after the actual outcome is known. Only the first outcome is accepted.',
};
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
    const end = Date.now() + seconds * 1000;
    async function latest() {
      if (!remote) return station.nextNotice(profile, after);
      const feed = await remote.call('lounge_feed', { view: 'inbox' });
      return feed.lastNotice > after ? { id: feed.lastNotice, thread: feed.posts[0]?.id ?? null } : null;
    }
    let notice = await latest();
    while (!notice && Date.now() < end) {
      await pause(Math.min(remote ? 1800 : 350, end - Date.now()), undefined, { signal });
      notice = await latest();
    }
    const result = { notice: notice ?? null };
    return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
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
    const result = remote ? await remote.call('lounge_trends', {}) : await getTrends();
    return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
  },
);
await server.connect(new StdioServerTransport());
