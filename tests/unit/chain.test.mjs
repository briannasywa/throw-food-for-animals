// Pembaca toko USDC di server (server/chain.js): selector & decode ABI sama dengan ethers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { chainReader, SELECTORS } from '../../server/chain.js';
import { SHOP_ABI } from '../../src/web3Config.js';

const iface = new ethers.utils.Interface(SHOP_ABI);
const SHOP = '0xC534030255AD3EB0b57f4c3A8894721248b7dd89';
const WALLET = '0xAbC0000000000000000000000000000000000001';

test('selectors match the shop ABI', () => {
  assert.equal(SELECTORS.getPlayerInventory, iface.getSighash('getPlayerInventory'));
  assert.equal(SELECTORS.items, iface.getSighash('items'));
});

/** Node RPC palsu yang menjawab seperti kontrak sungguhan (hasil di-encode ethers). */
function fakeRpc({ code = '0x6080', power = 300, baits = 7, quantity = 100, calls = [] } = {}) {
  return async (url, init) => {
    const { method, params, id } = JSON.parse(init.body);
    calls.push({ method, params });
    let result;
    if (method === 'eth_getCode') result = code;
    else if (params[0].data.startsWith(SELECTORS.getPlayerInventory)) {
      const [who] = iface.decodeFunctionData('getPlayerInventory', params[0].data);
      result = iface.encodeFunctionResult('getPlayerInventory', who.toLowerCase() === WALLET.toLowerCase() ? [power, baits] : [0, 0]);
    } else {
      const [itemId] = iface.decodeFunctionData('items', params[0].data);
      assert.equal(itemId.toNumber(), 1);
      result = iface.encodeFunctionResult('items', ['Power Boost', 1_000_000, quantity, true]);
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }));
  };
}

test('reads the wallet inventory and Power per purchase', async () => {
  const calls = [];
  const c = chainReader({ rpcUrl: 'http://rpc', fetchImpl: fakeRpc({ calls }) });
  assert.deepEqual(await c.inventory(SHOP, WALLET), { powerUnits: 300, baitUnits: 7, powerPerBuy: 100 });
  assert.ok(calls.every(x => x.method !== 'eth_sendTransaction'));
});

test('no contract at the address → null; bad addresses are refused', async () => {
  const c = chainReader({ rpcUrl: 'http://rpc', fetchImpl: fakeRpc({ code: '0x' }) });
  assert.equal(await c.inventory(SHOP, WALLET), null);
  await assert.rejects(c.inventory(SHOP, 'not-an-address'));
  await assert.rejects(c.inventory("0x' or 1=1", WALLET));
});

test('RPC errors are thrown (the server answers "try again")', async () => {
  const c = chainReader({ rpcUrl: 'http://rpc', fetchImpl: async () => new Response(JSON.stringify({ error: { code: -32000, message: 'rate limited' } })) });
  await assert.rejects(c.inventory(SHOP, WALLET), /rate limited/);
});

test('purchasedUnits (shop v2) decodes per item', async () => {
  const iface2 = new ethers.utils.Interface(['function purchasedUnits(address,uint256) view returns (uint256)']);
  const c = chainReader({ rpcUrl: 'http://rpc', fetchImpl: async (url, init) => {
    const { params, id } = JSON.parse(init.body);
    assert.equal(params[0].data.slice(0, 10), SELECTORS.purchasedUnits);
    const [, item] = iface2.decodeFunctionData('purchasedUnits', params[0].data);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id, result: iface2.encodeFunctionResult('purchasedUnits', [item.toNumber() === 4 ? 2 : 0]) }));
  } });
  assert.deepEqual(await c.purchasedUnits(SHOP, WALLET, [3, 4]), { 3: 0, 4: 2 });
  assert.equal(SELECTORS.purchasedUnits, iface2.getSighash('purchasedUnits'));
});
