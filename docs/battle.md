# Battle Arena & Champion NFTs (0.22.0)

Players fight other players' animals asynchronously:
- **The fight:** the attacker picks up to 3 animals from their Pen. The game server picks an opponent and computes the whole fight; the browser plays back the log.
- **No need to be online together:** the opponent is another player's saved defense team, so both players never have to play at the same time.
- **Champions:** an animal that wins `CHAMPION_WINS` battles becomes a Champion, and its owner can mint it as an ERC-721 NFT on Base Sepolia.

Open it with the **Battle** button, the **V** key, or Menu → Battle on phones.

## Rules ([`src/battleRules.js`](../src/battleRules.js))

| | |
|---|---|
| **Stats** | `power = (baseCps × mutation multiplier)^0.25`. HP = 30 + 40·power·role, ATK = 5 + 8·power·role, SPD = 10 + 2·rarity rank + role + a fixed per-species bonus (0–4). Everything comes from game data, never from the save. |
| **Roles** | Fixed per species: Balanced, Tank (HP ×1.35, ATK ×0.8, SPD −2), Striker (HP ×0.8, ATK ×1.3), Swift (HP ×0.9, ATK ×0.95, SPD +5). |
| **Elements** | From the home zone: Lobby, Farm and Jungle are Nature; Toxic is Toxic; Lava is Fire; Glow Sea is Water; Christmas and Frost are Ice; Galaxy is Cosmic. The wheel is Water › Fire › Ice › Nature › Toxic › Water: ×1.5 damage against the next element, ×0.75 against the previous one. Cosmic is neutral. |
| **Fight** | Each round, every standing animal attacks in SPD order (fastest first) and hits the opponent's front-most standing animal. Damage varies ±15%, and a 10% critical hit does ×1.5. A fight lasts at most 20 rounds; if both teams still stand, the team with more HP left (in %) wins, and a tie goes to the defender. |
| **Trophies** | Win: +25, adjusted by the trophy gap and clamped to 10–40. Loss: −15, adjusted the same way and clamped to 5–25. Never below 0. **The defender's trophies never change.** |
| **Rewards** | A win pays 3 minutes of Pen income (at least $50) and +1 win to each animal in the team. |
| **Energy** | `ENERGY_PER_DAY` = 10 battles per day, refilled at the player's midnight. A date that goes backwards never refills it. |

The tuning knobs are the constants at the top of `battleRules.js`: `ENERGY_PER_DAY`, `CHAMPION_WINS`, `MAX_ROUNDS` and `RECENT_OPPONENTS`.

## Matchmaking ([`server/gameServer.js`](../server/gameServer.js))

- **Defense teams:** every player's defense team is a row in `battle_teams` (`name`, `trophies`, `team` = up to 3 `{ id, mutation }`). It is written when the player loads the game (automatic team: their 3 strongest Pen animals), changes the team, battles, or renames.
- **Choosing an opponent:** a random team within ±150 trophies, widening to ±400 and then ±1,200 if needed. The player's own team and their last 5 opponents are skipped. If none is found, the opponent is a **wild team** of 3 animals from the attacker's farthest zone.
- **Privacy:** opponent ids are stored in the save as an HMAC (`opponentId`), so the browser never receives other players' user ids.

### Why this is hard to abuse
- The server picks the opponent, so a player cannot farm a friend's weak alt account.
- Defenders' trophies never change, so losing on purpose against someone does not help them.
- Only the server runs the fight (server dice). The attacking team must be animals in the attacker's Pen.
- The energy limit lives in the server save.

## Champion NFT

### Contract
`ZooTossChampions` (ERC-721 "Zoo Toss Champions", ZTC) lives in the contracts repo: `src/ZooTossChampions.sol`, with its tests and `script/DeployChampions.s.sol`.
- One token per `animalKey` = `keccak256("zootoss:<userId>:<animal uid>")`.
- Metadata and the trophy card image are fully on-chain (`tokenURI`).
- Tokens are transferable; the animal stays in the game.

### Minting
1. The player presses **Mint NFT** on a Champion (Battle → Champions). They must be signed in with their wallet, the same rule as the USDC shop.
2. The server action `nftVoucher` checks the animal is theirs, has enough wins, and is not minted yet (it also reads `tokenOfAnimal` on chain). It then signs an EIP-712 voucher with `NFT_SIGNER_KEY` ([`server/nft.js`](../server/nft.js)):
   `Champion(address to,bytes32 animalKey,string animalId,string name,string rarity,string mutation,uint32 wins,uint64 deadline)`, domain `ZooTossChampions` / `1`, valid for 1 hour.
3. MetaMask sends `mint(voucher, signature)`; the player pays the gas (≈ 290k gas). The contract accepts only the signer's signature, only from `voucher.to`, and only once per animal.
4. `nftSync` reads the token id from the contract and records it in the save.

The server's signature is checked byte for byte against the Solidity test vector (`tests/unit/nft.test.mjs`). A full mint was run on a local anvil chain.

## Setup (one time)

1. **SQL:** run [`supabase/migrations/20261207090000_battles.sql`](../supabase/migrations/20261207090000_battles.sql) in the Supabase SQL Editor, after the 0.21.0 file. Until then:
   - battles work against wild teams only;
   - the Trophies board says it is not set up.
2. **Signer key:** create a **new** key that only signs vouchers. It holds no funds and is not the owner or deployer wallet, e.g. `cast wallet new`.
   - Put its private key in Vercel → Settings → Environment Variables as `NFT_SIGNER_KEY` (Sensitive, Production + Preview).
   - Keep its address for step 3.
3. **Deploy the contract:** from the contracts repo, with a wallet holding Base Sepolia ETH:
   ```
   PRIVATE_KEY=<deployer key> NFT_SIGNER=<signer address> NFT_OWNER=<owner, e.g. 0x7373…33B3> \
     forge script script/DeployChampions.s.sol --rpc-url https://sepolia.base.org --broadcast
   ```
4. **Point the game at it:** set `NFT_CONTRACT_ADDRESS` in [`src/web3Config.js`](../src/web3Config.js) to the deployed address, then deploy the game. Until both 2 and 4 are done, Champions show "NFT minting opens soon" and the server answers `unavailable`.

If the signer key leaks, the owner calls `setSigner(newAddress)` on the contract and replaces `NFT_SIGNER_KEY`. Vouchers signed with the old key stop working at once.

### Live deployment (Base Sepolia, 2026-12-05)
| | |
|---|---|
| Contract | [`0x28B722c0E68Dd3bE03f7199C4d3434B404aE0356`](https://sepolia.basescan.org/address/0x28B722c0E68Dd3bE03f7199C4d3434B404aE0356) |
| Owner | `0x73739f36aEcd31399e13e462ABfF43CeC24D33B3` |
| Signer | `0x2aD2708f03634563ED55344e8584020dbC75f713` (key in Vercel `NFT_SIGNER_KEY`) |
| Deployed by | `0x55F03ee5E83b9EF49B49570e1172295750410b2D`, tx `0xe8edea71bfa1697dad5c7fa06031be89e5dbd8757a73ff954475c630ee745f0e` |

The game server's EIP-712 digest was checked against this contract's `hashChampion()`; they match.
