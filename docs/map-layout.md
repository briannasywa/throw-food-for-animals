# Zoo Toss — Map layout (0.12.0)

1 world unit = 1 m. +z runs down the track toward Galaxy, x is left/right. The numbers live in `LAYOUT` at the top of `src/robloxSeamlessWorld.js`.

```
 z = 5000  ┐ Galaxy end
           │  zones (only food and the camera go here)
 z = 13    │  Farm starts
 z = 0..12 │  Lobby                     track: x −12..12
 z = −5..0    THROWING ZONE (zone 0)    x −12..12, pink
 z = −5    ─────── fence with a 24 m opening ───────
           │  COURTYARD                 x −55..55
           │   Gym  (−32, −28)   Shop (32, −28)
           │   Pen gate z = −45, pen grows back to z ≈ −85 (max 56 × 40 m)
 z = −95   ─────── back fence ───────
 z = −95..−107  tree ring space (12 m), also 12 m outside the side fences (x ±55..±67)
 z ≈ −113  temporary rock backdrop (to be replaced by the forest / silhouette backdrop)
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

## Free space for the art direction (forest ring, backdrop)

- Grass strip 12 m wide around the courtyard fence on the back and both sides: x ±55..±67 and z −95..−107.
- Beyond that: void, for the 2D or silhouette backdrop.
- Beside the track (x beyond ±12, z ≥ 0) the zone cliffs stay as they are.
