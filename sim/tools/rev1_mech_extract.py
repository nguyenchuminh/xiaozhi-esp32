"""Extract the rev1 expansion board mechanics from its EasyEDA Pro PCB project.

usage: python -I rev1_mech_extract.py <ProDoc_PCB1_*.epro2> <out.json>

Output is in KiCad orientation: millimetres, origin at the board centre, +x right, +y DOWN
(EasyEDA Pro stores y up and mils, so y is negated and values are scaled by 0.0254).
Pad positions are absolute pad centres; bottom-side parts are mirrored as EasyEDA places them.
"""
import collections
import json
import math
import sys
import zipfile

MIL = 0.0254
KEEP = {  # rev1 designator -> rev2 designator
    'U3': 'J1', 'U4': 'J3', '屏幕': 'J8', 'max98357A': 'J4', '电机1': 'M1', '电机2': 'M2',
    '电机3': 'M3', '电机4': 'M4', '电池': 'J2', '开关': 'SW1_rev1', 'IO': 'IO_rev1', '5V': '5V_rev1',
    'gnd': 'GND_rev1', 'inmp441': 'MIC_rev1',
}


def records(path):
    z = zipfile.ZipFile(path)
    name = [n for n in z.namelist() if n.endswith('.epru')][0]
    doc = None
    docs = collections.defaultdict(list)
    for line in z.read(name).decode('utf-8', 'ignore').splitlines():
        if '||' not in line:
            continue
        h, p = line.split('||', 1)
        try:
            h = json.loads(h)
            p = json.loads(p.rstrip('|')) if p.rstrip('|') else {}
        except ValueError:
            continue
        if h.get('type') == 'DOCHEAD':
            doc = (p.get('docType'), p.get('uuid'))
        docs[doc].append((h, p))
    return docs


def main(src, out):
    docs = records(src)
    pcb = next(v for k, v in docs.items() if k[0] == 'PCB')
    fps = {k[1]: v for k, v in docs.items() if k[0] == 'FOOTPRINT'}
    comps = {h['id']: p for h, p in pcb if h.get('type') == 'COMPONENT'}
    attrs = collections.defaultdict(dict)
    for h, p in pcb:
        if h.get('type') == 'ATTR' and p.get('parentId') in comps:
            attrs[p['parentId']][p.get('key')] = p.get('value')
    nets = collections.defaultdict(dict)
    for h, p in pcb:
        if h.get('type') == 'PAD_NET':
            _, cid, num, _ = json.loads(h['id'])
            nets[cid][num] = p['padNet']

    holes = []
    for h, p in pcb:
        if h.get('type') == 'PAD' and p.get('hole'):
            holes.append(dict(x=round(p['centerX'] * MIL, 3), y=round(-p['centerY'] * MIL, 3),
                              drill=round(p['hole']['width'] * MIL, 2), pad=round(p['defaultPad']['width'] * MIL, 2)))

    parts = {}
    for cid, c in comps.items():
        d = attrs[cid].get('Designator')
        if d not in KEEP:
            continue
        ang = math.radians(c['angle'])
        bot = c['layerId'] == 2
        pads = []
        for h, p in fps.get(attrs[cid].get('Footprint'), []):
            if h.get('type') != 'PAD':
                continue
            x, y = p['centerX'], p['centerY']
            if bot:
                x = -x
            X = c['x'] + x * math.cos(ang) - y * math.sin(ang)
            Y = c['y'] + x * math.sin(ang) + y * math.cos(ang)
            dp = p['defaultPad']
            pads.append(dict(num=p['num'], x=round(X * MIL, 3), y=round(-Y * MIL, 3),
                             w=round(dp.get('width', 0) * MIL, 3), h=round(dp.get('height', 0) * MIL, 3),
                             drill=round(p['hole']['width'] * MIL, 3) if p.get('hole') else None,
                             rev1_net=nets[cid].get(p['num'], '')))
        pads.sort(key=lambda q: (len(q['num']), q['num']))
        parts[KEEP[d]] = dict(rev1_designator=d, side='bottom' if bot else 'top', origin_x=round(c['x'] * MIL, 3),
                              origin_y=round(-c['y'] * MIL, 3), easyeda_angle=c['angle'], pads=pads)

    data = dict(
        source='rev1 EasyEDA Pro project ProDoc_PCB1 (2026-11-30)',
        units='mm, origin board centre, +y down (KiCad)',
        board=dict(width=56.1, height=72.1, corner_radius=4.05,
                   note='outline from rev1 Board Outline layer: x ±1104.33 mil, y ±1419.29 mil, rounded corners'),
        mounting_holes=holes,
        parts=parts,
    )
    with open(out, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print(len(holes), 'holes,', len(parts), 'parts')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main(sys.argv[1], sys.argv[2])
