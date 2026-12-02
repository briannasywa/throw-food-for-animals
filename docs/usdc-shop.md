# USDC Shop: buying with USDC only

Since 0.18.0, players buy USDC Shop items (Power Boost, Legendary Bait) with **USDC only**. They sign once in their wallet and need no ETH for gas. The game's relayer sends the transaction and pays the gas.

Code:
- `src/web3Manager.js`: `buyShopItem`, which signs and calls the relayer.
- `api/relay-purchase.js`: the relayer, a Vercel Function.
- Contract: `ZooTossShop.buyItemWithAuthorization` in the `contracts` repo.

Addresses are in `src/web3Config.js`: `SHOP_CONTRACT_ADDRESS` and `USDC_CONTRACT_ADDRESS`.

## How a purchase works

1. **The game checks the purchase.** It switches the wallet to Base Sepolia, reads the item price from the contract, and checks the player's USDC balance.
2. **The player signs.** The wallet shows a USDC `ReceiveWithAuthorization` (EIP-3009) for exactly the item price, paid to the shop contract. This is a signature, not a transaction.
   - The nonce is `keccak256(abi.encode(itemId, salt))` with a random salt. That ties the signature to one item, usable once.
   - The signature is valid for 1 hour.
3. **The game sends it to the relayer.** It posts the signature to `POST /api/relay-purchase`.
4. **The relayer simulates the purchase** (`eth_call`, free). A bad signature, missing USDC, a reused authorization, an expired one, or a price changed since signing is rejected here, so no gas is wasted.
5. **The relayer sends the purchase.** It calls `buyItemWithAuthorization(itemId, buyer, auth)` and pays the gas, about 0.000001 ETH per purchase on Base Sepolia.
6. **The contract settles it.** It pulls the USDC from the buyer with `receiveWithAuthorization`, which only the payee contract can execute, and credits the item to the buyer.
7. **The game restores the item.** It waits for the transaction, then reads `getPlayerInventory` to credit the item, as before.

The relayer can never take more than the signed price, and only for the item the player signed for. If the relayer key leaks, only its ETH is at risk. The relayer has no rights on the contract.

The old flow (`approve`, then `buyItem`, which needs ETH) still exists in the contract. The game no longer uses it.

## Relayer setup (Vercel)

Set these in Vercel → Project `web-game` → Settings → Environment Variables. Mark them **Sensitive**, for Production and Preview:

| Name | Value |
| --- | --- |
| `RELAYER_PRIVATE_KEY` | Private key of a dedicated relayer wallet, used for nothing else. |
| `BASE_SEPOLIA_RPC_URL` | Optional. Default: `https://sepolia.base.org`. |

Never put the relayer key in a `VITE_` variable: Vite ships those to the browser.

### Checking and topping up

- **Check:** `GET https://web-game-drab.vercel.app/api/relay-purchase` returns the relayer address, its ETH balance and the shop address. `ok: false` means it needs ETH.
- **Low balance:** below 0.00002 ETH, the relayer refuses purchases (`relayer_out_of_gas`), and players see "Shop is busy".
- **Top up:** send Base Sepolia ETH to the relayer address. Faucets that need no mainnet balance:
  - QuickNode: https://faucet.quicknode.com/base/sepolia
  - Coinbase Developer Platform faucet
- **How long it lasts:** 0.01 ETH covers thousands of purchases.

### Rotating the relayer key

1. Create a new wallet and fund it with a little Base Sepolia ETH.
2. Replace `RELAYER_PRIVATE_KEY` in Vercel.
3. Redeploy.

The contract does not change.

## Shop owner

The contract owner can:
- change prices: `setItemPrice(itemId, priceUsdc)`;
- collect the USDC from sales: `withdrawUsdc()`, which sends the contract's whole USDC balance to the owner.

The owner is not the relayer. It is set with `transferOwnership` after deploy; see the `contracts` README.

## Local development

`npm run dev` serves `api/*.js` too, through a dev-only plugin in `vite.config.js`. To try purchases locally, put the relayer variables in `.env.local`, which is git-ignored:

```
RELAYER_PRIVATE_KEY=0x...            # a testnet-only key
BASE_SEPOLIA_RPC_URL=http://127.0.0.1:8545   # optional, e.g. an anvil fork of Base Sepolia
SHOP_CONTRACT_ADDRESS=0x...          # optional: a shop deployed on that fork
```

In the browser, point the game at the same shop with `localStorage.zootoss_shop_addr`. This works on the dev server only.

## Error codes from the relayer

| Code | Meaning | Player sees |
| --- | --- | --- |
| `balance` | Not enough USDC | Not enough test USDC |
| `inactive` | Item not for sale | This item is not for sale |
| `invalid_signature`, `expired`, `used`, `rejected` | Authorization not accepted | Transaction failed |
| `relayer_out_of_gas`, `not_configured`, `rate_limited`, `send_failed`, `rpc` | Relayer problem | Shop is busy |
| `bad_*` | Malformed request | Shop is busy |
