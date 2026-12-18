#!/usr/bin/env python3
"""Genera el frontend estático (GitHub Pages) desde las mismas fuentes del sistema en Apps Script:
   Index.html + Styles.html + Script.html  →  index.html, css/app.css, js/app.js, js/movimiento.js
   + js/config.js y js/api.js (adaptador google.script.run → API)."""
import os, re, sys, shutil
SRC = sys.argv[1] if len(sys.argv) > 1 else '/home/claude/api'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/home/claude/front'
AQUI = os.path.dirname(os.path.abspath(__file__))
cfg_actual = os.path.join(OUT, 'js', 'config.js')
config = open(cfg_actual).read() if os.path.exists(cfg_actual) else open(os.path.join(AQUI, 'config.js')).read()   # no pisa la URL ya configurada
version = re.search(r"VERSION:\s*'([^']+)'", config).group(1)

idx = open(os.path.join(SRC, 'Index.html'), encoding='utf-8').read()
sty = open(os.path.join(SRC, 'Styles.html'), encoding='utf-8').read()
scr = open(os.path.join(SRC, 'Script.html'), encoding='utf-8').read()

css = re.sub(r'^\s*<style>\s*', '', sty); css = re.sub(r'\s*</style>\s*$', '\n', css)
assert '<style' not in css and '</style>' not in css, 'Styles.html debe tener un solo bloque <style>'
bloques = re.findall(r'<script>(.*?)</script>', scr, re.S)
assert len(bloques) == 2, 'Se esperaban 2 bloques <script> en Script.html (sistema y movimiento)'
assert re.sub(r'<script>.*?</script>', '', scr, flags=re.S).strip() == '', 'Script.html tiene contenido fuera de <script>'

v = '?v=' + version
idx = idx.replace("<?!= include('Styles'); ?>", '<link rel="stylesheet" href="css/app.css' + v + '">')
idx = idx.replace("<?!= include('Script'); ?>",
    '<script src="js/config.js' + v + '"></script>\n  <script src="js/api.js' + v + '"></script>\n'
    '  <script src="js/app.js' + v + '"></script>\n  <script src="js/movimiento.js' + v + '"></script>')
idx = idx.replace('<meta charset="UTF-8">', '<meta charset="UTF-8">\n  <meta name="robots" content="noindex, nofollow">', 1)
assert '<?' not in idx, 'Quedó una etiqueta de plantilla de Apps Script en Index.html'

os.makedirs(os.path.join(OUT, 'css'), exist_ok=True); os.makedirs(os.path.join(OUT, 'js'), exist_ok=True)
def w(rel, txt):
    with open(os.path.join(OUT, rel), 'w', encoding='utf-8') as f: f.write(txt)
w('index.html', idx)
w('css/app.css', css)
w('js/app.js', bloques[0].strip('\n') + '\n')
w('js/movimiento.js', bloques[1].strip('\n') + '\n')
w('js/config.js', config)
shutil.copy(os.path.join(AQUI, 'api.js'), os.path.join(OUT, 'js', 'api.js'))
w('.nojekyll', '')
print('Frontend', version, '→', OUT, '| index', len(idx), '| css', len(css), '| app.js', len(bloques[0]), '| movimiento.js', len(bloques[1]))
