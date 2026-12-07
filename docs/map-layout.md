# Zoo Toss — Map layout (0.20.0, courtyard extended in 0.26.0)

1 world unit = 1 m. +z runs down the track toward Galaxy, x is left/right. The numbers live in `LAYOUT` at the top of `src/robloxSeamlessWorld.js`.

```
 z = 5018  ┐ Galaxy end
           │  zones (only food and the camera go here)
 z = 31    │  Farm starts
 z = 0..30 │  Lobby                     track: x −18..18 (36 m), from z = 0
 z = −5..0    THROWING ZONE (zone 0)    x −12..12, pink
 z = −5    ─────── fence with a 24 m opening ───────
           │  COURTYARD                 x −55..55, 110 × 169 m (extended to z −174 for stadium & forest clearance)
           │   Gym  (−32, −28)   Shop (32, −28)
           │   Pen: centred on x = 0, gate z = −45, grows back to z ≈ −85 (max 56 × 40 m)
           │   Battle Arena (0, −136), 32 × 28 m (z −122..−150), spaciously behind the Pen
           │     station, radius 17 m: press V / tap the prompt to open Battle
 z = −174  ─────── back fence ───────
 z = −174..−186 near forest: 2 dense rows of voxel trees (also x ±55..±67, and 1 row in front, z −5..0)
 12–60 m out     mid forest: simple tall voxel trees
 120/190/260 m   far backdrop: 3 layers of 2D voxel-edged silhouettes (from the courtyard centre)
```

## Where the player can walk

- Courtyard: x −53..53, z −172..−5.
- Throwing Zone: x −11..11, z −5..−0.5.
- The player cannot walk onto the track or into any animal zone. The track and zones are still visible from the camera and the throw camera.
- The player starts in the courtyard at (0, −14), facing the Throwing Zone.

## Throwing

- Food is thrown from the middle of the Throwing Zone (z = −2.5).
- The thrown distance equals where it lands: a 40 m throw lands at z = 40. Food never lands in the Throwing Zone.
- Lobby is 0–30 m, Farm starts at 31 m; every later zone moved +18 m in 0.16.0 (Galaxy 2,849–5,018 m).

## Environment (art-direction/environment-spec.md v1, 0.16.0)

Code: `src/courtyardForest.js`, `src/zoneCliffs.js`, `src/zoneAtmosphere.js`, sky dome in `src/zt-lighting.js`.

- Courtyard forest (each layer is one merged mesh = 1 draw call, ≤ 220 trees):
  - Near: 2 dense rows in the 12 m grass strip (back + sides), 1 row in the 5 m strip beside the Throwing Zone, so the forest meets the Lobby cliffs. 3 tree variants, rotated 0/90/180/270°, scale 0.85–1.25. Opening in front = 24 m.
  - Mid: 12–60 m outside the fence, trunk + one leaf box, 14–22 m tall, no shadows. Phones (`low`): half of them.
  - Far: 3 silhouette layers at 120 / 190 / 260 m, `MeshBasicMaterial` + fog, colours fade toward the fog colour.
  - Forest floor plane under it all (900 m wide, z −460..0).
  - Outside the cliff walls (|x| > 91) the forest continues along the track up to z 200 (mid trees + forest floor), side silhouettes run to z 420, and a row of tall trees stands in front of the stepped wall end at the front corners.
- Track: 36 m (15 stripes × 2.4 m), rectangular from z 0. The Throwing Zone stays 24 m, so there is a 6 m step on each side at z 0. Curbs at x ±18.6. Each zone's track/ground runs to the next zone's start (no 1 m gap). Caught animals walk in from x ±11..15.
- Zone cliffs, measured from the track centre: tier 1 x 21 (+8), tier 2 x 29 (+10), tier 3 x 39 (+16, 24–36 m), tier 4 = back wall x 55 (+34), 45–75 m × zone `heightMul`, capped at 90 m, `dark` + `cap`, no decoration, no shadow casting. In the Lobby the first block of tiers 3 and 4 steps down toward the courtyard (4 / 2 steps), with tall trees in front. Phones skip tier 3 but keep tier 4.
- Zone ground: 900 m wide, colour = the zone's cliff `dark`.
- Sky: gradient dome; horizon colour is always the fog colour. While food is flying (and in View Biome) fog + sky follow the zone the camera is in (lerp ±60 m at borders, table in `zoneAtmosphere.js`), fog 120/380 (× 0.65 on phones). Back in the courtyard: `sunnyDay` (150/400). Galaxy adds voxel stars.
