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
