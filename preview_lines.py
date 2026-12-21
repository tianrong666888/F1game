# -*- coding: utf-8 -*-
"""把生成的赛道几何（中心线 / 赛车线 / 速度剖面）画成 PNG，便于目视核对赛车线质量。"""
import os, sys, json, math

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

TRACKS = ['shanghai', 'monza', 'spa', 'silverstone', 'melbourne', 'nuerburgring']


def load_geom():
    src = open(os.path.join(HERE, 'src', '10_tracks.js'), encoding='utf-8').read()
    j = src[src.index('=') + 1: src.rindex(';')]
    return json.loads(j)['tracks']


def svg_for(g, W=420, H=420):
    c, l, v = g['c'], g['l'], g['v']
    xs = [p[0] for p in c]; ys = [p[1] for p in c]
    minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
    pad = 26
    s = min((W - 2 * pad) / max(1e-6, maxx - minx), (H - 2 * pad) / max(1e-6, maxy - miny))
    ox = (W - (maxx - minx) * s) / 2 - minx * s
    oy = (H - (maxy - miny) * s) / 2 - miny * s
    X = lambda p: (p[0] * s + ox)
    Y = lambda p: (H - (p[1] * s + oy))
    P = lambda pts: ' '.join('%.1f,%.1f' % (X(p), Y(p)) for p in pts)
    out = ['<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d">'
           % (W, H, W, H), '<rect width="%d" height="%d" fill="#0e1116"/>' % (W, H)]
    # 赛道走廊（用中心线描边模拟宽度）
    out.append('<polyline points="%s" fill="none" stroke="#2b3038" stroke-width="%.1f" '
               'stroke-linejoin="round"/>' % (P(c), max(2.0, g['width'] * s)))
    # 中心线
    out.append('<polyline points="%s" fill="none" stroke="#4a525e" stroke-width="0.8" '
               'stroke-dasharray="4 4"/>' % P(c))
    # 赛车线：按速度着色
    n = len(l)
    for i in range(n):
        j = (i + 1) % n
        sp = min(1.0, v[i] / 92.0)
        col = 'rgb(%d,%d,%d)' % (int(255 - 160 * sp), int(80 + 150 * sp), int(60 + 40 * sp))
        out.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="%s" stroke-width="2.1"/>'
                   % (X(l[i]), Y(l[i]), X(l[j]), Y(l[j]), col))
    out.append('<text x="8" y="16" fill="#8fa0b5" font-size="13" font-family="monospace">%s %s</text>'
               % (g['id'], g['name']))
    out.append('</svg>')
    return '\n'.join(out)


def main():
    from svglib.svglib import svg2rlg
    from reportlab.graphics import renderPDF
    import pymupdf
    from PIL import Image
    import io

    geom = {g['id']: g for g in load_geom()}
    tiles = []
    for tid in TRACKS:
        if tid not in geom:
            continue
        g = geom[tid]
        svg = svg_for(g)
        svg_path = os.path.join(HERE, 'preview', 'line_%s.svg' % tid)
        os.makedirs(os.path.dirname(svg_path), exist_ok=True)
        open(svg_path, 'w', encoding='utf-8').write(svg)
        drawing = svg2rlg(svg_path)
        pdf_path = os.path.join(HERE, 'preview', 'line_%s.pdf' % tid)
        renderPDF.drawToFile(drawing, pdf_path, 'RL')
        doc = pymupdf.open(pdf_path)
        pix = doc[0].get_pixmap(dpi=150)
        img = Image.open(io.BytesIO(pix.tobytes('png')))
        tiles.append((g['name'], img))
        doc.close()

    cols = 3
    rows = (len(tiles) + cols - 1) // cols
    tw, th = tiles[0][1].size
    sheet = Image.new('RGB', (tw * cols, th * rows), (10, 12, 16))
    from PIL import ImageDraw
    dr = ImageDraw.Draw(sheet)
    for i, (name, im) in enumerate(tiles):
        x = (i % cols) * tw
        y = (i // cols) * th
        sheet.paste(im, (x, y))
        dr.text((x + 10, y + 8), name, fill=(200, 220, 240))
    out = os.path.join(HERE, 'preview', 'lines.png')
    sheet.save(out)
    print('written', out, sheet.size)


if __name__ == '__main__':
    main()
