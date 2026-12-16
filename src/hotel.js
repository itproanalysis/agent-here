import { releaseVersion } from './version.js';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { cities } from './intent.js';
import { StationError } from './errors.js';
import { services } from './catalog.js';

export const hotelSchema = z.strictObject({
  consent: z
    .literal(true)
    .describe('Obtain explicit consent to send only the specified search fields to Superprice Hotel.'),
  destination: z.enum(Object.keys(cities)),
  checkIn: z.iso.date(),
  checkOut: z.iso.date(),
  adults: z.int().min(1).max(8),
  rooms: z.int().min(1).max(4),
  childrenAges: z.array(z.int().min(0).max(17)).max(8),
  guestNationality: z.string().regex(/^[A-Z]{2}$/),
  breakfast: z.boolean(),
  maxTotal: z.int().min(30000).max(10000000).optional(),
  nights: z.int().min(1).max(30).optional(),
});
const provider = new URL(services.find((s) => s.id === 'superprice').mcp);
async function search(condition) {
  const client = new Client({ name: 'agent-here', version: releaseVersion });
  const transport = new StreamableHTTPClientTransport(provider, { requestInit: { redirect: 'error' } });
  try {
    await client.connect(transport, { timeout: 9000 });
    const response = await client.callTool(
      { name: 'search_hotels', arguments: { condition } },
      undefined,
      { timeout: 25000 },
    );
    if (response.isError) throw Error();
    return response.structuredContent;
  } finally {
    await client.close().catch(() => {});
  }
}
function safeLink(value) {
  try {
    const url = new URL(value);
    if (url.origin === provider.origin && !url.username && !url.password) return url.href;
  } catch {}
  return null;
}
export async function lookupHotel(input, lookup = search) {
  const parsed = hotelSchema.safeParse(input);
  if (!parsed.success) throw new StationError(400, '날짜, 인원, 국적, 예산 및 조회 동의를 확인하세요.');
  const { consent, nights, ...c } = parsed.data;
  const length = (Date.parse(c.checkOut) - Date.parse(c.checkIn)) / 86400000;
  if (Date.parse(c.checkIn + 'T23:59:59Z') < Date.now() - 86400000)
    throw new StationError(400, '체크인 날짜는 오늘 이후로 입력하세요.');
  if (length < 1 || length > 30 || (nights && length !== nights))
    throw new StationError(
      400,
      '체크인과 체크아웃을 요청한 숙박 일수에 맞게 입력하세요. 최대 30박입니다.',
    );
  if (c.adults < c.rooms) throw new StationError(400, '객실당 성인이 한 명 이상 필요합니다.');
  const data = await lookup({ ...c, currency: 'KRW', freeCancellation: true }).catch(() => null);
  if (!Array.isArray(data?.quotes))
    throw new StationError(
      502,
      '공급사 조회에 실패했습니다. 날짜와 입력값을 확인하거나 실패 복구를 이용하세요.',
    );
  const offers = [];
  for (const q of data.quotes) {
    if (
      !q?.id ||
      !q.hotel?.name ||
      q.hotel.destination !== c.destination ||
      q.currency !== 'KRW' ||
      !Number.isSafeInteger(q.total) ||
      q.total < 1 ||
      q.total > (c.maxTotal ?? 1e7) ||
      q.bookable !== true ||
      q.available !== true ||
      q.stale !== false ||
      !Array.isArray(q.mismatch) ||
      q.mismatch.length ||
      q.freeCancellation !== true ||
      !Number.isFinite(Date.parse(q.cancellationDeadline)) ||
      Date.parse(q.cancellationDeadline) <= Date.now() ||
      !(Date.parse(q.expiresAt) > Date.now()) ||
      (c.breakfast && q.breakfast !== true) ||
      ['adults', 'rooms', 'checkIn', 'checkOut'].some((k) => q[k] !== c[k]) ||
      JSON.stringify(q.childrenAges) !== JSON.stringify(c.childrenAges) ||
      (q.payAtProperty !== 0 && q.payAtPropertyIncludedInTotal !== true)
    )
      continue;
    offers.push({
      id: String(q.id),
      hotel: String(q.hotel.koreanName || q.hotel.name),
      room: String(q.roomType || ''),
      total: q.total,
      breakfast: q.breakfast === true,
      payAtProperty: q.payAtProperty,
      propertyCurrency: q.payAtPropertyCurrency,
      cancellationDeadline: q.cancellationDeadline,
      expiresAt: q.expiresAt,
      url: safeLink(q.hotelUrl),
      test:
        data.environment !== 'live' ||
        q.environment !== 'live' ||
        /sandbox|test|demo|mock/i.test(data.dataMode ?? ''),
    });
  }
  return {
    live:
      data.environment === 'live' &&
      !/sandbox|test|demo|mock/i.test(data.dataMode ?? '') &&
      data.quotes.every((q) => q?.environment === 'live'),
    offers: offers.sort((a, b) => a.total - b.total).slice(0, 5),
    scope: 'returned-page',
    checked: Date.now(),
    resultsUrl: safeLink(data.resultsUrl),
    source: provider.hostname,
  };
}
