"""ASCII height map of a thin part seen along +x: for each (y, z) cell the max x of any triangle.

usage: python -I plate_map.py parts.json <oid> [cell_mm] [--faces]
' ' = no material (hole), digits = outer surface height bands (0 = lowest .. 9 = highest).
"""
import json
import sys


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    parts = {p['oid']: p for p in json.load(open(sys.argv[1], encoding='utf-8'))}
    p = parts[sys.argv[2]]
    cell = float(sys.argv[3]) if len(sys.argv) > 3 else 1.0
    v = p['v']
    t = p['t']
    pts = [(v[i], v[i + 1], v[i + 2]) for i in range(0, len(v), 3)]
    ys = [q[1] for q in pts]
    zs = [q[2] for q in pts]
    xs = [q[0] for q in pts]
    y0, z0 = min(ys), min(zs)
    ny = int((max(ys) - y0) / cell) + 1
    nz = int((max(zs) - z0) / cell) + 1
    grid = [[None] * ny for _ in range(nz)]
    # rasterize each triangle's (y, z) footprint by sampling barycentric points
    for i in range(0, len(t), 3):
        a, b, c = pts[t[i]], pts[t[i + 1]], pts[t[i + 2]]
        n = max(2, int(max(abs(a[1] - b[1]), abs(a[1] - c[1]), abs(a[2] - b[2]), abs(a[2] - c[2])) / (cell * 0.5)) + 1)
        for u in range(n + 1):
            for w in range(n + 1 - u):
                s = u / n
                r = w / n
                y = a[1] + (b[1] - a[1]) * s + (c[1] - a[1]) * r
                z = a[2] + (b[2] - a[2]) * s + (c[2] - a[2]) * r
                x = a[0] + (b[0] - a[0]) * s + (c[0] - a[0]) * r
                iy = int((y - y0) / cell)
                iz = int((z - z0) / cell)
                if 0 <= iy < ny and 0 <= iz < nz:
                    g = grid[iz][iy]
                    grid[iz][iy] = x if g is None else max(g, x)
    lo, hi = min(xs), max(xs)
    print(f'oid {sys.argv[2]} y {y0:.1f}..{max(ys):.1f}  z {z0:.1f}..{max(zs):.1f}  x {lo:.2f}..{hi:.2f}  cell {cell}')
    print('rows: z from top; cols: y from left')
    for iz in range(nz - 1, -1, -1):
        row = ''.join(' ' if g is None else str(min(9, int((g - lo) / (hi - lo + 1e-9) * 10))) for g in grid[iz])
        print(f'{z0 + iz * cell:7.1f} {row}')


if __name__ == '__main__':
    main()
