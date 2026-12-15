import { z } from 'zod';
const observation = z
  .strictObject({
    success: z.boolean(),
    recovery: z.enum(['not_needed', 'recovered', 'failed']),
    converted: z.boolean(),
    durationMs: z.int().min(0).max(86400000),
    costKrw: z.int().min(0).max(1e9),
  })
  .refine(
    (o) =>
      (!o.converted || o.success) &&
      (o.recovery === 'not_needed' || o.success === (o.recovery === 'recovered')),
  );
const input = z
  .array(
    z.strictObject({
      caseId: z.string().trim().min(1).max(80),
      model: z.string().trim().min(1).max(100),
      baseline: observation,
      station: observation,
    }),
  )
  .min(1);
export function evaluate(data) {
  const pairs = input.parse(data);
  const models = new Map(),
    keys = new Set();
  for (const pair of pairs) {
    const key = JSON.stringify([pair.model, pair.caseId]);
    if (keys.has(key)) throw Error('동일한 요청과 모델 쌍을 중복 입력했습니다.');
    keys.add(key);
    if (!models.has(pair.model)) models.set(pair.model, []);
    models.get(pair.model).push(pair);
  }
  return Array.from(models, ([model, group]) => {
    function metrics(arm) {
      const samples = group.map((p) => p[arm]),
        recoveries = samples.filter((o) => o.recovery !== 'not_needed');
      const mean = (k) => samples.reduce((sum, o) => sum + Number(o[k]), 0) / samples.length;
      return {
        success: mean('success'),
        recovery: recoveries.length
          ? recoveries.filter((o) => o.recovery === 'recovered').length / recoveries.length
          : null,
        converted: mean('converted'),
        durationMs: mean('durationMs'),
        costKrw: mean('costKrw'),
      };
    }
    const baseline = metrics('baseline'),
      station = metrics('station');
    const delta = Object.fromEntries(
      Object.entries(station).map(([k, v]) => [
        k,
        v === null || baseline[k] === null ? null : v - baseline[k],
      ]),
    );
    return { model, cases: group.length, baseline, station, delta };
  });
}
