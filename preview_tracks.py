# -*- coding: utf-8 -*-
"""把中心线数据画成 SVG，便于目视核对是否为真实赛道形状。"""
import os, math, glob

HERE = os.path.dirname(os.path.abspath(__file__))
TRACK_DIR = os.path.join(HERE, 'tracks')
OUT = os.path.join(HERE, 'preview')
os.makedirs(OUT, exist_ok=True)

OFFICIAL = {'Monza': 5793, 'Spa': 7004, 'Melbourne': 5278, 'Silverstone': 5891,
            'Sakhir': 5412, 'Shanghai': 5451, 'Budapest': 4381, 'Catalunya': 4657,
            'Zandvoort': 4259, 'SaoPaulo': 4309, 'Austin': 5513, 'YasMarina': 5281,
            'Nuerburgring': 4308, 'Montreal': 4361, 'MexicoCity': 4304, 'Sepang': 5543}

for f in sorted(glob.glob(os.path.join(TRACK_DIR, '*_centerline.csv'))):
    key = os.path.basename(f).replace('_centerline.csv', '')
    rows = []
    for l in open(f):
        l = l.strip()
        if not l or l.startswith('#'):
            continue
        p = [float(x) for x in l.split(',')]
        rows.append(p)
    pts = [(r[0], r[1]) for r in rows]
    # 平滑（移动平均，去栅格噪声）
    for _ in range(3):
        n = len(pts)
        pts = [(sum(pts[(i + k) % n][0] for k in range(-2, 3)) / 5.0,
                sum(pts[(i + k) % n][1] for k in range(-2, 3)) / 5.0) for i in range(n)]
    L = sum(math.hypot(pts[(i + 1) % len(pts)][0] - pts[i][0], pts[(i + 1) % len(pts)][1] - pts[i][1])
            for i in range(len(pts)))
    scale = OFFICIAL.get(key, 5000) / L
    pts = [(x * scale, y * scale) for x, y in pts]
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    W, H = 760, 760
    pad = 40
    sx = (W - 2 * pad) / max(1e-6, maxx - minx)
    sy = (H - 2 * pad) / max(1e-6, maxy - miny)
    s = min(sx, sy)
    def T(p):
        return (pad + (p[0] - minx) * s, H - pad - (p[1] - miny) * s)
    d = ' '.join(f"{T(p)[0]:.1f},{T(p)[1]:.1f}" for p in pts)
    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">',
           f'<rect width="{W}" height="{H}" fill="#0d1017"/>',
           f'<polyline points="{d}" fill="none" stroke="#e10600" stroke-width="4" stroke-linejoin="round"/>',
           f'<text x="18" y="34" fill="#eef2f8" font-family="sans-serif" font-size="22">{key}</text>',
           f'<text x="18" y="58" fill="#8e9ab1" font-family="sans-serif" font-size="14">len={OFFICIAL.get(key,0)}m  scale={scale:.3f} m/unit</text>',
           '</svg>']
    out = os.path.join(OUT, key + '.svg')
    open(out, 'w', encoding='utf-8').write('\n'.join(svg))
    print('svg', out)
