# -*- coding: utf-8 -*-
"""把游戏代码内联进单个可离线运行的 HTML 文件（像素版，无任何外部依赖）。"""
import os, io

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, 'F1 2026 驾驶赛.html')

PARTS = [
    ('__DATA__',    os.path.join(HERE, 'src', '00_data.js')),
    ('__TRACKS__',  os.path.join(HERE, 'src', '10_tracks.js')),
    ('__ENGINE__',  os.path.join(HERE, 'src', '20_engine.js')),
    ('__SESSION__', os.path.join(HERE, 'src', '25_session.js')),
    ('__SCENE__',   os.path.join(HERE, 'src', '30_pixel.js')),
    ('__UI__',      os.path.join(HERE, 'src', '40_ui.js')),
]

shell = io.open(os.path.join(HERE, 'shell.html'), encoding='utf-8').read()

# 构建前对每个 JS 源做语法自检，避免把坏代码内联进交付文件
import subprocess, sys
for token, path in PARTS:
    r = subprocess.run(['node', '--check', path], capture_output=True, text=True)
    if r.returncode != 0:
        sys.stderr.write('语法错误: %s\n%s\n' % (path, r.stderr))
        sys.exit(1)

# ---- 样式内联：shell.html 里的 <style> 占位替换为 style_pixel.css 的内容 ----
# 这样样式只有一处真源（style_pixel.css），构建时内联进单文件，保证离线自足。
css = io.open(os.path.join(HERE, 'style_pixel.css'), encoding='utf-8').read()
i = shell.find('<style>')
j = shell.find('</style>')
if i < 0 or j < 0:
    sys.stderr.write('shell.html 中找不到 <style> 占位\n')
    sys.exit(1)
shell = shell[:i] + '<style>\n' + css + '\n</style>' + shell[j + len('</style>'):]

# ---- 背景音乐内联：把转码后的主题曲以 data URI 注入，保持单文件离线自足 ----
bgm_path = os.path.join(HERE, 'theme_96k.m4a')
if os.path.exists(bgm_path):
    import base64
    b64 = base64.b64encode(io.open(bgm_path, 'rb').read()).decode('ascii')
    shell = shell.replace('__BGM_SRC__', 'data:audio/mp4;base64,' + b64)
else:
    sys.stderr.write('警告：未找到 theme_96k.m4a，背景音乐将不可用\n')
    shell = shell.replace('__BGM_SRC__', '')

for token, path in PARTS:
    src = io.open(path, encoding='utf-8').read()
    assert '/*' + token + '*/' in shell, token
    shell = shell.replace('/*' + token + '*/', src)

# 离线自足：禁止任何外部请求
CSP = 'default-src ' + chr(39) + 'none' + chr(39) + '; ' + \
      'script-src ' + chr(39) + 'unsafe-inline' + chr(39) + '; ' + \
      'style-src ' + chr(39) + 'unsafe-inline' + chr(39) + '; ' + \
      'img-src data: blob:; media-src data: blob:; ' + \
      'connect-src ' + chr(39) + 'none' + chr(39) + '; font-src data:'
csp = '<meta http-equiv="Content-Security-Policy" content="' + CSP + '">'
shell = shell.replace('<title>', csp + '\n<title>')

io.open(OUT, 'w', encoding='utf-8').write(shell)
print('built ->', OUT, round(os.path.getsize(OUT) / 1024), 'KB')
