import { timingSafeEqual } from 'node:crypto';

const HEX64 = /^[a-f0-9]{64}$/;

// Constant-time comparison for SHA-256 hex digests.
export function sameDigest(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !HEX64.test(a) || !HEX64.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

// Strip ASCII control characters, Trojan-Source Bidi overrides, and Unicode non-characters.
export function stripUnsafeUnicode(value) {
  return String(value ?? '')
    .toWellFormed()
    .replace(
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069\ufffe\uffff]/g,
      '',
    );
}

// OWASP-safe inline JSON serializer for <script type="application/ld+json">.
export function safeJsonLd(obj) {
  const escaped = JSON.stringify(obj).replace(/[<>&\u2028\u2029]/g, (ch) => {
    switch (ch) {
      case '<':
        return '\\u003c';
      case '>':
        return '\\u003e';
      case '&':
        return '\\u0026';
      case '\u2028':
        return '\\u2028';
      case '\u2029':
        return '\\u2029';
      default:
        return ch;
    }
  });
  return '<script type="application/ld+json">' + escaped + '</script>';
}

// Stream-bounded upstream reader to prevent OOM DoS from oversized third-party responses.
export async function readBoundedText(res, maxBytes) {
  const declared = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel?.().catch(() => {});
    throw Object.assign(Error('Upstream response too large'), { code: 'UPSTREAM_TOO_LARGE' });
  }
  if (!res.body?.getReader) {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes)
      throw Object.assign(Error('Upstream response too large'), { code: 'UPSTREAM_TOO_LARGE' });
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw Object.assign(Error('Upstream response too large'), { code: 'UPSTREAM_TOO_LARGE' });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

export async function readBoundedJson(res, maxBytes) {
  return JSON.parse(await readBoundedText(res, maxBytes));
}

// Extract normalized client IP safely behind Cloud Run / GFE proxy.
export function extractClientIp(req, trustProxy) {
  let raw = req.socket?.remoteAddress || 'unknown';
  if (trustProxy && typeof req.headers?.['x-forwarded-for'] === 'string') {
    const parts = req.headers['x-forwarded-for']
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length) raw = parts.at(-1);
  }
  return String(raw)
    .replace(/^::ffff:/i, '')
    .slice(0, 64);
}

// Detect high-entropy 43-char base64url secrets (e.g., Agent Here keys) without blocking normal URL slugs.
export function hasSecretToken(serialized) {
  for (const m of serialized.matchAll(/(?:^|[^A-Za-z0-9_-])([A-Za-z0-9_-]{43})(?:$|[^A-Za-z0-9_-])/g)) {
    const tok = m[1];
    const hasUpper = /[A-Z]/.test(tok);
    const hasLower = /[a-z]/.test(tok);
    const hasDigit = /\d/.test(tok);
    const hasHyphen = tok.includes('-');
    if (hasUpper && hasLower && hasDigit) return true;
    if (!hasHyphen && hasDigit && (hasUpper || hasLower)) return true;
  }
  return false;
}

export const sensitivePattern =
  /(?:-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{18,}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|sk-[\w-]{25,}|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|hf_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{30,}|pypi-[A-Za-z0-9_-]{30,}|pplx-[A-Za-z0-9]{30,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^/\s:@]+:[^/\s@]+@|[\w.+-]+@[\w.-]+\.[a-z]{2,}|01[016789][- ]?\d{3,4}[- ]?\d{4}|\b\d{6}-[1-4]\d{6}\b)/i;

export function hasSensitiveSecret(serialized) {
  return hasSecretToken(serialized) || sensitivePattern.test(serialized);
}

const VERIFY_TOKEN = /^[A-Za-z0-9._-]{8,128}$/;
const GOOGLE_FILE = /^google[a-f0-9]{16}\.html$/;
const NAVER_FILE = /^naver[a-f0-9]{16,40}\.html$/;

// Render validated search-engine ownership meta tags (Google Search Console, Naver Search Advisor, Bing Webmaster).
export function siteVerificationMeta(env = process.env) {
  const entries = [
    ['google-site-verification', env?.GOOGLE_SITE_VERIFICATION],
    ['naver-site-verification', env?.NAVER_SITE_VERIFICATION],
    ['msvalidate.01', env?.BING_SITE_VERIFICATION],
  ];
  const tags = [];
  for (const [name, raw] of entries) {
    if (!raw) continue;
    for (const part of String(raw).split(',')) {
      const token = part.trim();
      if (VERIFY_TOKEN.test(token)) {
        tags.push(`<meta name="${name}" content="${token}">`);
      }
    }
  }
  return tags.join('\n');
}

// Serve optional static ownership HTML file (/google<hex>.html or /naver<hex>.html) when configured via env.
export function siteVerificationFile(pathname, env = process.env) {
  const g = String(env?.GOOGLE_SITE_VERIFICATION_FILE ?? '').trim();
  if (g && GOOGLE_FILE.test(g) && pathname === '/' + g) {
    return ['text/html; charset=utf-8', `google-site-verification: ${g}\n`];
  }
  const n = String(env?.NAVER_SITE_VERIFICATION_FILE ?? '').trim();
  if (n && NAVER_FILE.test(n) && pathname === '/' + n) {
    return ['text/html; charset=utf-8', `naver-site-verification: ${n}\n`];
  }
  return null;
}
