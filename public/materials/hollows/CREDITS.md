# The hollows' surfaces

All seven materials are from ambientCG, made by Lennart Demes, and are under CC0 1.0 (public domain,
<https://creativecommons.org/publicdomain/zero/1.0/>, <https://docs.ambientcg.com/license/>). No credit is required; this is a record.
"Made from" is what ambientCG says of each: three come from photographs, four are procedural.

| Row | Used for | Name | Author | Made from | Link |
|---|---|---|---|---|---|
| 0 | rust | Rust009 | Lennart Demes (ambientCG) | procedural | <https://ambientcg.com/a/Rust009> |
| 1 | chipped paint | PaintedMetal010 | Lennart Demes (ambientCG) | procedural | <https://ambientcg.com/a/PaintedMetal010> |
| 2 | galvanised steel | Metal041B | Lennart Demes (ambientCG) | procedural | <https://ambientcg.com/a/Metal041B> |
| 3 | weathered wood | Planks021 | Lennart Demes (ambientCG) | photogrammetry | <https://ambientcg.com/a/Planks021> |
| 4 | canvas | Fabric030 | Lennart Demes (ambientCG) | photograph, height worked out from it | <https://ambientcg.com/a/Fabric030> |
| 5 | old iron | Rust004 | Lennart Demes (ambientCG) | procedural | <https://ambientcg.com/a/Rust004> |
| 6 | bare steel | Metal063 | Lennart Demes (ambientCG) | photograph, height worked out from it | <https://ambientcg.com/a/Metal063> |

Each file is a strip of seven squares, one row under the other in the order above, made from the 1K JPG maps:

- `colour.jpg` (768 px): colour, with the ambient occlusion worked in. The rusts are made less red, the wood is greyed and darkened,
  and the paint and the canvas are made neutral so that the game can tint them.
- `relief.jpg` (768 px): normal x and y (OpenGL), roughness.
- `mask.jpg` (384 px): metalness, height. For the paint the height is the distance into or out of a chip.
