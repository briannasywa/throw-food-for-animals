# Zoo Toss — Map layout (0.16.0)

1 world unit = 1 m. +z runs down the track toward Galaxy, x is left/right. The numbers live in `LAYOUT` at the top of `src/robloxSeamlessWorld.js`.

```
 z = 5000  ┐ Galaxy end
           │  zones (only food and the camera go here)
 z = 13    │  Farm starts                track: x −18..18 (36 m)
 z = 0..12 │  Lobby                     track widens x ±12 → ±18
 z = −5..0    THROWING ZONE (zone 0)    x −12..12, pink
 z = −5    ─────── fence with a 24 m opening ───────
           │  COURTYARD                 x −55..55
           │   Gym  (−32, −28)   Shop (32, −28)
           │   Pen gate z = −45, pen grows back to z ≈ −85 (max 56 × 40 m)
 z = −95   ─────── back fence ───────
 z = −95..−107  near forest: 2 dense rows of voxel trees (also x ±55..±67, and 1 row in front, z −5..0)
 12–60 m out     mid forest: simple tall voxel trees
 120/190/260 m   far backdrop: 3 layers of 2D voxel-edged silhouettes (from courtyard centre z −50)
```

## Where the player can walk

- Courtyard: x −53..53, z −93..−5.
- Throwing Zone: x −11..11, z −5..−0.5.
- The player cannot walk onto the track or into any animal zone. The track and zones are still visible from the camera and the throw camera.
- The player starts in the courtyard at (0, −14), facing the Throwing Zone.

## Throwing

- Food is thrown from the middle of the Throwing Zone (z = −2.5).
- The thrown distance equals where it lands: a 40 m throw lands at z = 40. Food never lands in the Throwing Zone.
- Lobby is 0–12 m, Farm starts at 13 m; other zones are unchanged.

## Environment (art-direction/environment-spec.md v1, 0.16.0)

Code: `src/courtyardForest.js`, `src/zoneCliffs.js`, `src/zoneAtmosphere.js`, sky dome in `src/zt-lighting.js`.

- Courtyard forest (each layer is one merged mesh = 1 draw call, ≤ 220 trees):
  - Near: 2 dense rows in the 12 m grass strip (back + sides), 1 row in the 5 m strip beside the Throwing Zone, so the forest meets the Lobby cliffs. 3 tree variants, rotated 0/90/180/270°, scale 0.85–1.25. Opening in front = 24 m.
  - Mid: 12–60 m outside the fence, trunk + one leaf box, 14–22 m tall, no shadows. Phones (`low`): half of them.
  - Far: 3 silhouette layers at 120 / 190 / 260 m, `MeshBasicMaterial` + fog, colours fade toward the fog colour.
  - Forest floor plane under it all (900 m wide, z −460..0).
- Track: 36 m (15 stripes × 2.4 m) from z 12; through the Lobby it widens from 24 m (the Throwing Zone width) to 36 m. Curbs at x ±18.6. Caught animals walk in from x ±11..15.
- Zone cliffs, measured from the track centre: tier 1 x 21 (+8), tier 2 x 29 (+10), tier 3 x 39 (+16, 24–36 m), tier 4 = back wall x 55 (+34), 45–75 m × zone `heightMul`, capped at 90 m, `dark` + `cap`, no decoration, no shadow casting. In the Lobby all tiers move in with the track. Phones skip tier 3 but keep tier 4.
- Zone ground: 900 m wide, colour = the zone's cliff `dark`.
- Sky: gradient dome; horizon colour is always the fog colour. While food is flying (and in View Biome) fog + sky follow the zone the camera is in (lerp ±60 m at borders, table in `zoneAtmosphere.js`), fog 120/380 (× 0.65 on phones). Back in the courtyard: `sunnyDay` (150/400). Galaxy adds voxel stars.
