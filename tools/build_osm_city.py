"""Builds public/city/<name>.json from what tools/fetch_city.py downloaded, in the format of tools/build_city.py.

Overture Maps gives lines for streets, so their width is taken from the room between the walls. Heights that the map
does not have are guessed from the floors, else from the size of the building and the houses around it.
Usage: python tools/build_osm_city.py san-francisco|taipei
"""
import json
import math
import os
import sys
from collections import defaultdict

import duckdb
import numpy as np
import shapely
from PIL import Image
from pyproj import Transformer
from scipy import ndimage
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import substring, unary_union

from cities import CITIES, FAR

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAME = sys.argv[1]
CITY = CITIES[NAME]
SRC = f'{ROOT}/data/overture/{NAME}'
X0, Z0, X1, Z1 = -1152, -1280, 1152, 1280  # whole 64 m cells
STEP, RIM, RIM_CELL, FAR_CELL, FAR_OUT = 8, 768, 8, 64, 4096
STEEP = 0.16  # the far land steeper than this is green
SEA, SHORE = 0.4, 2.2  # m, the water and the lowest land by it
PLAY = box(X0, Z0, X1, Z1)
ROUND = box(X0 - RIM, Z0 - RIM, X1 + RIM, Z1 + RIM)

lon0, lat0 = CITY['centre']
to_metres = Transformer.from_crs('EPSG:4326', f'+proj=tmerc +lat_0={lat0} +lon_0={lon0} +k=1 +x_0=0 +y_0=0 +ellps=WGS84', always_xy=True)
to_degrees = lambda x, z: to_metres.transform(x, -z, direction='INVERSE')


def local(lonlat):
    x, y = to_metres.transform(*lonlat)
    return x, -y


def shape(wkb):
    def move(p):
        x, y = to_metres.transform(p[:, 0], p[:, 1])
        return np.column_stack([x, -y])
    g = shapely.transform(shapely.force_2d(shapely.from_wkb(bytes(wkb))), move)
    return g if g.is_valid else shapely.make_valid(g)


db = duckdb.connect()


def table(name, where='true'):
    rows = db.execute(f"select * from '{SRC}/{name}.parquet' where {where}").fetchall()
    keys = [d[0] for d in db.description]
    out = [dict(zip(keys, r)) for r in rows]
    for r in out:
        r['g'] = shape(r.pop('wkb'))
    return out


def polygons(g):
    if g.is_empty:
        return []
    if g.geom_type == 'Polygon':
        return [g]
    return [p for part in getattr(g, 'geoms', []) for p in polygons(part)]


def chance(x, z, salt=0):
    """0..1, always the same for the same place."""
    h = (int(round(x * 10)) * 374761393 ^ int(round(z * 10)) * 668265263 ^ salt * 2246822519) & 0xffffffff
    h = (h ^ (h >> 13)) * 1274126177 & 0xffffffff
    return (h ^ (h >> 16)) / 4294967296


# ---- water
water = [r for r in table('water') if r['subtype'] not in ('physical', 'human_made', 'stream') and r['class'] not in ('drain', 'ditch', 'swimming_pool')]
sea = unary_union([p for r in water for p in polygons(r['g']) if r['subtype'] in ('ocean', 'river') or r['class'] == 'dock'] or [Polygon()])
ponds = [p for r in water for p in polygons(r['g']) if r['subtype'] not in ('ocean', 'river') and r['class'] != 'dock' and p.area > 40]
piers = [r['g'] if r['g'].geom_type != 'LineString' else r['g'].buffer(2) for r in table('infrastructure', "class='pier'") if r['g'].geom_type != 'Point']

# ---- buildings: a record with parts is left out, but for what its parts leave open
raw = [r for r in table('building') if not r['is_underground'] and r['g'].intersects(ROUND)]
parts = defaultdict(list)
for r in table('building_part'):
    if not r['is_underground']:
        parts[r['building_id']].append(r)
storey = CITY['storey']


CANOPY = ('roof', 'carport', 'canopy')


def floor_of(r):
    return 4 if r.get('class') in ('commercial', 'office') else storey


def known(r):
    if r['height']:
        return float(r['height'])
    return r['num_floors'] * floor_of(r) + 1 if r['num_floors'] else None


def low_of(r):
    return float(r.get('min_height') or (r.get('min_floor') or 0) * floor_of(r))


main_roads = [r['g'] for r in table('segment', "subtype='road' and class in ('trunk','primary','secondary')")]
main_tree = shapely.STRtree(main_roads)
sure = [(r['g'].centroid.x, r['g'].centroid.y, known(r), r['g'].area) for r in raw if known(r)]
near_known = cKDTree([(x, z, 3 * math.sqrt(a)) for x, z, _, a in sure])


def guess(r):
    c, area = r['g'].centroid, r['g'].area
    luck = chance(c.x, c.y, 5)
    if r['class'] in CANOPY:
        return 5
    if area < 45 or r['class'] in ('shed', 'garage', 'garages', 'outbuilding', 'shelter', 'hut', 'kiosk'):
        return 3.2
    if r['class'] in ('school', 'university', 'kindergarten'):
        return storey * (3 + round(luck * 2)) + 1
    d, i = near_known.query((c.x, c.y, 3 * math.sqrt(area)), 6)
    like = float(np.median([sure[k][2] for k, far in zip(i, d) if far < 160] or [4 * storey + 1]))
    front = main_tree.query(r['g'], predicate='dwithin', distance=26)
    if len(front) and area > 160:
        like = max(like, storey * (7 + round(luck * 5)))
    elif area < 700:
        like = min(like, storey * (4 + round(luck * 1.4)) + 1)
    return min(like, 60) * (0.96 + 0.08 * luck)


def without_holes(p):
    """Pieces of a polygon with none of its larger courtyards inside; the small ones are built over."""
    holes = [h for h in p.interiors if Polygon(h).area > 60]
    if not holes:
        return [Polygon(p.exterior)]
    c, (x0, z0, x1, z1) = Polygon(holes[0]).centroid, p.bounds
    halves = [box(x0 - 1, z0 - 1, c.x, z1 + 1), box(c.x, z0 - 1, x1 + 1, z1 + 1)] if x1 - x0 > z1 - z0 else [box(x0 - 1, z0 - 1, x1 + 1, c.y), box(x0 - 1, c.y, x1 + 1, z1 + 1)]
    p = Polygon(p.exterior, [h.coords for h in holes])
    return [q for half in halves for piece in polygons(p.intersection(half)) for q in without_holes(piece)]


NAMED = {'white': (225, 224, 218), 'grey': (150, 150, 148), 'gray': (150, 150, 148), 'black': (60, 60, 60), 'brown': (120, 88, 66), 'beige': (206, 194, 166), 'red': (150, 80, 66), 'yellow': (206, 186, 130)}


def colour(text):
    if not text:
        return None
    if text[0] == '#' and len(text) == 7:
        c = tuple(int(text[i:i + 2], 16) for i in (1, 3, 5))
    else:
        c = NAMED.get(text.lower())
    if not c:
        return None
    grey = sum(c) / 3  # tags are purer than walls are
    return tuple(int(min(226, grey + (v - grey) * 0.55)) for v in c)


volumes = []  # outline, bottom and top above the ground, wall, roof colour, style, seed or None, the whole building's outline


def add(whole, g, low, high, wall, roof, style, seed=None):
    if high - low < 0.8:
        return
    for p in polygons(g):
        for q in without_holes(p):
            q = q.simplify(0.35)
            if q.is_valid and q.geom_type == 'Polygon' and q.area > (2 if seed is not None else 9 if low == 0 else 5):
                volumes.append((q, low, high, wall, roof, style, seed, whole))


def tapered(whole, g, y0, y1, size, wall, roof, style, seed, step=4.0):
    """Storeys whose outline is `size(share of the way up)` of g."""
    n = max(1, round((y1 - y0) / step))
    for i in range(n):
        k = size((i + 0.5) / n)
        if k > 0.02:
            add(whole, shapely.affinity.scale(g, k, k, origin=g.centroid), y0 + (y1 - y0) * i / n, y0 + (y1 - y0) * (i + 1) / n, wall, roof, style, seed)


def pyramid_tower(r):
    """Transamerica Pyramid: 260 m straight to a point, the last quarter a closed spire."""
    g = max((p['g'] for p in parts[r['id']] if p['roof_shape'] == 'pyramidal'), key=lambda g: g.area).minimum_rotated_rectangle
    full = lambda y: (262 - y) / 232
    white, top = (222, 218, 208), (196, 196, 192)
    tapered(g, g, 0, 200, lambda u: full(u * 200), white, white, 9, 0.31)
    tapered(g, g, 200, 260, lambda u: full(200 + u * 60), top, top, 21, 0.31, 3)


def pagoda_tower(r):
    """Taipei 101: a base that narrows, eight sections that widen upwards, and the steps to its spire."""
    ps = parts[r['id']]
    body = max((p['g'] for p in ps if p['height'] and 380 < p['height'] < 388), key=lambda g: g.area)
    # square with its corners cut back twice, as the tower's are
    rect = body.minimum_rotated_rectangle
    g = body if len(body.exterior.coords) > 8 else rect
    green, trim, seed = (96, 126, 120), (128, 146, 140), 0.42
    tapered(g, g, 0, 112, lambda u: 1.2 - 0.27 * u, green, trim, 10, seed)
    high = (386 - 114) / 8
    for i in range(8):
        y = 114 + i * high
        add(g, shapely.affinity.scale(g, 0.86, 0.86, origin=g.centroid), y - 2, y, trim, trim, 21, seed)
        tapered(g, g, y, y + high - 2, lambda u: 0.9 + 0.13 * u, green, trim, 10, seed)
    for low, top, k in ((386, 391, 0.8), (391, 404, 0.62), (404, 418, 0.52), (418, 430, 0.42), (430, 440, 0.32), (440, 449, 0.2)):
        add(g, shapely.affinity.scale(g, k, k, origin=g.centroid), low, top, trim, trim, 10 if k > 0.4 else 21, seed)
    for low, top, w in ((449, 470, 2.4), (470, 490, 1.7), (490, 508, 1.1)):
        add(g, box(g.centroid.x - w, g.centroid.y - w, g.centroid.x + w, g.centroid.y + w), low, top, trim, trim, 21, seed)
    for p in ps:  # the shops beside it
        if p['height'] and p['height'] < 60:
            low = p['min_height'] or 0
            add(g, p['g'], low, p['height'], (176, 170, 158), (150, 146, 140), 10 if low else 9)


def memorial_hall(r):
    """Sun Yat-sen Memorial Hall: a hall behind a row of columns, under a wide yellow roof that sweeps up to a flat top."""
    g = r['g'].minimum_rotated_rectangle
    stone, yellow, flat_top, seed = (186, 176, 158), (236, 172, 44), (128, 92, 64), 0.37
    scaled = lambda k: shapely.affinity.scale(g, k, k, origin=g.centroid)
    add(g, g, 0, 1.2, stone, stone, 21, seed)
    add(g, scaled(0.8), 1.2, 14, stone, stone, 9, seed)
    row_of = scaled(0.92).exterior
    for i in range(48):
        add(g, row_of.interpolate(i / 48, normalized=True).buffer(0.9, cap_style='square'), 1.2, 14, stone, stone, 21, seed)
    add(g, g, 14, 15.2, yellow, yellow, 21, seed)
    tapered(g, g, 15.2, 28.8, lambda u: 1 - 0.5 * u ** 0.6, yellow, yellow, 21, seed, 0.85)
    add(g, scaled(0.52), 28.8, 30, yellow, flat_top, 21, seed)


def hill_tower(r):
    """Coit Tower: a plain round shaft on a square foot, with an open crown."""
    ps = {round(p['height']): p['g'] for p in parts[r['id']]}
    c, pale, seed = ps[50].centroid, (214, 206, 190), 0.44
    ring = lambda radius: Polygon([(c.x + math.sin(k * math.pi / 6) * radius, c.y + math.cos(k * math.pi / 6) * radius) for k in range(12)])
    add(r['g'], ps[5], 0, 5, pale, pale, 21, seed)
    add(r['g'], ps[12], 5, 12, pale, pale, 21, seed)
    for low, top, radius in ((12, 52, 5.5), (52, 53, 5.9), (53, 60, 4.4), (60, 61, 5.7), (61, 64, 3.4)):
        add(r['g'], ring(radius), low, top, pale, pale, 21, seed)
    for k in range(8):
        a = (k + 0.5) * math.pi / 4
        add(r['g'], Point(c.x + math.sin(a) * 5, c.y + math.cos(a) * 5).buffer(0.8, cap_style='square'), 53, 60, pale, pale, 21, seed)


LANDMARKS = {'Transamerica Pyramid': pyramid_tower, 'Coit Tower': hill_tower, '台北101': pagoda_tower, '國父紀念館': memorial_hall}


def raise_building(r, whole, guessed, base):
    high = known(r) or guessed
    low = low_of(r)
    if r.get('class') in CANOPY and not low:
        low = max(0, high - 0.9)
    c = whole.centroid
    look = CITY['low' if base < 19 else 'mid' if base < 62 else 'high']
    wall, style = look[int(chance(c.x, c.y, 1) * len(look))]
    given = colour(r.get('facade_color'))
    if r.get('facade_material') == 'glass':
        wall, style = (108, 128, 136), 10
    elif r.get('facade_material') == 'brick' and NAME != 'taipei':
        wall, style = (150, 94, 72), 3
    if given:
        wall = given
    t = 130 + int(60 * chance(c.x, c.y, 2))
    roof = colour(r.get('roof_color')) or (t, t - 3, t - 8)
    form, peak = r.get('roof_shape'), float(r.get('roof_height') or 0)
    if form in ('pyramidal', 'dome', 'cone', 'onion', 'round') and high - low > 2:
        peak = min(peak or math.sqrt(r['g'].area) * 0.4, high - low)
        add(whole, r['g'], low, high - peak, wall, roof, style)
        size = (lambda u: 1 - u) if form in ('pyramidal', 'cone') else lambda u: math.sqrt(max(0, 1 - u * u))
        tapered(whole, r['g'], high - peak, high, size, roof, roof, 21, 0.5, 1.2)
    else:
        add(whole, r['g'], low, high - (peak or 0) * 0.5, wall, roof, style)


for r in raw:
    if r['name'] in LANDMARKS and r['g'].intersects(PLAY):
        LANDMARKS[r['name']](r)
        continue
    own, base = parts.get(r['id'], []) if r['has_parts'] else [], known(r) or guess(r)
    if not own:
        raise_building(r, r['g'], base, base)
        continue
    for p in own:
        p.setdefault('class', r['class'])
        p['facade_color'] = p['facade_color'] or r['facade_color']
        p['facade_material'] = p['facade_material'] or r['facade_material']
        raise_building(p, r['g'], base, base)
    # what the parts leave open. Parts that begin above the ground, such as the huts on a roof, need the building below them
    raised = [p for p in own if low_of(p) >= 3]
    standing = unary_union([p['g'].buffer(0.4) for p in own if low_of(p) < 3] or [Polygon()])
    rest = r['g'].difference(standing).buffer(-1).buffer(1)
    if rest.area > 40:
        rest = rest.buffer(0.6, join_style='mitre').intersection(r['g'])  # into the parts beside it: a slit would catch the courier
        high = min(base, 14, *(known(p) or base for p in own))
        if raised and rest.area > r['g'].area / 2:
            high = max(high, min([base, *(low_of(p) for p in raised if (known(p) or base) > low_of(p) + 2)]))
        raise_building({**r, 'g': rest, 'height': high, 'num_floors': None, 'roof_shape': None}, r['g'], base, base)
    shell = unary_union([Polygon(p.exterior) for p in polygons(standing)] or [Polygon()])
    for p in raised:  # over a gap in the parts that stand
        gap = p['g'].intersection(shell).difference(standing.buffer(-0.4))
        if gap.area > p['g'].area / 2:
            raise_building({**p, 'g': gap, 'height': low_of(p), 'min_height': None, 'min_floor': None, 'roof_shape': None}, r['g'], base, base)

# ---- streets
solid = [v[0] for v in volumes if v[1] < 3]
walls = shapely.STRtree(solid)
segments = [r for r in table('segment', "subtype='road'") if r['g'].geom_type == 'LineString' and r['g'].intersects(ROUND)]


def on_ground(r):
    """The pieces of a street that are neither bridge nor tunnel."""
    cut = []
    for rule in json.loads(r['flags'] or '[]') or []:
        if set(rule['values'] or []) & {'is_bridge', 'is_tunnel', 'is_indoor', 'is_covered'}:
            cut.append(rule['between'] or [0, 1])
    for rule in json.loads(r['levels'] or '[]') or []:
        if rule['value']:
            cut.append(rule['between'] or [0, 1])
    at, out = 0.0, []
    for a, b in sorted(cut):
        if a > at:
            out.append(substring(r['g'], at, a, normalized=True))
        at = max(at, b)
    if at < 1:
        out.append(substring(r['g'], at, 1, normalized=True) if at else r['g'])
    return [g.simplify(0.6) for g in out if g.length > 3]


def kind_of(r):
    if r['class'] == 'service':
        return None if r['subclass'] in ('driveway', 'parking_aisle') else 'service'
    if r['class'] in ('motorway', 'motorway_link'):
        return 'trunk'
    return r['class'] if r['class'] in CITY['roads'] else None


lines = [(g, kind_of(r)) for r in segments if kind_of(r) for g in on_ground(r)]
big = [(g, k) for g, k in lines if k != 'service']
big_tree = shapely.STRtree([g for g, _ in big])


def half_width(g, kind):
    share, least, most = CITY['roads'][kind]
    got = []
    for s in np.arange(min(8, g.length / 2), g.length, 14):
        p, q = g.interpolate(max(0, s - 1)), g.interpolate(min(g.length, s + 1))
        dx, dz = q.x - p.x, q.y - p.y
        l = math.hypot(dx, dz) or 1
        m, sides = g.interpolate(s), []
        for sign in (1, -1):
            ray = LineString([(m.x, m.y), (m.x - dz / l * 32 * sign, m.y + dx / l * 32 * sign)])
            hit = walls.query(ray, predicate='intersects')
            free = min([Point(m).distance(solid[i].intersection(ray)) for i in hit] or [32])
            half = free * share
            if kind != 'service':  # the other carriageway of the same street
                for i in big_tree.query(ray, predicate='intersects'):
                    other = big[i][0]
                    at = other.intersection(ray).distance(m)
                    if at < 3 or at > free:
                        continue
                    o = other.project(m)
                    a, b = other.interpolate(max(0, o - 2)), other.interpolate(min(other.length, o + 2))
                    if abs((b.x - a.x) * dx + (b.y - a.y) * dz) > 0.95 * l * (math.hypot(b.x - a.x, b.y - a.y) or 1):
                        half = min(half, at / 2 - 0.8)
            sides.append(half)
        got.append(min(sides))
    return min(most, max(least, float(np.median(got)))) if got else least


pieces, ends = [], defaultdict(list)
for g, kind in lines:
    w = half_width(g, kind)
    pieces.append(g.buffer(w, cap_style='flat', join_style='round'))
    for p in (g.coords[0], g.coords[-1]):
        ends[(round(p[0], 1), round(p[1], 1))].append(w)
for p, ws in ends.items():
    if len(ws) > 1:
        pieces.append(Point(p).buffer(sorted(ws)[-2] * 0.99))
road = unary_union(pieces)
road = road.buffer(3.2).buffer(-3.2)  # round the corners, close slivers between carriageways
built = unary_union([shapely.buffer(s, 1.3, join_style='mitre') for s in solid])
road = road.difference(built).buffer(-1.4, join_style='mitre').buffer(1.4, join_style='mitre')
road = road.difference(sea).simplify(0.12)
road = unary_union([Polygon(p.exterior, [h for h in p.interiors if Polygon(h).area > 14]) for p in polygons(road) if p.area > 60])

# ---- parks, squares, paths
GREEN = {'park': 'park', 'garden': 'park', 'recreation_ground': 'park', 'village_green': 'lawn', 'grass': 'lawn', 'pitch': 'lawn', 'dog_park': 'park', 'flowerbed': 'lawn', 'meadow': 'lawn',
         'cemetery': 'park', 'playground': 'plaza', 'pedestrian': 'plaza', 'plaza': 'plaza', 'golf_course': 'lawn', 'track': 'plaza'}
ground = []  # class, layer, polygon
for r in table('land_use'):
    kind = GREEN.get(r['class'])
    if kind:
        ground += [(kind, 0, p) for p in polygons(r['g'])]
wood = [p for r in table('land', "subtype in ('forest','shrub')") for p in polygons(r['g'])]
ground += [('lawn', 0, p) for r in table('land', "subtype='grass'") for p in polygons(r['g'])]
ground += [('wood', 0, p) for p in wood]
greens = unary_union([p for k, _, p in ground if k in ('park', 'lawn', 'wood')] or [Polygon()])
near_greens = greens.intersection(PLAY)
shapely.prepare(near_greens)
for r in segments:
    if r['class'] == 'pedestrian':
        ground += [('plaza', 0, p) for g in on_ground(r) for p in polygons(g.buffer(3.6))]
    elif r['class'] in ('footway', 'path', 'steps', 'track') and r['subclass'] not in ('sidewalk', 'crosswalk') and near_greens.intersects(r['g']):
        ground += [('path', 0, p) for g in on_ground(r) for p in polygons(g.buffer(1.25).intersection(near_greens))]
ground += [('water', 0, p) for p in ponds]
decks = unary_union(piers + [shapely.buffer(s, 3) for s in solid if s.intersects(sea)] or [Polygon()])
sea = sea.difference(decks).buffer(-1).buffer(1)

# ---- terrain
def tiles(z):
    names = [n[:-4].split('_') for n in os.listdir(f'{SRC}/terrain') if n.startswith(f'{z}_')]
    xs, ys = sorted({int(n[1]) for n in names}), sorted({int(n[2]) for n in names})
    grid = np.zeros((len(ys) * 256, len(xs) * 256))
    for _, x, y in names:
        rgb = np.asarray(Image.open(f'{SRC}/terrain/{z}_{x}_{y}.png').convert('RGB')).astype(float)
        i, j = (int(y) - ys[0]) * 256, (int(x) - xs[0]) * 256
        grid[i:i + 256, j:j + 256] = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768

    def sample(x, zz):
        lon, lat = to_degrees(x, zz)
        n = 2 ** z * 256
        px = (lon + 180) / 360 * n - xs[0] * 256 - 0.5
        py = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n - ys[0] * 256 - 0.5
        return ndimage.map_coordinates(grid, [py, px], order=1, mode='nearest')
    return sample


def survey(xs, zs, sample, cell):
    x, z = np.meshgrid(xs, zs)
    h = sample(x.ravel(), z.ravel()).reshape(x.shape)
    points = shapely.points(x.ravel().astype(float), z.ravel().astype(float))
    shapely.prepare(sea)
    wet = shapely.contains(sea, points).reshape(x.shape)
    limit = CITY['flat_below']
    if limit is not None:
        size = max(1, round(260 / cell)) | 1
        plain = ndimage.gaussian_filter(ndimage.grey_opening(h, size), 60 / cell)
        shapely.prepare(greens_wide)
        woods = shapely.contains(greens_wide, points).reshape(x.shape).astype(float)
        hill = np.clip(ndimage.gaussian_filter(woods, 40 / cell) * 2 - 0.5, 0, 1) * np.clip((plain - limit) / 10 + 0.5, 0, 1)
        h = plain + (h - plain) * hill
    h = ndimage.gaussian_filter(h, 7 / cell)
    return np.where(wet, SEA, np.maximum(h, SHORE)), wet


greens_wide = unary_union([p for p in wood if p.area > 4000] or [Polygon()])
cols, rows = (X1 - X0) // STEP + 1, (Z1 - Z0) // STEP + 1
height, _ = survey(np.arange(cols) * STEP + X0, np.arange(rows) * STEP + Z0, tiles(15), STEP)
fx, fz = np.arange(X0 - FAR_OUT, X1 + FAR_OUT + 1, FAR_CELL), np.arange(Z0 - FAR_OUT, Z1 + FAR_OUT + 1, FAR_CELL)
far, far_wet = survey(fx, fz, tiles(13), FAR_CELL)
i, j = FAR_OUT // FAR_CELL, FAR_OUT // FAR_CELL
far[j:j + (Z1 - Z0) // FAR_CELL + 1, i:i + (X1 - X0) // FAR_CELL + 1] = height[::FAR_CELL // STEP, ::FAR_CELL // STEP]
gx, gz = np.meshgrid(fx, fz)
steep = ndimage.gaussian_filter(np.hypot(*np.gradient(far, FAR_CELL)), 1) > STEEP  # hillsides, where no street grid runs
far_kind = np.where(far_wet, 1, np.where(steep | shapely.contains(greens_wide, shapely.points(gx.ravel(), gz.ravel())).reshape(gx.shape), 2, 0))


def height_at(x, z):
    if X0 <= x <= X1 and Z0 <= z <= Z1:
        return float(ndimage.map_coordinates(height, [[(z - Z0) / STEP], [(x - X0) / STEP]], order=1, mode='nearest')[0])
    return float(ndimage.map_coordinates(far, [[(z - fz[0]) / FAR_CELL], [(x - fx[0]) / FAR_CELL]], order=1, mode='nearest')[0])


# ---- the rim: 0 plain, 1 water, 2 green, 3 street
rx, rz = np.meshgrid(np.arange(X0 - RIM + RIM_CELL / 2, X1 + RIM, RIM_CELL), np.arange(Z0 - RIM + RIM_CELL / 2, Z1 + RIM, RIM_CELL))
at = shapely.points(rx.ravel(), rz.ravel())
rim = np.zeros(rx.size, int)
for g, k in ((greens, 2), (sea, 1), (road, 3)):
    shapely.prepare(g)
    rim[shapely.contains(g, at)] = k

# ---- write
flat = lambda ring: [int(round(v * 10)) for p in list(ring.coords)[:-1] for v in p]
stand = {}


def base_of(whole):
    key = id(whole)
    if key not in stand:
        hs = [height_at(x, z) for g in polygons(whole) for x, z in g.exterior.coords]
        stand[key] = min(hs) + min(3.0, (max(hs) - min(hs)) / 2)  # part way up a slope
    return stand[key]


def row(v):
    q, low, high, wall, roof, style, seed, whole = v
    out = {'r': flat(q.exterior), 'g': round(base_of(whole), 2), 'b': round(low, 2), 't': round(high, 2), 'w': list(wall), 'f': list(roof), 's': style, 'k': 0}
    if seed is not None:
        out['q'] = seed
    return out


buildings, beyond = [], []
for v in volumes:
    c = v[7].centroid
    if PLAY.contains(c) and X0 + 2 < v[0].bounds[0] and v[0].bounds[2] < X1 - 2 and Z0 + 2 < v[0].bounds[1] and v[0].bounds[3] < Z1 - 2:
        buildings.append(row(v))
    elif v[2] > 4 and v[0].area > 30 and ROUND.contains(c):
        q = v[0].simplify(2.5)
        beyond.append(row((q if q.is_valid and q.geom_type == 'Polygon' else v[0], *v[1:])))
areas = []


def write_area(kind, layer, g):
    for p in polygons(g.intersection(PLAY)):
        p = p.simplify(0.1)
        if p.geom_type == 'Polygon' and p.area > 6:
            areas.append({'c': kind, 'l': layer, 'r': [flat(p.exterior)] + [flat(h) for h in p.interiors if Polygon(h).area > 3]})


for kind in ('park', 'lawn', 'wood', 'plaza', 'path'):
    write_area(kind, 0, unary_union([p for k, _, p in ground if k == kind and p.intersects(PLAY)] or [Polygon()]))
write_area('water', 1, unary_union([p for k, _, p in ground if k == 'water'] + [sea]))
write_area('road', 2, road)

# the street grid: the way most of the length of the streets goes, turned to within 45 degrees of east
turn = np.zeros(180)
for g, k in big:
    if not g.intersects(PLAY):
        continue
    c = np.asarray(g.coords)
    for (ax, az), (bx, bz) in zip(c[:-1], c[1:]):
        turn[int(math.degrees(math.atan2(bz - az, bx - ax)) * 2 % 180)] += math.hypot(bx - ax, bz - az)
smooth = ndimage.gaussian_filter1d(turn, 2, mode='wrap')
angle = (int(np.argmax(smooth)) + 0.5) / 2
angle = math.radians(angle if angle <= 45 else angle - 90)
(sx, sz), (lx, lz) = local(CITY['start']), local(CITY['look'])
out = {
    'bounds': [X0, Z0, X1, Z1], 'attribution': '© OpenStreetMap contributors, Overture Maps Foundation. Map tables: ODbL 1.0.',
    'start': {'x': round(sx, 1), 'z': round(sz, 1), 'yaw': round(math.atan2(lx - sx, lz - sz), 3)},
    'grid': {'e': [round(math.cos(angle), 4), round(math.sin(angle), 4)], 'block': list(CITY['block'])},
    'terrain': {'step': STEP, 'cols': cols, 'rows': rows, 'y': np.round(height * 100).astype(int).reshape(-1).tolist()},
    'buildings': buildings, 'areas': areas,
    'far': {'x0': int(fx[0]), 'z0': int(fz[0]), 'step': FAR_CELL, 'cols': len(fx), 'rows': len(fz), 'y': np.round(far * 10).astype(int).reshape(-1).tolist(),
            'kind': ''.join(map(str, far_kind.reshape(-1))), 'roofs': CITY['roofs'], 'buildings': beyond},
    'rim': {'x0': X0 - RIM, 'z0': Z0 - RIM, 'step': RIM_CELL, 'cols': rx.shape[1], 'rows': rx.shape[0], 'kind': ''.join(map(str, rim))},
}
path = f'{ROOT}/public/city/{NAME}.json'
with open(path, 'w') as f:
    json.dump(out, f, separators=(',', ':'), ensure_ascii=False)
tops = sorted((b['t'] for b in buildings), reverse=True)
print(NAME, len(buildings), 'volumes', len(beyond), 'beyond', len(areas), 'areas', 'over 60 m:', sum(t > 60 for t in tops), 'tallest', tops[:4],
      'ground', height.min().round(1), height.max().round(1), 'far', far.max().round(1), 'grid', out['grid'], 'start', out['start'], round(os.path.getsize(path) / 1e6, 1), 'MB',
      'heights guessed', sum(1 for r in raw if not known(r) and not (r['has_parts'] and parts.get(r['id'])) and r['g'].intersects(PLAY)), 'of', sum(1 for r in raw if r['g'].intersects(PLAY)))
