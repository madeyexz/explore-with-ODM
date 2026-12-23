# Skyline Wardens

A browser game: a courier swings on two cables between a real city's towers and breaks the Hollows, walking giants made of
rooftop scrap, by cutting the glowing cores on their bodies. The cities are New York (Midtown), San Francisco (downtown to
North Beach), Taipei (Xinyi) and all of Singapore's main island. The first page asks which one; `?city=taipei` in the
address goes straight to it.

C changes between the view from behind and the courier's own eyes, which lean and tilt with the body.

M opens a map of the city in play; a click on it, or on a name, takes the courier there. The names are in `src/cities.ts`.

`npm install`, then `npm run dev`. `?lite` turns off shadows and thins the detail; software renderers get it by themselves.

## License

The game's code is released under [The Unlicense](LICENSE). It does not cover the map data in `public/city/`, which stays
under the Open Database License 1.0, or the CC0 models, surfaces and sky. The next section says where each part comes from.

## Where things come from

- **New York:** `public/city/midtown.json` is made by `npm run city` from map tables published by bikenyc.netlify.app. They
  derive from OpenStreetMap (© OpenStreetMap contributors) and Overture Maps and are under the
  [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). `midtown.json` is a derived database and
  stays under the same licence. Nothing else was taken from that site. The tables are not in this repository: to rebuild,
  put the site's `world/pX_Z-*.bin` files for X 0 to 2 and Z -5 to -3 into `data/packs/` as `X_Z.bin`. Python needs numpy.
- **San Francisco and Taipei:** `public/city/san-francisco.json` and `taipei.json` are made from Overture Maps (release
  2026-12-16.0, with OpenStreetMap data) and Terrain Tiles on AWS, and are under the ODbL too. To rebuild one, run
  `python3 tools/fetch_city.py taipei`, which fills `data/overture/`, then `python3 tools/build_osm_city.py taipei`.
  They need duckdb, numpy, pillow, pyproj, scipy and shapely. `tools/cities.py` holds what differs between the cities.
  Where the source has no height for a building, the tool guesses one from its neighbours: 3,790 of 5,583 buildings in
  Taipei, 367 of 6,391 in San Francisco.
- **Singapore:** too big to load at once, so it is made in tiles of 512 m that the game loads round the courier
  (`src/world/island.ts`), into `public/city/singapore/`. The sources and licence are those of San Francisco and Taipei.
  Run `python3 tools/fetch_city.py singapore`, then `python3 tools/build_island.py singapore`, which runs
  `build_osm_city.py` on each 2 km block (`JOBS=2` at once, about 15 minutes) and cuts the blocks into tiles. Heights are
  guessed for 214,290 of 253,335 buildings; in the towns of flats (HDB) the guess follows the known blocks of the same size.
- **Courier:** MakeHuman body and clothes and Quaternius movements, all CC0 (`public/models/CREDITS.md`); the kit was made for
  this game.
- **Surfaces and sky:** ambientCG and Poly Haven, CC0 (`CREDITS.md` in `public/materials/city` and `public/materials/hollows`).
- **Harness physics:** adapted from PKU Simulator's `src/gear/gear.ts`, which began as a port of the movement code of Attack on
  Titan Tribute Game; retuned, with its special attack and grab removed.
- **Hollows, city models, interface and sound:** made for this game, in code.
