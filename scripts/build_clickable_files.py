#!/usr/bin/env python3
"""Build lightweight cabinet pages with shared assets; retain the standalone viewer pack."""
from base64 import b64encode
from pathlib import Path
import hashlib,json,posixpath,re,subprocess,sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'startup'))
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
#smBootSplash::before{content:"";position:absolute;inset:0;background:linear-gradient(#b4e8d611 1px,transparent 1px),linear-gradient(90deg,#b4e8d611 1px,transparent 1px);background-size:36px 36px;mask-image:radial-gradient(ellipse at center,#000 6%,transparent 72%)}
.sm-boot-art{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.sm-boot-art ellipse{fill:none;stroke:#a5f5c8;stroke-opacity:.2;stroke-width:1.1;stroke-dasharray:1;stroke-dashoffset:1;animation:smBootDraw 1.85s ease-out forwards}
.sm-boot-art circle{fill:#c4ffda;opacity:.6}
.sm-boot-card{position:relative;display:flex;flex-direction:column;align-items:center;text-align:center;padding:20px;max-width:100%}
.sm-boot-kind{font-size:clamp(.64rem,1.7vw,.78rem);letter-spacing:.21em;text-transform:uppercase;font-weight:850;color:#c3e4d3}
.sm-boot-word{font-size:clamp(2.22rem,12vw,7rem);line-height:1.01;letter-spacing:-.09em;font-weight:850;margin:16px 0 0;white-space:nowrap;color:#f4fff9;text-shadow:0 10px 30px #06241999}
.sm-boot-word span{display:inline-block;animation:smBootLetter .45s ease-out both}.sm-boot-word .accent{color:#9ef0c4;animation-delay:.12s}
.sm-boot-caption{font-size:clamp(.96rem,3vw,1.32rem);color:#c3e4d3;margin:13px 0 0}
.sm-boot-meter{width:128px;max-width:40vw;height:2px;margin:20px auto 0;background:#d5ffe233;overflow:hidden;border-radius:5px}.sm-boot-meter::before{content:"";display:block;width:45%;height:100%;background:linear-gradient(90deg,#66dca8,#ffe3ae);animation:smBootProgress 1.4s ease-in-out infinite alternate}
@keyframes smBootDraw{to{stroke-dashoffset:0}}@keyframes smBootLetter{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}@keyframes smBootProgress{from{transform:translateX(0)}to{transform:translateX(122%)}}
@media(prefers-reduced-motion:reduce){.sm-boot-art ellipse,.sm-boot-word span,.sm-boot-meter::before{animation:none;stroke-dashoffset:0}}

""".strip()

SPLASH_HTML='<!-- SMARTMAKTAB SPLASH START --><div id="smBootSplash" role="status" aria-label="Омодасозии утоқи корӣ"><svg class="sm-boot-art" aria-hidden="true" viewBox="0 0 1000 620" preserveAspectRatio="xMidYMid slice"><ellipse cx="500" cy="304" rx="368" ry="171" transform="rotate(-12 500 304)" pathLength="1"/><ellipse cx="500" cy="310" rx="408" ry="209" transform="rotate(13 500 310)" pathLength="1"/><circle cx="184" cy="308" r="4"/><circle cx="769" cy="175" r="3"/><circle cx="720" cy="419" r="2.6"/></svg><div class="sm-boot-card"><span class="sm-boot-kind">Барномаи идоракунии мактаб</span><strong class="sm-boot-word"><span>Smart</span><span class="accent">Maktab</span></strong><span class="sm-boot-caption">Ҷойи кории шумо дар як ҷо</span><span class="sm-boot-meter" aria-hidden="true"></span></div></div><!-- SMARTMAKTAB SPLASH END -->'


def assemble():
    css='\n'.join((ROOT/path).read_text(encoding='utf8') for path in ('shared/cabinets.css','shared/design-v5.css'))
    routes={}
    modes={'school-director':'cabinets/school/director.mjs','school-teacher':'cabinets/school/teacher.mjs','school-library-head':'cabinets/school/library-head.mjs'}
    paths={row['path']:modes.get(row['id'],'shared/cabinets.mjs') for row in REGISTRY}
    bundles={}
    for entry in dict.fromkeys(paths.values()):
        js=subprocess.check_output(['node',str(ROOT/'scripts/bundle-inline.cjs'),str(ROOT/entry)],encoding='utf8')
        assert '</script' not in js.lower()
        bundles[entry]=js
    # A shared bundle is written once, not base64-inlined into every cabinet.
    # Content hashes prevent an old service-worker cache from mixing releases.
    assets_dir=ROOT/'shared/generated'
    assets_dir.mkdir(parents=True,exist_ok=True)
    used_assets=set()
    def asset(kind,suffix,content):
        name=f'{kind}-{hashlib.sha256(content.encode("utf8")).hexdigest()[:16]}.{suffix}'
        (assets_dir/name).write_text(content,encoding='utf8',newline='\n')
        used_assets.add(name)
        return f'shared/generated/{name}'
    css_asset=asset('cabinet-style','css',css)
    js_assets={entry:asset('cabinet-'+Path(entry).stem,'js',js) for entry,js in bundles.items()}
    # The splash must not outstay its welcome. It is cleared as soon as the page has loaded, but
    # never later than this short maximum: a cabinet that never loads its external bundle (an
    # isolated viewer, a broken asset) must not stay covered by a full-screen overlay.
    preboot_js=(
        '(function(){'
        'try{var t=localStorage.getItem("smartmaktab.theme.v1")||localStorage.getItem("smartmaktab.theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t;}catch(e){}'
        'var ready=function(){document.documentElement.classList.add("sm-workspace-ready");};'
        'var done=function(){setTimeout(ready,1200);};'
        'if(document.readyState==="complete")done();else window.addEventListener("load",done,{once:true});'
        '})();'
    )
    head_block=(
        '<!-- SMARTMAKTAB HEAD START -->'
        f'<style id="smPreBootCss">{PREBOOT_CSS}</style>'
        '<link rel="stylesheet" href="@@SHARED_CABINET_CSS@@">'
        f'<script>{preboot_js}</script>'
        '<!-- SMARTMAKTAB HEAD END -->'
    )
    for path,entry in paths.items():
        f=ROOT/path
        raw=f.read_text(encoding='utf8')
        source=SPLASH_ASSETS.sub('',HEAD_ASSETS.sub('',ASSETS.sub('',OLD.sub('',raw))))
        source=re.sub(r'<footer class="ownership-notice no-print">.*?</footer>','',source,flags=re.S)
        source=source.replace('content="width=device-width,initial-scale=1"','content="width=device-width,initial-scale=1,interactive-widget=resizes-content"')
        # Cabinet pages are opened directly, not only through the startup screen.
        # Their favicon must resolve from nested routes and GitHub Pages subpaths.
        favicon=posixpath.relpath('shared/brand-icon.png',posixpath.dirname(path))
        source=source.replace(f'href="{favicon}"',f'href="{favicon}?v=2"')
        if not re.search(r'<link\b[^>]*\brel=[\"\'](?:shortcut )?icon[\"\']',source,re.I):
            source=source.replace('</head>',f'<link rel="icon" type="image/png" href="{favicon}?v=2"></head>',1)
        if '<meta name="author"' not in source:
            source=source.replace('</head>', '<meta name="author" content="Парвиз Шарипов"></head>',1)
        assert '</body>' in source and '</head>' in source and '<body>' in source,path
        routes[path]={'html':source,'entry':entry}
        js_href=posixpath.relpath(js_assets[entry],posixpath.dirname(path))
        runtime=f'<!-- SMARTMAKTAB INLINE START --><meta name="smartmaktab-path" content="{path}"><script defer src="{js_href}"></script><!-- SMARTMAKTAB INLINE END -->'
        page_head=head_block.replace('@@SHARED_CABINET_CSS@@',posixpath.relpath(css_asset,posixpath.dirname(path)))
        # Cabinet work must not depend on the external bundle alone. This tiny inline script is
        # the part that can never fail to load; it makes the intake form and the school picker
        # usable when the bundle is missing (an isolated viewer) and stays out of the way when
        # the bundle does load, because the bundle then takes over the same elements.
        out=source.replace('</head>',page_head+'</head>',1).replace('<body>','<body>'+SPLASH_HTML,1).replace('</body>',runtime+'</body>',1)
        f.write_text(out,encoding='utf8',newline='\n')
    # Remove only files owned by this generator. Never touch source modules.
    for old in assets_dir.iterdir():
        if re.fullmatch(r'cabinet-[a-z-]+-[0-9a-f]{16}\.(?:js|css)',old.name) and old.name not in used_assets:
            old.unlink()
    brand_icon='data:image/png;base64,'+b64encode((ROOT/'shared/brand-icon.png').read_bytes()).decode('ascii')
    return {'routes':routes,'bundles':bundles,'css':css,'brandIcon':brand_icon}

if __name__=='__main__':
    from build_startup import build_startup
    build_startup(assemble())
