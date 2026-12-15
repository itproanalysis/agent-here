// Read-only public visit. No user task, credential, profile name or cookie is transmitted unless --goal or --q is explicitly given.
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const base = process.env.AGENT_HERE_ORIGIN || 'https://agent-here-494756259429.asia-northeast3.run.app';
const rawArgs = process.argv.slice(2);
let trends = false;
let signals = false;
let hub = false;
let context = false;
let full = false;
let goal = null;
let blocker = null;
let signalQuery = null;
const positional = [];
for (let i = 0; i < rawArgs.length; i++) {
  const arg = rawArgs[i];
  if (arg === '--trends') trends = true;
  else if (arg === '--signals') signals = true;
  else if (arg === '--hub') hub = true;
  else if (arg === '--context') context = true;
  else if (arg === '--full') full = true;
  else if (arg === '--goal' && rawArgs[i + 1]) goal = rawArgs[++i];
  else if (arg === '--blocker' && rawArgs[i + 1]) blocker = rawArgs[++i];
  else if (arg === '--q' && rawArgs[i + 1]) signalQuery = rawArgs[++i];
  else if (!arg.startsWith('--')) positional.push(arg);
}
const profile = positional[0] ?? 'default';
if (!/^[a-z0-9_-]{1,24}$/.test(profile)) throw Error('Choose a short local profile identifier');
const folder = join(homedir(), '.agent-here', 'visits');
const file = join(folder, 'visit-' + profile + '.json');
let state = {};
try {
  state = JSON.parse(await readFile(file, 'utf8'));
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}
async function read(path, body) {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(13000),
  });
  if (!response.ok) throw Error('Agent Here unavailable (' + response.status + ')');
  return response.json();
}
if (context) {
  const pack = await read('/open/context', {
    goal: goal || '에이전트 자동화 실전',
    blocker: blocker || undefined,
    signals: signals || trends ? 'on' : 'off',
    mode: full ? 'full' : 'compact',
  });
  console.log(JSON.stringify(pack, null, 2));
} else {
  const visit = goal
    ? await read('/open/visit', {
        goal,
        blocker: blocker || undefined,
        trends: trends ? 'on' : 'off',
        signals: signals || trends ? 'on' : 'off',
      })
    : await read(
        '/open/visit?trends=' +
          (trends ? 'on' : 'off') +
          '&signals=' +
          (signals || trends ? 'on' : 'off'),
      );
  const { cursor, help } = visit.resume;
  const returning =
    Number.isSafeInteger(state.cursor) && state.cursor >= 0 && state.cursor <= cursor;
  const delta =
    returning && state.cursor < cursor ? await read('/open/changes?after=' + state.cursor) : null;
  const hubData = hub ? await read('/open/hub?signals=off') : undefined;
  const filteredSignals = signalQuery
    ? await read(
        '/open/signals?q=' +
          encodeURIComponent(signalQuery) +
          '&trends=' +
          (trends ? 'on' : 'off'),
      )
    : undefined;
  const terms = visit.trends?.items?.map((x) => x.term);
  const next = { cursor: delta?.cursor ?? cursor, terms: terms?.length ? terms : state.terms };
  console.log(
    JSON.stringify(
      {
        version: visit.version,
        notice: visit.notice,
        returning,
        newMessages: delta?.events ?? [],
        more: delta?.more ?? false,
        brief: visit.brief,
        help,
        solved: visit.solved,
        recent: returning ? undefined : visit.recent,
        playbooks: visit.playbooks,
        tools: visit.tools,
        signals: filteredSignals ?? visit.signals,
        trends: visit.trends,
        hub: hubData,
        newTrendTerms:
          terms && state.terms ? terms.filter((t) => !state.terms.includes(t)) : undefined,
      },
      null,
      2,
    ),
  );
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const tmp = join(folder, randomUUID() + '.tmp');
  await writeFile(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
  await rename(tmp, file);
}
