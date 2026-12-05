// Zoo Toss — voucher NFT Champion (sejak 0.22.0), ditandatangani server game.
//
// Hewan yang menang CHAMPION_WINS battle boleh di-mint jadi NFT di kontrak ZooTossChampions (repo contracts).
// Server memeriksa syaratnya lalu menandatangani voucher EIP-712; pemain mengirim mint(voucher, signature) dari
// wallet-nya sendiri. Kontrak hanya menerima tanda tangan dari `signer` (alamat dari NFT_SIGNER_KEY) dan hanya
// sekali per animalKey. Tipe harus sama persis dengan kontrak:
//   Champion(address to,bytes32 animalKey,string animalId,string name,string rarity,string mutation,uint32 wins,uint64 deadline)
//   domain: name "ZooTossChampions", version "1", chainId, verifyingContract
// Dicek terhadap ethers (verifyTypedData) di tests/unit/nft.test.mjs.

import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes, utf8ToBytes, concatBytes } from '@noble/hashes/utils.js';

export const CHAMPION_TYPE = 'Champion(address to,bytes32 animalKey,string animalId,string name,string rarity,string mutation,uint32 wins,uint64 deadline)';
const DOMAIN_TYPE = 'EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)';
export const DOMAIN_NAME = 'ZooTossChampions';
export const DOMAIN_VERSION = '1';

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SAFE_TEXT = /^[A-Za-z0-9 _.-]{1,40}$/; // kontrak hanya menerima karakter ini (masuk mentah ke JSON/SVG)

const keccak = (bytes) => keccak_256(bytes);
const strip0x = (h) => (h.startsWith('0x') ? h.slice(2) : h);
const word = (n) => hexToBytes(BigInt(n).toString(16).padStart(64, '0'));
const addressWord = (a) => hexToBytes(strip0x(a).toLowerCase().padStart(64, '0'));
const bytes32 = (h) => {
  const b = hexToBytes(strip0x(h));
  if (b.length !== 32) throw new Error('bytes32 expected');
  return b;
};
const hashText = (t) => keccak(utf8ToBytes(t));

/** Selector fungsi Solidity, mis. selector('tokenOfAnimal(bytes32)'). */
export const selector = (signature) => `0x${bytesToHex(keccak(utf8ToBytes(signature)).slice(0, 4))}`;

/** Kunci unik seekor hewan milik seorang pemain (satu NFT per kunci, dicek kontrak). */
export const animalKey = (userId, uid) => `0x${bytesToHex(keccak(utf8ToBytes(`zootoss:${userId}:${uid}`)))}`;

/** Alamat Ethereum dari private key (hex). */
export function addressOf(privateKey) {
  const pub = secp256k1.getPublicKey(hexToBytes(strip0x(privateKey)), false); // 65 byte: 0x04 || X || Y
  return `0x${bytesToHex(keccak(pub.slice(1)).slice(12))}`;
}

function checkVoucher(v) {
  if (!ADDRESS_RE.test(v.to || '')) throw new Error('voucher.to');
  for (const k of ['animalId', 'name', 'rarity', 'mutation']) if (!SAFE_TEXT.test(v[k] || '')) throw new Error(`voucher.${k}`);
  if (!(Number.isInteger(v.wins) && v.wins >= 0 && v.wins < 2 ** 32)) throw new Error('voucher.wins');
  if (!(Number.isInteger(v.deadline) && v.deadline > 0)) throw new Error('voucher.deadline');
}

/** Digest EIP-712 voucher (yang ditandatangani & dicek kontrak). */
export function championDigest(v, { chainId, contract }) {
  checkVoucher(v);
  if (!ADDRESS_RE.test(contract || '')) throw new Error('contract address');
  const domainSeparator = keccak(concatBytes(
    keccak(utf8ToBytes(DOMAIN_TYPE)), hashText(DOMAIN_NAME), hashText(DOMAIN_VERSION), word(chainId), addressWord(contract),
  ));
  const structHash = keccak(concatBytes(
    keccak(utf8ToBytes(CHAMPION_TYPE)), addressWord(v.to), bytes32(v.animalKey),
    hashText(v.animalId), hashText(v.name), hashText(v.rarity), hashText(v.mutation), word(v.wins), word(v.deadline),
  ));
  return keccak(concatBytes(new Uint8Array([0x19, 0x01]), domainSeparator, structHash));
}

/** Tanda tangan 65 byte (r || s || v, v = 27/28) seperti yang diterima ECDSA.recover OpenZeppelin. */
export function signChampion(v, { chainId, contract, privateKey }) {
  const digest = championDigest(v, { chainId, contract });
  const sig = secp256k1.sign(digest, hexToBytes(strip0x(privateKey)), { prehash: false, lowS: true });
  const recovered = secp256k1.Signature.fromBytes(sig, 'compact');
  const pub = secp256k1.getPublicKey(hexToBytes(strip0x(privateKey)), false);
  // recovery id: coba 0 dan 1, ambil yang kunci publiknya cocok
  let recovery = -1;
  for (const bit of [0, 1]) {
    const point = recovered.addRecoveryBit(bit).recoverPublicKey(digest).toBytes(false);
    if (bytesToHex(point) === bytesToHex(pub)) { recovery = bit; break; }
  }
  if (recovery < 0) throw new Error('signature recovery failed');
  return `0x${bytesToHex(sig)}${(27 + recovery).toString(16)}`;
}
