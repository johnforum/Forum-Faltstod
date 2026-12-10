import sys,os,shutil
d=sys.argv[1]; out=sys.argv[2]
s=open(f'{d}/shell.html').read()
s=s.replace('/*CSS*/',open(f'{d}/app.css').read()).replace('/*CALC*/',open(f'{d}/calc.js').read()).replace('/*APP*/',open(f'{d}/app.js').read())
os.makedirs(out,exist_ok=True)
open(f'{out}/index.html','w').write(s)
for f in ['sw.js','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png','config.js','msal-browser.min.js','msal-LICENSE.txt','instruktion.pdf']: shutil.copy(f'{d}/{f}',out)
