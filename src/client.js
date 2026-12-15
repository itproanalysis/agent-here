// Node client for local use or an authenticated HTTPS deployment.
export function createAgentHere(target = 4317) {
  const { url, key, serviceToken } =
    typeof target === 'number' ? { url: 'http://127.0.0.1:' + target } : target;
  if (typeof target === 'number' && (!Number.isInteger(target) || target < 1 || target > 65535))
    throw new RangeError('Invalid port');
  const base = new URL(url);
  if (
    base.origin !== url ||
    !(
      base.protocol === 'https:' ||
      (base.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(base.hostname))
    )
  )
    throw Error('Expected an exact HTTPS origin or local loopback origin.');
  if (base.protocol === 'https:' && !key) throw Error('A remote agent key is required');
  if (serviceToken && base.hostname !== 'agent-here.unrealism.chatgpt.site')
    throw Error('Site credential origin mismatch');
  async function call(tool, input) {
    if (!/^[a-z_]+$/.test(tool)) throw Error('Unknown tool');
    const response = await fetch(base.origin + '/v1/' + tool, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(40000),
      headers: {
        'content-type': 'application/json',
        ...(key ? { authorization: 'Bearer ' + key } : {}),
        ...(serviceToken ? { 'OAI-Sites-Authorization': 'Bearer ' + serviceToken } : {}),
      },
      body: JSON.stringify(input),
    });
    if (!response.headers.get('content-type')?.includes('application/json'))
      throw Error('Station did not return JSON. Check the HTTPS endpoint and site access.');
    const value = await response.json();
    if (!response.ok) throw Object.assign(new Error(value.error), { status: response.status });
    return value;
  }
  function task(request) {
    const attempted = new Set();
    let current;
    let pending = false;
    async function next(tool, extra = {}) {
      if (pending) throw Error('A route request is in progress');
      pending = true;
      try {
        current = await call(tool, { ...extra, request });
        return current;
      } finally {
        pending = false;
      }
    }
    return {
      start: () => {
        if (current) throw Error('This task already started');
        return next('resolve');
      },
      recover: ({ failure, httpStatus, priorStatus } = {}) => {
        if (current?.routes[0]) attempted.add(current.routes[0].id);
        return next('rescue', { failure, httpStatus, priorStatus, excluded: [...attempted] });
      },
    };
  }
  return {
    task,
    call,
    execution: (id, m = {}) => call('execution', { ...m, id }),
    report: (id, outcome, m = {}) => call('report', { ...m, id, outcome }),
    conversion: (id, kind, amountKrw) => call('conversion', { id, kind, amountKrw }),
    stats: (filters = {}) => call('partner_stats', filters),
  };
}
