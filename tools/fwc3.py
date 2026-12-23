"""Reader for the FWC3 map tables (ODbL 1.0, from OpenStreetMap and Overture Maps) that bikenyc.netlify.app publishes.

A file is gzip over: magic, version, header length, padding (4 x u32), a JSON directory, then the columns. Each column is
[length, offset, encoding, extra]; its bytes are stored plane by plane (all first bytes, then all second bytes, ...).
Encodings: 0 plain, 1 zigzag, 2 zigzag with a delta inside each row of a grid, 3 points shared through an index.
"""
import gzip
import json
import struct

import numpy as np

MAGIC = 860051270
TYPES = {'u8': np.uint8, 'i8': np.int8, 'u16': np.uint16, 'i16': np.int16, 'u32': np.uint32, 'i32': np.int32}


def _planes(body, at, n, dtype):
    size = np.dtype(dtype).itemsize
    raw = np.frombuffer(body, np.uint8, n * size, at).reshape(size, n)
    return raw.T.copy().reshape(-1).view(np.dtype(dtype).newbyteorder('<')).astype(dtype)


def _unzigzag(a):
    bits = a.dtype.itemsize * 8
    u = a.astype(np.int64) & ((1 << bits) - 1)
    return (u >> 1) ^ -(u & 1)


def _shared_points(body, at, n, extra):
    index = _planes(body, at, n // 2, np.uint32).astype(np.int64)
    pool = np.cumsum(_unzigzag(_planes(body, at + n * 2, extra * 2, np.int32)).reshape(-1, 2), axis=0)
    out, cur, fresh = np.empty(len(index), np.int64), 0, 0
    for i, r in enumerate(index - 1):
        if r < 0:
            cur, fresh = fresh, fresh + 1
        else:
            cur += (r >> 1) ^ -(r & 1)
        out[i] = cur
    return pool[out]


def read(path):
    body = gzip.decompress(open(path, 'rb').read())
    magic, version, n, _ = struct.unpack('<4I', body[:16])
    if magic != MAGIC or version != 1:
        raise ValueError(f'{path}: not a version 1 map table')
    head = json.loads(body[16:16 + n])
    base = 16 + n

    def column(table, name, kind, per=1, diff=False):
        length, at, enc, extra = (head['tables'][table]['cols'][name] + [0, 0])[:4]
        if enc == 3:
            return _shared_points(body, base + at, length, extra)
        a = _planes(body, base + at, length, TYPES[kind])
        a = _unzigzag(a) if enc else a.astype(np.int64)
        if per > 1:
            a = a.reshape(-1, per)
        if enc == 2:
            grid = a.reshape(len(a), -1, extra)
            return grid.cumsum(axis=2).cumsum(axis=1).reshape(len(a), per)
        return np.cumsum(a, axis=0) if diff else a

    return head, column
