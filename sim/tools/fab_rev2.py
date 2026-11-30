"""Export fabrication inputs for the rev2 expansion board from schematic_rev2.py.

usage: python -I fab_rev2.py <out_dir>

Writes
  bom-jlcpcb-smt.csv  SMD parts with LCSC numbers, columns as JLCPCB's assembly BOM expects
  bom-day-du.csv      every part, with mounting type and where the LCSC number came from
  noi-chan-rev2.csv   one row per pin: designator, pin, pin name, net (for drawing / checking in EasyEDA)
  netlist-rev2.tel    Allegro (Telesis) netlist, which EasyEDA Pro lists as an import format (untested)
"""
import collections
import csv
import importlib.util
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('schematic_rev2', os.path.join(HERE, 'schematic_rev2.py'))
sch = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sch)

# Source of each LCSC number:
#   web   looked up on lcsc.com / jlcpcb.com on 2026-11-30
#   rev1  taken from the rev1 EasyEDA project (ProDoc_P1)
#   basic common JLCPCB basic part, not looked up again; check before ordering
#   ''    no number: pick on JLCPCB, or hand-solder
# value prefix -> (comment / MPN, LCSC, mount, source, note)
PARTDB = [
    ('XH2.54 2P', 'ZX-XH2.54-2PWT', 'C7429671', 'SMD', 'rev1', ''),
    ('3 A', 'SMD1812P300TF/16V', 'C55996', 'SMD', 'web', 'kiểm I_hold ≥ 3 A trong datasheet'),
    ('AO3407A', 'AO3407A (UMW)', 'C347478', 'SMD', 'web', ''),
    ('10k 1%', '0603WAF1002T5E', 'C25804', 'SMD', 'basic', ''),
    ('10k', '0603WAF1002T5E', 'C25804', 'SMD', 'basic', ''),
    ('22µF 25V', 'CL31A226KAHNNNE', 'C12891', 'SMD', 'basic', ''),
    ('100k 1%', '0603WAF1003T5E', 'C25803', 'SMD', 'basic', ''),
    ('100k', '0603WAF1003T5E', 'C25803', 'SMD', 'basic', ''),
    ('22k 1%', '0603WAF2202T5E', 'C31850', 'SMD', 'basic', ''),
    ('100nF', 'CL10B104KB8NNNC', 'C14663', 'SMD', 'basic', ''),
    ('SK12F14G5', 'SK12F14G5', 'C2887263', 'THT', 'rev1', 'hàn tay; dùng chân giữa (COM) và một chân bên'),
    ('Header 1x2', 'Header đực 2.54 1x2', '', 'THT', '', 'hàn tay, tùy chọn'),
    ('TPS563200', 'TPS563200DDCR', 'C97253', 'SMD', 'web', ''),
    ('4.7µH', 'ZEMS0530-4R7M', 'C41413058', 'SMD', 'rev1', 'I_sat 5 A'),
    ('56k 1%', '0603WAF5602T5E', 'C23206', 'SMD', 'basic', ''),
    ('22µF 10V', 'CL21A226MAQNNNE', 'C45783', 'SMD', 'basic', ''),
    ('SS34', 'SS34 (MDD)', 'C8678', 'SMD', 'web', ''),
    ('100µF 10V', 'Tụ hóa SMD 100µF 10V 6.3x5.4', '', 'SMD', '', 'chọn trên JLCPCB theo footprint'),
    ('Header cái 1x22', 'ZX-PM2.54-1-22PY', 'C7499337', 'THT', 'rev1', 'hàn tay'),
    ('DRV8833', 'DRV8833PWPR', 'C50506', 'SMD', 'web', 'pad tản nhiệt là chân 17 trong nhiều thư viện'),
    ('10µF', 'CL21A106KAYNNNE', 'C15850', 'SMD', 'basic', ''),
    ('10nF', 'CL10B103KB8NNNC', 'C57112', 'SMD', 'basic', ''),
    ('2.2µF', 'CL10A225KO8NNNC', 'C23630', 'SMD', 'basic', ''),
    ('0.2Ω', 'PT1206FR-7W0R2L', 'C309533', 'SMD', 'web', '0,5 W'),
    ('Motor', '1.5-2P WT', 'C2681533', 'SMD', 'rev1', 'mặt dưới'),
    ('47k', '0603WAF4702T5E', 'C25819', 'SMD', 'basic', ''),
    ('1k', '0603WAF1001T5E', 'C21190', 'SMD', 'basic', ''),
    ('33Ω', '0603WAF330JT5E', 'C23140', 'SMD', 'basic', ''),
    ('Header cái 1x7', 'Header cái 2.54 1x7', '', 'THT', '', 'hàn tay'),
    ('JST-PH 6P', 'S6B-PH-SM4-TB(LF)(SN)', 'C265405', 'SMD', 'web', ''),
    ('Header cái 1x8', 'Header cái 2.54 1x8', 'C27438', 'THT', 'rev1', 'hàn tay'),
    ('Servo', 'Header đực 2.54 1x3', '', 'THT', '', 'hàn tay'),
    ('UART', 'Header đực 2.54 1x4', '', 'THT', '', 'hàn tay'),
    ('470µF', 'RVT1A471M0810', 'C82010', 'SMD', 'web', 'D8 x 10,2 mm'),
]

SOURCE_TEXT = {'web': 'đã tra lcsc/jlcpcb 30/11/2026', 'rev1': 'lấy từ project rev1',
               'basic': 'linh kiện basic JLCPCB, chưa tra lại', '': ''}


def lookup(value):
    for prefix, *rest in PARTDB:
        if value.startswith(prefix):
            return rest
    raise SystemExit(f'no PARTDB entry for {value!r}')


def pins(p):
    """[(pin number, pin name, net)] in the numbering the LCSC footprints use."""
    if p['kind'] in ('ic', 'conn'):
        return [(num, name, net) for num, name, net in p['left'] + p['right']]
    k = p['kind']
    if k == 'D':  # LCSC diode symbols: pin 1 = cathode
        return [('2', 'A', p['a']), ('1', 'K', p['b'])]
    if k == 'CP':
        return [('1', '+', p['a']), ('2', '−', p['b'])]
    if k == 'SW':  # SPDT slide switch: 2 = common, 1 = one throw, 3 unused
        return [('2', 'COM', p['a']), ('1', 'T1', p['b']), ('3', 'T2', 'NC')]
    return [('1', '1', p['a']), ('2', '2', p['b'])]


def main(out):
    sch.check()
    os.makedirs(out, exist_ok=True)
    parts = [p for sh in sch.SHEETS for p in sh['parts']]

    groups = collections.OrderedDict()
    for p in parts:
        mpn, lcsc, mount, src, note = lookup(p['value'])
        key = (mpn, lcsc, p['fp'])
        g = groups.setdefault(key, dict(value=p['value'], mount=mount, src=src, note=note, refs=[]))
        g['refs'].append(p['ref'])

    def wcsv(name, header, rows):
        with open(os.path.join(out, name), 'w', encoding='utf-8-sig', newline='') as f:
            w = csv.writer(f)
            w.writerow(header)
            w.writerows(rows)

    smt = [(mpn, ','.join(g['refs']), fp, lcsc) for (mpn, lcsc, fp), g in groups.items()
           if g['mount'] == 'SMD']
    wcsv('bom-jlcpcb-smt.csv', ['Comment', 'Designator', 'Footprint', 'LCSC Part #'], smt)
    wcsv('bom-day-du.csv', ['Giá trị', 'MPN / mô tả', 'Ký hiệu', 'SL', 'Footprint', 'Lắp', 'LCSC', 'Nguồn mã', 'Ghi chú'],
         [(g['value'], mpn, ','.join(g['refs']), len(g['refs']), fp, g['mount'], lcsc, SOURCE_TEXT[g['src']], g['note'])
          for (mpn, lcsc, fp), g in groups.items()])

    rows = []
    nets = collections.defaultdict(list)
    for p in parts:
        for num, name, net in pins(p):
            rows.append((p['ref'], num, name, net, p['value']))
            if net != 'NC':
                nets[net].append(f'{p["ref"]}.{num}')
    wcsv('noi-chan-rev2.csv', ['Ký hiệu', 'Chân', 'Tên chân', 'Net', 'Linh kiện'], rows)

    def q(s):
        return "'" + s.replace("'", '') + "'"

    with open(os.path.join(out, 'netlist-rev2.tel'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('$PACKAGES\n')
        for (mpn, lcsc, fp), g in groups.items():
            f.write(f"{q(lcsc or fp)} ! {q(mpn)} ; {' '.join(g['refs'])}\n")
        f.write('$NETS\n')
        for net, members in sorted(nets.items()):
            f.write(f"{q(net)} ; {' '.join(members)}\n")
        f.write('$END\n')

    single = [n for n, m in nets.items() if len(m) < 2]
    assert not single, single
    n_smd = sum(len(g['refs']) for g in groups.values() if g['mount'] == 'SMD')
    n_tht = sum(len(g['refs']) for g in groups.values() if g['mount'] == 'THT')
    missing = [g['value'] for (mpn, lcsc, fp), g in groups.items() if not lcsc]
    print(f'ok: {len(parts)} parts ({n_smd} SMD, {n_tht} THT), {len(groups)} BOM lines, {len(nets)} nets')
    print('no LCSC number:', ', '.join(missing))


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main(sys.argv[1])
