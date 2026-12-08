// Zoo Toss — baca toko USDC (Base Sepolia) dari server game lewat JSON-RPC biasa (eth_getCode / eth_call).
//
// Tanpa ethers di server: function lebih kecil & cepat dimuat, dan tidak ikut membawa dependensi ethers v5 yang
// ditandai npm audit (ws, elliptic). Hanya dua fungsi view yang dibaca, jadi encode/decode ABI-nya ditulis tangan:
//   getPlayerInventory(address) → (uint256 powerBuff, uint256 legendaryBaits)
//   items(uint256)              → (string name, uint256 priceUsdc, uint256 quantity, bool active)
// Selector dicek terhadap ethers di tests/unit/chain.test.mjs.

export const SELECTORS = {
  getPlayerInventory: '0xe072bd10',
  items: '0xbfb231d2',
  tokenOfAnimal: '0x4029f264', // ZooTossChampions.tokenOfAnimal(bytes32)
  purchasedUnits: '0x8745f657', // ZooTossShop v2 purchasedUnits(address,uint256)
  champion: '0x6080d841', // ZooTossChampions.champion(uint256) → ChampionData
  ownerOf: '0x6352211e', // ERC-721 ownerOf(uint256)
};

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const MAX = BigInt(Number.MAX_SAFE_INTEGER);

/** Kata ke-i (32 byte) dari hasil eth_call sebagai BigInt; null kalau tidak ada. */
function word(hex, i) {
  const w = typeof hex === 'string' ? hex.slice(2 + i * 64, 2 + (i + 1) * 64) : '';
  return /^[0-9a-fA-F]{64}$/.test(w) ? BigInt(`0x${w}`) : null;
}
const toNum = (b) => Number(b > MAX ? MAX : b);

/** String ABI di offset byte `at` (kata panjang, lalu isinya). Hanya karakter yang diizinkan kontrak; null kalau rusak. */
function textAt(hex, at) {
  const len = word(hex, at / 32);
  if (!Number.isInteger(at / 32) || len === null || len > 64n) return null;
  const raw = hex.slice(2 + (at + 32) * 2, 2 + (at + 32 + Number(len)) * 2);
  if (raw.length !== Number(len) * 2) return null;
  const text = Buffer.from(raw, 'hex').toString('latin1');
  return /^[A-Za-z0-9 _.-]*$/.test(text) ? text : null;
}

/** Hasil champion(tokenId): tuple dinamis (4 string, wins, mintedAt, animalKey). null kalau bentuknya tidak cocok. */
export function decodeChampion(hex) {
  const base = word(hex, 0);
  if (base === null || base > 4096n || base % 32n) return null;
  const b = Number(base) / 32;
  const offs = [0, 1, 2, 3].map((i) => word(hex, b + i));
  const wins = word(hex, b + 4), mintedAt = word(hex, b + 5);
  if (offs.some((o) => o === null || o > 8192n || o % 32n) || wins === null || mintedAt === null) return null;
  const [animalId, name, rarity, mutation] = offs.map((o) => textAt(hex, Number(base) + Number(o)));
  if (!animalId || !name || rarity === null || mutation === null) return null;
  return { animalId, name, rarity, mutation, wins: toNum(wins), mintedAt: toNum(mintedAt) };
}

/**
 * @param {object} opts
 * @param {string} opts.rpcUrl
 * @param {typeof fetch} [opts.fetchImpl]
 * @param {number} [opts.timeoutMs]
 * @returns {{ inventory(shop: string, wallet: string): Promise<{ powerUnits: number, baitUnits: number, powerPerBuy: number } | null> }}
 */
export function chainReader({ rpcUrl, fetchImpl = (...a) => fetch(...a), timeoutMs = 8000 }) {
  let id = 0;
  async function rpc(method, params) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        signal: ctrl.signal,
      });
      const body = await res.json();
      if (body.error) throw new Error(`rpc ${method}: ${body.error.message || body.error.code}`);
      return body.result;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    /** Pembelian wallet ini di toko ini, atau null kalau di alamat itu tidak ada kontrak. */
    async inventory(shop, wallet) {
      if (!ADDRESS_RE.test(shop) || !ADDRESS_RE.test(wallet)) throw new Error('bad address');
      const code = await rpc('eth_getCode', [shop, 'latest']);
      if (!code || code === '0x') return null;
      const walletArg = wallet.toLowerCase().slice(2).padStart(64, '0');
      const itemArg = (1).toString(16).padStart(64, '0');
      const [inv, item] = await Promise.all([
        rpc('eth_call', [{ to: shop, data: SELECTORS.getPlayerInventory + walletArg }, 'latest']),
        rpc('eth_call', [{ to: shop, data: SELECTORS.items + itemArg }, 'latest']),
      ]);
      const power = word(inv, 0), baits = word(inv, 1), perBuy = word(item, 2);
      if (power === null || baits === null) throw new Error('unexpected getPlayerInventory result');
      return { powerUnits: toNum(power), baitUnits: toNum(baits), powerPerBuy: (perBuy !== null && toNum(perBuy)) || 100 };
    },

    /**
     * Unit yang pernah dibeli wallet ini per item (toko v2: purchasedUnits). Toko v1 tidak punya fungsi ini →
     * error (pemanggil melewati toko itu). @returns {Promise<Record<number, number>>}
     */
    async purchasedUnits(shop, wallet, itemIds) {
      if (!ADDRESS_RE.test(shop) || !ADDRESS_RE.test(wallet)) throw new Error('bad address');
      const walletArg = wallet.toLowerCase().slice(2).padStart(64, '0');
      const out = {};
      await Promise.all(itemIds.map(async (id) => {
        if (!Number.isInteger(id) || id <= 0) throw new Error('bad item id');
        const res = await rpc('eth_call', [{ to: shop, data: SELECTORS.purchasedUnits + walletArg + id.toString(16).padStart(64, '0') }, 'latest']);
        const units = word(res, 0);
        if (units === null) throw new Error('unexpected purchasedUnits result');
        out[id] = toNum(units);
      }));
      return out;
    },

    /**
     * Data NFT Champion + pemiliknya saat ini, atau null kalau token itu tidak ada (kontrak me-revert).
     * @returns {Promise<{ animalId, name, rarity, mutation, wins, mintedAt, owner } | null>}
     */
    async champion(contract, tokenId) {
      if (!ADDRESS_RE.test(contract) || !Number.isInteger(tokenId) || tokenId <= 0) throw new Error('bad argument');
      const arg = tokenId.toString(16).padStart(64, '0');
      let data, owner;
      try {
        [data, owner] = await Promise.all([
          rpc('eth_call', [{ to: contract, data: SELECTORS.champion + arg }, 'latest']),
          rpc('eth_call', [{ to: contract, data: SELECTORS.ownerOf + arg }, 'latest']),
        ]);
      } catch (err) {
        if (/revert/i.test(err?.message || '')) return null; // ERC721NonexistentToken
        throw err;
      }
      const c = decodeChampion(data);
      const who = word(owner, 0);
      if (!c || who === null) throw new Error('unexpected champion result');
      return { ...c, owner: `0x${who.toString(16).padStart(40, '0')}` };
    },

    /** Token NFT Champion untuk animalKey ini (0 = belum di-mint). */
    async tokenOfAnimal(contract, key) {
      if (!ADDRESS_RE.test(contract) || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('bad argument');
      const out = await rpc('eth_call', [{ to: contract, data: SELECTORS.tokenOfAnimal + key.slice(2).toLowerCase() }, 'latest']);
      const id = word(out, 0);
      if (id === null) throw new Error('unexpected tokenOfAnimal result');
      return toNum(id);
    },
  };
}
