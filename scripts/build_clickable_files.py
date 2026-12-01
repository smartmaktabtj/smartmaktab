#!/usr/bin/env python3
"""Inline cabinet assets for sandbox viewing, and derive embedded routes for the start file."""
from base64 import b64encode
from pathlib import Path
import json,re,subprocess,sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'startup'))
from inline_assets import inline_script
REGISTRY=json.loads((ROOT/'shared/cabinet-registry.json').read_text(encoding='utf8'))
ASSETS=re.compile(r'<!-- SMARTMAKTAB INLINE START -->.*?<!-- SMARTMAKTAB INLINE END -->',re.S)
HEAD_ASSETS=re.compile(r'<!-- SMARTMAKTAB HEAD START -->.*?<!-- SMARTMAKTAB HEAD END -->',re.S)
SPLASH_ASSETS=re.compile(r'<!-- SMARTMAKTAB SPLASH START -->.*?<!-- SMARTMAKTAB SPLASH END -->',re.S)
OLD=re.compile(r'<link rel="stylesheet" href="[^"]*shared/cabinets\.css"><script type="module" src="[^"]+"></script>')

PREBOOT_CSS="""
html:not(.sm-workspace-ready){background:#0c2d26!important}
html:not(.sm-workspace-ready) body{background:#0c2d26!important;overflow:hidden!important}
html:not(.sm-workspace-ready) body>:not(#smBootSplash){opacity:0!important;pointer-events:none!important}
#smBootSplash{position:fixed;inset:0;z-index:2147483640;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 35%,#13473c 0%,#0b2822 70%,#071b17 100%);color:#ecfdf5;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;transition:opacity .18s ease,visibility .18s ease}
html.sm-workspace-ready #smBootSplash{opacity:0;visibility:hidden;pointer-events:none}
.sm-boot-card{display:flex;flex-direction:column;align-items:center;gap:12px;padding:28px 34px;border-radius:22px;background:rgba(255,255,255,.06);border:1px solid rgba(167,243,208,.18);box-shadow:0 20px 50px rgba(0,0,0,.32)}
.sm-boot-ring{width:38px;height:38px;border-radius:50%;border:3px solid rgba(167,243,208,.22);border-top-color:#34d399;animation:smBootSpin .75s linear infinite}
.sm-boot-card strong{font-size:1.18rem;letter-spacing:.02em;font-weight:800;color:#f0fdf4}
.sm-boot-card small{font-size:.82rem;color:rgba(209,250,229,.8)}
@keyframes smBootSpin{to{transform:rotate(360deg)}}
""".strip()

SPLASH_HTML='<!-- SMARTMAKTAB SPLASH START --><div id="smBootSplash" aria-hidden="true"><div class="sm-boot-card"><span class="sm-boot-ring"></span><strong>SmartMaktab</strong><small>Омодасозии утоқи корӣ...</small></div></div><!-- SMARTMAKTAB SPLASH END -->'

def assemble():
    css=(ROOT/'shared/cabinets.css').read_text(encoding='utf8')
    routes={}
    modes={'school-director':'cabinets/school/director.mjs','school-teacher':'cabinets/school/teacher.mjs','school-library-head':'cabinets/school/library-head.mjs'}
    paths={row['path']:modes.get(row['id'],'shared/cabinets.mjs') for row in REGISTRY}
    bundles={}
    for entry in set(paths.values()):
        js=subprocess.check_output(['node',str(ROOT/'scripts/bundle-inline.cjs'),str(ROOT/entry)],encoding='utf8')
        assert '</script' not in js.lower()
        bundles[entry]=js
    preboot_js=(
        '(function(){'
        'try{var t=localStorage.getItem("smartmaktab.theme.v1")||localStorage.getItem("smartmaktab.theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t;}catch(e){}'
        'var done=function(){setTimeout(function(){document.documentElement.classList.add("sm-workspace-ready");},8000);};'
        'if(document.readyState==="complete")done();else window.addEventListener("load",done,{once:true});'
        '})();'
    )
    head_block=(
        '<!-- SMARTMAKTAB HEAD START -->'
        f'<style id="smPreBootCss">{PREBOOT_CSS}</style>'
        f'<style>{css}</style>'
        f'<script>{preboot_js}</script>'
        '<!-- SMARTMAKTAB HEAD END -->'
    )
    for path,entry in paths.items():
        f=ROOT/path
        raw=f.read_text(encoding='utf8')
        source=SPLASH_ASSETS.sub('',HEAD_ASSETS.sub('',ASSETS.sub('',OLD.sub('',raw))))
        source=source.replace('content="width=device-width,initial-scale=1"','content="width=device-width,initial-scale=1,interactive-widget=resizes-content"')
        if '<meta name="author"' not in source:
            source=source.replace('</head>', '<meta name="author" content="Парвиз Шарипов"></head>',1)
        assert '</body>' in source and '</head>' in source and '<body>' in source,path
        routes[path]={'html':source,'entry':entry}
        runtime=f'<!-- SMARTMAKTAB INLINE START --><meta name="smartmaktab-path" content="{path}">{inline_script(bundles[entry])}<!-- SMARTMAKTAB INLINE END -->'
        out=source.replace('</head>',head_block+'</head>',1).replace('<body>','<body>'+SPLASH_HTML,1).replace('</body>',runtime+'</body>',1)
        f.write_text(out,encoding='utf8')
    brand_icon='data:image/png;base64,'+b64encode((ROOT/'shared/brand-icon.png').read_bytes()).decode('ascii')
    return {'routes':routes,'bundles':bundles,'css':css,'brandIcon':brand_icon}

if __name__=='__main__':
    from build_startup import build_startup
    build_startup(assemble())
