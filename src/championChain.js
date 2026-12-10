// Zoo Toss — baca satu NFT Champion (kontrak ZooTossChampions, Base Sepolia) langsung dari browser.
//
// Dipakai tombol "To Frame": Champion Frame tidak punya Wi-Fi, jadi halaman inilah yang membaca apa yang tersimpan
// di chain (hewan, mutasi, jumlah menang saat mint, tanggal mint, pemilik sekarang) lalu mengirimkannya lewat kabel.
// Hanya pertanyaan publik (eth_call) ke RPC publik; tidak butuh wallet, tidak menulis apa pun, tidak lewat server game.
// Kedua RPC ada di connect-src pada vercel.json.
import { BASE_SEPOLIA_CONFIG, NFT_CONTRACT_ADDRESS } from './web3Config.js';

/** Dicoba berurutan; yang berikutnya dipakai kalau yang satu tidak menjawab. */
export const CHAMPION_RPCS = [...BASE_SEPOLIA_CONFIG.rpcUrls, 'https://base-sepolia.gateway.tenderly.co'];

const SEL_OWNER_OF = '0x6352211e'; // ownerOf(uint256)
const SEL_CHAMPION = '0x6080d841'; // champion(uint256)

/** Kata 32 byte pada offset byte `at` dari hex (tanpa "0x") sebagai angka; melempar kalau di luar data / terlalu besar. */
function word(hex, at) {
  const part = hex.slice(at * 2, at * 2 + 64);
  if (part.length !== 64) throw new Error('chain');
  const n = BigInt(`0x${part}`);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('chain');
  return Number(n);
}

/** String ABI (panjang + byte) pada offset byte `at`. */
function textAt(hex, at) {
  const n = word(hex, at);
  if (n > 256) throw new Error('chain');
  const body = hex.slice((at + 32) * 2, (at + 32 + n) * 2);
  if (body.length !== n * 2) throw new Error('chain');
  const bytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) bytes[i] = parseInt(body.slice(i * 2, i * 2 + 2), 16);
  return new TextDecoder().decode(bytes);
}

/**
 * Jawaban champion(tokenId): ChampionData { animalId, name, rarity, mutation, wins, mintedAt, animalKey }.
 * @param {string} result hex dari eth_call
 */
export function decodeChampion(result) {
  const hex = String(result || '').replace(/^0x/, '');
  if (!/^[0-9a-fA-F]*$/.test(hex)) throw new Error('chain');
  const base = word(hex, 0); // letak struct (struct dengan string = tipe dinamis)
  const text = (k) => textAt(hex, base + word(hex, base + 32 * k));
  return { animalId: text(0), name: text(1), rarity: text(2), mutation: text(3), wins: word(hex, base + 128), mintedAt: word(hex, base + 160) };
}

/** Satu eth_call ke kontrak NFT. `{ result }`, atau `{ reverted: true }` kalau kontrak menolak (token tidak ada). */
async function ethCall(data, { fetch, rpcs, contract }) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: contract, data }, 'latest'] });
  for (const url of rpcs) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(12_000) });
      if (!res.ok) continue;
      const answer = await res.json();
      if (typeof answer?.result === 'string') return { result: answer.result };
      if (answer?.error?.code === 3 || /revert/i.test(String(answer?.error?.message || ''))) return { reverted: true };
    } catch { /* RPC ini tidak bisa dihubungi: coba yang berikutnya */ }
  }
  throw new Error('chain');
}

/**
 * NFT Champion `tokenId` seperti yang ada di chain sekarang.
 * @param {number | string} tokenId
 * @param {{ fetch?: typeof fetch, rpcs?: string[], contract?: string }} [opts] untuk tes
 * @returns {Promise<{ id: number, animalId: string, name: string, rarity: string, mutation: string, wins: number, mintedAt: number, owner: string }>}
 * @throws {Error} pesan 'no-token' (token tidak ada) atau 'chain' (RPC tidak menjawab / jawaban tak terbaca)
 */
export async function readChampion(tokenId, { fetch = globalThis.fetch, rpcs = CHAMPION_RPCS, contract = NFT_CONTRACT_ADDRESS } = {}) {
  const id = Number(tokenId);
  if (!Number.isInteger(id) || id <= 0 || !contract) throw new Error('no-token');
  const arg = id.toString(16).padStart(64, '0');
  const opts = { fetch, rpcs, contract };
  const [owner, data] = await Promise.all([ethCall(SEL_OWNER_OF + arg, opts), ethCall(SEL_CHAMPION + arg, opts)]);
  if (owner.reverted || data.reverted) throw new Error('no-token');
  const ownerHex = owner.result.replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(ownerHex)) throw new Error('chain');
  return { id, ...decodeChampion(data.result), owner: `0x${ownerHex.slice(24).toLowerCase()}` };
}
