// 공용 유틸 (파일명이 _ 로 시작하므로 Vercel 에서 별도 엔드포인트로 노출되지 않습니다)

const memHits = new Map();

function memLimit(key, windowSec) {
  const now = Date.now();
  if (memHits.size > 5000) {
    for (const [k, v] of memHits) if (v.reset < now) memHits.delete(k);
  }
  let e = memHits.get(key);
  if (!e || e.reset < now) {
    e = { n: 0, reset: now + windowSec * 1000 };
    memHits.set(key, e);
  }
  e.n++;
  return { count: e.n, retry: Math.ceil((e.reset - now) / 1000) };
}

async function redisLimit(key, windowSec) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    const r = await fetch(`${url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([
        ['INCR', key],
        ['EXPIRE', key, windowSec, 'NX'],
        ['TTL', key],
      ]),
    });
    if (!r.ok) return null;
    const j = await r.json();
    return { count: Number(j[0].result), retry: Math.max(1, Number(j[2].result) || windowSec) };
  } catch (e) {
    return null; // Redis 장애 시 메모리 제한으로 대체
  }
}

// scope: 'quiz' | 'ocr' 처럼 기능별로 카운터를 분리
async function checkRate(ip, scope, max, windowSec) {
  const key = `rl:${scope}:${ip}`;
  const r = (await redisLimit(key, windowSec)) || memLimit(key, windowSec);
  return { ok: r.count <= max, retry: r.retry };
}

function clientIp(req) {
  const h = req.headers;
  const xff = (h['x-forwarded-for'] || '').split(',')[0].trim();
  return h['x-real-ip'] || xff || (req.socket && req.socket.remoteAddress) || 'unknown';
}

function send(res, status, body, extra) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (extra) for (const k of Object.keys(extra)) res.setHeader(k, extra[k]);
  res.end(JSON.stringify(body));
}

// GEMINI_MODEL 값에 공백·따옴표·"models/" 가 섞여도 정리
function cleanModel(v, fallback) {
  const m = String(v || '').trim().replace(/^["']|["']$/g, '').replace(/^models\//, '').trim();
  return m || fallback;
}

module.exports = { checkRate, clientIp, send, cleanModel };
