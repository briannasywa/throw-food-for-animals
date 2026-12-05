// Voucher NFT Champion (server/nft.js) harus identik dengan kontrak ZooTossChampions.
// Vektor di bawah berasal dari test_FixedVector_Digest di repo contracts (test/ZooTossChampions.t.sol).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bytesToHex } from '@noble/hashes/utils.js';
import { championDigest, signChampion, addressOf, selector, animalKey } from '../../server/nft.js';

const voucher = {
  to: '0x0376AAc07Ad725E01357B1725B5ceC61aE10473c',
  animalKey: '0xa293bea676bd90b33d9b5886edc90b84fedc8b986760abe658ed10e547b0f1d3', // keccak256("zootoss:test-user:1")
  animalId: 'cosmic_dragon', name: 'Cosmic Dragon', rarity: 'Mythic', mutation: 'Rainbow', wins: 10, deadline: 2000000000,
};
const opts = { chainId: 84532, contract: '0x4c3f941cBBc382c2b62a49D74a071d1AeAfCefc4', privateKey: `0x${'a11ce'.padStart(64, '0')}` };

test('digest and signature match the Solidity test vector byte for byte', () => {
  assert.equal(`0x${bytesToHex(championDigest(voucher, opts))}`, '0x3582583e22c90be6bef13989c5e4d7a162b8cf04859428d9febb3e89edeb68c2');
  assert.equal(signChampion(voucher, opts),
    '0x9cfe989db1b01c86bbc68e0b2d15b7cb149006e3883f6c46aeaf2246dfd4a2080b608940f91040e749ddf473bd677877139e863f6acd9951b4a561c01b4ca8fd1b');
  assert.equal(addressOf(opts.privateKey), '0xe05fcc23807536bee418f142d19fa0d21bb0cff7');
  assert.equal(animalKey('test-user', 1), voucher.animalKey);
});

test('selectors match the deployed ABI (forge inspect)', () => {
  assert.equal(selector('tokenOfAnimal(bytes32)'), '0x4029f264');
  assert.equal(selector('mint((address,bytes32,string,string,string,string,uint32,uint64),bytes)'), '0xcd351223');
});

test('vouchers with text the contract would refuse are not signed', () => {
  assert.throws(() => signChampion({ ...voucher, name: 'Bad"Name' }, opts));
  assert.throws(() => signChampion({ ...voucher, to: 'nope' }, opts));
  assert.throws(() => signChampion({ ...voucher, wins: -1 }, opts));
});
