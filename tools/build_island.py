"""Builds a whole island (cities.ISLAND) as tiles that the game loads round the player: public/city/<name>/.

1. prep: the map tables with bounding boxes, the land of the country, and the ground of all of the island: heights every
   8 m, and every 64 m for the overview (heights, water, green) out to 4 km past it.
2. blocks: tools/build_osm_city.py makes the buildings, streets and grounds of each 2048 m block with a margin.
3. tiles: the blocks cut into 512 m tiles, each a CityData of its own (see src/world/island.ts), with an index, the
   overview and the low buildings that stand for tiles not yet loaded.
4. maps: the pictures the map (M) shows.
Usage: python tools/build_island.py singapore [prep|blocks|tiles|maps]. Without a step, all four.
"""
import json
import math
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

import duckdb
import numpy as np
import shapely
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy import ndimage
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from cities import ISLAND

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAME = sys.argv[1]
CITY = ISLAND[NAME]
SRC = f'{ROOT}/data/overture/{NAME}'
CACHE = f'{SRC}/cache'
OUT = f'{ROOT}/public/city/{NAME}'
TILE, BLOCK, STEP, FAR_CELL, FAR_OUT = 512, 2048, 8, 64, 4096
MARGIN = 16  # m of the ground round a tile that its rasters know, so that nothing changes at its edge
SEA, SHORE = 0.4, 2.2
STEEP = 0.16

lon0, lat0 = CITY['centre']
to_metres = Transformer.from_crs('EPSG:4326', f'+proj=tmerc +lat_0={lat0} +lon_0={lon0} +k=1 +x_0=0 +y_0=0 +ellps=WGS84', always_xy=True)
to_degrees = lambda x, z: to_metres.transform(x, -z, direction='INVERSE')


def bounds():
    """The island's box in metres, whole blocks."""
    w, s, e, n = CITY['box']
    xw, zn = to_metres.transform(w, n)
    xe, zs = to_metres.transform(e, s)
    x0, z0 = math.floor(xw / TILE) * TILE, math.floor(-zn / TILE) * TILE
    nx, nz = math.ceil((xe - x0) / BLOCK), math.ceil((-zs - z0) / BLOCK)
    return x0, z0, x0 + nx * BLOCK, z0 + nz * BLOCK


X0, Z0, X1, Z1 = bounds()


def shape(wkb):
    def move(p):
        x, y = to_metres.transform(p[:, 0], p[:, 1])
        return np.column_stack([x, -y])
    g = shapely.transform(shapely.force_2d(shapely.from_wkb(bytes(wkb))), move)
    return g if g.is_valid else shapely.make_valid(g)


def polygons(g):
    if g.is_empty:
        return []
    if g.geom_type == 'Polygon':
        return [g]
    return [p for part in getattr(g, 'geoms', []) for p in polygons(part)]


def land_of_country():
    with open(f'{CACHE}/country.wkb', 'rb') as f:
        return shapely.from_wkb(f.read())


# ---------------------------------------------------------------- 1. prep
def prep():
    os.makedirs(f'{CACHE}/bb', exist_ok=True)
    db = duckdb.connect()
    db.execute("load spatial; set memory_limit='1200MB'")
    for t in ('building', 'building_part', 'segment', 'land_use', 'infrastructure', 'water', 'land'):
        path = f'{CACHE}/bb/{t}.parquet'
        if not os.path.exists(path):
            db.execute(f"""copy (select * exclude (g), ST_XMin(g) as x0, ST_YMin(g) as y0, ST_XMax(g) as x1, ST_YMax(g) as y1 from
                (select *, ST_GeomFromWKB(wkb) as g from '{SRC}/{t}.parquet') ) to '{path}.part' (format parquet)""")
            os.rename(f'{path}.part', path)
            print('bbox', t, flush=True)
    country = db.execute(f"select wkb from '{SRC}/division_area.parquet' where subtype='country' and class='land'").fetchone()[0]
    # the country's outline misses some new land on the coast, such as the south of Tuas, which the island's own polygon has
    island = [w for (w,) in db.execute(f"select wkb from '{SRC}/land.parquet' where subtype='land' and name='{CITY['island']}'").fetchall()]
    land = unary_union([shape(country), *map(shape, island)]).intersection(box(X0 - FAR_OUT, Z0 - FAR_OUT, X1 + FAR_OUT, Z1 + FAR_OUT))
    old = f'{CACHE}/country.wkb'
    if os.path.exists(old):  # the blocks whose land changed are made again
        with open(old, 'rb') as f:
            changed = land.symmetric_difference(shapely.from_wkb(f.read())).buffer(150)
        for z0 in range(Z0, Z1, BLOCK):
            for x0 in range(X0, X1, BLOCK):
                if changed.intersects(box(x0, z0, x0 + BLOCK, z0 + BLOCK)) and os.path.exists(f'{SRC}/blocks/{x0}_{z0}.json'):
                    os.remove(f'{SRC}/blocks/{x0}_{z0}.json')
    with open(f'{CACHE}/country.wkb', 'wb') as f:
        f.write(shapely.to_wkb(land))

    # ---- the sea: the ocean, the rivers and the docks, as build_osm_city.py has it
    far_box = box(X0 - FAR_OUT, Z0 - FAR_OUT, X1 + FAR_OUT, Z1 + FAR_OUT)
    rows = db.execute(f"select subtype, class, wkb from '{SRC}/water.parquet' where subtype in ('ocean', 'river') or class = 'dock'").fetchall()
    sea = unary_union([shape(w).intersection(far_box) for _, _, w in rows]).buffer(0)
    inland = [shape(w).intersection(far_box) for (w,) in db.execute(f"select wkb from '{SRC}/water.parquet' where subtype in ('lake', 'reservoir', 'pond', 'water') and class not in ('swimming_pool', 'wastewater')").fetchall()]
    inland = unary_union([p for g in inland for p in polygons(g) if p.area > 2500])
    woods = [shape(w).intersection(far_box) for (w,) in db.execute(f"select wkb from '{SRC}/land.parquet' where subtype in ('forest','shrub')").fetchall()]
    woods = unary_union([p for g in woods for p in polygons(g) if p.area > 4000])

    def raster(g, x0, z0, cell, cols, rows):
        """1 where the cell's point lies in g; points at x0 + i * cell."""
        img = Image.new('L', (cols, rows), 0)
        d = ImageDraw.Draw(img)
        px = lambda ring: [((x - x0) / cell, (z - z0) / cell) for x, z in ring.coords]
        for p in polygons(g):
            d.polygon(px(p.exterior), fill=1)
            for h in p.interiors:
                d.polygon(px(h), fill=0)
        return np.asarray(img, dtype=bool)

    def mosaic(z):
        names = [n[:-4].split('_') for n in os.listdir(f'{SRC}/terrain') if n.startswith(f'{z}_')]
        xs, ys = sorted({int(n[1]) for n in names}), sorted({int(n[2]) for n in names})
        grid = np.zeros((len(ys) * 256, len(xs) * 256), np.float32)
        for _, x, y in names:
            rgb = np.asarray(Image.open(f'{SRC}/terrain/{z}_{x}_{y}.png').convert('RGB')).astype(np.float32)
            i, j = (int(y) - ys[0]) * 256, (int(x) - xs[0]) * 256
            grid[i:i + 256, j:j + 256] = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
        return grid, xs[0], ys[0]

    def sample(m, level, xs, zs):
        """The terrain tiles of that zoom level at the points of the grid, a band of rows at a time."""
        grid, tx, ty = m
        out = np.empty((len(zs), len(xs)), np.float32)
        for r0 in range(0, len(zs), 256):
            x, zz = np.meshgrid(xs, zs[r0:r0 + 256])
            lon, lat = to_degrees(x.ravel(), zz.ravel())
            n = 2 ** level * 256
            px = (lon + 180) / 360 * n - tx * 256 - 0.5
            py = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n - ty * 256 - 0.5
            out[r0:r0 + 256] = ndimage.map_coordinates(grid, [py, px], order=1, mode='nearest').reshape(x.shape)
        return out

    def level(h, wet, wood, cell):
        """As build_osm_city.survey: what stands out of the plain is levelled but for wooded hills; water is flat."""
        size = max(1, round(260 / cell)) | 1
        plain = ndimage.gaussian_filter(ndimage.grey_opening(h, size), 60 / cell)
        hill = np.clip(ndimage.gaussian_filter(wood.astype(np.float32), 40 / cell) * 2 - 0.5, 0, 1) * np.clip((plain - CITY['flat_below']) / 10 + 0.5, 0, 1)
        h = ndimage.gaussian_filter(plain + (h - plain) * hill, 7 / cell)
        return np.where(wet, SEA, np.maximum(h, SHORE)).astype(np.float32)

    # ---- every 8 m over the island
    xs, zs = np.arange(X0, X1 + 1, STEP, dtype=float), np.arange(Z0, Z1 + 1, STEP, dtype=float)
    h = sample(mosaic(15), 15, xs, zs)
    wet = raster(sea, X0, Z0, STEP, len(xs), len(zs))
    wood = raster(woods, X0, Z0, STEP, len(xs), len(zs))
    dem = level(h, wet, wood, STEP)
    del h, wood
    np.save(f'{CACHE}/dem.npy', dem)
    with open(f'{CACHE}/dem.json', 'w') as f:
        json.dump({'x0': X0, 'z0': Z0, 'step': STEP}, f)
    print('dem', dem.shape, float(dem.min()), float(dem.max()), flush=True)

    # ---- every 64 m, 4 km further: the overview
    fx, fz = np.arange(X0 - FAR_OUT, X1 + FAR_OUT + 1, FAR_CELL, dtype=float), np.arange(Z0 - FAR_OUT, Z1 + FAR_OUT + 1, FAR_CELL, dtype=float)
    fh = sample(mosaic(13), 13, fx, fz)
    fwet = raster(sea, fx[0], fz[0], FAR_CELL, len(fx), len(fz))
    lakes = raster(inland, fx[0], fz[0], FAR_CELL, len(fx), len(fz))
    fwood = raster(woods, fx[0], fz[0], FAR_CELL, len(fx), len(fz))
    far = level(fh, fwet, fwood, FAR_CELL)
    i, j = FAR_OUT // FAR_CELL, FAR_OUT // FAR_CELL
    k = FAR_CELL // STEP
    far[j:j + dem[::k, ::k].shape[0], i:i + dem[::k, ::k].shape[1]] = dem[::k, ::k]
    steep = ndimage.gaussian_filter(np.hypot(*np.gradient(far, FAR_CELL)), 1) > STEEP
    kind = np.where(fwet | lakes, 1, np.where(steep | fwood, 2, 0)).astype(np.uint8)
    home = raster(land, fx[0], fz[0], FAR_CELL, len(fx), len(fz))
    np.savez(f'{CACHE}/far.npz', y=far, kind=kind, home=home, x0=fx[0], z0=fz[0])
    print('far', far.shape, flush=True)


# ---------------------------------------------------------------- 2. blocks
def blocks():
    home = land_of_country().buffer(50)
    todo = []
    for z0 in range(Z0, Z1, BLOCK):
        for x0 in range(X0, X1, BLOCK):
            if home.intersects(box(x0, z0, x0 + BLOCK, z0 + BLOCK)) and not os.path.exists(f'{SRC}/blocks/{x0}_{z0}.json'):
                todo.append((x0, z0))
    print(len(todo), 'blocks to make', flush=True)

    def make(at):
        x0, z0 = at
        run = subprocess.run([sys.executable, f'{ROOT}/tools/build_osm_city.py', NAME, str(x0), str(z0), str(x0 + BLOCK), str(z0 + BLOCK)], capture_output=True, text=True)
        print(run.stdout.strip() or run.stderr.strip()[-600:], flush=True)
    with ThreadPoolExecutor(int(os.environ.get('JOBS', 2))) as pool:
        list(pool.map(make, todo))


# ---------------------------------------------------------------- 3. tiles
def ring(p):
    return [int(round(v * 10)) for q in list(p.coords)[:-1] for v in q]


def rings_of(a):
    pts = lambda r: [(r[i] / 10, r[i + 1] / 10) for i in range(0, len(r), 2)]
    g = Polygon(pts(a['r'][0]), [pts(h) for h in a['r'][1:]])
    return g if g.is_valid else shapely.make_valid(g)


def outline_box(b):
    xs, zs = b['r'][0::2], b['r'][1::2]
    return min(xs) / 10, min(zs) / 10, max(xs) / 10, max(zs) / 10


def ground_floaters(rows):
    """Volumes 6 m or more up with nothing under them (the map has a tower's upper parts but not the lower) go down to
    what stands below them, or to the ground. The landmarks' pieces (with a seed, q) float on purpose. Returns how many."""
    shapes = [Polygon([(v['r'][i] / 10, v['r'][i + 1] / 10) for i in range(0, len(v['r']), 2)]) for v in rows]
    shapes = [p if p.is_valid else shapely.make_valid(p) for p in shapes]
    tree, fixed = shapely.STRtree(shapes), 0
    for i, (v, p) in enumerate(zip(rows, shapes)):
        if v['b'] < 6 or 'q' in v or p.area == 0:
            continue
        low, near = v['g'] + v['b'], [j for j in tree.query(p, predicate='intersects') if j != i]
        under = [shapes[j] for j in near if rows[j]['g'] + rows[j]['b'] < low - 0.05 and rows[j]['g'] + rows[j]['t'] >= low - 1.5]
        if under and unary_union(under).intersection(p).area / p.area >= 0.05:
            continue
        below = [rows[j]['g'] + rows[j]['t'] for j in near if rows[j]['g'] + rows[j]['t'] < low - 1.5 and rows[j]['g'] + rows[j]['t'] > v['g'] + 3]
        v['b'] = round(max(below) - v['g'], 2) if below else 0
        fixed += 1
    return fixed


def tiles():
    home = land_of_country().buffer(50)
    shapely.prepare(home)
    dem = np.load(f'{CACHE}/dem.npy', mmap_mode='r')
    far = np.load(f'{CACHE}/far.npz')
    os.makedirs(f'{OUT}/t', exist_ok=True)
    for f in os.listdir(f'{OUT}/t'):
        os.remove(f'{OUT}/t/{f}')
    made = {f[:-5]: f'{SRC}/blocks/{f}' for f in os.listdir(f'{SRC}/blocks') if f.endswith('.json')}
    turn, guessed, of = np.zeros(180), 0, 0
    for path in made.values():
        with open(path) as f:
            b = json.load(f)
        turn += b['turn']
        guessed += b['guessed']
        of += b['of']
    smooth = ndimage.gaussian_filter1d(turn, 2, mode='wrap')
    angle = (int(np.argmax(smooth)) + 0.5) / 2
    angle = math.radians(angle if angle <= 45 else angle - 90)
    grid = {'e': [round(math.cos(angle), 4), round(math.sin(angle), 4)], 'block': list(CITY['block'])}

    cache = {}

    def block(x0, z0):
        """A block's rows, kept while its neighbours are cut."""
        key = f'{x0}_{z0}'
        if key not in cache:
            if key not in made:
                cache[key] = {'buildings': [], 'areas': []}
            else:
                with open(made[key]) as f:
                    cache[key] = json.load(f)
                for b in cache[key]['buildings']:
                    b['box'] = outline_box(b)
                cache[key]['fixed'] = ground_floaters(cache[key]['buildings'])
                cache[key]['shapes'] = [rings_of(a) for a in cache[key]['areas']]
                cache[key]['tree'] = shapely.STRtree(cache[key]['shapes'])
        return cache[key]

    index, low, sizes, volumes, fixed = {}, {}, [], 0, 0
    for bz in range(Z0, Z1, BLOCK):
        for k in [k for k in cache if int(k.split('_')[1]) < bz - BLOCK]:
            del cache[k]
        for bx in range(X0, X1, BLOCK):
            if f'{bx}_{bz}' not in made:
                continue
            here = block(bx, bz)
            fixed += here['fixed']
            near = [block(bx + dx * BLOCK, bz + dz * BLOCK) for dz in (-1, 0, 1) for dx in (-1, 0, 1)]
            for tz in range(bz, bz + BLOCK, TILE):
                for tx in range(bx, bx + BLOCK, TILE):
                    part = box(tx, tz, tx + TILE, tz + TILE)
                    if not home.intersects(part):
                        continue
                    own = [b for b in here['buildings'] if tx <= b['c'][0] < tx + TILE and tz <= b['c'][1] < tz + TILE]
                    mine = {id(b) for b in own}
                    # the rasters reach as far as the tile's own buildings do, and a margin more, so that all of them lie in it
                    x0, z0, x1, z1 = tx, tz, tx + TILE, tz + TILE
                    for b in own:
                        bx0, bz0, bx1, bz1 = b['box']
                        x0, z0, x1, z1 = min(x0, bx0), min(z0, bz0), max(x1, bx1), max(z1, bz1)
                    x0, z0 = max(bx - 120, math.floor((x0 - MARGIN) / STEP) * STEP), max(bz - 120, math.floor((z0 - MARGIN) / STEP) * STEP)
                    x1, z1 = min(bx + BLOCK + 120, math.ceil((x1 + MARGIN) / STEP) * STEP), min(bz + BLOCK + 120, math.ceil((z1 + MARGIN) / STEP) * STEP)
                    raster = box(x0, z0, x1, z1)
                    edge = [{k: b[k] for k in ('r', 'g', 'b', 't')} for n in near for b in n['buildings'] if id(b) not in mine and
                            b['box'][0] < x1 and b['box'][2] > x0 and b['box'][1] < z1 and b['box'][3] > z0]
                    areas = []
                    for i in here['tree'].query(raster):
                        a, g = here['areas'][i], here['shapes'][i]
                        for p in polygons(g if raster.contains(g) else g.intersection(raster)):
                            if p.area > 1:
                                areas.append({**{k: v for k, v in a.items() if k != 'r'}, 'r': [ring(p.exterior)] + [ring(h) for h in p.interiors]})
                    cols, rows = (x1 - x0) // STEP + 1, (z1 - z0) // STEP + 1
                    j0, i0 = (z0 - Z0) // STEP, (x0 - X0) // STEP
                    js, is_ = np.clip(np.arange(rows) + j0, 0, dem.shape[0] - 1), np.clip(np.arange(cols) + i0, 0, dem.shape[1] - 1)
                    y = np.round(np.asarray(dem[js[0]:js[-1] + 1])[js - js[0]][:, is_] * 100).astype(int)
                    data = {'bounds': [x0, z0, x1, z1], 'part': [tx, tz, tx + TILE, tz + TILE], 'grid': grid,
                            'terrain': {'step': STEP, 'cols': int(cols), 'rows': int(rows), 'y': y.reshape(-1).tolist()},
                            'buildings': [{k: v for k, v in b.items() if k not in ('c', 'box')} for b in own], 'areas': areas, 'edge': edge}
                    i, j = (tx - X0) // TILE, (tz - Z0) // TILE
                    text = json.dumps(data, separators=(',', ':'))
                    with open(f'{OUT}/t/{i}_{j}.json', 'w') as f:
                        f.write(text)
                    index[f'{i},{j}'] = len(text)
                    sizes.append(len(text))
                    volumes += len(own)
                    # the same buildings plainer, for while the tile is not loaded: only what shows over the roofs round it
                    plain = []
                    for b in own:
                        if b['t'] < 10 or b['b'] > b['t'] - 6:
                            continue
                        q = Polygon([(b['r'][k] / 10, b['r'][k + 1] / 10) for k in range(0, len(b['r']), 2)]).simplify(2.5)
                        if q.is_valid and q.geom_type == 'Polygon' and q.area > 30:
                            plain.append({'r': ring(q.exterior), 'g': b['g'], 'b': b['b'], 't': b['t'], 'w': b['w'], 'f': b['f'], 's': b['s'], 'k': 0})
                    if plain:
                        low.setdefault(f'{(tx - X0) // BLOCK}_{(tz - Z0) // BLOCK}', {})[f'{i},{j}'] = plain
            print('block', bx, bz, len(index), 'tiles', volumes, 'volumes', flush=True)

    os.makedirs(f'{OUT}/far', exist_ok=True)
    for f in os.listdir(f'{OUT}/far'):
        os.remove(f'{OUT}/far/{f}')
    for key, tiles_ in low.items():
        with open(f'{OUT}/far/{key}.json', 'w') as f:
            json.dump(tiles_, f, separators=(',', ':'))

    # ---- the overview: land height in decimetres (red, green), and in blue the kind (0 plain, 1 water, 2 green) + 4 at home
    y = np.clip(np.round(far['y'] * 10), 0, 65535).astype(np.uint16)
    px = np.stack([y >> 8, y & 255, far['kind'] + 4 * far['home'], np.full(y.shape, 255)], -1).astype(np.uint8)
    Image.fromarray(px, 'RGBA').save(f'{OUT}/far.png', optimize=True)
    (sx, sz), (lx, lz) = (to_metres.transform(*CITY[k]) for k in ('start', 'look'))
    sz, lz = -sz, -lz
    meta = {
        'bounds': [X0, Z0, X1, Z1], 'tile': TILE, 'block': BLOCK, 'attribution': '© OpenStreetMap contributors, Overture Maps Foundation. Map tables: ODbL 1.0.',
        'start': {'x': round(sx, 1), 'z': round(sz, 1), 'yaw': round(math.atan2(lx - sx, lz - sz), 3)}, 'grid': grid, 'roofs': CITY['roofs'],
        'far': {'x0': int(far['x0']), 'z0': int(far['z0']), 'step': FAR_CELL, 'cols': int(far['y'].shape[1]), 'rows': int(far['y'].shape[0])},
        'tiles': index, 'low': sorted(low),
    }
    with open(f'{OUT}/index.json', 'w') as f:
        json.dump(meta, f, separators=(',', ':'))
    sizes.sort()
    print(len(index), 'tiles', volumes, 'volumes', fixed, 'floating volumes taken down to what is below', 'heights guessed', guessed, 'of', of, 'buildings', 'tile bytes median', sizes[len(sizes) // 2], 'p99', sizes[int(len(sizes) * 0.99)], 'max', sizes[-1],
          'total', round(sum(sizes) / 1e6, 1), 'MB', 'grid', grid)


# ---------------------------------------------------------------- 4. the map that M shows
# the colours of src/ui/city-map.ts
GROUND = {'road': '#fbf5e6', 'walk': '#e6d9bd', 'plaza': '#eee2c6', 'park': '#b3c893', 'lawn': '#b3c893', 'path': '#e6d9bd', 'wood': '#93b07c', 'water': '#84b9c1'}
ORDER = ['road', 'walk', 'plaza', 'park', 'lawn', 'wood', 'water', 'path']
LOW, HIGH, TALL = (207, 187, 154), (14, 92, 98), 220
MAP_PX, MAP_FAR = 512, 16  # pixels a block's picture has, and m a pixel of the whole island's


def maps():
    """A picture of each block at 4 m a pixel, map/<bi>_<bj>.jpg, and of the whole island at 16 m, map.jpg."""
    os.makedirs(f'{OUT}/map', exist_ok=True)
    far = np.load(f'{CACHE}/far.npz')
    hexrgb = lambda h: tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))
    # the whole: the overview's land and water, then each block's picture over it
    w, h = (X1 - X0) // MAP_FAR, (Z1 - Z0) // MAP_FAR
    kind, home = far['kind'], far['home']
    land = np.where(kind[..., None] == 1, hexrgb(GROUND['water']), np.where(kind[..., None] == 2, hexrgb(GROUND['wood']), hexrgb(GROUND['walk']))).astype(np.uint8)
    land[(home == 0) & (kind != 1)] = (206, 204, 192)  # across the border
    whole = Image.fromarray(land).resize(((far['y'].shape[1] - 1) * FAR_CELL // MAP_FAR, (far['y'].shape[0] - 1) * FAR_CELL // MAP_FAR), Image.BILINEAR)
    whole = whole.crop(((X0 - int(far['x0'])) // MAP_FAR, (Z0 - int(far['z0'])) // MAP_FAR, (X0 - int(far['x0'])) // MAP_FAR + w, (Z0 - int(far['z0'])) // MAP_FAR + h))
    made = []
    for f in sorted(os.listdir(f'{SRC}/blocks')):
        bx, bz = (int(v) for v in f[:-5].split('_'))
        with open(f'{SRC}/blocks/{f}') as fh:
            b = json.load(fh)
        k = MAP_PX / BLOCK
        img = Image.new('RGB', (MAP_PX, MAP_PX), hexrgb(GROUND['walk']))
        d = ImageDraw.Draw(img)
        px = lambda r: [((r[i] / 10 - bx) * k, (r[i + 1] / 10 - bz) * k) for i in range(0, len(r), 2)]
        for a in sorted(b['areas'], key=lambda a: (a['l'], ORDER.index(a['c']))):
            if len(a['r'][0]) < 6:
                continue
            mask = Image.new('L', img.size, 0)  # even-odd, as the canvas fills them
            md = ImageDraw.Draw(mask)
            md.polygon(px(a['r'][0]), fill=255)
            for hole in a['r'][1:]:
                if len(hole) >= 6:
                    md.polygon(px(hole), fill=0)
            img.paste(hexrgb(GROUND[a['c']]), mask=mask)
        for v in sorted(b['buildings'], key=lambda v: v['t']):
            u = min(1, v['t'] / TALL)
            if len(v['r']) >= 6:
                d.polygon(px(v['r']), fill=tuple(round(LOW[i] + (HIGH[i] - LOW[i]) * u) for i in range(3)))
        i, j = (bx - X0) // BLOCK, (bz - Z0) // BLOCK
        img.save(f'{OUT}/map/{i}_{j}.jpg', quality=82)
        made.append(f'{i}_{j}')
        whole.paste(img.resize((BLOCK // MAP_FAR, BLOCK // MAP_FAR), Image.LANCZOS), ((bx - X0) // MAP_FAR, (bz - Z0) // MAP_FAR))
    whole.save(f'{OUT}/map.jpg', quality=84)
    with open(f'{OUT}/index.json') as fh:
        meta = json.load(fh)
    meta['map'] = {'blocks': made, 'px': MAP_PX, 'far': MAP_FAR}
    with open(f'{OUT}/index.json', 'w') as fh:
        json.dump(meta, fh, separators=(',', ':'))
    print('maps', len(made), 'blocks', os.path.getsize(f'{OUT}/map.jpg') // 1024, 'KiB whole', sum(os.path.getsize(f'{OUT}/map/{m}.jpg') for m in made) // 1024, 'KiB blocks')


if __name__ == '__main__':
    steps = sys.argv[2:3] or ['prep', 'blocks', 'tiles', 'maps']
    if 'prep' in steps:
        prep()
    if 'blocks' in steps:
        blocks()
    if 'tiles' in steps:
        tiles()
    if 'maps' in steps:
        maps()
