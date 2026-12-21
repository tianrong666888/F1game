# -*- coding: utf-8 -*-
"""把单文件游戏打包成可独立运行的 ZIP（含中文文件名与校验）。"""
import os, io, zipfile, hashlib

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
HTML = os.path.join(ROOT, 'F1 2026 驾驶赛.html')
ZIP = os.path.join(ROOT, 'F1 2026 驾驶赛.zip')

README = """F1 2026 驾驶赛 — 使用说明
================================

【如何运行】
解压后双击「F1 2026 驾驶赛.html」，用现代浏览器打开即可（Chrome / Edge / Firefox）。
完全离线：无需联网、无需安装、无外部文件依赖。

【操作】
- 鼠标左右移动：控制方向（绝对位置映射）
- 空格：加速
- 鼠标左键：刹车
- P：进站（换胎 / 加油 / 换部件）
- H：帮助　Esc：暂停

【声音】
- 背景音乐（F1 主题曲）与引擎声都在顶部 HUD 有开关，默认：音乐开、引擎声关。

【内容】
像素风俯视视角，10 站随机天气、排位、旗语、安全车 / 红旗、轮胎磨损与配方、
燃油限制、进站策略、碰撞损坏与前翼/尾翼/底板/悬挂/动力单元分部件损伤。

提示：如浏览器拦截本地文件音频，点击页面任意处即可恢复播放。
"""

with io.open(HTML, 'rb') as f:
    html_bytes = f.read()
src_sha = hashlib.sha256(html_bytes).hexdigest()

with zipfile.ZipFile(ZIP, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    zi = zipfile.ZipInfo('F1 2026 驾驶赛.html')
    zi.compress_type = zipfile.ZIP_DEFLATED
    # 固定时间戳，保证重复打包结果一致
    zi.date_time = (2026, 12, 20, 17, 47, 0)
    zi.external_attr = 0o644 << 16
    z.writestr(zi, html_bytes)
    ri = zipfile.ZipInfo('使用说明.txt')
    ri.compress_type = zipfile.ZIP_DEFLATED
    ri.date_time = (2026, 12, 20, 17, 47, 0)
    ri.external_attr = 0o644 << 16
    z.writestr(ri, README.encode('utf-8'))

# 校验：CRC + 解压后哈希比对
with zipfile.ZipFile(ZIP, 'r') as z:
    bad = z.testzip()
    assert bad is None, 'CRC 失败: ' + bad
    names = z.namelist()
    assert 'F1 2026 驾驶赛.html' in names and '使用说明.txt' in names, names
    out_sha = hashlib.sha256(z.read('F1 2026 驾驶赛.html')).hexdigest()
    assert out_sha == src_sha, 'ZIP 内 HTML 与源不一致'

print('ZIP_OK', ZIP)
print('size_bytes', os.path.getsize(ZIP))
print('html_bytes', len(html_bytes))
print('sha256', src_sha)
