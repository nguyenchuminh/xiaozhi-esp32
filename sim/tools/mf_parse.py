"""Parse a Bambu Studio 3MF: objects, meshes, names, filaments, source offsets.

usage: python -I mf_parse.py <extracted_dir> [--dump out.json]
Prints one row per build item: object id, name, filament, triangle count, bbox in the
"source" frame (mesh + part matrix + source_offset) so parts exported from one CAD
assembly line up.
"""
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

NS = {'m': 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02',
      'p': 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06'}
P_PATH = '{http://schemas.microsoft.com/3dmanufacturing/production/2015/06}path'


def mat12(s):
    v = [float(x) for x in s.split()]
    # 3MF: m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32 (row vectors)
    return v


def apply12(m, p):
    x, y, z = p
    return (x * m[0] + y * m[3] + z * m[6] + m[9],
            x * m[1] + y * m[4] + z * m[7] + m[10],
            x * m[2] + y * m[5] + z * m[8] + m[11])


def mat16(s):
    v = [float(x) for x in s.split()]
    # Bambu config: row-major 4x4 acting on column vectors
    return v


def apply16(m, p):
    x, y, z = p
    return (m[0] * x + m[1] * y + m[2] * z + m[3],
            m[4] * x + m[5] * y + m[6] * z + m[7],
            m[8] * x + m[9] * y + m[10] * z + m[11])


def load_mesh(path, oid):
    root = ET.parse(path).getroot()
    for o in root.iter('{%s}object' % NS['m']):
        if o.get('id') == str(oid):
            mesh = o.find('m:mesh', NS)
            vs = [(float(v.get('x')), float(v.get('y')), float(v.get('z'))) for v in mesh.find('m:vertices', NS)]
            tris = list(mesh.find('m:triangles', NS))
            ts = [(int(t.get('v1')), int(t.get('v2')), int(t.get('v3'))) for t in tris]
            pc = [paint_state(t.get('paint_color')) for t in tris]
            return vs, ts, pc
    raise KeyError(oid)


def paint_state(code):
    """Bambu/Prusa per-triangle colour (TriangleSelector serialisation) for an unsplit triangle:
    '4' -> filament 1, '8' -> 2, '<n>C' -> 3 + n. 0 = the object's own filament. Split triangles
    (longer codes) fall back to 0."""
    if not code:
        return 0
    if code == '4':
        return 1
    if code == '8':
        return 2
    if len(code) == 2 and code[1] == 'C':
        return 3 + int(code[0], 16)
    return 0


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    base = Path(sys.argv[1])
    dump = sys.argv[sys.argv.index('--dump') + 1] if '--dump' in sys.argv else None
    root = ET.parse(base / '3D/3dmodel.model').getroot()
    objects = {}
    for o in root.find('m:resources', NS):
        comps = [(c.get(P_PATH), c.get('objectid'), mat12(c.get('transform', '1 0 0 0 1 0 0 0 1 0 0 0')))
                 for c in o.iter('{%s}component' % NS['m'])]
        objects[o.get('id')] = comps
    items = [(i.get('objectid'), mat12(i.get('transform'))) for i in root.find('m:build', NS)]

    cfg = ET.parse(base / 'Metadata/model_settings.config').getroot()
    meta = {}
    for o in cfg.findall('object'):
        name = o.find("metadata[@key='name']").get('value')
        ext = o.find("metadata[@key='extruder']")
        parts = []
        for p in o.findall('part'):
            g = lambda k: p.find(f"metadata[@key='{k}']")
            parts.append({
                'name': g('name').get('value'),
                'matrix': mat16(g('matrix').get('value')),
                'offset': [float(g(f'source_offset_{a}').get('value')) if g(f'source_offset_{a}') is not None else 0 for a in 'xyz'],
                'extruder': p.find("metadata[@key='extruder']").get('value') if p.find("metadata[@key='extruder']") is not None else None,
            })
        meta[o.get('id')] = {'name': name, 'extruder': ext.get('value') if ext is not None else '1', 'parts': parts}
    plates = {}
    for pl in cfg.findall('plate'):
        pid = pl.find("metadata[@key='plater_id']").get('value')
        for inst in pl.findall('model_instance'):
            plates[inst.find("metadata[@key='object_id']").get('value')] = pid

    proj = json.loads((base / 'Metadata/project_settings.config').read_text(encoding='utf-8'))
    colours = proj.get('filament_colour', [])
    print('filaments:', colours, proj.get('filament_type'))

    out = []
    for oid, _tf in items:
        md = meta.get(oid, {'name': '?', 'extruder': '1', 'parts': []})
        allv = []
        tri = []
        paint = []
        for k, (path, sub, ctf) in enumerate(objects[oid]):
            vs, ts, pc = load_mesh(base / path.lstrip('/'), sub)
            paint += pc
            part = md['parts'][k] if k < len(md['parts']) else {'matrix': None, 'offset': [0, 0, 0]}
            off = part['offset']
            # the component transform already holds the part matrix; source = that + offset
            pts = [apply12(ctf, v) for v in vs]
            pts = [(x + off[0], y + off[1], z + off[2]) for x, y, z in pts]
            n0 = len(allv)
            allv += pts
            tri += [(a + n0, b + n0, c + n0) for a, b, c in ts]
        xs, ys, zs = zip(*allv)
        bb = [min(xs), min(ys), min(zs), max(xs), max(ys), max(zs)]
        ext = int(md['extruder'])
        col = colours[ext - 1] if 0 < ext <= len(colours) else '?'
        row = {'oid': oid, 'name': md['name'], 'plate': plates.get(oid), 'ext': ext, 'colour': col, 'tris': len(tri),
               'size': [round(bb[3] - bb[0], 1), round(bb[4] - bb[1], 1), round(bb[5] - bb[2], 1)],
               'centre': [round((bb[0] + bb[3]) / 2, 1), round((bb[1] + bb[4]) / 2, 1), round((bb[2] + bb[5]) / 2, 1)]}
        out.append(row)
        print(f"{oid:>3} pl{row['plate']!s:>2} e{ext} {col} {row['tris']:>6}t size {row['size']} centre {row['centre']}  {md['name']}")
        if any(paint):
            row['painted'] = {colours[s - 1]: paint.count(s) for s in set(paint) if s}
            print('      painted:', row['painted'])
        if dump:
            row['v'] = [round(c, 3) for p in allv for c in p]
            row['t'] = [i for t in tri for i in t]
            # per-triangle filament colour (the object's own where unpainted)
            row['tc'] = [colours[s - 1] if s else col for s in paint]
    if dump:
        Path(dump).write_text(json.dumps(out), encoding='utf-8')


if __name__ == '__main__':
    main()
