"""Builds public/city/midtown.json from the map tables in data/packs (see tools/fwc3.py).

Metres, x east, y up, z south. A record that has parts is only an outline whose height is its tallest part's, so the
parts are written and the outline is left out.
"""
import glob
import json
import math
import os

import numpy as np

import fwc3

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
X0, Z0, X1, Z1 = 256, -4992, 2560, -2432  # whole 128 m tiles
STEP, TILE = 8, 128
PART, HAS_PARTS, WATER_TANK = 1, 2, 32
GROUND = {0: 'road', 1: 'walk', 2: 'walk', 3: 'walk', 4: 'plaza', 5: 'park', 6: 'lawn', 7: 'path', 8: 'water', 10: 'lawn', 13: 'lawn'}

cols, rows = (X1 - X0) // STEP + 1, (Z1 - Z0) // STEP + 1
height = np.full((rows, cols), np.nan)
buildings, areas = [], []


def outline(points):
    """The ring in whole decimetres, without repeated or straight-through corners."""
    p = [tuple(q) for q in np.round(points / 10).astype(int).tolist()]
    p = [q for i, q in enumerate(p) if q != p[i - 1]]
    keep = []
    for i, q in enumerate(p):
        a, b = p[i - 1], p[(i + 1) % len(p)]
        cross = (q[0] - a[0]) * (b[1] - q[1]) - (q[1] - a[1]) * (b[0] - q[0])
        if abs(cross) > 0.02 * (np.hypot(q[0] - a[0], q[1] - a[1]) * np.hypot(b[0] - q[0], b[1] - q[1]) + 1e-9):
            keep.append(q)
    return keep


packs = sorted(glob.glob(f'{ROOT}/data/packs/*.bin'))
if not packs:
    raise SystemExit('no map tables in data/packs: see README.md')
for path in packs:
    head, col = fwc3.read(path)
    terrain = col('terrain', 'y', 'i16', 289).reshape(64, 17, 17) / 100
    for t in range(64):
        i = (head['px'] * 8 + t % 8) * TILE - X0
        j = (head['pz'] * 8 + t // 8) * TILE - Z0
        if 0 <= i < X1 - X0 and 0 <= j < Z1 - Z0:
            height[j // STEP:j // STEP + 17, i // STEP:i // STEP + 17] = terrain[t]

    c = {k: col('buildings', k, t) for k, t in dict(flags='u16', baseY='i32', bottom='u32', top='u32', style='u8', roof='u8', roofH='u16').items()}
    wall, roof = col('buildings', 'wallRGB', 'u8', 3), col('buildings', 'roofRGB', 'u8', 3)
    ring, point = col('buildings', 'ring', 'u32', diff=True), col('rings', 'point', 'u32', diff=True)
    xz = col('ringPoints', 'xz', 'i32', 2, True)
    for i in range(len(c['flags'])):
        if c['flags'][i] & HAS_PARTS or c['top'][i] - c['bottom'][i] < 50:
            continue
        p = xz[point[ring[i]]:point[ring[i] + 1]]
        x, z = p.mean(0) / 100
        if not (X0 < x < X1 and Z0 < z < Z1):
            continue
        r = outline(p)
        if len(r) < 3:
            continue
        buildings.append({
            'r': [v for q in r for v in q], 'g': round(c['baseY'][i] / 100, 2),
            'b': round(c['bottom'][i] / 100, 2), 't': round(c['top'][i] / 100, 2),
            'w': wall[i].tolist(), 'f': roof[i].tolist(), 's': int(c['style'][i]),
            'k': int(bool(c['flags'][i] & WATER_TANK)),
        })

    kind, layer = col('areas', 'kind', 'u8'), col('areas', 'layer', 'u8')
    ring, point = col('areas', 'ring', 'u32', diff=True), col('areaRings', 'point', 'u32', diff=True)
    xz = col('areaPoints', 'xz', 'i32', 2, True)
    for i in range(len(kind)):
        if int(kind[i]) not in GROUND:
            continue
        rings = [outline(xz[point[j]:point[j + 1]]) for j in range(ring[i], ring[i + 1])]
        x, z = np.mean(rings[0], axis=0) / 10 if rings[0] else (1e9, 1e9)
        if X0 < x < X1 and Z0 < z < Z1:
            areas.append({'c': GROUND[int(kind[i])], 'l': int(layer[i]), 'r': [[v for q in r for v in q] for r in rings if len(r) > 2]})

missing = int(np.isnan(height).sum())
height = np.where(np.isnan(height), np.nanmin(height), height)

# ---- past the edge of the map: the land falling away to the sea, the rivers and the great park, and plain blocks on the
# same street grid. In the grid's own axes: metres along the cross streets (eastwards) and along the avenues (southwards)
E, S = (0.8746, 0.4848), (-0.4848, 0.8746)
SHORES, PARK_NORTH, PARK_SIDES = (-2190, 1290), -5015, (-1165, -322)
BLOCK, MARGIN = (274, 80.4), 750
FAR_CELL, FAR_OUT = 64, 4096


def hash2(x, y):
    h = ((math.floor(x * 10 + 0.5) & MASK) * 374761393 ^ (math.floor(y * 10 + 0.5) & MASK) * 668265263) & MASK
    h = (h ^ h >> 13) * 1274126177 & MASK
    return (h ^ h >> 16) / 4294967296


MASK = 0xffffffff


def height_at(x, z):
    """The nearest height on the map, less the further off."""
    i, j = min(cols - 1, max(0, round((x - X0) / STEP))), min(rows - 1, max(0, round((z - Z0) / STEP)))
    return float(height[j, i]) * (1 - min(1, off_map(x, z) / 6000))


def off_map(x, z):
    return max(0, X0 - x, x - X1, Z0 - z, z - Z1)


def kind_at(x, z):
    u, v = x * E[0] + z * E[1], x * S[0] + z * S[1]
    if u < SHORES[0] or u > SHORES[1]:
        return 1
    return 2 if v < PARK_NORTH and PARK_SIDES[0] < u < PARK_SIDES[1] else 0


far = [(x, z) for z in range(Z0 - FAR_OUT, Z1 + FAR_OUT + 1, FAR_CELL) for x in range(X0 - FAR_OUT, X1 + FAR_OUT + 1, FAR_CELL)]
beyond = []
for i in range(-20, 20):
    for j in range(-95, 0):
        # the block between two avenues and two streets; the ground's shader draws the streets
        u0, v0, long, deep = (i + 0.32) * BLOCK[0] + 16, (j + 0.1) * BLOCK[1] + 10, BLOCK[0] - 32, BLOCK[1] - 20
        for back in (0, 1):
            at, n = 0, 0
            while at < long - 8:
                h = hash2(i * 31 + n * 7 + back, j * 17)
                wide = min(long - at, 14 + 30 * hash2(h * 99, n))
                u, v = u0 + at + wide / 2, v0 + (0.25 + 0.5 * back) * deep
                x, z = u * E[0] + v * S[0], u * E[1] + v * S[1]
                at, n = at + wide, n + 1
                if not 24 < off_map(x, z) <= MARGIN or not SHORES[0] + 60 <= u <= SHORES[1] - 60:
                    continue
                if v < PARK_NORTH + 14 and PARK_SIDES[0] - 14 < u < PARK_SIDES[1] + 14:
                    continue
                like, high = buildings[int(hash2(n - 1 + i, j * 3 + back) * len(buildings))], hash2(v, u)
                t = 14 + 30 * high if high < 0.62 else 35 + 70 * hash2(u, v) if high < 0.93 else 100 + 90 * hash2(u, v)
                a, b = wide / 2, deep * 0.24
                r = [round((c + p * e + q * s) * 10) for p, q in ((-a, -b), (-a, b), (a, b), (a, -b)) for c, e, s in ((x, E[0], S[0]), (z, E[1], S[1]))]
                beyond.append({'r': r, 'g': round(height_at(x, z), 2), 'b': 0, 't': round(t, 1), 'w': like['w'], 'f': like['f'], 's': like['s'], 'k': 0})

out = {
    'bounds': [X0, Z0, X1, Z1], 'attribution': '© OpenStreetMap contributors, Overture Maps Foundation. Map tables: ODbL 1.0.',
    'start': {'x': 1405, 'z': -3381, 'yaw': 0},  # Bryant Park
    'grid': {'e': list(E), 'block': list(BLOCK)},
    'terrain': {'step': STEP, 'cols': cols, 'rows': rows, 'y': np.round(height * 100).astype(int).reshape(-1).tolist()},
    'buildings': buildings, 'areas': areas,
    'far': {'x0': X0 - FAR_OUT, 'z0': Z0 - FAR_OUT, 'step': FAR_CELL, 'cols': (X1 - X0 + 2 * FAR_OUT) // FAR_CELL + 1, 'rows': (Z1 - Z0 + 2 * FAR_OUT) // FAR_CELL + 1,
            'y': [round(height_at(*p) * 10) for p in far], 'kind': ''.join(str(kind_at(*p)) for p in far), 'roofs': 20, 'buildings': beyond},
}
os.makedirs(f'{ROOT}/public/city', exist_ok=True)
with open(f'{ROOT}/public/city/midtown.json', 'w') as f:
    json.dump(out, f, separators=(',', ':'), ensure_ascii=False)
tops = sorted((b['t'] for b in buildings), reverse=True)
print(len(buildings), 'buildings', len(beyond), 'beyond', len(areas), 'ground areas', 'terrain gaps', missing, 'tallest', tops[:5], 'over 60 m:', sum(t > 60 for t in tops))
