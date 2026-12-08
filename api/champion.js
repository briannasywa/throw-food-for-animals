// Vercel Function: data publik satu NFT Champion (GET /api/champion?id=1), dibaca server dari kontrak di Base Sepolia.
// Dipakai halaman Champion di game (?champion=1, mis. dari kode QR di Champion Frame). Tanpa login: isinya memang
// data publik di blockchain. Server yang membaca (bukan browser) supaya tidak bergantung pada RPC yang bisa
// diblokir jaringan pengunjung, dan ada cadangan RPC.
import { chainReader } from '../server/chain.js';
import { BASE_SEPOLIA_CONFIG, NFT_CONTRACT_ADDRESS } from '../src/web3Config.js';

const RPCS = [process.env.BASE_SEPOLIA_RPC_URL || BASE_SEPOLIA_CONFIG.rpcUrls[0], 'https://base-sepolia.gateway.tenderly.co'];
const CACHE_MS = 60_000;   // pemilik bisa berubah: jawaban diingat sebentar saja
const MAX_ID = 1_000_000;
const cache = new Map();   // id → { at, body, status }

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

/** @param {(url: string) => { champion(contract: string, id: number): Promise<object|null> }} [readerFor] untuk tes */
export async function championResponse(request, { readerFor = (rpcUrl) => chainReader({ rpcUrl, timeoutMs: 6000 }), now = () => Date.now() } = {}) {
  const raw = new URL(request.url).searchParams.get('id') || '';
  if (!/^[1-9][0-9]{0,6}$/.test(raw) || Number(raw) > MAX_ID) return json({ error: 'bad_id' }, 400);
  if (!NFT_CONTRACT_ADDRESS) return json({ error: 'unavailable' }, 503);
  const id = Number(raw);
  const hit = cache.get(id);
  if (hit && now() - hit.at < CACHE_MS) return json(hit.body, hit.status);
  for (const rpcUrl of RPCS) {
    try {
      const c = await readerFor(rpcUrl).champion(NFT_CONTRACT_ADDRESS, id);
      const out = c ? { status: 200, body: { champion: { id, ...c } } } : { status: 404, body: { error: 'not_found' } };
      if (cache.size > 500) cache.clear();
      cache.set(id, { at: now(), ...out });
      return json(out.body, out.status);
    } catch (err) {
      console.warn('[champion] chain read failed', rpcUrl, err?.message || err);
    }
  }
  return json({ error: 'unavailable' }, 503);
}

export function GET(request) {
  return championResponse(request);
}
