# Animal cards (0.29.0)

Every animal a player owns has a collectible card that can be saved as a PNG or shared. Cards are made entirely in the player's browser: no server call, no database, no contract.

## Where players open it

The animal's picture is a button with a small yellow card badge:
- in the Pen;
- in the Inventory;
- in Champions (Battle Arena menu).

Escape or Close closes the card; the window behind it stays open.

## What is on a card

| Part | Source |
|---|---|
| Name in its mutation colour, element badge, mutation · element · role | `fighterOf` in [`src/battleRules.js`](../src/battleRules.js) |
| The animal in 3D, with mutation colours and halo | `buildVoxelAnimal`, rendered off screen (600 × 600) |
| Frame colour | Rarity (Common grey, Rare blue, Epic purple, Legendary gold, Mythic teal); Rainbow mutation = rainbow frame |
| HP, ATK, SPD | The same numbers as in battle |
| Two moves | The element move and the role skill, with their uses |
| Wins, "Caught in …" | `animalWins` in the save, and the animal's home zone |
| CHAMPION stamp | `CHAMPION_WINS` wins or more |
| NFT number | Only when the Champion NFT is minted (`nftTokens` in the save) |
| Owner | The player's name, or "Zookeeper" |
| Card number | `ZT-XXX-XXXX`, fixed per animal (a hash of its uid) |

The design is Zoo Toss's own (Chunky Voxel: navy outlines, cream panel, rarity frame). It deliberately does not follow the layout of other card games.

## Code

- **Data:** [`src/cardData.js`](../src/cardData.js) works out what is printed on the card. It has no three.js or DOM, so it has unit tests (`tests/unit/animal-card.test.mjs`).
- **Drawing:** [`src/animalCard.js`](../src/animalCard.js) draws the card on a 750 × 1050 `<canvas>` (playing-card ratio) and turns it into a PNG. The game loads it only when a card is first opened, so it is not part of the first download.
- **Viewer:** `openCardView` in [`src/main.js`](../src/main.js):
  - the tilt and the holo shine are CSS only, so the saved PNG is flat;
  - **Save card** downloads the PNG;
  - **Share** appears only on touch devices that can share files (`navigator.canShare`), and falls back to saving.
- **Test:** `tests/e2e/cards.spec.mjs` opens a card from the Pen, checks the image is 750 × 1050, saves it and checks the file is a PNG.

## Champion Frame: sending a Champion to an ESP32 frame (0.31.0, without Wi-Fi since 0.33.0)

A Champion Frame is a small desk frame (ESP32 DevKit + SH1106 OLED) that shows Champion NFTs. Its firmware is a separate, local project (`champion-frame/`, next to this repo). The game puts the NFTs on it over the USB cable.

Since 0.33.0 the frame has **no Wi-Fi** and does not read the chain. The page reads the NFT and sends the data; the frame keeps it in its flash and shows it.

- **Where:** Battle Arena menu → Champions → **To Frame**, next to a minted Champion. The button only exists where the browser has Web Serial (Chrome or Edge on a computer).
- **Steps:** plug the frame in → **Connect frame** (the browser asks which port) → **Send to frame**. Nothing is typed: there are no Wi-Fi fields.
  - "This Champion" sends that token. "All my Champions" sends every minted Champion of the save (up to 20); the choice appears when the save has more than one.
  - Sending replaces what the frame had.
- **Where the data comes from:** the chain, not the save. [`src/championChain.js`](../src/championChain.js) asks the NFT contract `ownerOf(id)` and `champion(id)` from the browser (public `eth_call`, no wallet needed).
  - Two endpoints are tried in order: `https://sepolia.base.org`, then `https://base-sepolia.gateway.tenderly.co`. Both are in `connect-src` of the `Content-Security-Policy` in [`vercel.json`](../vercel.json); a test checks that.
  - If neither answers, nothing is sent and the frame keeps what it had.
- **What is sent:** token number, animal id, name, rarity, mutation, wins at mint, mint time, the owner right now, and the time of sending. All of it is public. Nothing goes through the game server.
- **What the frame shows is a snapshot.** It does not change when the NFT is sold; its ownership page says "OWNER ON <date sent>". Its QR code opens the NFT's page on BaseScan, which is live.
- **Firmware needed:** 6 or later. An older frame (the Wi-Fi firmware) answers the hello with a lower number and the dialog says to run `send-to-frame` again.
- **Connecting restarts the board (0.31.1).** Opening the port resets an ESP32, like the Arduino tools do. So:
  - the page leaves DTR / RTS alone (0.31.0 switched them off, which reset the board a second time);
  - the page takes a new reader after a read error that is not fatal (line noise during the restart);
  - the frame says `ZT BOOT` when it starts and the page asks again at once, so connecting takes about two seconds.
- **"That board is running another program"** means text came from the board but never a `ZT` answer: another sketch was uploaded to it. Install the frame firmware again. **"The board sent nothing back"** means no bytes at all: a charge-only cable, or another program holds the port.
- **Code:** [`src/frameLink.js`](../src/frameLink.js) (the line protocol and the Web Serial transport), [`src/championChain.js`](../src/championChain.js) (reading the NFT), `openFrameDialog` in [`src/main.js`](../src/main.js).
- **Header:** `Permissions-Policy` in [`vercel.json`](../vercel.json) has `serial=(self)`; with `serial=()` the browser refuses Web Serial on the site.
- **Not in the game:** installing the firmware on a board. That is done once from the `champion-frame` project (`send-to-frame.bat`), which installs it empty.
- **Tests:**
  - `tests/unit/frame-link.test.mjs`: the protocol against a simulated frame, and the Web Serial transport.
  - `tests/unit/champion-chain.test.mjs`: decoding the contract's real answer for Champion #1, endpoint fallback, unknown tokens.
  - `tests/e2e/frame.spec.mjs`: the dialog with a simulated serial port and locally answered chain endpoints.
  - In the `champion-frame` project, `tools/host/game-to-frame.mjs` runs these two modules against the firmware's own code built for a computer, with the real NFTs.
  - Not yet tried: the real board with this firmware in a real browser.

There is no link that opens a Champion. The `?champion=<id>` page and `GET /api/champion` from 0.30.0 were removed in 0.31.0: everything is reached from the menus.
