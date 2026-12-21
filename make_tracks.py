# -*- coding: utf-8 -*-
"""
F1 赛道数据管线 v2
  输入: f1tenth 真实赛道中心线 CSV (栅格化提取, 含噪声)
  处理: 去噪平滑 -> 等比缩放到官方公布长度 -> 最短路径赛车线 -> 速度剖面 -> 弯心/直道区
  输出: src/10_tracks.js  (真实米制)
"""
import os, math, json, glob

HERE = os.path.dirname(os.path.abspath(__file__))
TRACK_DIR = os.path.join(HERE, 'tracks')
OUT_JS = os.path.join(HERE, 'src', '10_tracks.js')

OFFICIAL = {
    'Austin': (5513, 56, '奥斯汀', '🇺🇸', 'Circuit of the Americas', '美国', '奥斯汀'),
    'BrandsHatch': (4207, 71, '布兰兹哈奇', '🇬🇧', 'Brands Hatch', '英国', '肯特'),
    'Budapest': (4381, 70, '匈牙利赛道', '🇭🇺', 'Hungaroring', '匈牙利', '布达佩斯'),
    'Catalunya': (4657, 66, '加泰罗尼亚', '🇪🇸', 'Circuit de Barcelona-Catalunya', '西班牙', '巴塞罗那'),
    'Hockenheim': (4574, 66, '霍肯海姆', '🇩🇪', 'Hockenheimring', '德国', '霍肯海姆'),
    'IMS': (4016, 80, '印第安纳波利斯', '🇺🇸', 'Indianapolis Motor Speedway', '美国', '印第安纳波利斯'),
    'Melbourne': (5278, 58, '墨尔本·阿尔伯特公园', '🇦🇺', 'Albert Park Grand Prix Circuit', '澳大利亚', '墨尔本'),
    'MexicoCity': (4304, 71, '墨西哥城', '🇲🇽', 'Autodromo Hermanos Rodriguez', '墨西哥', '墨西哥城'),
    'Montreal': (4361, 70, '蒙特利尔', '🇨🇦', 'Circuit Gilles-Villeneuve', '加拿大', '蒙特利尔'),
    'Monza': (5793, 53, '蒙扎', '🇮🇹', 'Autodromo Nazionale Monza', '意大利', '蒙扎'),
    'MoscowRaceway': (4163, 72, '莫斯科赛道', '🇷🇺', 'Moscow Raceway', '俄罗斯', '莫斯科'),
    'Nuerburgring': (4308, 73, '纽博格林', '🇩🇪', 'Nürburgring', '德国', '纽博格林'),
    'Oschersleben': (3794, 78, '奥斯切尔斯莱本', '🇩🇪', 'Oschersleben', '德国', '奥斯切尔斯莱本'),
    'Sakhir': (5412, 57, '巴林国际赛道', '🇧🇭', 'Bahrain International Circuit', '巴林', '萨基尔'),
    'SaoPaulo': (4309, 71, '圣保罗·因特拉多斯', '🇧🇷', 'Autodromo Jose Carlos Pace', '巴西', '圣保罗'),
    'Sepang': (5543, 55, '雪邦', '🇲🇾', 'Sepang International Circuit', '马来西亚', '雪邦'),
    'Shanghai': (5451, 56, '上海国际赛车场', '🇨🇳', 'Shanghai International Circuit', '中国', '上海'),
    'Silverstone': (5891, 52, '银石赛道', '🇬🇧', 'Silverstone Circuit', '英国', '银石'),
    'Sochi': (5418, 55, '索契', '🇷🇺', 'Sochi Autodrom', '俄罗斯', '索契'),
    'Spa': (7004, 44, '斯帕-弗朗科尔尚', '🇧🇪', 'Circuit de Spa-Francorchamps', '比利时', '斯帕'),
    'Spielberg': (4318, 71, '施皮尔贝格', '🇦🇹', 'Red Bull Ring', '奥地利', '施皮尔贝格'),
    'YasMarina': (5281, 58, '亚斯码头', '🇦🇪', 'Yas Marina Circuit', '阿联酋', '阿布扎比'),
    'Zandvoort': (4259, 72, '赞德沃特', '🇳🇱', 'Circuit Zandvoort', '荷兰', '赞德沃特'),
}

WIDTH = {
    'austin': 14.0, 'brandshatch': 11.0, 'budapest': 12.0, 'catalunya': 12.5, 'hockenheim': 12.5,
    'ims': 14.0, 'melbourne': 12.0, 'mexicocity': 14.0, 'montreal': 13.5, 'monza': 12.5,
    'moscow': 13.0, 'nuerburgring': 13.0, 'oschersleben': 12.0, 'sakhir': 14.0, 'saopaulo': 13.0,
    'sepang': 14.0, 'shanghai': 13.5, 'silverstone': 14.0, 'sochi': 13.0, 'spa': 13.0,
    'spielberg': 13.5, 'yasmarina': 15.0, 'zandvoort': 12.0,
}

# 真实 F1 单圈参考（用于校验速度模型）秒
REF_LAP = {'Monza': 81.0, 'Spa': 106.0, 'Melbourne': 80.0, 'Silverstone': 78.0, 'Sakhir': 91.0,
           'Shanghai': 88.0, 'Budapest': 78.0, 'Catalunya': 78.0, 'Zandvoort': 72.0, 'SaoPaulo': 71.0,
           'Austin': 96.0, 'YasMarina': 85.0, 'Nuerburgring': 78.0, 'Montreal': 74.0,
           'MexicoCity': 72.0, 'Sepang': 92.0, 'Hockenheim': 68.0, 'Spielberg': 70.0,
           'Sochi': 92.0, 'BrandsHatch': 68.0, 'Oschersleben': 68.0, 'MoscowRaceway': 70.0,
           'IMS': 65.0}

# 像素版精简赛道：10 条代表性格（街道/高速/湿地各覆盖），其余不生成以缩小单文件体积
KEEP = ['Shanghai', 'Monza', 'Spa', 'Silverstone', 'Catalunya',
        'Sakhir', 'YasMarina', 'Austin', 'Montreal', 'SaoPaulo']


def load_centerline(path):
    pts = []
    for l in open(path):
        l = l.strip()
        if not l or l.startswith('#'):
            continue
        p = l.split(',')
        try:
            pts.append([float(p[0]), float(p[1])])
        except (ValueError, IndexError):
            continue
    return pts


def smooth(pts, passes=4, k=2):
    n = len(pts)
    for _ in range(passes):
        new = []
        for i in range(n):
            sx = sy = 0.0
            for j in range(-k, k + 1):
                x, y = pts[(i + j) % n]
                sx += x; sy += y
            new.append((sx / (2 * k + 1), sy / (2 * k + 1)))
        pts = new
    return pts


def resample_closed(pts, step):
    closed = pts + [pts[0]]
    cum = [0.0]
    for i in range(len(pts)):
        cum.append(cum[-1] + math.hypot(closed[i + 1][0] - closed[i][0], closed[i + 1][1] - closed[i][1]))
    total = cum[-1]
    n = max(16, int(round(total / step)))
    out, j = [], 0
    for k in range(n):
        s = total * k / n
        while j < len(cum) - 2 and cum[j + 1] < s:
            j += 1
        seg = cum[j + 1] - cum[j]
        t = 0.0 if seg <= 1e-9 else (s - cum[j]) / seg
        out.append((closed[j][0] + t * (closed[j + 1][0] - closed[j][0]),
                    closed[j][1] + t * (closed[j + 1][1] - closed[j][1])))
    return out, total


def normals(pts):
    n = len(pts)
    nrm = []
    for i in range(n):
        a = pts[(i - 1) % n]
        b = pts[(i + 1) % n]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy) or 1.0
        nrm.append((-dy / L, dx / L))   # 左法向
    return nrm


def curvature(pts):
    n = len(pts)
    k = []
    for i in range(n):
        a, b, c = pts[(i - 1) % n], pts[i], pts[(i + 1) % n]
        # 圆半径
        A = math.dist(b, c); B = math.dist(a, c); C = math.dist(a, b)
        s = (A + B + C) / 2
        area = max(1e-9, math.sqrt(max(0.0, s * (s - A) * (s - B) * (s - C))))
        R = (A * B * C) / (4 * area)
        # 方向
        cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
        k.append((1.0 / R) * (1 if cross > 0 else -1))
    return k


def gauss_smooth(arr, sigma_pts):
    """环形高斯平滑（点数为单位的 sigma）"""
    n = len(arr)
    rad = max(1, int(sigma_pts * 3))
    out = []
    for i in range(n):
        s = 0.0
        wsum = 0.0
        for j in range(-rad, rad + 1):
            w = math.exp(-(j * j) / (2.0 * sigma_pts * sigma_pts))
            s += arr[(i + j) % n] * w
            wsum += w
        out.append(s / wsum)
    return out


def racing_line(center, halfwidth, iters=4, sigma_pts=9.0):
    """赛车线：曲率重分布法
    1) 中心线曲率 κc
    2) 高斯平滑得到目标曲率 κl（削平弯心、把曲率摊到前后直路段），并归一化总转角 2π
    3) 由 Δθ(s)=∫(κl−κc)ds、u(s)=∫sinΔθ ds 求横向偏移，裁剪到赛道宽度内
    4) 用实际生成曲线的曲率迭代修正
    """
    n = len(center)
    nrm = normals(center)
    ds = [math.dist(center[i], center[(i + 1) % n]) for i in range(n)]
    kc = smooth_scalar(curvature(center), 3)
    u = [0.0] * n
    kline = list(kc)
    for it in range(iters):
        # 由目标曲率与中心线曲率之差积分出横向偏移
        dth = 0.0
        th = [0.0] * n
        for i in range(n):
            dth += (kline[i] - kc[i]) * ds[i]
            th[i] = dth
        uu = [0.0] * n
        acc = 0.0
        for i in range(n):
            acc += math.sin(th[i]) * ds[i]
            uu[i] = acc
        # 消除积分漂移并裁剪到走廊
        mean = sum(uu) / n
        uu = [x - mean for x in uu]
        mx = max(abs(x) for x in uu) or 1.0
        scale = 1.0 if mx <= halfwidth else halfwidth / mx
        u = [max(-halfwidth, min(halfwidth, x * scale)) for x in uu]
        # 生成曲线
        line = [(center[i][0] + u[i] * nrm[i][0], center[i][1] + u[i] * nrm[i][1]) for i in range(n)]
        # 用实际曲率更新目标曲率（逐步逼近）
        kact = smooth_scalar(curvature(line), 2)
        # 目标曲率 = 实际曲率再平滑（保持总转角）
        kline = gauss_smooth(kact, sigma_pts)
        tot = sum(kline[i] * ds[i] for i in range(n))
        if abs(tot) > 1e-9:
            kline = [x * (2 * math.pi) / tot for x in kline]
    return line


def smooth_scalar(arr, win=3):
    """环形滑动平均，用于抑制曲率噪声"""
    n = len(arr)
    out = []
    for i in range(n):
        s = 0.0
        c = 0
        for j in range(-win, win + 1):
            v = arr[(i + j) % n]
            s += v
            c += 1
        out.append(s / c)
    return out


def speed_profile(line, mu=1.74, g=9.81, m=798.0, kdown=1.86, power=700e3,
                  cdA=1.02, vmax=92.0):
    """极限速度剖面：横向极限含气动下压力，纵向按引擎功率与制动能力双向传播。"""
    n = len(line)
    k = curvature(line)
    k = smooth_scalar(k, 3)          # 抑制折线带来的曲率噪声
    ds = [0.0] * n
    for i in range(n):
        ds[i] = math.dist(line[i], line[(i + 1) % n])
    # 极限弯速：v²/R = μ(g + kDown·v²/m)  →  v² = μg / (1/R − μkDown/m)
    v = []
    for i in range(n):
        kk = abs(k[i])
        if kk <= 1e-7:              # 直线段
            v.append(vmax)
            continue
        denom = kk - mu * kdown / m
        if denom <= 1e-7:           # 下压力足以抵消全部侧向需求
            v.append(vmax)
        else:
            v.append(min(vmax, math.sqrt(mu * g / denom)))
    # 反向传播（制动能力随下压力提升，并与横向需求共享摩擦预算）
    for _ in range(3):
        for i in range(n - 1, -1, -1):
            j = (i + 1) % n
            vb = v[j]
            vv = v[i]
            amax = mu * (g + kdown * vv * vv / m)
            alat = vv * vv * abs(k[i])               # 该点横向加速度需求
            ab = min(40.0, 0.92 * math.sqrt(max(1.0, amax * amax - alat * alat)))
            v[i] = min(v[i], math.sqrt(max(0.0, vb * vb + 2 * ab * ds[i])))
    # 正向传播（牵引极限 + 空气阻力）
    for _ in range(3):
        for i in range(n):
            j = (i - 1) % n
            va = v[j]
            vv = v[i]
            F = power / max(va, 8.0)
            Fmax = mu * (m * g + kdown * va * va) * 0.62
            drag = 0.5 * 1.225 * cdA * va * va
            roll = 0.014 * (m * g + kdown * va * va)
            a = (min(F, Fmax) - drag - roll) / m
            a = max(0.30, min(a, 13.5))
            v[i] = min(v[i], math.sqrt(max(0.0, va * va + 2 * a * ds[i])))
    lap = sum(2 * ds[i] / max(1.0, v[i] + v[(i + 1) % n]) for i in range(n))
    return k, v, lap, ds


def closed_len(pts):
    n = len(pts)
    return sum(math.hypot(pts[(i + 1) % n][0] - pts[i][0], pts[(i + 1) % n][1] - pts[i][1])
               for i in range(n))


def build(key):
    path = os.path.join(TRACK_DIR, key + '_centerline.csv')
    off_len, off_laps, cn, flag, en, country, city = OFFICIAL[key]
    pts = load_centerline(path)
    # 原始 CSV 的单位不是米：先按闭合长度比例缩放到官方赛道长度
    scale = off_len / closed_len(pts)
    pts = [(x * scale, y * scale) for x, y in pts]
    # 米制平滑（点距约 5 m，k=1 窗口约 15 m）
    pts = smooth(pts, passes=4, k=1)
    # 平滑后长度略变，再归一到官方长度
    scale2 = off_len / closed_len(pts)
    pts = [(x * scale2, y * scale2) for x, y in pts]
    pts, total = resample_closed(pts, 4.0)          # 4 m 采样（米制）
    half = WIDTH[KEYMAP[key]] / 2 - 1.4              # 留出车宽余量
    line = racing_line(pts, half)
    k, v, lap, ds = speed_profile(line)
    # 中心线长度已等于官方长度；赛车线略短（真实的最短路径效应），保持同一坐标系
    return dict(key=key, pts=pts, line=line, kappa=k, speed=v, ds=ds, lapTime=lap,
                length=off_len, laps=off_laps, cn=cn, flag=flag, en=en, country=country, city=city)


KEYMAP = {
    'Austin': 'austin', 'BrandsHatch': 'brandshatch', 'Budapest': 'budapest', 'Catalunya': 'catalunya',
    'Hockenheim': 'hockenheim', 'IMS': 'ims', 'Melbourne': 'melbourne', 'MexicoCity': 'mexicocity',
    'Montreal': 'montreal', 'Monza': 'monza', 'MoscowRaceway': 'moscow', 'Nuerburgring': 'nuerburgring',
    'Oschersleben': 'oschersleben', 'Sakhir': 'sakhir', 'SaoPaulo': 'saopaulo', 'Sepang': 'sepang',
    'Shanghai': 'shanghai', 'Silverstone': 'silverstone', 'Sochi': 'sochi', 'Spa': 'spa',
    'Spielberg': 'spielberg', 'YasMarina': 'yasmarina', 'Zandvoort': 'zandvoort',
}


def main():
    tracks = []
    for key in sorted(OFFICIAL):
        if key not in KEEP:
            continue
        if not os.path.exists(os.path.join(TRACK_DIR, key + '_centerline.csv')):
            continue
        d = build(key)
        rid = KEYMAP[key]
        n = len(d['pts'])
        # 起点：最直的一小段作为起跑线
        best_i, best = 0, 1e9
        for i in range(n):
            s = sum(abs(d['kappa'][(i + j) % n]) for j in range(0, 12))
            if s < best:
                best, best_i = s, i
        pts = d['pts'][best_i:] + d['pts'][:best_i]
        line = d['line'][best_i:] + d['line'][:best_i]
        kap = d['kappa'][best_i:] + d['kappa'][:best_i]
        spd = d['speed'][best_i:] + d['speed'][:best_i]
        ds = d['ds'][best_i:] + d['ds'][:best_i]
        # 主动空力（直道模式）激活区：连续 >380m 且曲率极低的直道
        zones = []
        i = 0
        while i < n:
            if abs(kap[i]) < 0.0016:
                j = i
                ln = 0.0
                while j < n + i and abs(kap[j % n]) < 0.0028:
                    ln += ds[j % n]; j += 1
                if ln > 380:
                    zones.append([i % n, (j - 1) % n, round(ln)])
                i = j
            else:
                i += 1
        tracks.append({
            'id': rid, 'name': d['cn'], 'nameEn': d['en'], 'country': d['country'], 'flag': d['flag'],
            'city': d['city'], 'length': d['length'], 'laps': d['laps'],
            'width': WIDTH[rid], 'lapTime': round(d['lapTime'], 2), 'refLap': REF_LAP.get(key),
            'zones': zones[:6],
            'c': [[round(pts[i][0], 1), round(pts[i][1], 1)] for i in range(n)],
            'l': [[round(line[i][0], 1), round(line[i][1], 1)] for i in range(n)],
            'k': [round(kap[i], 5) for i in range(n)],
            'v': [round(spd[i], 1) for i in range(n)]
        })
        print(f"{key:14s} {rid:12s} n={n:5d} 模拟圈速={d['lapTime']:6.2f}s  真实≈{REF_LAP.get(key)}s  "
              f"vmax={max(spd)*3.6:6.1f}km/h  直道区={len(zones[:6])}")
    data = {'tracks': tracks}
    os.makedirs(os.path.dirname(OUT_JS), exist_ok=True)
    with open(OUT_JS, 'w', encoding='utf-8') as f:
        f.write('/* 自动生成：真实赛道几何（中心线 c / 赛车线 l / 曲率 k / 参考速度 v）*/\n')
        f.write('const TRACK_GEOM = ')
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
        f.write(';\n')
    print('written', OUT_JS, os.path.getsize(OUT_JS))


if __name__ == '__main__':
    main()
