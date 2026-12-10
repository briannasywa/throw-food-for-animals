# Battle Arena & Champion NFTs (0.22.0, turn-based since 0.25.0, friend battles since 0.26.0, instant since 0.27.0, new battle UI since 0.28.0)

Players fight other players' animals in a **turn-based battle in a 3D arena**:
- **Team:** the attacker picks up to 3 animals from their Pen. One animal per side is active.
- **Turns:** each turn the player picks a move. The opponent is another player's saved defense team, played by an AI on the server, so both players never have to be online together.
- **Server-run:** the game server keeps the battle and resolves every turn; the browser only sends the chosen move and plays the events.
- **Champions:** an animal that wins `CHAMPION_WINS` battles becomes a Champion, and its owner can mint it as an ERC-721 NFT on Base Sepolia.

The Battle panel opens **at the Battle Arena**, the station behind the Pen at the back of the courtyard, like the Shop and the Pen (since 0.26.0 there is no Battle button in the Menu; see [map-layout.md](map-layout.md)).
- **Desktop:** walk onto the arena and press **V** or click the prompt.
- **Phones:** the panel opens when you walk in.

Starting a fight moves the camera to the arena. A battle left unfinished shows a reminder when the game opens.

The Battle panel (since 0.28.0) is grouped: a bar of icon pills (trophies, battles left today, Champions, How to play), the **Line up** (3 slots and an Edit button that opens *Pick from Pen*), and **Play** with two cards: **Quickmatch** (ranked, battles left shown as trophies, Fight button at the bottom) and **Room Match** (friend battle). Stats, Champions, How to play and Pick from Pen open as small windows on top of the panel; Esc closes only that window.

The battle screen (since 0.28.0; icons in [`src/battleIcons.js`](../src/battleIcons.js)):
- **HP cards:** the opponent's top left, yours bottom left. The element is an icon and the animal's name takes its mutation colour; small pips show the team (yellow = in the arena, grey = knocked out).
- **Move wheel:** bottom right, four tiles on an arc around the active animal (the hub). Each tile shows plain numbers (ATK, HIT, uses; no DEF stat exists). Mouse: hover shows them, a click uses the move; keys 1–4 use the tiles. Touch: the first tap on a tile focuses it (numbers shown), a second tap uses it; or hold the hub, slide toward a tile (it focuses) and let go to use it, letting go on the hub cancels. **Switch** turns the tiles into the bench animals plus Back. In friend battles the turn timer is a ring around the hub.
- **Icon buttons** top right: Auto, Skip, Chat, Forfeit / Leave.
- **Narrow screens** (640 px wide or less) and **short screens** (480 px high or less, such as a phone held sideways) use a smaller wheel and smaller cards, so every control stays on screen (checked by `tests/e2e/battle.spec.mjs`).

Cinematics (since 0.28.0, [`src/battleCine.js`](../src/battleCine.js); only presentation, the rules and the server protocol are unchanged):
- **Intro** (about 4.8 s, new battles only, not on resume): the camera follows the stadium path from [`src/battleArena.js`](../src/battleArena.js) (`sampleIntroCam`), the VS panels show both players (a bot shows a silhouette and "Wild team", a friend battle shows "Friend match"), the teams pop up at the `lineup` spots with element icon and mutation-coloured names, then BATTLE! and the lead animals jump onto their pads. The moves stay locked until the intro ends. A friend's turn that arrives during the intro is played right after it.
- **Each turn** (`playBattleEvents` in `main.js`): the zookeeper gives the command (`world.keeperAct`), the camera cuts between named shots (`battleStage.shot`: keeper, act, hero, target, low), the attack has a style (`strike`, `element` with a bolt, `smash`, `dash`), a hit gets a 60 ms hit-stop and a shake, and a critical hit or the final blow 0.45 s of slow motion (`world.battleTimeScale`). Auto keeps only the hit close-ups; Skip to end plays no camera work.
- **Ending**: VICTORY! / DEFEAT stamp, the zookeeper cheers (the camera swings in front of them) or hangs their head, the winning team's cards (zookeeper + animals with HP left or KO), then the result card. The podium from Paket A is not used (the art director chose cards).
- **Skip** (button, Space, Enter, Esc) jumps to the last frame of the intro or ending. `prefers-reduced-motion` turns off shaking and slow motion.

There are two kinds of battle:
- **Ranked** (the rest of this page): against another player's saved team played by the AI, for trophies, cash and Champion wins.
- **Friend battle:** against a friend who is online, through a room with a PIN. See [Friend battles](#friend-battles-rooms-with-a-pin).

## Rules ([`src/battleRules.js`](../src/battleRules.js))

| | |
|---|---|
| **Stats** | `power = (baseCps × mutation multiplier)^0.25`. HP = 30 + 40·power·role, ATK = 5 + 8·power·role, SPD = 10 + 2·rarity rank + role + a fixed per-species bonus (0–4). Everything comes from game data, never from the save. |
| **Roles** | Fixed per species: Balanced, Tank (HP ×1.35, ATK ×0.8, SPD −2), Striker (HP ×0.8, ATK ×1.3), Swift (HP ×0.9, ATK ×0.95, SPD +5). |
| **Elements** | From the home zone: Lobby, Farm and Jungle are Nature; Toxic is Toxic; Lava is Fire; Glow Sea is Water; Christmas and Frost are Ice; Galaxy is Cosmic. The wheel is Water › Fire › Ice › Nature › Toxic › Water: ×1.5 damage against the next element, ×0.75 against the previous one. Cosmic is neutral. |
| **Trophies** | Win: +25, adjusted by the trophy gap and clamped to 10–40. Loss or forfeit: −15, adjusted the same way and clamped to 5–25. Never below 0. **The defender's trophies never change.** |
| **Rewards** | A win pays 3 minutes of Pen income (at least $50) and +1 win to each animal in the team. |
| **Energy** | `ENERGY_PER_DAY` = 10 battles per day, used when a battle starts and refilled at the player's midnight. A date that goes backwards never refills it. |

### Moves (one per turn)

| Move | Effect | Uses per animal |
|---|---|---|
| **Strike** | ×1.0 damage, neutral, never misses | unlimited |
| **Element move** (Tide Rush, Fire Burst, Frost Snap, Wild Rush, Toxic Spit, Star Beam) | ×1.2 damage × the element multiplier, 95% to hit | 6 |
| **Guard** (Tank) | halves the damage taken this turn; resolves before any attack | 3 |
| **Smash** (Striker) | ×1.8 damage, 70% to hit | 3 |
| **Dash** (Swift) | ×0.9 damage, always goes first | 4 |
| **Breather** (Balanced) | recovers 30% of max HP | 2 |
| **Switch** | sends in another standing animal; uses the turn | — |

### Turn order and damage
1. Switches happen first.
2. Then Guard.
3. Then Dash.
4. Then everything else by SPD (ties are random).

- **Damage:** ATK × move power × element × a random 0.85–1.15, ×1.5 on a critical hit (10%).
- **Knock-outs:** a knocked-out animal is replaced by the next standing animal in the team; neither of them acts again that turn.
- **End:** the battle ends when one team has nobody left, or after `MAX_TURNS` (40). Then the team with more HP left (in %) wins, and a tie goes to the defender.

The AI (`aiMove`) plays the opponent. It also plays the player when **Auto** is on.
- It switches out of a bad element matchup when a better teammate is available.
- It uses the role skill at sensible moments.
- It prefers the element move when it is not resisted.

The tuning knobs are the constants at the top of `battleRules.js`: `ENERGY_PER_DAY`, `CHAMPION_WINS`, `MAX_TURNS`, `ELEMENT_USES`, `SKILLS` and `RECENT_OPPONENTS`.

## How a battle runs

| Step | Action | What the server does |
|---|---|---|
| Start | `battleStart { uids }` | Picks the opponent, uses one battle, and stores the fight in the save as `battleLive`. If a fight is already in progress, it returns that one instead; resuming is free. |
| Each turn | `battleTurn { move }` | `move` is `strike`, `element`, `skill`, `{ switch: i }` or `auto`. The server resolves the turn with its own dice and returns the events. `{ move: 'auto', all: true }` plays the rest with the AI (the **Skip** button). |
| Leave | `battleForfeit` | Counts as a loss. |
| End | — | Credits trophies, cash and animal wins, and clears `battleLive`. |

- **Reload-proof:** `battleLive` is part of the signed save, so reloading cannot re-roll a turn or swap the opponent. The Battle panel shows **Resume your battle**.
- **In the browser:** `main.js` plays the events one by one in the 3D arena ([`src/battleStage.js`](../src/battleStage.js)): attack lunge, hit sparks in the attacker's element colour, miss, Guard shield, heal ring, knock-out, switch. A turn's result is applied to the state after its animation.
- **Keys:** 1–4 pick a move, Esc forfeits (with a confirmation), Enter continues after the result.

## Matchmaking ([`server/gameServer.js`](../server/gameServer.js))

- **Defense teams:** every player's defense team is a row in `battle_teams` (`name`, `trophies`, `team` = up to 3 `{ id, mutation }`). It is written when the player loads the game (automatic team: their 3 strongest Pen animals), changes the team, battles, or renames.
- **Choosing an opponent:** a random team within ±150 trophies, widening to ±400 and then ±1,200 if needed. The player's own team and their last 5 opponents are skipped. If none is found, the opponent is a **wild team** of 3 animals from the attacker's farthest zone.
- **Privacy:** opponent ids are stored in the save as an HMAC (`opponentId`), so the browser never receives other players' user ids.

### Why this is hard to abuse
- The server picks the opponent, so a player cannot farm a friend's weak alt account.
- Defenders' trophies never change, so losing on purpose against someone does not help them.
- Only the server runs the fight, with its own dice and from the fight it stored. Moves are validated (uses left, legal switch). The attacking team must be animals in the attacker's Pen.
- The energy limit lives in the server save.

## Friend battles (rooms with a PIN)

Two players who are both online fight each other live, turn by turn, with chat and stickers. Code: [`server/rooms.js`](../server/rooms.js) (rooms), [`src/roomRules.js`](../src/roomRules.js) (limits and the sticker list), and the same turn engine as ranked battles.

### For the player
1. Player A opens Battle at the arena and presses **Create room**. The game shows a 6-digit PIN.
2. Player B opens Battle, types the PIN under **Room Match**, and presses **Join**.
3. Both are moved to the arena. Each turn both pick a move; the turn plays when both have picked.
4. After the result, **Rematch** starts a new battle when both press it. **Leave** closes the room.

| | |
|---|---|
| **Team** | The team set in the Battle panel when the room is created or joined (up to 3 Pen animals). |
| **Turn clock** | `TURN_SECONDS` = 30 s. A player who has not picked by then gets a move from the AI. The clock starts once the room owner is in the arena. |
| **Friendly** | Nothing is written to either save: no trophies, cash, daily battles or Champion wins. This stops two accounts from feeding each other wins. |
| **Leaving** | Leaving during the battle (the **Leave** button, Esc) gives the match to the other player. So does going silent for 45 s (closed tab, lost connection). A reload returns to the same battle. |
| **Waiting room** | Expires after 10 minutes. Creating a new room closes the player's previous one. Starting a ranked battle cancels a waiting room. |
| **Chat** | Text up to `CHAT_MAX` = 80 characters, or one of the 12 stickers. Messages appear above the sender's animal and in the chat panel (**C** on desktop). A bubble never covers a name / HP card: on phones the friend's bubble moves beside their card and your own moves below it, and two bubbles keep clear of each other (`placeBubble` in `src/main.js`, since 0.26.1). Since 0.28.1 the position is taken from the standard wide arena shot (`battleScreenPos(side, { rest: true })`), not from the live camera, which may be in a move close-up, and the bubble is always kept inside the screen. **Mute** hides the other player's messages. |
| **Ties** | At the 40-turn limit the team with more HP left (in %) wins; an exact tie goes to the player who joined the room. |

### How it works

| Action | What the server does |
|---|---|
| `roomCreate { uids }` | Reads the team from the caller's Pen, removes their older rooms, and stores a new room under a random PIN. |
| `roomJoin { pin, uids }` | Adds the caller as the second player and starts the battle. A wrong PIN counts toward a limit of 8 wrong tries per minute. |
| `roomState { pin, seq, chatN }` | Returns the room as this player sees it. The browser calls it whenever it is poked (see [Instant news](#instant-news-since-0270)) and every few seconds besides; it also keeps the player marked as present and applies the turn clock. |
| `roomMove { pin, move, turn }` | Stores the pick. When both players have picked, the turn is resolved with the server's dice. |
| `roomChat { pin, text }` or `{ pin, sticker }` | Adds a message (one per 0.7 s per player; the last 30 are kept). |
| `roomRematch { pin }` | Asks for another battle; it starts when both players asked. |
| `roomLeave { pin }` | Cancels a waiting room, forfeits a running battle, or says goodbye after the result. The room is deleted once both players left. |

- **One row per room:** the whole room (teams, battle state, picks, chat) is one row in `battle_rooms`, written only by the game server. Each write checks the row's `version`, so two players writing at the same moment cannot lose each other's change.
- **Each player is side 0:** the server mirrors the battle and its events for the player who joined, so the browser code is the same for both.
- **No state in the save:** room answers carry no save, and the browser asks for them outside the normal action queue (`client.query` in [`src/gameClient.js`](../src/gameClient.js)).
- **Catching up:** the server keeps the last 4 resolved turns. A browser that fell further behind jumps to the current state without animation.
- **In the browser:** the PIN of the current room is kept in `sessionStorage`, so a reload goes back to the battle.

### Instant news (since 0.27.0)

Before 0.27.0 each browser asked the server for the room once a second, so a friend's move or chat line showed up to a second late.

- **Poke:** whenever a room changes in a way the other player can see, the server sends a small message, a *poke*, to the room's Supabase Realtime topic (`roomNotify` in [`api/game.js`](../api/game.js), a Broadcast sent over REST). That covers a friend joining, a pick, a resolved turn, chat, rematch and leaving.
- **Reaction:** both browsers listen to that topic (`listenTopic` in [`src/cloudSave.js`](../src/cloudSave.js)). A poke means "ask the server now", and the browser calls `roomState` at once.
- **Nothing to trust in a poke:** it carries only the turn number, the chat count, the room status and which side caused it. All room data still comes from `roomState`, which checks who is asking. A poke caused by the player's own request is ignored, because that request's answer already holds the news.
- **Secret topic:** Broadcast channels are public to anyone who knows their name, so the name is random (`zt-room-` + 128 bits) and is only handed to the two players, in their room view (`topic`). Knowing it lets someone see *when* a room changes, or make the two browsers ask the server once more; nothing else.
- **Turn clock:** each browser also asks right when the turn time runs out, so a timed-out turn is played without waiting.
- **Safety net:** while pokes arrive, the browser still asks every 4 seconds (5 while waiting for a friend), which also keeps the player marked as present. It goes back to asking every second when:
  - the Realtime connection is not up;
  - the server says its last poke could not be sent (`push: false` in the room view);
  - the player's own move or chat is not followed by a poke within 2.5 seconds. The poke for an own action usually arrives *before* that action's answer, so pokes are counted from the moment the action is sent (0.27.0 counted from the answer and always fell back; fixed in 0.27.1).
- **No SQL needed:** Broadcast uses no table. The project must have Realtime enabled and public channels allowed, which is the default.
- **Local test server:** there is no Supabase there, so pokes travel as Server-Sent Events from the dev server (`/__dev/room-events` in [`vite.config.js`](../vite.config.js)).

### Why this is hard to abuse
- A player's pick is never sent to the other player before the turn is resolved; the browser only learns that the other player has picked.
- Moves are validated like in ranked battles, against the battle the server stored, and only for the current turn.
- Only the two players of a room can read it or write to it. Anyone else gets "no room with that PIN", the same answer as for a PIN that does not exist. Other players' user ids are never sent.
- Chat text is cleaned on the server (control and text-direction characters removed, length capped) and shown as plain text, never as HTML. Stickers are sent as an id from a fixed list.
- Players cannot read or write `battle_rooms` directly (no grants, RLS on).

## Champion NFT

### Contract
`ZooTossChampions` (ERC-721 "Zoo Toss Champions", ZTC) lives in the contracts repo: `src/ZooTossChampions.sol`, with its tests and `script/DeployChampions.s.sol`.
- One token per `animalKey` = `keccak256("zootoss:<userId>:<animal uid>")`.
- Metadata (name, description, attributes) is on-chain (`tokenURI`).
- Tokens are transferable; the animal stays in the game.

### The NFT's picture

What a wallet (MetaMask) or a block explorer shows for a token is the `image` of its metadata.

Where the card shows (checked 2026-12-10 with the v2 tokens):

| Where | Shows the card |
|---|---|
| MetaMask | Yes, once the token is added and **Display NFT media** is on. |
| Blockscout (`base-sepolia.blockscout.com/token/<contract>/instance/<id>`) | Yes. The game's **View on Blockscout** link opens this page ([`nftPageUrl`](../src/web3Config.js), since 0.36.1). |
| BaseScan (`sepolia.basescan.org/nft/<contract>/<id>`) | No: a placeholder, with the right name, owner and attributes. BaseScan showed a placeholder for 24 other NFTs too (Base Sepolia and Base mainnet; PNG, WebP and SVG pictures), and its page has nothing that loads or refreshes a picture. Nothing in the contract can change that. |

- **v1 (2026-12-05, no longer used by the game):** the image is an SVG trophy that the contract builds itself. A deployed contract cannot be changed, so this picture cannot be changed either.
- **v2 (live since 2026-12-10, used by the game since 0.36.0):** the image is the animal's card from the game, a file of the game's site:
  `imageBaseURI + animalId + "-" + mutation + imageSuffix` = `https://web-game-drab.vercel.app/nft/cosmic_dragon-Rainbow.webp`.
  - The files are in [`public/nft/`](../public/nft/), one per animal and mutation (see [animal-cards.md](animal-cards.md#nft-pictures-0350)). They are in the game since 0.35.0, before v2 is deployed, so that the first time a wallet asks for a picture it is there.
  - v2 copies the tokens of v1: the same numbers, owners and data. Players do nothing; the tokens in v1 stay where they are, with the old picture.
  - The owner of the contract can move the pictures (`setImage`), or bring the on-chain trophy back with an empty address.

**Moving to v2** (once, in this order):
1. Merge the update with the card files (0.35.0) and check that `https://web-game-drab.vercel.app/nft/giant_moon_griffin-Emerald.webp` opens. Done 2026-12-10.
2. Deploy v2 with `previous` = the v1 address and the image address above (contracts repo, README "Deploy"). Done 2026-12-10: it copied the 4 tokens of v1.
3. Put the v2 address in `NFT_CONTRACT_ADDRESS` in [`src/web3Config.js`](../src/web3Config.js) and deploy the game (0.36.0). The signer key stays the same.
4. Put the v2 address in the Champion Frame firmware (its QR code) and install it again.

Between 2 and 3 the game still mints in v1. v2 copies such a token too: its first mint first copies what is missing (`importPrevious`).

**Seeing the card in a wallet.** A wallet lists NFTs per contract, so the tokens of v2 have to be added to it once:
- In the game: Battle → Champions → open the Champion → **Add to MetaMask** (`wallet_watchAsset`, type `ERC721`; [`web3Manager.watchChampion`](../src/web3Manager.js)). The wallet accepts only a token that its selected account owns.
- By hand: MetaMask → NFTs → Import NFT, with the contract address below and the token number.
- MetaMask loads a picture from a web address only when **Display NFT media** is on (Settings → Security & privacy).
- The v1 tokens stay in the wallet with the trophy picture until the player hides them there.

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

   Then run [`supabase/migrations/20261208090000_battle_rooms.sql`](../supabase/migrations/20261208090000_battle_rooms.sql) (0.26.0). Until then, Room Match answers that friend battles are not available; everything else works.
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

### Live deployment (Base Sepolia)
**v2, 2026-12-10** (the contract the game uses since 0.36.0):

| | |
|---|---|
| Contract | [`0x1Ca6e5556A0288Caf739297C74FC567015d9D540`](https://sepolia.basescan.org/address/0x1Ca6e5556A0288Caf739297C74FC567015d9D540) |
| Owner | `0x73739f36aEcd31399e13e462ABfF43CeC24D33B3` (as in v1) |
| Signer | `0x2aD2708f03634563ED55344e8584020dbC75f713` (as in v1; key in Vercel `NFT_SIGNER_KEY`) |
| Copies | v1 below (`previous`): tokens #1 to #4, same owners and data |
| Pictures | `https://web-game-drab.vercel.app/nft/` + `<animalId>-<Mutation>` + `.webp` |
| Deployed by | `0x55F03ee5E83b9EF49B49570e1172295750410b2D`, tx `0xda05f25df8319bb30cec1eaa674252ea0a2c1320af9cfff04f85d613077749ea` (one transaction, 4,856,955 gas) |

The EIP-712 domain is by name, version, chain and contract address, so a voucher signed for v1 does not work in v2 and the other way round.

**v1, 2026-12-05** (trophy picture; no longer used by the game):

| | |
|---|---|
| Contract | [`0x28B722c0E68Dd3bE03f7199C4d3434B404aE0356`](https://sepolia.basescan.org/address/0x28B722c0E68Dd3bE03f7199C4d3434B404aE0356) |
| Owner | `0x73739f36aEcd31399e13e462ABfF43CeC24D33B3` |
| Signer | `0x2aD2708f03634563ED55344e8584020dbC75f713` |
| Deployed by | `0x55F03ee5E83b9EF49B49570e1172295750410b2D`, tx `0xe8edea71bfa1697dad5c7fa06031be89e5dbd8757a73ff954475c630ee745f0e` |

The game server's EIP-712 digest was checked against the `hashChampion()` of v1 and of v2; they match.
