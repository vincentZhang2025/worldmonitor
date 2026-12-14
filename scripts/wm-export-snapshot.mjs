// Runs inside a GitHub Actions runner, after the market seed scripts have filled
// a throwaway Redis through the repo's own REST proxy. Dumps every market:* key
// as one JSON file so the local install can replay them verbatim — no schema
// knowledge needed here, and nothing is reinterpreted in transit.
const REST_URL = process.env.WM_LOCAL_REST_URL || 'http://127.0.0.1:8080';
const TOKEN = process.env.WM_LOCAL_REST_TOKEN || 'ci-token';
const PATTERN = process.env.WM_EXPORT_PATTERN || 'market:*';

async function cmd(args) {
  const res = await fetch(REST_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json();
  if (data.error) throw new Error(`${args[0]} failed: ${data.error}`);
  return data.result;
}

const keys = [];
let cursor = '0';
do {
  const page = await cmd(['SCAN', cursor, 'MATCH', PATTERN, 'COUNT', '200']);
  cursor = String(page[0]);
  for (const k of page[1]) keys.push(k);
} while (cursor !== '0');

const values = {};
const ttls = {};
for (const key of keys) {
  values[key] = await cmd(['GET', key]);
  try {
    ttls[key] = Number(await cmd(['TTL', key])) || 0;
  } catch {
    ttls[key] = 0;
  }
}

const snapshot = {
  generatedAt: new Date().toISOString(),
  source: 'github-actions',
  pattern: PATTERN,
  keys: values,
  ttl: ttls,
};

const { writeFileSync, mkdirSync } = await import('node:fs');
mkdirSync('data', { recursive: true });
writeFileSync('data/wm-market-snapshot.json', JSON.stringify(snapshot), 'utf8');
console.log(`exported ${keys.length} keys (${JSON.stringify(values).length} bytes)`);
