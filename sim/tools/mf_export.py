"""Turn parts.json (from mf_parse.py) into a compact ES module for the simulator.

usage: python -I mf_export.py parts.json out.js [--probe]

Every part goes into the car frame (metres, x = car left, y = up, z = forward) and gets a
moving group. Big meshes are simplified by vertex clustering. Positions are int16 in units of
0.01 mm relative to the part's own centre, indices uint16/uint32, all base64.
"""
import base64
import json
import math
import struct
import sys
from pathlib import Path

S = 0.001
# assembly frame (CAD mm, z up, front = -y) -> car frame. The yaw gear's underside (z = -2.75) sits on
# the base cover's top (car y = 0.081).
Y_OFF = 0.081 + 0.00275
COVER_TOP_Y = 0.081

GROUPS = {
    'base': ['35'],
    'cover': ['51', '53'],
    'yaw': ['39', '37', '55'],
    'link1': ['73'],
    'link2': ['75'],
    'head': ['25', '23', '41', '45', '71', '65', '67', '43', '6', '7', '8', '9', '2', '69', '29'],
    'lid': ['19', '59', '11', '15', '57', '4', '61', '63', '49'],
}
# 4 identical slats share one source offset (the top one); the others sit in the side plate's lower three slots,
# whose centres are 10.0, 20.25 and 30.5 mm below the top slot (measured with plate_map.py at 0.5 mm)
SLAT_DZ = {'6': 0, '7': -10.0, '8': -20.25, '9': -30.5}
SHELLS = {'41', '45', '2', '51', '53', '19'}
# side decorations on the plate's outer face, as (inner-face x, centre y, centre z) in the assembly frame (mm):
#  69 "01" logo: two panels, the flag on top of the "01", in the column just ahead of the vents
#  29 装饰1: the lime bar with its black rim, in the 14 mm gap between the vents (y < -12) and the slats (y > 1.9)
SIDE_DECOR = {'69': (43.1, -37.5, 71.0), '29': (43.1, -5.15, 65.0)}
CELL = {'41': 0.7, '45': 0.7, '55': 0.8, '69': 0.4, '35': 0.7, '51': 0.9, '53': 0.9, '2': 0.6,
        '59': 0.5, '19': 0.5, '23': 0.5, '39': 0.5, '37': 0.5, '11': 0.5}


def asm_to_car(x, y, z):
    return (x * S, z * S + Y_OFF, -y * S)


def cover_to_car(cx, cz, rot):
    c, s = math.cos(rot), math.sin(rot)

    def f(x, y, z):
        px, pz = (x - cx) * S, (z - cz) * S
        return (px * c + pz * s, y * S + 0.0335, -px * s + pz * c)
    return f


def emit(out, pid, name, group, colour, shell, vs, ts, f):
    """Quantise one mesh into the car frame and append it to out."""
    cvs = [f(*q) for q in vs]
    mn = [min(q[k] for q in cvs) for k in range(3)]
    mx = [max(q[k] for q in cvs) for k in range(3)]
    c = [(mn[k] + mx[k]) / 2 for k in range(3)]
    q = []
    for x, y, z in cvs:
        for k, val in enumerate((x, y, z)):
            n = round((val - c[k]) / 1e-5)
            if not -32768 <= n <= 32767:
                raise ValueError(f'{pid} out of int16 range')
            q.append(n)
    pos = struct.pack(f'<{len(q)}h', *q)
    flat = [i for t in ts for i in t]
    big = len(cvs) > 65535
    idx = struct.pack(f'<{len(flat)}{"I" if big else "H"}', *flat)
    col = '#2a2a2e' if colour == '#000000' else colour
    out.append({'id': pid, 'name': name, 'group': group, 'colour': col, 'shell': shell,
                'c': [round(x, 6) for x in c], 'size': [round(mx[k] - mn[k], 5) for k in range(3)],
                'p': base64.b64encode(pos).decode(), 'i': base64.b64encode(idx).decode(), 'u32': big})
    print(f"{pid:>10} {group:6} {len(ts):>6} tris  {col}  centre {[round(x * 1000, 1) for x in c]} mm  {name}")


def cluster(vs, ts, cell):
    """Vertex clustering: snap to a grid, merge, drop collapsed triangles."""
    key = {}
    acc = []
    remap = []
    for (x, y, z) in vs:
        k = (round(x / cell), round(y / cell), round(z / cell))
        i = key.get(k)
        if i is None:
            i = key[k] = len(acc)
            acc.append([0.0, 0.0, 0.0, 0])
        a = acc[i]
        a[0] += x
        a[1] += y
        a[2] += z
        a[3] += 1
        remap.append(i)
    nv = [(a[0] / a[3], a[1] / a[3], a[2] / a[3]) for a in acc]
    seen = set()
    nt = []
    for a, b, c in ts:
        a, b, c = remap[a], remap[b], remap[c]
        if a == b or b == c or a == c:
            continue
        k = tuple(sorted((a, b, c)))
        if k in seen:
            continue
        seen.add(k)
        nt.append((a, b, c))
    return nv, nt


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    parts = {p['oid']: p for p in json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))}

    # ---- the base cover: centre its footprint on the gear, find the three wheel notches
    cv = []
    for oid in ('51', '53'):
        v = parts[oid]['v']
        cv += [(v[i], v[i + 1], v[i + 2]) for i in range(0, len(v), 3)]
    xs = [p[0] for p in cv]
    zs = [p[2] for p in cv]
    cx, cz = (min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2
    bins = [0.0] * 360
    for x, y, z in cv:
        a = int(math.degrees(math.atan2(x - cx, z - cz)) % 360)
        bins[a] = max(bins[a], math.hypot(x - cx, z - cz))
    smooth = [sum(bins[(a + k) % 360] for k in range(-4, 5)) / 9 for a in range(360)]
    notches = []
    for a in range(360):
        if all(smooth[a] <= smooth[(a + k) % 360] for k in range(-25, 26)) and (not notches or a - notches[-1] > 30):
            notches.append(a)
    print('cover centre', round(cx, 1), round(cz, 1), 'radius max', round(max(bins), 1), 'notch angles', notches,
          'notch radii', [round(smooth[a], 1) for a in notches])
    if '--probe' in sys.argv:
        return
    # wheel azimuths in the car frame (angle from forward toward left): left 60, right -60, rear 180.
    # Rotate the cover so a notch lands on the rear wheel; the 3-fold symmetry places the others.
    # The profile is mirror-symmetric about its z axis with deep recesses centred on +-60 deg (the two front
    # wheels) and a flat run around 180 (the rear wheel): the cover's +z is already forward, no rotation.
    cover_f = cover_to_car(cx, cz, 0.0)

    out = []
    for group, ids in GROUPS.items():
        for oid in ids:
            p = parts[oid]
            v = p['v']
            vs = [(v[i], v[i + 1], v[i + 2]) for i in range(0, len(v), 3)]
            if oid in SLAT_DZ:
                vs = [(x, y, z + SLAT_DZ[oid]) for x, y, z in vs]
            if oid == '2':
                # Side cover plate, exported lying 90 deg off: its four 3 x 19.5 mm slots run along z while the
                # slats that plug into them run along y. Turn it +90 deg about x ((y, z) -> (-z, y)), which also puts
                # its long chamfer on the back-bottom corner like the shell's side window. Then the inner face sits
                # on the shell (x 36.9, outer face 43.1 where the slats end flush and the logo lies), the slots'
                # centre line meets the slats' (y 11.4) and the top slot takes the slat at its source offset
                # (z 86.6). That covers the window (y -27..43, z 35..94) with a 5-8 mm lip all round.
                vs = [(x + 43.1, -z - 11.15, y + 71.4) for x, y, z in vs]
            if oid in SIDE_DECOR:
                # exported in their own frames, lying 90 deg off like the side plate: turn them the same way, then
                # set them on the plate's outer face (x 43.1) where the V3 photos show them
                vs = [(x, -z, y) for x, y, z in vs]
                tx, ty, tz = SIDE_DECOR[oid]
                bx = [q[0] for q in vs]
                by = [q[1] for q in vs]
                bz = [q[2] for q in vs]
                ox = tx - min(bx)
                oy = ty - (min(by) + max(by)) / 2
                oz = tz - (min(bz) + max(bz)) / 2
                vs = [(x + ox, y + oy, z + oz) for x, y, z in vs]
            ts_all = [(p['t'][i], p['t'][i + 1], p['t'][i + 2]) for i in range(0, len(p['t']), 3)]
            tc = p.get('tc') or [p['colour']] * len(ts_all)
            # one mesh per filament colour: painted details (the logo's lime glyphs on purple, the bar's black rim)
            for colour in sorted(set(tc), key=lambda k: k != p['colour']):
                ts = [t for t, k in zip(ts_all, tc) if k == colour]
                used = sorted({i for t in ts for i in t})
                remap = {i: n for n, i in enumerate(used)}
                sv = [vs[i] for i in used]
                st = [(remap[a], remap[b], remap[c]) for a, b, c in ts]
                if oid in CELL:
                    sv, st = cluster(sv, st, CELL[oid])
                if not st:
                    continue
                pid = oid if colour == p['colour'] else f"{oid}.{colour.lstrip('#').lower()}"
                emit(out, pid, p['name'], group, colour, oid in SHELLS, sv, st, cover_f if group == 'cover' else asm_to_car)
    # pivots in the car frame (from the link hole positions and the lid's back edge)
    pivots = {
        'yaw': asm_to_car(0, 0, 0),
        'link1': asm_to_car(0, 18.0, 48.0),
        'link2': asm_to_car(0, 33.0, 58.0),
        'lid': asm_to_car(0, 62.0, 108.0),
        'muzzle': asm_to_car(0, -36.0, 99.0),
        'gear11': asm_to_car(11.9, 8.2, 92.9),
        'lcd': asm_to_car(0, -86.6, 70.8),
    }
    meta = {'linkLen': 0.042, 'wheelNotchR': round(min(smooth[a] for a in notches) * S, 4), 'coverR': round(max(bins) * S, 4),
            'coverTop': COVER_TOP_Y}
    js = '// Generated by mf_export.py from the V3 print (V3版本.3mf). Do not edit by hand.\n'
    js += f'export const PIVOTS = {json.dumps({k: [round(x, 6) for x in v] for k, v in pivots.items()})};\n'
    js += f'export const META = {json.dumps(meta)};\n'
    js += f'export const PARTS = {json.dumps(out, ensure_ascii=False)};\n'
    Path(sys.argv[2]).write_text(js, encoding='utf-8')
    print('wrote', sys.argv[2], round(len(js) / 1024), 'KB', 'tris total', sum(len(base64.b64decode(o['i'])) // (12 if o['u32'] else 6) for o in out))


if __name__ == '__main__':
    main()
