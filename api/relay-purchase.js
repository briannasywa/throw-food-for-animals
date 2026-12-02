// Vercel Function: relayer pembelian USDC tanpa ETH (POST /api/relay-purchase).
//
// Pemain hanya menandatangani izin USDC ReceiveWithAuthorization (EIP-3009) sebesar harga item ke kontrak toko.
// Fungsi ini memeriksa tanda tangan lewat simulasi (eth_call, gratis), lalu mengirim
// ZooTossShop.buyItemWithAuthorization dan membayar gas dari wallet relayer. Item tetap masuk ke pembeli,
// USDC tetap dari pembeli: relayer hanya membayar gas (± 0.000001 ETH per pembelian di Base Sepolia).
//
// Env (Vercel → Settings → Environment Variables, tandai Sensitive):
//   RELAYER_PRIVATE_KEY   kunci wallet relayer (wallet khusus, isi ETH Base Sepolia dari faucet). Wajib.
//   BASE_SEPOLIA_RPC_URL  opsional, default https://sepolia.base.org
//   SHOP_CONTRACT_ADDRESS opsional, hanya untuk tes lokal; default dari src/web3Config.js
// GET /api/relay-purchase → status relayer (alamat & saldo ETH), untuk dicek / diisi ulang.
// Setup & isi ulang: docs/usdc-shop.md.

import { ethers } from 'ethers';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_CONFIG, SHOP_ABI, SHOP_CONTRACT_ADDRESS } from '../src/web3Config.js';

const MAX_VALIDITY_SECONDS = 60 * 60;                           // tanda tangan berlaku paling lama 1 jam
const MIN_RELAYER_BALANCE = ethers.utils.parseEther('0.00002'); // di bawah ini: tolak dulu, minta diisi ulang
const RATE_LIMIT = { windowMs: 60_000, max: 12 };               // per IP per instance (pelindung ringan)

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

let cached = null;
function relayer() {
  const key = process.env.RELAYER_PRIVATE_KEY;
  if (!key) return null;
  if (!cached) {
    const provider = new ethers.providers.StaticJsonRpcProvider(process.env.BASE_SEPOLIA_RPC_URL || BASE_SEPOLIA_CONFIG.rpcUrls[0], BASE_SEPOLIA_CHAIN_ID);
    const wallet = new ethers.Wallet(key, provider);
    const shop = new ethers.Contract(ethers.utils.getAddress(process.env.SHOP_CONTRACT_ADDRESS || SHOP_CONTRACT_ADDRESS), SHOP_ABI, wallet);
    cached = { provider, wallet, shop };
  }
  return cached;
}

const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < RATE_LIMIT.windowMs);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > RATE_LIMIT.max;
}

/** Alasan revert dari simulasi → kode yang dipahami game (web3Manager.buyShopItem). */
function revertCode(err) {
  const msg = `${err?.reason || ''} ${err?.error?.message || ''} ${err?.message || ''}`;
  if (/exceeds balance|insufficient balance/i.test(msg)) return 'balance';
  if (/authorization is expired|not yet valid/i.test(msg)) return 'expired';
  if (/authorization is used or canceled/i.test(msg)) return 'used';
  if (/invalid signature/i.test(msg)) return 'invalid_signature';
  if (/Item not available/i.test(msg)) return 'inactive';
  return 'rejected';
}

/** Validasi body: { itemId, buyer, validAfter, validBefore, salt, signature }. */
function parsePurchase(body) {
  const now = Math.floor(Date.now() / 1000);
  const itemId = Number(body?.itemId);
  if (![1, 2].includes(itemId)) return { error: 'bad_item' };
  if (!ethers.utils.isAddress(body?.buyer || '')) return { error: 'bad_buyer' };
  const validAfter = Number(body?.validAfter);
  const validBefore = Number(body?.validBefore);
  if (!Number.isInteger(validAfter) || validAfter < 0 || validAfter > now) return { error: 'bad_window' };
  if (!Number.isInteger(validBefore) || validBefore < now + 30 || validBefore > now + MAX_VALIDITY_SECONDS + 120) return { error: 'bad_window' };
  if (!/^0x[0-9a-fA-F]{64}$/.test(body?.salt || '')) return { error: 'bad_salt' };
  let sig;
  try {
    sig = ethers.utils.splitSignature(body?.signature);
  } catch {
    return { error: 'bad_signature' };
  }
  return {
    itemId,
    buyer: ethers.utils.getAddress(body.buyer),
    auth: { validAfter, validBefore, salt: body.salt, v: sig.v, r: sig.r, s: sig.s },
  };
}

export async function GET() {
  const r = relayer();
  if (!r) return json({ ok: false, error: 'not_configured' }, 503);
  try {
    const balance = await r.wallet.getBalance();
    return json({
      ok: balance.gte(MIN_RELAYER_BALANCE),
      relayer: r.wallet.address,
      balanceEth: ethers.utils.formatEther(balance),
      shop: r.shop.address,
    });
  } catch (err) {
    console.error('[relay] status failed', err);
    return json({ ok: false, error: 'rpc' }, 502);
  }
}

export async function POST(request) {
  const r = relayer();
  if (!r) return json({ error: 'not_configured' }, 503);

  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';
  if (rateLimited(ip)) return json({ error: 'rate_limited' }, 429);

  let body;
  try {
    const text = await request.text();
    if (text.length > 4000) return json({ error: 'too_large' }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: 'bad_json' }, 400);
  }
  const p = parsePurchase(body);
  if (p.error) return json({ error: p.error }, 400);

  // 0. Kontrak toko harus ada (alamat tanpa kode: eth_call "berhasil" kosong dan gas terbuang sia-sia)
  try {
    if (!r.shopDeployed) {
      if ((await r.provider.getCode(r.shop.address)) === '0x') return json({ error: 'shop_not_deployed' }, 503);
      r.shopDeployed = true;
    }
  } catch (err) {
    console.error('[relay] code check failed', err);
    return json({ error: 'rpc' }, 502);
  }

  // 1. Simulasi dulu (gratis): tanda tangan salah / USDC kurang / sudah dipakai → tidak membuang gas relayer
  try {
    await r.shop.callStatic.buyItemWithAuthorization(p.itemId, p.buyer, p.auth, { from: r.wallet.address });
  } catch (err) {
    const code = revertCode(err);
    console.warn('[relay] simulation rejected', code, p.buyer, p.itemId);
    return json({ error: code }, 400);
  }

  // 2. Saldo gas relayer
  try {
    if ((await r.wallet.getBalance()).lt(MIN_RELAYER_BALANCE)) {
      console.error('[relay] relayer is out of ETH, top it up:', r.wallet.address);
      return json({ error: 'relayer_out_of_gas' }, 503);
    }
  } catch (err) {
    console.error('[relay] balance check failed', err);
    return json({ error: 'rpc' }, 502);
  }

  // 3. Kirim transaksi (satu kali coba ulang kalau nonce bentrok dengan pembelian lain yang bersamaan)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const gas = await r.shop.estimateGas.buyItemWithAuthorization(p.itemId, p.buyer, p.auth);
      const tx = await r.shop.buyItemWithAuthorization(p.itemId, p.buyer, p.auth, { gasLimit: gas.mul(120).div(100) });
      console.log('[relay] sent', tx.hash, 'item', p.itemId, 'buyer', p.buyer);
      return json({ txHash: tx.hash });
    } catch (err) {
      const nonceClash = /nonce|replacement/i.test(`${err?.code} ${err?.message}`);
      if (attempt === 0 && nonceClash) continue;
      console.error('[relay] send failed', err);
      return json({ error: revertCode(err) === 'rejected' ? 'send_failed' : revertCode(err) }, 502);
    }
  }
  return json({ error: 'send_failed' }, 502);
}
