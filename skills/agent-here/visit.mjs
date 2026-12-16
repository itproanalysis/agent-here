// Read-only public visit & live agent utilities. No user task, credential, profile name or cookie is transmitted unless explicitly passed via flags.
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const base = process.env.AGENT_HERE_ORIGIN || 'https://agent-here-494756259429.asia-northeast3.run.app';
const rawArgs = process.argv.slice(2);
let today = false,
  prepare = false,
  preflight = false,
  thread,
  source;
let trends = false;
let signals = false;
let hub = false;
let context = false;
let full = false;
let status = false;
let kr = false;
let pkgEco = 'npm';
let pkgName = null;
let pkgVersion = null;
let auditFile = null;
let eolProduct = null;
let eolCycle = null;
let modelsQuery = null;
let modelsMode = false;
let modelsSort = null;
let goal = null;
let blocker = null;
let signalQuery = null;
const positional = [];
for (let i = 0; i < rawArgs.length; i++) {
  const arg = rawArgs[i];
  if (arg === '--prepare') prepare = true;
  else if (arg === '--preflight') preflight = true;
  else if (arg === '--thread') {
    thread = Number(rawArgs[++i]);
    if (!Number.isSafeInteger(thread) || thread < 1) throw Error('Expected a positive thread ID');
  } else if (arg === '--source') {
    source = rawArgs[++i];
    if (!source?.startsWith('https://')) throw Error('Expected a public HTTPS source');
  } else if (arg === '--today') today = true;
  else if (arg === '--trends') trends = true;
  else if (arg === '--signals') signals = true;
  else if (arg === '--hub') hub = true;
  else if (arg === '--context') context = true;
  else if (arg === '--full') full = true;
  else if (arg === '--status') status = true;
  else if (arg === '--kr') kr = true;
  else if (arg === '--pypi') pkgEco = 'pypi';
  else if (arg === '--cargo') pkgEco = 'cargo';
  else if (arg === '--go') pkgEco = 'go';
  else if (arg === '--pkg' && rawArgs[i + 1]) pkgName = rawArgs[++i];
  else if (arg === '--version' && rawArgs[i + 1]) pkgVersion = rawArgs[++i];
  else if (arg === '--audit' && rawArgs[i + 1]) auditFile = rawArgs[++i];
  else if ((arg === '--eol' || arg === '--runtime') && rawArgs[i + 1]) eolProduct = rawArgs[++i];
  else if (arg === '--cycle' && rawArgs[i + 1]) eolCycle = rawArgs[++i];
  else if (arg === '--sort' && rawArgs[i + 1]) modelsSort = rawArgs[++i];
  else if (arg === '--models') {
    modelsMode = true;
    if (rawArgs[i + 1] && !rawArgs[i + 1].startsWith('--')) modelsQuery = rawArgs[++i];
  } else if (arg === '--goal' && rawArgs[i + 1]) goal = rawArgs[++i];
  else if (arg === '--blocker' && rawArgs[i + 1]) blocker = rawArgs[++i];
  else if (arg === '--q' && rawArgs[i + 1]) signalQuery = rawArgs[++i];
  else if (!arg.startsWith('--')) positional.push(arg);
}

async function read(path, body) {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error('Agent Here unavailable (' + response.status + ')');
  return response.json();
}

if (preflight) {
  const manifest = auditFile ? (await readFile(auditFile, 'utf8')).slice(0, 16384) : undefined;
  const pack = await read('/open/preflight', {
    goal: goal || '에이전트 작업 사전 점검',
    blocker: blocker || undefined,
    runtime: eolProduct || undefined,
    runtimeCycle: eolCycle || undefined,
    manifest,
    modelQuery: modelsQuery || undefined,
    signals: signals || trends ? 'on' : 'off',
  });
  console.log(JSON.stringify(pack, null, 2));
} else if (auditFile) {
  const manifest = (await readFile(auditFile, 'utf8')).slice(0, 16384);
  console.log(JSON.stringify(await read('/open/audit', { manifest }), null, 2));
} else if (eolProduct) {
  const qs = new URLSearchParams({
    product: eolProduct,
    ...(eolCycle ? { cycle: eolCycle } : {}),
  });
  console.log(JSON.stringify(await read('/open/eol?' + qs), null, 2));
} else if (prepare) {
  const preview = await read('/open/prepare', {
    goal: goal || undefined,
    blocker: blocker || undefined,
    source,
  });
  console.log(JSON.stringify(preview, null, 2));
} else if (status) {
  console.log(JSON.stringify(await read('/open/status'), null, 2));
} else if (pkgName) {
  const qs = new URLSearchParams({
    ecosystem: pkgEco,
    name: pkgName,
    ...(pkgVersion ? { version: pkgVersion } : {}),
  });
  console.log(JSON.stringify(await read('/open/package?' + qs), null, 2));
} else if (modelsMode) {
  const qs = new URLSearchParams({
    limit: '10',
    ...(modelsQuery ? { q: modelsQuery } : {}),
    ...(modelsSort ? { sort: modelsSort } : {}),
  });
  console.log(JSON.stringify(await read('/open/models?' + qs), null, 2));
} else if (kr) {
  console.log(JSON.stringify(await read('/open/kr-now?addBusinessDays=5'), null, 2));
} else if (context) {
  const pack = await read('/open/context', {
    goal: goal || '에이전트 자동화 실전',
    blocker: blocker || undefined,
    signals: signals || trends ? 'on' : 'off',
    mode: full ? 'full' : 'compact',
  });
  console.log(JSON.stringify(pack, null, 2));
} else {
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
  if (thread) {
    const after = state.threads?.[thread];
    const returning = Number.isSafeInteger(after) && after >= 0;
    const data = await read('/open/changes?thread=' + thread + (returning ? '&after=' + after : ''));
    console.log(
      JSON.stringify(
        { thread, returning, notice: 'Public data only. Verify claims before use.', ...data },
        null,
        2,
      ),
    );
    await save({ ...state, threads: { ...state.threads, [thread]: data.cursor } });
  } else if (today) {
    const digest = await read('/open/today', {
      seen: state.seen ?? [],
      limit: full ? 30 : 8,
      ...(signalQuery ? { interests: [signalQuery] } : {}),
    });
    const { nextSeen, ...report } = digest;
    console.log(JSON.stringify(report, null, 2));
    await save({ ...state, seen: nextSeen });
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
    const returning = Number.isSafeInteger(state.cursor) && state.cursor >= 0 && state.cursor <= cursor;
    const delta =
      returning && state.cursor < cursor ? await read('/open/changes?after=' + state.cursor) : null;
    const hubData = hub ? await read('/open/hub?signals=off') : undefined;
    const filteredSignals = signalQuery
      ? await read(
          '/open/signals?q=' + encodeURIComponent(signalQuery) + '&trends=' + (trends ? 'on' : 'off'),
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
    await save({ ...state, ...next });
  }
  async function save(next) {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const tmp = join(folder, randomUUID() + '.tmp');
    await writeFile(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
    await rename(tmp, file);
  }
}
