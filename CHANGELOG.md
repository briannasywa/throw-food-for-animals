# Changelog

Every update merged into `main` must add an entry here (see [CONTRIBUTING.md](CONTRIBUTING.md)). The game reads this file and shows it in the **Changelog** menu.

Format (newest on top):

```
## 0.5.0 — 2026-12-01
### Added
- Short, player-facing sentence.
### Changed
- …
### Fixed
- …
```

Use only the sections you need: `Added`, `Changed`, `Fixed`, `Removed`. Bump the version in `package.json` to match the top entry.

## 0.37.1 — 2026-12-12
### Fixed
- Demo Mode on phones: the gym step no longer gets stuck. Pull-ups start when you walk in, and the demo moves on after 3 seconds.

## 0.37.0 — 2026-12-10
### Added
- **Guided Demo Mode** (`?mode=demo`) for pitching, in the style of the new-player tutorial: throw near → train 3 seconds → throw far → 1v1 battle → view the Champion card. Each step says where to go (an arrow marks the place) and what to press (the game dims and the button is highlighted), and only moves on once you have done it. Back and Restart are in the panel.
### Fixed
- Victory cards keep the same size when your team has only 1 or 2 animals, and your photo fills its frame.
- Dev and Demo modes no longer fail to set up the Pen when they start.

## 0.36.2 — 2026-12-10
### Fixed
- Added solid collision for the Shop booth so the player and companion pets can no longer walk through the Shop walls or counter (companion pets also respect Pen fences).

## 0.36.1 — 2026-12-10
### Changed
- The link on a minted Champion is now **View on Blockscout**: that page shows the NFT with its card picture. BaseScan lists the NFT too, but shows a placeholder where its picture should be.

## 0.36.0 — 2026-12-10
### Added
- **Add to MetaMask** on a minted Champion (Battle → Champions): puts the NFT in your wallet's NFT list, with its card picture. If your wallet cannot do that from the game, you get the address and token number to add it by hand.
### Changed
- Champion NFTs now live in a new contract, and their picture in wallets and on BaseScan is the animal's card from the game. Your NFTs were copied over with the same numbers and owners; you do not have to do anything. To see the card in MetaMask, add the NFT again with the new button (and turn on "Display NFT media" in MetaMask's settings). The old NFTs keep the trophy drawing and are no longer used by the game.
- **View on BaseScan** opens the NFT's own page, the one with its picture.

## 0.35.0 — 2026-12-10
### Added
- Card pictures for Champion NFTs: the animal's card, as in the game, for every animal and mutation. Wallets and BaseScan will show them in place of the trophy drawing once the NFT collection is moved to its new contract (the next update). Nothing changes in your wallet yet.

## 0.34.1 — 2026-12-10
### Changed
- Attack now uses a sword icon in Line up and Pick from Pen.
- When one animal's stats need more than one line, every card in the list shows them on three lines (HP, ATK, SPD), so cards stay the same height with no empty gap.

## 0.34.0 — 2026-12-10
### Added
- Minted NFT cards can be saved as a card or as a 1:1 profile picture (a close-up of the animal's face on a contrasting background).
- New card back with a liquid-marble pattern and a hologram shine that moves as you tilt the card. Tap a card to flip it.
- Legendary and Mythic cards get a soft hologram foil behind the animal.
### Changed
- Battle energy now sits in the Quickmatch card, with a "Refill in hh:mm:ss" countdown while it is not full.
- Champions lists every animal in your Pen. Rows open to show View card and Mint; Mint says why it is not available yet, and the NFT number can be copied.
- Animal card front is cleaner: smaller element badge, a backdrop that contrasts with the animal, skills side by side with their uses (×N).
- Line up and Pick from Pen show HP, ATK and SPD as an icon row.
- Preview cards (not yet minted) can be viewed but not saved or shared.
### Fixed
- Modal close buttons line up correctly.

## 0.33.0 — 2026-12-10
### Changed
- The Champion Frame no longer needs Wi-Fi. When you press To Frame, the game reads your NFT from the blockchain and sends it to the frame over the USB cable. The frame keeps it and shows it, even after it is unplugged. You no longer type a Wi-Fi name or password.
- The frame shows the NFT as it was when you sent it. Send again to update it.
- The QR code on the frame now opens that NFT on BaseScan, not the game.
- A frame needs the new firmware for this: run send-to-frame on it once more.
### Fixed
- The game no longer stops while connecting when it is run from the development server (an error added in 0.32.0; the live game was not affected).
## 0.32.0 — 2026-12-10
### Added
- Dev Mode (`?mode=dev`) cheat panel and 5-act Demo Mode (`?mode=demo`) director for live demos and testing, responsive across phone, tablet, and desktop.
- Solid Pen fence collision so the player cannot walk through the Animal Pen walls.
### Fixed
- Dev/Demo badges and panels automatically hide during battle arena, gacha unboxing, throw flight, and modal overlays, and Dev panel closes on outside tap.

## 0.31.1 — 2026-12-08
### Fixed
- Connecting a Champion Frame is quicker and steadier. The game no longer restarts the board a second time, and it keeps listening while the board restarts after being connected.
- When the board you chose is not a Champion Frame, the game now says why: the board is running another program, or it sent nothing at all (cable, or the port is in use).

## 0.31.0 — 2026-12-08
### Added
- Send a Champion to your Champion Frame from the game: in the Battle Arena menu, open Champions and press To Frame next to a minted Champion. Plug the frame (an ESP32 board with a small screen) into your computer, press Connect frame, then Send to frame. The first time, the game also asks for the Wi-Fi the frame should use. Works in Chrome or Edge on a computer.
- You can send one Champion or all the Champions in your wallet.
### Removed
- The Champion link added in 0.30.0 (`?champion=1`). Champions are opened from the menus inside the game, so no special link is needed.
### Fixed
- In the Champions window, Esc now closes an open animal card first, not the window behind it.

## 0.30.0 — 2026-12-08
### Added
- Champion pages: a link to the game that ends in `?champion=1` opens the card of Champion NFT #1, with its current owner and mint date read from the blockchain, and a link to BaseScan. Anyone can open it, no sign-in needed. It is where the QR code on a Champion Frame leads.
### Fixed
- Animal cards on short screens (a phone held sideways, a small window): the card now shrinks to fit, so it no longer covers the buttons under it.

## 0.29.0 — 2026-12-08
### Added
- Animal cards: every animal you own has its own collectible Zoo Toss card. Tap the animal's picture in your Pen or Inventory (the small yellow card badge), or in Champions, to open it.
- A card shows the animal in 3D with its mutation colours, a frame in its rarity colour, its element and role, HP, ATK and SPD, its two special moves, its wins, where it was caught, your name and its own card number. Champions get a CHAMPION stamp, and minted ones show their NFT number.
- Tilt the card with your mouse or finger to see it shine. Save card downloads it as a picture; on phones, Share sends it straight to your gallery or a chat app.

## 0.28.1 — 2026-12-08
### Fixed
- Friend battles: a chat bubble that arrived while the camera was close in on a move could land far from your friend's animal, or below the edge of a phone screen. Bubbles now always sit above the animal in the normal arena view and stay on screen.
- Friend battles: if the match ended while the opening intro was still playing (for example your friend left at once), the result played on an empty arena with the line-up animals still standing, and after a Rematch your moves stayed locked for the whole match. The intro now tidies up and the moves unlock.
- The arena's sand floor no longer has a pale hole between the two animals. It was cut out by the effect that hides stands in front of the battle camera.
- The training countdown shows whole seconds, and the stadium stands sit a little further from the Pen, with trees cleared from the arena. Objects right in front of the battle camera are hidden so they no longer block the view.

## 0.28.0 — 2026-12-07
### Added
- The Battle Arena is now a voxel stadium: tiered stands with a colosseum front, an orange roof over the back stand, a big scoreboard, floodlights and two gate towers (blue for your team, red for your opponent).
- A crowd fills the stands during battles. Each side's fans jump and cheer when their animal lands a hit, knocks out a foe or enters the arena.
- Every new battle opens with an intro: the camera sweeps into the stadium, you and your opponent face off (VS), then both teams line up with their names and elements. Tap Skip (or press Space, Enter or Esc) to jump straight to the first turn.
- Battles are more cinematic: your zookeeper points or raises a fist to give each command, the camera moves in for the attack and cuts to the target on a hit, element moves fire a bolt in their colour, Smash jumps and spins, and knock-outs spin and fall. Critical hits and the final blow play in slow motion.
- A new ending: VICTORY! or DEFEAT, your zookeeper celebrates (or hangs their head), then the winning team's cards slide in before the result. Skip works here too. Auto battles keep it short, and slow motion and shaking are off if your device asks for reduced motion.
### Changed
- Battles have a new move wheel in the bottom-right corner, around your active animal. Each move tile shows plain numbers (ATK, HIT, uses). On a computer, hover a tile to see them and click to use it; keys 1–4 still work.
- On phones, tap a move once to see its numbers and tap it again to use it. Or hold the round button with your animal, slide toward a move and let go to use it (let go on the button to cancel).
- Switching animals now happens on the same wheel: the tiles turn into your bench animals, with a Back tile.
- HP cards are cleaner. The element is now an icon, and the animal's name takes its mutation colour (Gold, Diamond, Emerald, Rainbow). The red trail on the HP bar shows how much was just lost.
- Battle messages are shorter ("Critical!", "Super effective!", "KO!") and Auto, Skip, Chat and Forfeit are now icon buttons.
- In friend battles, the turn timer is a ring around your animal on the wheel.
- The Battle Arena menu is grouped: your Line Up on top, then Quickmatch and Room Match side by side. Battles left today show as trophies. Stats, Champions, How to play and picking from your Pen open in their own small windows.
- The stadium is built the first time you walk toward the arena, so the game starts as fast as before. On phones it has fewer rows, a smaller crowd and no stand shadows.
- You can no longer walk through the arena's stands; walk in through the open front.
- The red and blue mats are gone from the arena floor; the animals now stand on the sand.
- The missed-throw card is tidier: no empty picture space, and it only says what went wrong (for example "Meat is for Jungle"). The small coins for the scraps still arrive, the card just no longer lists them.
- On phones the throw panel is more compact: a square Throw Power button now sits next to a shorter Throw button and opens the power slider above the panel. The meter and the GOOD / MAX estimate stay as they were. On PC the panel is unchanged.
- On phones the Food Bag is a single slim line: the food's picture, name and Basic / Enhanced tag on the left, its zone on the right. On PC it is unchanged.
### Removed
- The old VS sign behind the arena. The stadium scoreboard replaces it.

## 0.27.1 — 2026-12-06
### Fixed
- Friend battles: after your own move or chat message, the game went back to asking the server every second until your friend did something. It now stays on the quiet rhythm (the news still arrives instantly either way).

## 0.27.0 — 2026-12-06
### Changed
- Friend battles react at once: your friend joining, their move, the played turn and chat now show up right away instead of up to a second later. If the live connection drops, the game checks every second as before.
- Every action is a little faster again: the server now makes one trip to the database per action instead of two.

## 0.26.2 — 2026-12-06
### Changed
- Throwing, buying, battles and every other action answer much faster. The game server now runs in Singapore, next to the database; it used to run in the United States, so each action crossed the ocean several times and took about a second.
- Your zookeeper raises their arm the moment you throw, before the server answers.
### Fixed
- Friend battles: the move buttons were rebuilt about once a second, so a tap could be lost now and then. They now stay in place, and a move you picked stays locked while it is on its way to the server.

## 0.26.1 — 2026-12-06
### Fixed
- Battles on a phone held sideways: the bottom buttons (Auto, Forfeit, Chat, Leave) were below the edge of the screen and could not be tapped. The battle screen now fits: both cards sit in the top corners and the four moves share one row.
- Friend battles on phones: a chat bubble no longer covers the name and HP card. Your friend's bubble now sits beside their card and yours just below it.
- Long chat messages are no longer cut off at the top of the screen or squeezed at its edge, and two bubbles shown at the same time no longer cover each other.

## 0.26.0 — 2026-12-06
### Added
- Play with a friend: in the Battle menu, Create room gives you a 6-digit PIN. Your friend types it in under "Play with a friend", and the two of you battle live, turn by turn.
- Chat and stickers during a friend battle: messages pop up above the sender's animal and are kept in the chat panel (C opens it on desktop). You can mute your friend's messages.
- Friend battles have 30 seconds per turn (after that the game picks a move for you) and a Rematch button. They are friendly matches: no trophies, cash or daily battles are used.
- A reminder when you open the game with an unfinished battle: go to the arena to resume it.
### Changed
- The Battle Arena is bigger and now stands behind the Pen, in a courtyard that reaches further back. The Pen stays in the middle.
- Battle now opens at the Battle Arena: walk onto it and press V (or tap the prompt; on phones it opens when you walk in). The Battle button in the Menu is gone.

## 0.25.0 — 2026-12-06
### Added
- Battles are now turn-based and happen in a 3D arena in the courtyard: your animal and the opponent's face each other, and each turn you pick a move.
- Four choices per turn: Strike (never misses), your animal's element move (stronger, 6 uses), its role skill (Guard, Smash, Dash or Breather), or Switch to another animal in your team.
- Auto plays your turns for you, and Skip to end finishes the fight at once.
- A battle you leave unfinished (reload, closed tab) is kept: open Battle and press Resume your battle.
- Forfeit leaves a battle; it counts as a loss.
### Changed
- A battle now takes a minute or two instead of a few seconds. Trophies, the 10 battles a day, rewards and Champions work as before.

## 0.24.1 — 2026-12-05
### Fixed
- The Skins tab no longer says USDC skins "open with the next update"; it explains that they go to the account signed in with your wallet.
- USDC skin buttons show just the price (like the Items tab), so they fit on one line.

## 0.24.0 — 2026-12-05
### Added
- The six USDC skins in the Shop's Skins tab can now be bought: Toxic Hazmat and Lava Firefighter (0.50 USDC), Glow Sea Diver and Christmas Elf (0.75), Frost Explorer and Galaxy Astronaut (1.00). Sign in with your wallet first. The skin is added to that account, works on every device, and you wear it right away.
### Changed
- The USDC Shop moved to a new contract that can sell new items. Power Boosts and Legendary Baits you bought before are still yours.

## 0.23.0 — 2026-12-05
### Added
- Zookeeper skins in the new Skins tab of the Shop: buy Farm Overalls and Jungle Ranger with cash and wear them right away. Six more zone skins (USDC) can be tried on with Preview and open with the next USDC Shop update.
### Changed
- The Shop has three tabs: Upgrades, Items and Skins. USDC items sit with the rest, the wallet status shows on every tab, and the Shop remembers your last tab.
- Softer glow in Toxic, Glow Sea and Galaxy: glowing rocks, track edges and Galaxy stars no longer dazzle.
- The Mystery Egg is labelled "Mystery" in the Shop.

## 0.22.0 — 2026-12-05
### Added
- Battle Arena (Battle button, V, or Menu → Battle): pick up to 3 animals from your Pen and fight another player's team. The server finds an opponent with a similar trophy count and the fight plays out by itself.
- Elements and roles: Water beats Fire, Fire beats Ice, Ice beats Nature, Nature beats Toxic, Toxic beats Water (×1.5 damage). Galaxy animals are Cosmic and neutral. Each species is a Tank, Striker, Swift or Balanced fighter, and mutations make animals stronger.
- Wins give trophies and 3 minutes of your Pen's income; losses cost a few trophies. You have 10 battles a day, refilled at midnight.
- Your team also defends: other players fight it when they look for an opponent. Defending never costs you trophies.
- Trophies board in Records.
- Champions: an animal that wins 10 battles becomes a Champion. Sign in with your wallet to mint it as a Zoo Toss Champion NFT on Base Sepolia (you pay the gas).

## 0.21.0 — 2026-12-05
### Changed
- Your zoo now lives on the game server. Every throw, catch, Mystery Egg, purchase and sale is decided there, so saves can no longer be edited to cheat and the leaderboard is fair for everyone.
- The game needs an internet connection. It shows "Connecting…" while it loads your zoo, and if the connection drops it pauses with "Connection Lost" and reconnects by itself. Your progress is safe on the server.
- USDC shop items go to the account signed in with the same wallet (Menu → Account → Sign in with Wallet), so they follow you to every device. The shop tells you before you pay if you are not signed in with that wallet.
- Signing in with a wallet or Google moves your guest progress to that account. If both have progress, you choose which one to keep.
- Your leaderboard name is saved with your account.
- Saves from earlier versions are checked once: things that could not happen in the game (unknown animals, upgrades that were never bought) are removed. Your real progress stays.
- Pull-up training stops when you close the game.
### Fixed
- Two animals caught at almost the same moment could share an id, so selling or equipping one could pick the other.

## 0.20.0 — 2026-12-05
### Added
- Throwing Zone: a pink strip between the courtyard and the Lobby. Step into it and you snap to the throw spot in a cinematic throw mode (black bars, camera over your shoulder facing the track). You throw only from throw mode and stay in it until you leave.
- Throw Power slider in throw mode: pick any Power from 1 up to your current Power to land food in a zone you skipped. Marks show where each zone starts, and the zone buttons snap to it.
- The courtyard sits in a forest: dense voxel trees right outside the fence, taller trees behind them and soft forest hills in the distance.
- Each zone has its own sky and mist while your food flies through it, and Galaxy has a starry sky.
- The Legendary Bait has its own model: a golden, crowned meat-on-the-bone with sparkles.
### Changed
- New map: a bigger courtyard (110 × 90 m) with a fence all around; Gym, Shop and Pen moved to fit. You walk only in the courtyard and the Throwing Zone; the track and animal zones are for your food.
- The Lobby is 0–30 m and Farm starts at 31 m (Galaxy 2,849–5,018 m). This replaces the 200 m Lobby, and throw distances are back to the values that fit it.
- The track is 36 m wide from the Lobby on, and tall cliff walls line every zone, so there is no empty sky beside the track.
- Short throws (Lobby and Farm) leave the Zookeeper's hand and fly in a high arc while the camera stays behind you. Long throws start from the hand too, then switch to the fast chase camera. Space or tap still speeds a throw up 3×.
- The throw panel and Food Bag hide while the food is in the air.
- The throw meter shows GOOD and MAX estimates again (with the Power slider) instead of coloured zone parts.
### Removed
- The ocean around the island and falling off the edge: the courtyard is closed in by forest.
- Zone gates over the track and the Next Goal chip in the HUD.

## 0.19.0 — 2026-12-05
### Added
- Achievements: 19 long-term goals in Quests. Each one you unlock gives +1% income forever, and they stay after Rebirth.
- Global leaderboard in Records (R): top players by catches, Rebirths and achievements (Hard mode). Pick your name there.
- Records also shows your best throw, Rebirths and achievements.
### Changed
- The game lowers its graphics quality by itself when your device struggles, so it stays smooth on slower laptops and phones.
- Faster loading after updates: the 3D engine is downloaded once and cached.
- Rebirth now says that achievements and USDC Power Boosts are kept.
### Fixed
- Esc closes menus even while you are typing in a text box.

## 0.18.3 — 2026-12-05
### Fixed
- USDC Power Boosts are permanent: they are applied again after every Rebirth.
- USDC purchases are always credited, also for saves from before 0.16.
- Opening the game in a second tab no longer overwrites your progress. The extra tab pauses until you press "Play here".
- No more false "Two saves found" the first time you open the game on another device each day.
- Mystery Egg: the animal is yours the moment you pay, even if you close the game during the spin. The game behind the egg screen is paused, and Esc closes it.
- Legendary Bait and Magic Food are used up when the food lands, and the Food Bag goes back to Carrot when your last bait is gone.
- Space no longer throws food during View Biome.
- Food lands exactly where the game says it does, there are no gaps between zones, and max-range throws land on the ground.
- The camera keeps long and sped-up throws in view and no longer hides behind cliffs.
- Daily quests: rewards you completed but didn't claim are paid out at midnight, changing the clock no longer gives new quests, and "Far Feeder" picks a zone you can reach.
- Players with progress skip the tutorial on a new device.
- Camera lock stays on after pull-up training, and View Biome no longer hides the cursor.
- The game keeps working when opened over plain http (for example a phone on your local network).
- Notices fit on phone screens, the zone chip shows where you are standing, and buying pen slots or pull-up levels shows a message.
- Smaller fixes: Sell All only sells the animals it listed, open Quests/Index/Rank windows update live, smoother sprinting, sharper bloom after resizing, game font on gate signs, and no more "1000.0K".

## 0.18.2 — 2026-12-05
### Fixed
- The USDC Shop is open: purchases go to a shop contract that is live on Base Sepolia.

## 0.18.1 — 2026-12-05
### Changed
- USDC Shop: back to paying for gas with a little Base Sepolia ETH (approve, then buy). The shop opens once its contract is live.
- The shop's ETH faucet link now works without any mainnet balance.

## 0.18.0 — 2026-12-02
### Changed
- USDC Shop: pay with USDC only. You sign once in your wallet and need no ETH for gas. The shop opens once its contract is live.
### Fixed
- Buying while your wallet is on another network no longer reloads the page and cancels the purchase.
- The USDC Shop now says when it is unavailable or busy, instead of "Transaction failed".

## 0.17.2 — 2026-12-02
### Fixed
- Laptops and PCs always get the PC layout now, touchscreen or not. The joystick layout is only for phones and tablets.

## 0.17.1 — 2026-12-02
### Added
- Click your wallet address to disconnect it, then connect again or pick another MetaMask account.
### Fixed
- The "Sign in with Wallet" button now shows in Menu → Account.
- PCs with a touchscreen no longer get the phone layout with the joystick.

## 0.17.0 — 2026-12-02
### Added
- Cloud save: your progress is saved online automatically as a guest, no sign-up needed.
- Menu → Account: sign in with your wallet to play the same save on other devices.
- If this device and your account both have progress, the game asks which save to keep instead of overwriting one.

## 0.16.0 — 2026-12-02
### Added
- Daily quests: 3 new quests every day, with rewards that grow with your farthest zone.
- Complete an Index page (every animal in a zone) to claim a permanent +5% income.
- Missed throws now pay a little cash for the scraps.
- Tap the screen or press Space during a throw to speed it up 3×.
- The USDC Shop restores your purchases from the blockchain when you reconnect your wallet, even on another device or after clearing browser data.
- The USDC Shop shows a Basescan link to your last purchase, plus links to get test USDC and ETH.
### Changed
- The throw meter now shows which zone each part of the bar lands in. The green part is where your food's animals live, and the throw label names the zone you aimed at.
- Shop reorganized: Upgrades first, then Items, then the USDC Shop. Everything is in English.
- Boost Power and Instant Cash only appear in the Shop once they are worth buying.
- USDC Power Boost now gives +25% of your current Power (at least +10) instead of a flat +100.
- USDC purchases approve only the item's price instead of an unlimited amount, and prices are read from the contract.
- Wallet messages now show inside the game instead of browser pop-ups.
- Income and pull-up Power keep counting at the normal rate when the game is in a background tab.
- The camera starts behind your Zookeeper when you throw, so the food no longer fills the screen.
### Fixed
- A missed throw now says "Missed!" instead of "Caught!".

## 0.15.2 — 2026-12-02
### Fixed
- Every animal now earns money in Hard mode; small earners like the Rabbit no longer show +$0/min.
- Pull-Up upgrades now raise Power per minute at every level in Hard mode (levels 2–5 used to stay at 60/min).
- Income and pull-up Power are no longer rounded down every second, so Rebirth and pet bonuses always count.
- Magic Food is only used when your food lands in its own zone, not on missed throws or with Legendary Bait. Its shop text no longer claims it boosts mutations.
### Changed
- The Easy/Hard switch is no longer shown to players. If you are already on Easy, it stays so you can go back to Hard.

## 0.15.1 — 2026-12-01
### Removed
- Removed the Wind HUD indicator from the Throw panel per team feedback.
- Removed the Offline Earnings pop-up per team feedback.

## 0.15.0 — 2026-11-29
### Added
- Live Wind indicator in the Throw panel showing Tailwind (+%) or Headwind (-%) before you throw.
- Active biome gimmicks: Farm (+20% stamina regen), Jungle (+8% rain glide), Toxic (3× mutation chance), Lava (higher thermal arc), Glow Sea (1.25× faster meter), Christmas (+50% sell value), Frost (2× stamina drain), and Galaxy (+15% zero-gravity glide).

## 0.14.0 — 2026-11-28
### Added
- Compact "Next Goal" indicator in the HUD guiding you toward the next biome, food upgrade, or quest reward.
- Offline earnings pop-up when you return after 1+ minute away (up to 2 hours of Pen income).
### Changed
- Web3 (`ethers`) is now lazy-loaded only when connecting a wallet, cutting initial bundle size for faster loading on phones.

## 0.13.0 — 2026-11-28
### Added
- 3D voxel zone gates with distance signboards (Farm · 201 m, Jungle · 261 m, etc.) marking every biome boundary along the track.
- Throw juice: voxel particle trail behind flying food (golden trail on MAX throws), subtle camera shake, and a mini confetti burst on MAX hits.

## 0.12.0 — 2026-11-28
### Added
- Separate Music and SFX toggles in the Menu (preferences are saved per device; M still toggles all audio).
- Floating "+N POWER!" payout indicator right above the gym bar during pull-up training.
### Fixed
- Pending income and pull-up progress are now saved when stopping training or closing/refreshing the tab.
- Rebirth now resets pending income and pull-up counters so pre-rebirth progress cannot carry over.
- Smooth progress-bar animation in the gym training bar and instant reset on payout.

## 0.11.9 — 2026-11-28
### Fixed
- Fixed character staying stuck at Y=0 when falling into the abyss; the character now visibly plunges straight down into the ocean while the camera looks down before the Respawn pop-up opens.

## 0.11.8 — 2026-11-28
### Changed
- Tightened the abyss fall timing: the character drops naturally into the ocean and the Respawn pop-up appears promptly mid-fall.

## 0.11.7 — 2026-11-28
### Changed
- Falling off the island now drops straight down (no spinning) and opens a "You Fell Off!" pop-up with a Respawn at Plaza button.

## 0.11.6 — 2026-11-28
### Changed
- Extended Lobby to 0–200 m and doubled early throw distance (Hard: up to 20 m on your very first throw, Easy: up to 32 m) while keeping Farm unlock pacing balanced.

## 0.11.5 — 2026-11-28
### Added
- Filled the surrounding abyss with a voxel ocean and islets, plus a connecting bridge from the Plaza to the Lobby track.
- Stepping off the cliff edge into the abyss now plays a warning, fall animation, and respawns you back at the start.
### Fixed
- Players can no longer walk through track cliffs (Lobby, Farm, Jungle, etc.), courtyard fences, or the back cliff wall.

## 0.11.4 — 2026-11-28
### Changed
- Swapped background music to a more upbeat CC0 track (*Happy Clappy Loop*).
### Fixed
- Fixed the top-right Menu button getting clipped on narrow viewports (e.g. 400 px responsive mode), made the Menu sheet fit narrow screens, and moved the Bag button above the Throw panel so they no longer overlap.
- Added an inline SVG favicon to eliminate the `/favicon.ico` 404 in the browser console.

## 0.11.3 — 2026-11-28
### Changed
- Lobby is now 4× longer (0–100 m instead of 0–25 m) and early Hard-mode throws travel farther, so opening throws feel punchy and rewarding while keeping Farm pacing balanced.

## 0.11.2 — 2026-11-28
### Added
- Cheerful looping background music (CC0) that starts on your first interaction and respects the Sound toggle (M).

## 0.11.1 — 2026-11-28
### Changed
- The first-time tutorial can no longer be skipped; complete your first throw and catch to finish it.

## 0.11.0 — 2026-11-25
### Changed
- Income is now paid once a minute instead of every second. A bar under Income fills up, and the cash pops in when the minute is done.
- Pull-ups pay out Power once per minute of training. The gym screen shows how much is coming and how long until it lands. If you stop early, what you collected is kept for your next session.
- The HUD shows "Income / min" in the label so the number fits on phones.

## 0.10.4 — 2026-11-25
### Changed
- PC: the top-right buttons (Mode, Wallet, Quests, Index, Rank, Changelog, Camera lock, Sound) now live in one Menu button (Tab), the same Menu as on phones. Hotkeys still work.

## 0.10.3 — 2026-11-25
### Changed
- Income and pull-up Power are now shown per minute instead of per second (for example +$120/min, +60 Power/min). Cash and Power still go up every second; the game pace is unchanged.

## 0.10.2 — 2026-11-25
### Fixed
- The Pen said "1 / 2 pets equipped" (and blocked a pet slot) after an equipped animal had been sold. Old saves are cleaned up on load.

## 0.10.1 — 2026-11-25
### Changed
- The Inventory is now a bag button in the bottom-right corner (PC and phones), with the slot count under it. It is no longer in the top menu or the phone Menu.
- The Food Bag shows only what matters: which rarities a food catches and in which zone.
- The throw meter panel and the Throw button are the same height.
- In Quests, the button lines up with the progress bar.

## 0.10.0 — 2026-11-25
### Added
- Sell animals from the Inventory: each card has a Sell button, and Sell All sells everything in the Inventory after a confirmation that shows the total and warns about rare animals. Animals in your Pen are never sold this way.
### Removed
- Sell All Animals in the Shop. Selling now happens only in the Inventory.

## 0.9.0 — 2026-11-25
### Added
- My Pen shows an empty box for every free slot. Click it to pick an animal from your Inventory.
### Changed
- Animals in the Pen have two actions: Equip (follows you, max 2) and Discard (moves it back to the Inventory). Discard is greyed out with "Inventory full" when there is no room. Selling moves to the Inventory in the next update; until then use Sell All in the Shop.
### Fixed
- Big equipped animals no longer squeeze against you or each other: how far they walk behind you now depends on their size.

## 0.8.0 — 2026-11-25
### Added
- Inventory (B, or Menu → Inventory on phones): when your Pen is full, new catches go here instead of being sold. It starts with 5 slots. Animals in the Inventory do not earn cash.
- Expand Inventory in the Shop: 5 → 10 → 15 → 20 slots.
### Changed
- A catch is only sold automatically when both the Pen and the Inventory are full.
### Fixed
- On laptop screens the top-right buttons no longer cover the cash and Power panel; they wrap to a second row instead.

## 0.7.0 — 2026-11-25
### Added
- All 18 foods have their own voxel look, in the air, on the ground and in the Food Bag (carrot, apple, drumstick, burger, sushi roll, pearl in a shell, candy, ice gem, cake slice and their Enhanced versions).
- The throw panel shows where your throw will land: "GOOD ≈ 60–75 m · Farm / MAX ≈ 100 m · Jungle". Green means your food can land in its own zone, red means it would miss.
### Fixed
- Food now lands upright instead of tilted.

## 0.6.0 — 2026-11-25
### Added
- Every zone now has its own food: a Basic food for Common and Rare animals, and a new Enhanced food for Epic and Legendary ones (Golden Carrot, Honey Apple, Prime Steak, Mega Burger, Magma Roll, Black Pearl, Gingerbread Star, Frost Crystal, Nebula Cake).
- The Food Bag is grouped by zone and shows which rarities each food can catch.
### Changed
- Food only works in its own zone. If it lands in another zone, nobody eats it and the throw is wasted (the food stays in your bag). Applies to Easy and Hard.
- Food no longer has Luck numbers; Basic or Enhanced decides the rarity.

## 0.5.1 — 2026-11-25
### Changed
- Distances are now real: 1 m on screen is 1 m in the world, so zone limits are smaller numbers (Galaxy starts at 2,831 m) but a long throw now looks as far as it reads. Power needed per zone is about the same.
- Long throws feel faster: the camera widens and wind lines rush past the food.
- Rocket Throw quest now asks for 170 m.
### Fixed
- A MAX throw now always lands farther than a GOOD one, and GOOD farther than POOR. Wind used to change distance by up to ±33%, enough to flip them; it is now ±10% and each meter grade has its own distance range.
- The throw meter needle moves at the same speed on every screen (it used to run faster on high refresh rate displays).

## 0.5.0 — 2026-11-24
### Added
- 32 new animals to catch, 4 in every zone from Farm to Galaxy, for example Farm Goat, Jungle Zebra, Ghost Owl, Glow Shark, Walrus and Giant Moon Griffin. Zones now have 8 animals, two per rarity.
### Changed
- Index now counts 68 animals.
- Legendary Bait and the Mystery Egg can give either animal of the top rarity in a zone.

## 0.4.3 — 2026-11-24
### Added
- Animal roadmap for the next updates (v2, v3 and v4 ideas per zone) in `docs/animal-roadmap.md`.
### Fixed
- Animals no longer stand on the food while eating: they stop in front of it, lower their head and chew.

## 0.4.2 — 2026-11-24
### Changed
- Hard mode: Mystery Egg, Magic Food and Boost Power now cost more as you reach farther zones, so Hard still takes about 2–3 hours to reach Galaxy.
### Fixed
- Hard mode: buying Power and trading it back for cash no longer makes free money.

## 0.4.1 — 2026-11-24
### Changed
- Abyss Serpent now sways its long neck and swishes its tail as it swims.

## 0.4.0 — 2026-11-24
### Added
- Changelog menu: see what changed in every update. A dot marks updates you have not seen yet.
- Hard mode: each zone has its own food. Rare and better animals only bite on that zone's food (Carrot in Lobby, Apple in Farm … Galaxy food in Galaxy).
- Mystery Egg in the shop: a spin that unlocks a rare animal from the farthest zone you have reached.
- Magic Food: charges that give your next throws 3.5× Luck.
- Shop: buy Power with cash, or trade some Power for instant cash.
- Phones: help for connecting MetaMask on mobile.
### Changed
- Hard mode is much slower: reaching Galaxy now takes about 2–3 hours. Animal income grows 4× per zone instead of about 30×, pull-ups are slower, and zone food prices follow each zone's income.
- Farm and Jungle animals now use the zone name, for example Farm Chick and Jungle Monkey.
- The throw meter keeps its normal speed in Hard mode.

## 0.3.0 — 2026-11-21
### Added
- Difficulty: Easy (for testing) and Hard (for the demo), each with its own save. Switch it from the top bar, or from the Menu on phones.
- Phones: joystick to walk, swipe to look, pinch to zoom. The throw pad, gym, pen and shop lock the camera on that area until you press Exit.
- Phones: simple top bar (cash, Power, income) with a Menu that holds Quests, Index, Rank, Rebirth and settings.
- Camera lock (L): the camera follows the mouse. Every menu has a keyboard shortcut.
- Food Bag (F): shows your equipped food and opens your food inventory.
- First-visit tutorial.
- Index: View Biome flies the camera through any zone you have reached.
- New gym with a cinematic pull-up camera, a new shop, and a bigger pen that grows when you expand it. Pen animals walk around.
- Taller, zone-themed cliffs along the track.
### Changed
- You can only throw from the pink throw pad.
- Simpler throw panel: just the meter and Throw (Space).
- Lighter graphics on laptops and phones: shorter view distance and simpler cliffs on small screens.
### Fixed
- Keyboard movement and inverted mouse look.
- Mobile buttons no longer slip under the browser toolbar.

## 0.2.0 — 2026-11-21
### Added
- New name: Zoo Toss.
- 36 original voxel animals across 9 zones, and a Zookeeper character.
- Shop items paid in USDC on Base Sepolia: +100 Power and Legendary Bait.
### Changed
- New look: sunny lighting, zone colors from the art direction palette, and a chunky voxel UI.
- Diorama camera with easier controls, plus eating and training animations.
### Fixed
- Wallet address checksum for the shop contract.

## 0.1.0 — 2026-11-09
### Added
- First playable version: throw food, catch animals, earn cash from your pen.
- 9 biomes from Lobby to Galaxy, map UI and in-world action spots.
