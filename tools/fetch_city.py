"""Downloads what tools/build_osm_city.py needs for a city into data/overture: map tables and terrain tiles.

Overture Maps (buildings and roads: ODbL 1.0, from OpenStreetMap and others) and the Terrain Tiles on AWS.
Usage: python tools/fetch_city.py san-francisco|taipei|singapore. For an island (cities.ISLAND) everything in its box comes.
"""
import math
import os
import sys
import urllib.request

import duckdb

from cities import CITIES, FAR, ISLAND

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RELEASE = '2026-12-16.0'
name = sys.argv[1]
CITY = CITIES.get(name) or ISLAND[name]
lon, lat = CITY['centre']
out = f'{ROOT}/data/overture/{name}'
os.makedirs(f'{out}/terrain', exist_ok=True)


def box(metres):
    if 'box' in CITY:  # an island: all of its box, and for the far land 4 km more
        w, s, e, n = CITY['box']
        more = 0 if metres == NEAR else 4000
        dy, dx = more / 110900, more / (111320 * math.cos(math.radians(lat)))
        return w - dx, s - dy, e + dx, n + dy
    dy, dx = metres / 110900, metres / (111320 * math.cos(math.radians(lat)))
    return lon - dx, lat - dy, lon + dx, lat + dy


db = duckdb.connect()
db.execute("install httpfs; load httpfs; install spatial; load spatial; set s3_region='us-west-2'; set memory_limit='1500MB'; set enable_progress_bar=false")
NEAR = 2300  # m either way: the playable part and the blocks round it
TABLES = {
    'building': ('buildings', NEAR, 'id, height, min_height, num_floors, class, subtype, facade_color, facade_material, roof_color, roof_shape, roof_height, has_parts, is_underground, names.primary as name'),
    'building_part': ('buildings', NEAR, 'id, building_id, height, min_height, num_floors, min_floor, facade_color, facade_material, roof_color, roof_shape, roof_height, is_underground'),
    'segment': ('transportation', NEAR, 'id, subtype, class, subclass, to_json(width_rules) as widths, to_json(road_flags) as flags, to_json(level_rules) as levels, names.primary as name'),
    'land_use': ('base', NEAR, 'id, subtype, class, names.primary as name'),
    'infrastructure': ('base', NEAR, 'id, subtype, class, names.primary as name'),
    'water': ('base', FAR, 'id, subtype, class, names.primary as name'),
    'land': ('base', FAR, 'id, subtype, class, names.primary as name'),
}
for table, (theme, reach, columns) in TABLES.items():
    path = f'{out}/{table}.parquet'
    if os.path.exists(path):
        continue
    w, s, e, n = box(reach)
    db.execute(f"""copy (select {columns}, ST_AsWKB(geometry) as wkb
        from read_parquet('s3://overturemaps-us-west-2/release/{RELEASE}/theme={theme}/type={table}/*.parquet')
        where bbox.xmin < {e} and bbox.xmax > {w} and bbox.ymin < {n} and bbox.ymax > {s}) to '{path}.part' (format parquet)""")
    os.rename(f'{path}.part', path)
    print(table, db.execute(f"select count(*) from '{path}'").fetchone()[0], flush=True)

for z, reach in ((15, NEAR), (13, FAR)):
    w, s, e, n = box(reach)
    tile = lambda x, y: ((x + 180) / 360 * 2 ** z, (1 - math.asinh(math.tan(math.radians(y))) / math.pi) / 2 * 2 ** z)
    (x0, y0), (x1, y1) = tile(w, n), tile(e, s)
    for x in range(int(x0), int(x1) + 1):
        for y in range(int(y0), int(y1) + 1):
            path = f'{out}/terrain/{z}_{x}_{y}.png'
            if not os.path.exists(path):
                urllib.request.urlretrieve(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', path)
print('done', name)
