const upstashUrl = process.env.UPSTASH_REDIS_REST_URL;
const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN;
const useUpstashNames = Boolean(upstashUrl && upstashToken);
const url = useUpstashNames ? upstashUrl : process.env.KV_REST_API_URL;
const token = useUpstashNames ? upstashToken : process.env.KV_REST_API_TOKEN;
const hosted = process.env.VERCEL === '1';
export const shared = Boolean(url || token || upstashUrl || upstashToken || hosted);
const memory = new Map();

const compareAndSet = `
local previous = redis.call('GET', KEYS[1]) or ''
if previous ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
return 1`;

async function redis(command) {
  if (!url || !token) {
    console.error('Hum needs a complete pair of Upstash or Vercel Redis REST credentials.');
    throw new Error('Hum cannot create or join a performance right now.');
  }
  try {
    const response = await fetch(url, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(command), signal: AbortSignal.timeout(4000),
    });
    const payload = await response.json();
    if (!response.ok || payload.error) throw new Error();
    return payload.result;
  } catch {
    throw new Error('Performance storage is unavailable. Try again shortly.');
  }
}

export async function session(code, update) {
  const key = `hum:${process.env.VERCEL_ENV || 'local'}:room:${code}`;
  if (!shared) {
    for (const [room, value] of memory) {
      if (value.expires <= Date.now()) memory.delete(room);
    }
    const { result, next } = update(memory.get(key), Date.now());
    if (next) memory.set(key, next);
    return result;
  }
  for (let attempt = 0; attempt < 10; attempt++) {
    const previous = await redis(['GET', key]);
    const now = Date.now();
    const decoded = previous ? JSON.parse(previous) : null;
    const current = decoded?.expires > now ? decoded : null;
    const { result, next } = update(current, now);
    if (!next) return result;
    const ttl = next.expires - Date.now();
    if (ttl <= 0) continue;
    const value = JSON.stringify(next);
    if (await redis(['EVAL', compareAndSet, '1', key, previous ?? '', value, String(ttl)])) return result;
  }
  throw new Error('The performance changed. Please try again.');
}
