# Bygger huvudappen (src -> docs) och kartversionen (src + karta -> docs/karta).
# Användning: python3 build.py src docs
import sys,os,shutil
d=sys.argv[1]; out=sys.argv[2]; k=os.path.join(os.path.dirname(os.path.abspath(d)),'karta')
r=lambda p: open(p, encoding='utf-8').read()
def ers(s, a, b):
    assert s.count(a)>=1, 'saknas: '+a[:60]
    return s.replace(a, b)
def bygg(karta, ut):
    app=r(f'{d}/app.js'); s=r(f'{d}/shell.html'); css=r(f'{d}/app.css')
    if karta:
        app=app.replace('/*KARTA*/', r(f'{k}/karta.js'))
        # Egen lagring: kartversionen ligger på samma webbadress (origin) som huvudappen och får aldrig röra dess data.
        app=ers(app, "const NYCKEL = 'faltstod.v1';", "const NYCKEL = 'faltstodkarta.v1';")
        app=ers(app, "indexedDB.open('faltstod', 1)", "indexedDB.open('faltstodkarta', 1)")
        app=ers(app, "'Skoglig inventering'", "'Skoglig inventering med karta'")
        css+='\n'+r(f'{k}/leaflet.css')+'\n'+r(f'{k}/karta.css')
        s=ers(s,'<!--NAVKARTA-->','<button data-go="karta">Karta</button>')
        s=ers(s,'<!--LEAFLET-->','<script>\n'+r(f'{k}/leaflet.js')+'\n</script>')
        s=ers(s,'<title>Fältstöd skoglig inventering</title>','<title>Fältstöd med karta</title>')
        s=ers(s,'content="Fältstöd">','content="Fältkarta">')
        kg=r(f'{k}/kartgeo.js')
    else:
        s=s.replace('<!--NAVKARTA-->','').replace('<!--LEAFLET-->\n','').replace('<!--LEAFLET-->',''); kg=''
    s=s.replace('/*CSS*/', css).replace('/*CALC*/', r(f'{d}/calc.js')).replace('/*KARTGEO*/', kg).replace('/*APP*/', app)
    os.makedirs(ut,exist_ok=True)
    open(f'{ut}/index.html','w', encoding='utf-8').write(s)
    for f in ['sw.js','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png','config.js','msal-browser.min.js','msal-LICENSE.txt','instruktion.pdf']:
        src=f'{k}/{f}' if karta and os.path.exists(f'{k}/{f}') else f'{d}/{f}'
        shutil.copy(src, ut)
    if karta:
        for f in ['geotiff.min.js','geotiff-LICENSE.txt','sql-wasm.js','sql-wasm.wasm','sqljs-LICENSE.txt','leaflet-LICENSE.txt']: shutil.copy(f'{k}/{f}', ut)
bygg(False, out)
if os.path.isdir(k): bygg(True, os.path.join(out,'karta'))
