// Vercel Function: server game Zoo Toss (POST /api/game). Logikanya di server/gameServer.js.
//
// Env (Vercel → Settings → Environment Variables; dipasang integrasi Supabase, semuanya Secret):
//   SUPABASE_URL                                   URL project
//   SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY kunci server (melewati RLS; JANGAN pernah di VITE_)
//   SUPABASE_JWT_SECRET                            kunci HMAC tiket pemindahan progres (cadangan: kunci server)
//   BASE_SEPOLIA_RPC_URL                           opsional, default https://sepolia.base.org
//   NFT_SIGNER_KEY                                 private key penanda tangan voucher NFT Champion (alamatnya =
//                                                  `signer` di kontrak ZooTossChampions). Kosong = mint NFT mati.
// Uji lokal tanpa Supabase (tidak berlaku di Vercel): GAME_STORE=memory GAME_TEST_AUTH=1.

import { createClient } from '@supabase/supabase-js';
import { createGameServer, memoryStore } from '../server/gameServer.js';
import { chainReader } from '../server/chain.js';
import { BASE_SEPOLIA_CONFIG, BASE_SEPOLIA_CHAIN_ID, NFT_CONTRACT_ADDRESS } from '../src/web3Config.js';

const ON_VERCEL = Boolean(process.env.VERCEL);
const URL = process.env.SUPABASE_URL || process.env.VITE_PUBLIC_SUPABASE_URL || '';
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const SECRET = process.env.GAME_TICKET_SECRET || process.env.SUPABASE_JWT_SECRET || KEY;

/** Alamat wallet dari identitas Web3 (seluruh isinya ditulis Supabase Auth saat Sign in with Ethereum: provider_id,
 * identity_data.sub / custom_claims.address). user_metadata TIDAK dipakai: pemain bisa mengubahnya lewat auth.updateUser. */
export function web3AddressOf(user) {
  const ids = (user?.identities || []).filter(i => /web3|ethereum/i.test(i?.provider || ''));
  for (const i of ids) {
    const m = JSON.stringify(i).match(/0x[a-fA-F0-9]{40}/);
    if (m) return m[0].toLowerCase();
  }
  return null;
}

function supabaseStore(admin) {
  return {
    async load(uid, mode) {
      const { data, error } = await admin.from('saves').select('data, updated_at').eq('user_id', uid).eq('mode', mode).maybeSingle();
      if (error) throw error;
      return data ? { data: data.data, version: data.updated_at } : null;
    },
    async save(uid, mode, d, prevVersion) {
      if (prevVersion === null) {
        const { error } = await admin.from('saves').insert({ user_id: uid, mode, data: d });
        if (error?.code === '23505') return 'conflict';
        if (error) throw error;
        return 'ok';
      }
      // Hanya menimpa kalau baris belum ditulis lagi sejak dimuat: updated_at diisi trigger di tiap penulisan
      const { data: rows, error } = await admin.from('saves').update({ data: d })
        .eq('user_id', uid).eq('mode', mode).eq('updated_at', prevVersion).select('mode');
      if (error) throw error;
      return rows?.length ? 'ok' : 'conflict';
    },
    async upsertLeaderboard(uid, row) {
      const { error } = await admin.from('leaderboard').upsert({ user_id: uid, ...row, updated_at: new Date().toISOString() });
      if (error) throw error;
    },
    // Tim pertahanan battle (tabel battle_teams, SQL 20261207090000_battles.sql)
    async findTeams(uid, { min, max, limit }) {
      const { data, error } = await admin.from('battle_teams').select('user_id, name, trophies, team')
        .gte('trophies', min).lte('trophies', max).neq('user_id', uid)
        .order('updated_at', { ascending: false }).limit(limit);
      if (error) throw error;
      return data || [];
    },
    async upsertTeam(uid, row) {
      const { error } = await admin.from('battle_teams').upsert({ user_id: uid, ...row, updated_at: new Date().toISOString() });
      if (error) throw error;
    },
    // Room battle teman (tabel battle_rooms, SQL 20261208090000_battle_rooms.sql). version = nomor versi baris:
    // update hanya berhasil kalau belum ada yang menulis sejak room dimuat (dua pemain menulis room yang sama).
    async roomGet(pin) {
      const { data, error } = await admin.from('battle_rooms').select('host_id, guest_id, data, version').eq('pin', pin).maybeSingle();
      if (error) throw error;
      return data ? { host: data.host_id, guest: data.guest_id, data: data.data, version: data.version } : null;
    },
    async roomInsert(pin, { host, data }) {
      const { error } = await admin.from('battle_rooms').insert({ pin, host_id: host, data });
      if (error?.code === '23505') return 'conflict';
      if (error) throw error;
      return 'ok';
    },
    async roomUpdate(pin, { data, guest }, prevVersion) {
      const patch = { data, version: prevVersion + 1, updated_at: new Date().toISOString() };
      if (guest !== undefined) patch.guest_id = guest;
      const { data: rows, error } = await admin.from('battle_rooms').update(patch).eq('pin', pin).eq('version', prevVersion).select('pin');
      if (error) throw error;
      return rows?.length ? 'ok' : 'conflict';
    },
    async roomDelete(pin) {
      const { error } = await admin.from('battle_rooms').delete().eq('pin', pin);
      if (error) throw error;
    },
    async roomCleanup(host, olderThanMs) {
      const mine = await admin.from('battle_rooms').delete().eq('host_id', host);
      if (mine.error) throw mine.error;
      const old = await admin.from('battle_rooms').delete().lt('updated_at', new Date(olderThanMs).toISOString());
      if (old.error) throw old.error;
    },
  };
}

const chain = () => chainReader({ rpcUrl: process.env.BASE_SEPOLIA_RPC_URL || BASE_SEPOLIA_CONFIG.rpcUrls[0] });
/** Penanda tangan voucher NFT: hanya kalau kontrak sudah diisi di web3Config dan kuncinya valid. */
function nftConfig() {
  const key = (process.env.NFT_SIGNER_KEY || '').trim();
  if (!NFT_CONTRACT_ADDRESS || !/^(0x)?[0-9a-fA-F]{64}$/.test(key)) return null;
  return { privateKey: key, contract: NFT_CONTRACT_ADDRESS, chainId: BASE_SEPOLIA_CHAIN_ID };
}

let server = null;
function getServer() {
  if (server) return server;
  if (!ON_VERCEL && process.env.GAME_STORE === 'memory') {
    // Dev / tes lokal saja: token tidak diverifikasi (isi JWT dibaca apa adanya)
    const decode = (t) => { try { return JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8')); } catch { return null; } };
    server = createGameServer({
      store: memoryStore(),
      verifyUser: async (token) => {
        if (process.env.GAME_TEST_AUTH !== '1') return null;
        const p = decode(token);
        return p?.sub ? { id: p.sub, loadWeb3Address: async () => (p.test_web3 ? String(p.test_web3).toLowerCase() : null) } : null;
      },
      chain: process.env.GAME_TEST_CHAIN === '1' ? chain() : null,
      nft: process.env.GAME_TEST_CHAIN === '1' ? nftConfig() : null,
      secret: process.env.GAME_TICKET_SECRET || 'local-dev-secret',
    });
    return server;
  }
  if (!URL || !KEY || !SECRET) return null;
  const admin = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  server = createGameServer({
    store: supabaseStore(admin),
    // Token diverifikasi lokal dengan kunci publik project (JWKS, ES256; di-cache), tanpa panggilan ke Auth per aksi.
    // Alamat wallet hanya perlu untuk kredit USDC: identitas Web3 dibaca dari Auth saat itu saja.
    verifyUser: async (token) => {
      const { data, error } = await admin.auth.getClaims(token);
      const c = data?.claims;
      if (error || !c?.sub || c.role !== 'authenticated') return null;
      return {
        id: c.sub,
        anonymous: Boolean(c.is_anonymous),
        loadWeb3Address: async () => {
          const { data: u, error: e } = await admin.auth.getUser(token);
          return e || u?.user?.id !== c.sub ? null : web3AddressOf(u.user);
        },
      };
    },
    chain: chain(),
    nft: nftConfig(),
    secret: SECRET,
  });
  return server;
}

const notConfigured = () => new Response(JSON.stringify({ error: 'not_configured' }), { status: 503, headers: { 'content-type': 'application/json' } });

export async function GET(request) {
  const s = getServer();
  return s ? s.handle(request) : notConfigured();
}

export async function POST(request) {
  const s = getServer();
  return s ? s.handle(request) : notConfigured();
}
