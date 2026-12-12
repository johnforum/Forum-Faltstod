// ==== KARTA ====
// Kartbilder (ortofoto) och gränslager förbereds som ett "kartpaket" (gärna på datorn), sparas i enhetens
// IndexedDB och kan skickas som fil till iPad/iPhone. Avdelningsgränser och provytepositioner ligger i S
// (a.geom, y.pos) och följer därmed med i säkerhetskopiorna. BM-exporten påverkas inte.
const KDB = (()=>{ let p=null; return () => p || (p = new Promise((ok,nej)=>{ try{
  const r = indexedDB.open('faltstod-karta', 1);
  r.onupgradeneeded = () => { const d=r.result; d.createObjectStore('rutor'); d.createObjectStore('paket',{keyPath:'id'}); };
  r.onsuccess = () => ok(r.result); r.onerror = () => nej(r.error); }catch(e){ nej(e); } })); })();
function kdb(store, mode, fn){ return KDB().then(d=>new Promise((ok,nej)=>{ const tx=d.transaction(store,mode), st=tx.objectStore(store); const res=fn(st); tx.oncomplete=()=>ok(res&&res.result); tx.onerror=()=>nej(tx.error); tx.onabort=()=>nej(tx.error||new Error('Lagringen avbröts (fullt?)')); })); }
const rutaHamta = k => kdb('rutor','readonly',st=>st.get(k));
async function rutorSpara(par){ for(let i=0;i<par.length;i+=150){ const del=par.slice(i,i+150); await kdb('rutor','readwrite',st=>{ del.forEach(([k,b])=>st.put(b,k)); return null; }); } }
const paketAlla = () => kdb('paket','readonly',st=>st.getAll()).then(x=>x||[]).catch(()=>[]);
async function paketTaBort(id){ await kdb('rutor','readwrite',st=>st.delete(IDBKeyRange.bound(id+'/', id+'/￿'))); await kdb('paket','readwrite',st=>st.delete(id)); }
const mb = n => (n/1048576).toLocaleString('sv-SE',{maximumFractionDigits:n<1e7?1:0})+' MB';
function laddaSkript(src){ return new Promise((ok,nej)=>{ const s=document.createElement('script'); s.src=src; s.onload=ok; s.onerror=()=>nej(new Error('Kunde inte ladda '+src+' (öppna appen med nät en gång).')); document.head.appendChild(s); }); }

// ---- Leaflet i SWEREF 99 TM ----
let K = null; // kartans tillstånd
// Kartans meddelanden: bara ett i taget, och längre tid för långa texter.
function ktoast(t){ document.querySelectorAll('.toast').forEach(e=>e.remove()); const el=document.createElement('div'); el.className='toast'; el.style.bottom='auto'; el.style.top='calc(50% + 36px)'; el.style.pointerEvents='none'; el.textContent=t; document.body.appendChild(el); setTimeout(()=>el.remove(), Math.min(7000, 2600+String(t).length*30)); }
const tillLL = p => { const [la,lo]=SWEREF.bak(p[0],p[1]); return L.latLng(la,lo); };
const franLL = ll => SWEREF.fram(ll.lat, ll.lng).map(rund);
const geomLL = g => { const gå=c=>typeof c[0]==='number'? tillLL(c) : c.map(gå); return gå(g.coordinates); };
function skapaCRS(){
  return L.extend({}, L.CRS, { code:'EPSG:3006',
    projection:{ project: ll=>{ const [e,n]=SWEREF.fram(ll.lat,ll.lng); return L.point(e,n); }, unproject: p=>{ const [la,lo]=SWEREF.bak(p.x,p.y); return L.latLng(la,lo); }, bounds: L.bounds([KART.OX, KART.OY-KART.RES0*KART.TS*4],[KART.OX+KART.RES0*KART.TS*4, KART.OY]) },
    transformation: new L.Transformation(1, -KART.OX, -1, KART.OY),
    scale: z=>Math.pow(2,z)/KART.RES0, zoom: s=>Math.log(s*KART.RES0)/Math.LN2,
    distance: L.CRS.Earth.distance, R: 6378137, infinite:false });
}
// Tom genomskinlig bild för rutor utan ortofoto (en img utan källa kan ritas med en grå kant).
const TOM_GIF='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const RutLager = () => L.GridLayer.extend({ createTile(c, done){ const img=document.createElement('img'); img.alt='';
  const gra=this.options.graKant;
  rutaHamta(this.options.pid+'/'+c.z+'/'+c.x+'/'+c.y).then(async b=>{ if(!b){ img.src=TOM_GIF; return done(null,img); }
    if (gra && b.type!=='image/png'){ const f=await utanGraKant(b); if(f){ img.onload=img.onerror=()=>done(null,img); img.src=f; return; } }
    const u=URL.createObjectURL(b); img.onload=img.onerror=()=>{ URL.revokeObjectURL(u); done(null,img); }; img.src=u; }).catch(()=>done(null,img));
  return img; } });
// Kartpaket gjorda före sw v25 har grå (#cfd4cc) fyllning utanför ortofotot i JPEG-rutorna. Gör den genomskinlig vid visning.
async function utanGraKant(b){
  try { const bm=await createImageBitmap(b), c=document.createElement('canvas'); c.width=bm.width; c.height=bm.height; const g=c.getContext('2d'); g.drawImage(bm,0,0);
    const id=g.getImageData(0,0,c.width,c.height), d=id.data; let n=0;
    for (let i=0;i<d.length;i+=4){ if (Math.abs(d[i]-207)<7 && Math.abs(d[i+1]-212)<7 && Math.abs(d[i+2]-204)<7){ d[i+3]=0; n++; } }
    if (!n) return null; g.putImageData(id,0,0); return c.toDataURL('image/png'); } catch(e){ return null; }
}

// ---- Översiktskarta: OpenStreetMap (bara med nät) ----
// OSM-rutorna är i Web Mercator. Varje kartruta i SWEREF 99 TM ritas av de OSM-rutor som täcker den, med en affin
// anpassning per OSM-ruta (felet är under en pixel). Inget laddas ner i förväg och inget sparas i appen (OSM:s villkor).
const OSM_URL='https://tile.openstreetmap.org/';
const merc={ x:(lo,z)=>(lo+180)/360*Math.pow(2,z), y:(la,z)=>{ const r=la*Math.PI/180; return (1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*Math.pow(2,z); },
  lo:(x,z)=>x/Math.pow(2,z)*360-180, la:(y,z)=>{ const n=Math.PI*(1-2*y/Math.pow(2,z)); return 180/Math.PI*Math.atan(Math.sinh(n)); } };
const OsmLager = () => L.GridLayer.extend({ createTile(c, done){
  const o=this.options;
  const cv=document.createElement('canvas'); cv.width=cv.height=256;
  if (!navigator.onLine){ setTimeout(()=>done(null,cv),0); return cv; }
  const span=rutStorlek(c.z), res=span/256, e0=KART.OX+c.x*span, n1=KART.OY-c.y*span;
  const horn=[[e0,n1],[e0+span,n1],[e0,n1-span],[e0+span,n1-span]].map(p=>SWEREF.bak(p[0],p[1]));
  const lat=(horn[0][0]+horn[3][0])/2, zo=Math.max(0, Math.min(o.maxZo||19, Math.round(Math.log2(156543.03*Math.cos(lat*Math.PI/180)/res))));
  const xs=horn.map(h=>merc.x(h[1],zo)), ys=horn.map(h=>merc.y(h[0],zo)), N=Math.pow(2,zo);
  const tx0=Math.floor(Math.min(...xs)), tx1=Math.floor(Math.max(...xs)), ty0=Math.max(0,Math.floor(Math.min(...ys))), ty1=Math.min(N-1,Math.floor(Math.max(...ys)));
  const g=cv.getContext('2d'), px=(la,lo)=>{ const [e,n]=SWEREF.fram(la,lo); return [(e-e0)/res, (n1-n)/res]; };
  const jobb=[]; for (let ty=ty0; ty<=ty1; ty++) for (let tx=tx0; tx<=tx1; tx++) jobb.push([tx,ty]);
  if (!jobb.length || jobb.length>16){ setTimeout(()=>done(null,cv),0); return cv; }
  let kvar=jobb.length;
  jobb.forEach(([tx,ty])=>{ const im=new Image(); im.decoding='async'; if(!o.urlFn) im.crossOrigin='anonymous';
    im.onload=()=>{ const a=px(merc.la(ty,zo),merc.lo(tx,zo)), b=px(merc.la(ty,zo),merc.lo(tx+1,zo)), d=px(merc.la(ty+1,zo),merc.lo(tx,zo));
      g.setTransform((b[0]-a[0])/256,(b[1]-a[1])/256,(d[0]-a[0])/256,(d[1]-a[1])/256,a[0],a[1]); g.drawImage(im,0,0,256.6,256.6); g.setTransform(1,0,0,1,0,0); if(--kvar===0) done(null,cv); };
    im.onerror=()=>{ if(o.onFel) o.onFel(); if(--kvar===0) done(null,cv); };
    if (o.onRuta) o.onRuta();
    im.src=o.urlFn ? o.urlFn(zo,((tx%N)+N)%N,ty) : OSM_URL+zo+'/'+(((tx%N)+N)%N)+'/'+ty+'.png'; });
  return cv; } });
// ---- Google flygbild (Map Tiles API, användarens egen API-nyckel, bara online, ingen förhandsnedladdning) ----
const GKEY='faltstodkarta.googlenyckel';
const gNyckel=()=>localStorage.getItem(GKEY)||'';
async function gSession(){
  const k=gNyckel(); if(!k) throw new Error('Ingen API-nyckel.');
  try { const s=JSON.parse(localStorage.getItem('faltstodkarta.gsession')||'null'); if (s && s.k===k.slice(-6) && s.exp*1000>Date.now()+3600000) return s.s; } catch(e){}
  const r=await fetch('https://tile.googleapis.com/v1/createSession?key='+encodeURIComponent(k), {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({mapType:'satellite', language:'sv-SE', region:'SE'})});
  const j=await r.json().catch(()=>({}));
  if (!r.ok || !j.session) throw new Error((j.error&&j.error.message)||('HTTP '+r.status));
  localStorage.setItem('faltstodkarta.gsession', JSON.stringify({s:j.session, exp:+j.expiry||0, k:k.slice(-6)})); return j.session;
}
function gRakna(){ const m=new Date().toISOString().slice(0,7); let c=K.gRaknare; if(!c){ try{ c=JSON.parse(localStorage.getItem('faltstodkarta.grutor')||'{}'); }catch(e){ c={}; } } if(c.m!==m) c={m,n:0}; c.n++; K.gRaknare=c; if (c.n%10===0) localStorage.setItem('faltstodkarta.grutor', JSON.stringify(c)); clearTimeout(K.gRakT); K.gRakT=setTimeout(()=>localStorage.setItem('faltstodkarta.grutor', JSON.stringify(c)),1500); }
window.addEventListener('pagehide', ()=>{ if (typeof K!=='undefined' && K && K.gRaknare) localStorage.setItem('faltstodkarta.grutor', JSON.stringify(K.gRaknare)); });
function gRutorManad(){ const m=new Date().toISOString().slice(0,7); try{ const c=K.gRaknare||JSON.parse(localStorage.getItem('faltstodkarta.grutor')||'{}'); return c.m===m?c.n:0; }catch(e){ return 0; } }
async function gAttrUppd(){
  const el=K.el.querySelector('.kgoogle'); if(!el || !K.gSess) return;
  const b=K.karta.getBounds(); let z=K.karta.getZoom(); const zo=Math.max(0,Math.min(20,Math.round(Math.log2(156543.03*Math.cos(b.getCenter().lat*Math.PI/180)/(rutStorlek(z)/256)))));
  try { const r=await fetch('https://tile.googleapis.com/tile/v1/viewport?'+new URLSearchParams({session:K.gSess, key:gNyckel(), zoom:zo, north:b.getNorth().toFixed(5), south:b.getSouth().toFixed(5), east:b.getEast().toFixed(5), west:b.getWest().toFixed(5)})); const j=await r.json(); el.querySelector('span').textContent=j.copyright||''; } catch(e){}
}
async function googleUppd(){
  const pa=K.webbBg==='google' && navigator.onLine && !!gNyckel();
  if (pa && !K.goog){
    try { K.gSess=await gSession(); K.gStatus='aktiv'; }
    catch(e){ K.gStatus='fel: '+String(e.message||e).replace(/\.+$/,''); ktoast('Google flygbild kunde inte startas: '+(e.message||e)); return attrUppd(); }
    const OL=OsmLager(); K.goog=new OL({zIndex:0, maxZoom:21, maxZo:20, updateWhenIdle:true, keepBuffer:1, className:'kosm', urlFn:(z,x,y)=>'https://tile.googleapis.com/v1/2dtiles/'+z+'/'+x+'/'+y+'?session='+encodeURIComponent(K.gSess)+'&key='+encodeURIComponent(gNyckel()), onRuta:gRakna});
    K.karta.on('moveend', ()=>{ if(K.goog && K.karta.hasLayer(K.goog)){ clearTimeout(K.gAttrT); K.gAttrT=setTimeout(gAttrUppd, 800); } });
  }
  if (K.goog){ if (pa && !K.karta.hasLayer(K.goog)) K.goog.addTo(K.karta); else if (!pa && K.karta.hasLayer(K.goog)) K.karta.removeLayer(K.goog); }
  let g=K.el.querySelector('.kgoogle');
  if (pa && K.goog){ if(!g){ g=document.createElement('div'); g.className='kgoogle'; g.innerHTML='<b>Google Maps</b> <span></span>'; K.el.appendChild(g); } gAttrUppd(); } else if (g) g.remove();
  attrUppd();
}
function osmUppd(){
  const pa=K.webbBg==='osm' && navigator.onLine; K.osmPa=K.webbBg==='osm';
  if (pa && !K.osm){ const OL=OsmLager(); K.osm=new OL({zIndex:0, maxZoom:21, updateWhenIdle:true, keepBuffer:1, className:'kosm'}); }
  if (K.osm){ if (pa && !K.karta.hasLayer(K.osm)) K.osm.addTo(K.karta); else if (!pa && K.karta.hasLayer(K.osm)) K.karta.removeLayer(K.osm); }
  return googleUppd();
}
function attrUppd(){
  const delar=[]; if (K.osmPa && navigator.onLine) delar.push('© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-bidragsgivare');
  if (navigator.onLine && K.wmsPa.some(id=>{ const w=WMS_LAGER.find(x=>x[0]===id); return w&&!w[7]; })) delar.push('© Skogsstyrelsen');
  if (navigator.onLine && K.wmsPa.includes('jbb')) delar.push('© Jordbruksverket');
  let at=K.el.querySelector('.kattr'); if (delar.length){ if(!at){ at=document.createElement('div'); at.className='kattr'; K.el.appendChild(at); } at.innerHTML=delar.join(' · '); } else if (at) at.remove();
}
// Skogsstyrelsens öppna WMS-tjänster (CC0). Bara online, av som standard, inget hämtas när de är släckta.
const SKS_WMS='https://geodpags.skogsstyrelsen.se/arcgis/services/Geodataportal/';
const SKS_BILD='https://geodata.skogsstyrelsen.se/arcgis/services/Publikt/';
// [id, namn, tjänst (MapServer i Geodataportal, eller full ImageServer-adress), stil (rasterfunktion), förklaring]
// [id, namn, tjänst(er), stil (rasterfunktion), förklaring, tänkbara lagernamn]. Adresser enligt Skogsstyrelsens och Geodirekts listor.
const WMS_LAGER=[['avv','Avverkningsanmälningar','GeodataportalVisaAvverkningsanmalan','','',['0','Avverkningsanmalan_Skogsstyrelsen']],
  ['utf','Utförda avverkningar','GeodataportalVisaUtfordavverkning','','',['UtfordAvverkning_Skogsstyrelsen','1','0']],
  ['nyck','Nyckelbiotoper (Skogsstyrelsen)','GeodataportalVisaNyckelbiotop','','',['Nyckelbiotop_Skogsstyrelsen','0']],
  ['nyckS','Nyckelbiotoper (storskogsbruket)','GeodataportalVisaSkogsbruknyckelbiotop','','',['0','Skogsbruknyckelbiotop_Skogsstyrelsen']],
  ['natv','Objekt med naturvärden',['GeodataportalVisaObjektnaturvarde','GeodataportalVisaNaturvarde'],'','',['0','Objektnaturvarde_Skogsstyrelsen','Naturvarde_Skogsstyrelsen']],
  ['sump','Sumpskogar','GeodataportalVisaSumpskog','','',['Sumpskog_Skogsstyrelsen','0']],
  ['biot','Biotopskydd','GeodataportalVisaBiotopskydd','','',['Biotopskydd_Skogsstyrelsen','0']],
  ['nva','Naturvårdsavtal','GeodataportalVisaNaturvardsavtal','','',['Naturvardsavtal_Skogsstyrelsen','0']],
  // Skogliga grunddata via ArcGIS REST exportImage (samma tjänst som pcSKOG använder). Fungerar bara om tjänsten är öppen utan inloggning.
  ['mhojd','Medelhöjd (skogliga grunddata)', SKS_BILD+'SkogligaGrunddata_3_1/ImageServer/WMSServer', 'Medelhojd_rod', 'grundytevägd medelhöjd, låg till hög',[],['Medelhojd_rod','Medelhojd_gulrod','Medelhojd_gron']],
  ['vol','Volym (skogliga grunddata)', SKS_BILD+'SkogligaGrunddata_3_1/ImageServer/WMSServer', 'Volym_rod', 'm³sk/ha, lite till mycket',[],['Volym_rod','Volym_gron']],
  ['mdiam','Medeldiameter (skogliga grunddata)', SKS_BILD+'SkogligaGrunddata_3_1/ImageServer/WMSServer', 'Medeldiameter_rod', 'grundytevägd medeldiameter, klen till grov',[],['Medeldiameter_rod','Medeldiameter_gulrod','Medeldiameter_gron']],
  ['gy','Grundyta (skogliga grunddata)', SKS_BILD+'SkogligaGrunddata_3_1/ImageServer/WMSServer', 'Grundyta_rod', 'm²/ha, låg till hög',[],['Grundyta_rod','Grundyta_gulrod','Grundyta_gron']],
  // Jordbruksverkets INSPIRE-WMS (GeoServer)
  ['jbb','Jordbruksblock (senaste året)','https://epub.sjv.se/inspire/inspire/ows','','',['senaste_arslager_block','inspire:senaste_arslager_block','arslager_block'],null,'sjv']];
const wmsAdress=t=>/^https:/.test(t)?t:SKS_WMS+t+'/MapServer/WmsServer';
async function wmsLagerNamn(tjanst){
  // Läs lagernamnen ur GetCapabilities (sparas). Går det inte (t.ex. CORS) prövas de kända namnen.
  const nyckel='faltstodkarta.wmsnamn2.'+tjanst, sparat=localStorage.getItem(nyckel); if (sparat) return sparat.split(',');
  try { const r=await fetch(wmsAdress(tjanst)+'?request=GetCapabilities&service=WMS'); const x=new DOMParser().parseFromString(await r.text(),'text/xml');
    const namn=[...x.getElementsByTagName('Layer')].filter(l=>!l.getElementsByTagName('Layer').length).map(l=>{ const n=[...l.children].find(c=>c.tagName==='Name'); return n&&n.textContent.trim(); }).filter(Boolean);
    if (namn.length){ localStorage.setItem(nyckel, namn.join(',')); return namn; } } catch(e){}
  return [];
}
function sksVarianter(post, capsNamn){
  const [,,tj,stil,,namnLista,funktioner]=post, tjanster=[].concat(tj), ut=[];
  const q=o=>Object.entries(o).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&');
  for (const t of tjanster){ const wms=wmsAdress(t), rest=wms.replace('/arcgis/services/','/arcgis/rest/services/').replace(/\/W[Mm][Ss]Server$/,''), bild=/ImageServer/.test(wms);
    const namn=[...new Set([...(capsNamn[t]||[]), ...namnLista])];
    const r=(medStil)=>b=>rest+(bild?'/exportImage?':'/export?')+q(Object.assign({bbox:b.join(','),bboxSR:3006,imageSR:3006,size:'512,512',format:bild?'png':'png32',transparent:'true',f:'image'}, bild&&medStil&&stil?{renderingRule:JSON.stringify({rasterFunction:stil})}:{}));
    const v13=(n,st)=>b=>wms+'?'+q({service:'WMS',request:'GetMap',version:'1.3.0',layers:n,styles:st,crs:'EPSG:3006',bbox:[b[1],b[0],b[3],b[2]].join(','),width:512,height:512,format:'image/png',transparent:'true'});
    const v11=(n,st)=>b=>wms+'?'+q({service:'WMS',request:'GetMap',version:'1.1.1',layers:n,styles:st,srs:'EPSG:3006',bbox:b.join(','),width:512,height:512,format:'image/png',transparent:'true'});
    if (funktioner){ for (const f of funktioner) for (const m of ['Omdrev=2','']){ ut.push([t+'|rest|'+f+(m?'|'+m:''), b=>rest+'/exportImage?'+q(Object.assign({bbox:b.join(','),bboxSR:3006,imageSR:3006,size:'512,512',format:'png',transparent:'true',interpolation:'RSP_BilinearInterpolation',renderingRule:JSON.stringify({rasterFunction:f}),f:'image'}, m?{mosaicRule:JSON.stringify({where:m})}:{}, K.sksToken?{token:K.sksToken.t}:{}))]); } continue; }
    if (bild) ut.push([t+'|rest|stil', r(true)]);
    for (const n of namn){ if (stil) ut.push([t+'|13|'+n+'|stil', v13(n,stil)]); ut.push([t+'|13|'+n, v13(n,'')]); ut.push([t+'|11|'+n, v11(n,'')]); }
    if (!bild && /arcgis/.test(wms)) ut.push([t+'|rest', r(false)]); }
  return ut;
}
function SksLager(){ return L.TileLayer.extend({
  initialize(o){ L.TileLayer.prototype.initialize.call(this,'',o); const spar=localStorage.getItem('faltstodkarta.sksv2.'+o.lid); this._vi=Math.max(0,o.varianter.findIndex(v=>v[0]===spar)); this._fel=0; this._ok=false;
    this.on('tileload',()=>{ if(!this._ok){ this._ok=true; localStorage.setItem('faltstodkarta.sksv2.'+o.lid, o.varianter[this._vi][0]); } this._fel=0; });
    this.on('tileerror',()=>{ if(this._ok || ++this._fel<2) return; this._fel=0;
      if (this._vi < o.varianter.length-1){ this._vi++; this.redraw(); } else if(!this._meddelat){ this._meddelat=true; ktoast(o.namn+' kunde inte hämtas från Skogsstyrelsen just nu.'); } }); },
  getTileUrl(c){ const tb=this._tileCoordsToNwSe(c), crs=this._map.options.crs, a=crs.project(tb[0]), z=crs.project(tb[1]);
    return this.options.varianter[this._vi][1]([Math.min(a.x,z.x),Math.min(a.y,z.y),Math.max(a.x,z.x),Math.max(a.y,z.y)].map(x=>x.toFixed(2))); } }); }
// Inloggning hos Skogsstyrelsen för skogliga grunddata. Uppgifterna skrivs in av användaren och sparas bara på enheten
// (egen localStorage-nyckel, ingår inte i objekt, export eller säkerhetskopia).
const SKS_TOKEN_URL='https://geodata.skogsstyrelsen.se/arcgis/tokens/generateToken';
const sksInlogg=()=>{ try{ return JSON.parse(localStorage.getItem('faltstodkarta.sksinlogg')||'null'); }catch(e){ return null; } };
const kraverInlogg=post=>!!post[6];
async function sksHamtaToken(){
  // Svarar {ok:true} eller {fel:'text'}
  const inl=sksInlogg(); if (!inl) return {fel:'ingen inloggning'};
  if (K.sksToken && K.sksToken.exp > Date.now()+60000) return {ok:true};
  let sist='';
  for (const url of [SKS_TOKEN_URL, SKS_TOKEN_URL.replace('/arcgis/tokens/','/arcgis/sharing/rest/')]){
    try { const r=await fetch(url, {method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:new URLSearchParams({username:inl.u, password:inl.p, client:'referer', referer:location.origin+'/', expiration:'480', f:'json'})});
      const j=await r.json(); if (j.token){ K.sksToken={t:j.token, exp:j.expires||Date.now()+8*3600000}; return {ok:true}; }
      if (j.error && /token|credential|invalid|password|användar/i.test(j.error.message||'')) return {fel:'Skogsstyrelsen godkände inte inloggningen ('+j.error.message+')'};
      sist='Skogsstyrelsen godkände inte inloggningen'+(j.error&&j.error.message?' ('+j.error.message+')':''); }
    catch(e){ sist='servern tillåter inte inloggning från en webbapp (eller är inte nåbar just nu): '+(e.message||e); } }
  return {fel:sist};
}
async function wmsUppd(){
  const pa=navigator.onLine; K.wmsLager=K.wmsLager||{};
  for (const [id,namn,tjanst,stil] of WMS_LAGER){ const ska=pa && K.wmsPa.includes(id); let l=K.wmsLager[id];
    if (ska && !l){ const post=WMS_LAGER.find(w=>w[0]===id);
      if (kraverInlogg(post)){ const t=await sksHamtaToken(); if (!t.ok){ if(!K.sksMeddelat){ K.sksMeddelat=true; ktoast(namn+': '+(t.fel==='ingen inloggning'?'kräver inloggning hos Skogsstyrelsen (☰ → Inloggning Skogsstyrelsen).':t.fel)); } continue; } }
      const caps={}; if (!kraverInlogg(post)) for (const t of [].concat(tjanst)) caps[t]=await wmsLagerNamn(t); if (!K.wmsPa.includes(id)) continue;
      const SL=SksLager(); l=K.wmsLager[id]=new SL({lid:id, namn, varianter:sksVarianter(post,caps), tileSize:512, opacity:stil?0.6:0.8, zIndex:50, minZoom:7, maxZoom:21, updateWhenIdle:true, keepBuffer:0, className:'kwms'}); }
    if (l){ if (ska && !K.karta.hasLayer(l)) l.addTo(K.karta); else if (!ska && K.karta.hasLayer(l)) K.karta.removeLayer(l); } }
  attrUppd(); jbbTextUppd();
}
// Andra raden i avdelningens etikett: huggningsklass för skogsmark, annars ägoslaget i text (som en ägoslagsetikett i QGIS).
const SKOG_AG=['','1','91','92','93','7'];
function avdUnder(a){ const ag=String(a.agoslag||''); return SKOG_AG.includes(ag) ? (a.hkl||'') : (typeof agNamn==='function'?agNamn(ag):ag); }

// Ägoslag som text på jordbruksblocken: hämtas med WFS för det som syns (bara online, zoom >= 11, högst 300 block, en hämtning åt gången).
const JBB_TEXT_MINZ=11;
function jbbAgText(p){ const ks=Object.keys(p||{}); const k=ks.find(k=>/agoslag|ägoslag|markslag|markanv|land_?use|landcover|kategori|crop|grodtyp|grödtyp/i.test(k)); let v=k?String(p[k]??''):''; if(!v) return '';
  const m={AKER:'Åker','ÅKER':'Åker',BETE:'Bete',BETESMARK:'Bete',SLATTERANG:'Slåtteräng','SLÅTTERÄNG':'Slåtteräng'}; const u=v.toUpperCase().replace(/MARK$/,'MARK'); return m[u]||m[u.replace(/MARK$/,'')]||v.charAt(0).toUpperCase()+v.slice(1).toLowerCase(); }
function jbbPunkt(g){ // geometri från WFS (EPSG:3006). Skydd om axlarna kommer som N,E.
  const sw=c=>c[0]>3e6?[c[1],c[0]]:c; const fix=r=>r.map(sw);
  if (g.type==='Polygon') g={type:'Polygon',coordinates:g.coordinates.map(fix)}; else if (g.type==='MultiPolygon') g={type:'MultiPolygon',coordinates:g.coordinates.map(pp=>pp.map(fix))}; else return null;
  try { return etikettPunkt(g); } catch(e){ return null; } }
async function jbbTextUppd(){
  if (!K) return; const pa=navigator.onLine && K.wmsPa.includes('jbb') && K.jbbText!==false && K.karta.getZoom()>=JBB_TEXT_MINZ;
  if (!K.jbbEtik) K.jbbEtik=L.layerGroup().addTo(K.karta);
  if (!pa || K.jbbStopp){ K.jbbEtik.clearLayers(); K.jbbVy=null; return; }
  const b=K.karta.getBounds(), a=franLL(b.getSouthWest()), z=franLL(b.getNorthEast());
  if (K.jbbVy && a[0]>=K.jbbVy[0] && a[1]>=K.jbbVy[1] && z[0]<=K.jbbVy[2] && z[1]<=K.jbbVy[3]) return; // redan hämtat för en större yta
  const dx=(z[0]-a[0])*0.3, dy=(z[1]-a[1])*0.3, box=[a[0]-dx,a[1]-dy,z[0]+dx,z[1]+dy].map(v=>Math.round(v));
  if (K.jbbHamt) K.jbbHamt.abort(); const ac=K.jbbHamt=new AbortController();
  const spar=localStorage.getItem('faltstodkarta.sksv2.jbb')||'', lag=(spar.split('|')[2])||'senaste_arslager_block';
  // Flera sätt att fråga GeoServer (WFS-version, lagernamn med/utan arbetsyta). Det som fungerar sparas.
  const q=o=>'https://epub.sjv.se/inspire/inspire/ows?'+Object.entries(o).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&');
  const namn=[lag, ...(lag.includes(':')?[lag.split(':').pop()]:['inspire:'+lag])];
  const varianter=[];
  for (const n of namn){
    varianter.push(['10|'+n, ()=>q({service:'WFS',version:'1.0.0',request:'GetFeature',typeName:n,srsName:'EPSG:3006',bbox:box.join(','),maxFeatures:300,outputFormat:'application/json'})]);
    varianter.push(['20|'+n, ()=>q({service:'WFS',version:'2.0.0',request:'GetFeature',typeNames:n,srsName:'urn:ogc:def:crs:EPSG::3006',bbox:[box[1],box[0],box[3],box[2]].join(',')+',urn:ogc:def:crs:EPSG::3006',count:300,outputFormat:'application/json'})]);
    varianter.push(['11|'+n, ()=>q({service:'WFS',version:'1.1.0',request:'GetFeature',typeName:n,srsName:'EPSG:3006',bbox:box.join(',')+',EPSG:3006',maxFeatures:300,outputFormat:'json'})]); }
  const sparV=localStorage.getItem('faltstodkarta.jbbwfs'); varianter.sort((x,y)=>(y[0]===sparV)-(x[0]===sparV));
  let fel='', j=null;
  for (const [vid,u] of (K.jbbVid ? varianter.filter(v=>v[0]===K.jbbVid) : varianter)){
    try { const r=await fetch(u(),{signal:ac.signal}); const t=await r.text(); if (ac!==K.jbbHamt) return;
      if (!r.ok){ fel='HTTP '+r.status; continue; }
      try { j=JSON.parse(t); } catch(e){ fel=(t.match(/<(?:ows:)?ExceptionText>([^<]{0,140})/)||t.match(/<ServiceException[^>]*>\s*([^<]{0,140})/)||[,'svaret var inte JSON'])[1].trim(); j=null; continue; }
      K.jbbVid=vid; localStorage.setItem('faltstodkarta.jbbwfs', vid); break;
    } catch(e){ if (e.name==='AbortError') return; fel=e.message||'nätverksfel'; if (e instanceof TypeError) break; } }
  if (!j){ K.jbbVid=null; if(!K.jbbFel){ K.jbbFel=true; ktoast(/load failed|failed to fetch|networkerror/i.test(fel) ? 'Jordbruksverket tillåter inte att appen hämtar ägoslagen direkt. Läs in jordbruksblocken som fil i kartpaketet (se ?-hjälpen), så visas ägoslaget även utan nät.' : 'Ägoslagstexten för jordbruksblocken kunde inte hämtas ('+fel+').'); } if (/load failed|failed to fetch|networkerror/i.test(fel)) K.jbbStopp=true; return; }
  K.jbbEtik.clearLayers(); K.jbbVy=box; let n=0;
  const fs=j.features||[];
  for (const f of fs){ const t=jbbAgText(f.properties); if(!t||!f.geometry) continue; const pq=jbbPunkt(f.geometry); if(!pq) continue; n++;
    L.marker(tillLL(pq),{interactive:false, icon:L.divIcon({className:'ketikett kjbbtext', html:'<span>'+esc(t)+'</span>', iconSize:[0,0]})}).addTo(K.jbbEtik); }
  if (fs.length && !n && !K.jbbFaltVarn){ K.jbbFaltVarn=true; ktoast('Jordbruksblocken saknar ägoslagsfält. Fält: '+Object.keys(fs[0].properties||{}).slice(0,10).join(', ')); }
  K.jbbFel=false;
}

// Tryck i kartan när jordbruksblocken är tända: fråga Jordbruksverket (GetFeatureInfo) om blocket på punkten.
async function jbbInfo(ll){
  if (!navigator.onLine || !K.wmsPa.includes('jbb') || !K.wmsLager || !K.wmsLager.jbb) return;
  const m=K.karta, sz=m.getSize(), b=m.getBounds(), a=franLL(b.getSouthWest()), z=franLL(b.getNorthEast()), pt=m.latLngToContainerPoint(ll);
  const spar=localStorage.getItem('faltstodkarta.sksv2.jbb')||'', lag=(spar.split('|')[2])||'senaste_arslager_block';
  const q=fmt=>'https://epub.sjv.se/inspire/inspire/ows?'+Object.entries({service:'WMS',request:'GetFeatureInfo',version:'1.3.0',layers:lag,query_layers:lag,styles:'',crs:'EPSG:3006',bbox:[a[1],a[0],z[1],z[0]].join(','),width:sz.x,height:sz.y,i:Math.round(pt.x),j:Math.round(pt.y),info_format:fmt,feature_count:3}).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&');
  const pop=L.popup({maxWidth:260, autoPan:false}).setLatLng(ll).setContent('Jordbruksblock: hämtar…').openOn(m);
  try { const r=await fetch(q('application/json')); const j=await r.json(); const f=(j.features||[]);
    if (!f.length){ pop.setContent('Inget jordbruksblock här.'); return; }
    pop.setContent(f.map(x=>{ const p=x.properties||{}, ks=Object.keys(p);
      const ag=ks.find(k=>/agoslag|ägoslag|markslag|markanv/i.test(k)), id=ks.find(k=>/blockid|^block/i.test(k)), ar=ks.find(k=>/areal|area|ha$/i.test(k));
      const rader=ag||id ? [ag&&['Ägoslag',p[ag]], id&&['Block',p[id]], ar&&['Areal',p[ar]]].filter(Boolean) : ks.filter(k=>!/geom|shape|fid/i.test(k)).slice(0,6).map(k=>[k,p[k]]);
      return '<b>Jordbruksblock</b><br>'+rader.map(([k,v])=>esc(k)+': <b>'+esc(String(v))+'</b>').join('<br>'); }).join('<hr>'));
  } catch(e){ pop.setContent('Uppgifterna kunde inte läsas direkt i appen. <a href="'+q('text/html')+'" target="_blank" rel="noopener">Öppna blockets uppgifter</a>'); }
}
// Tryck i kartan när ett av Skogsstyrelsens vektorlager är tänt (t.ex. avverkningsanmälningar):
// visar objektets uppgifter, med datumet då anmälan kom in först. ArcGIS REST identify, annars WMS GetFeatureInfo som länk.
const SKS_INFO=['avv','utf','nyck','nyckS','natv','sump','biot','nva'];
const datumV=v=>{ if(v==null||v==='') return ''; if(typeof v==='number' && v>1e11) return new Date(v).toLocaleDateString('sv-SE'); const t=String(v); if(/^\d{12,}$/.test(t)) return new Date(+t).toLocaleDateString('sv-SE'); const m=t.match(/^(\d{4}-\d{2}-\d{2})/); if(m) return m[1]; const m2=t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m2? m2[3]+'-'+m2[1].padStart(2,'0')+'-'+m2[2].padStart(2,'0') : t; };
async function sksInfo(ll){
  if (!navigator.onLine || !K.wmsPa) return; const pa=SKS_INFO.filter(id=>K.wmsPa.includes(id)); if(!pa.length) return;
  const m=K.karta, sz=m.getSize(), b=m.getBounds(), a=franLL(b.getSouthWest()), z=franLL(b.getNorthEast()), p=franLL(ll), pt=m.latLngToContainerPoint(ll);
  const pop=L.popup({maxWidth:280, autoPan:false}).setLatLng(ll).setContent('Hämtar uppgifter från Skogsstyrelsen…').openOn(m);
  const delar=[], lankar=[];
  for (const id of pa){ const post=WMS_LAGER.find(x=>x[0]===id); if(!post) continue;
    const spar=(localStorage.getItem('faltstodkarta.sksv2.'+id)||'').split('|'), tj=spar[0]||[].concat(post[2])[0], wms=wmsAdress(tj), rest=wms.replace('/arcgis/services/','/arcgis/rest/services/').replace(/\/W[Mm][Ss]Server$/,'');
    const q=o=>Object.entries(o).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&');
    try { const r=await fetch(rest+'/identify?'+q({geometry:p[0].toFixed(1)+','+p[1].toFixed(1), geometryType:'esriGeometryPoint', sr:3006, layers:'visible', tolerance:6, mapExtent:[a[0],a[1],z[0],z[1]].map(x=>x.toFixed(1)).join(','), imageDisplay:sz.x+','+sz.y+',96', returnGeometry:false, f:'json'}));
      const j=await r.json(); if (j.error) throw new Error(j.error.message||'fel');
      (j.results||[]).slice(0,4).forEach(x=>{ const at=x.attributes||{}, ks=Object.keys(at).filter(k=>!/^(objectid|fid|shape|shape[._]|globalid|gml_id|st_area|st_length)/i.test(k) && at[k]!=null && at[k]!=='' && at[k]!=='Null');
        const dk=ks.find(k=>/inkom|inkommen|anm.*dat|registr/i.test(k)) || ks.find(k=>/datum|date|dat$/i.test(k));
        const rader=(dk?[[id==='avv'?'Inskickad':dk, datumV(at[dk]), 1]]:[]).concat(ks.filter(k=>k!==dk).slice(0,7).map(k=>[k, /datum|date|dat$/i.test(k)?datumV(at[k]):at[k]]));
        delar.push('<b>'+esc(post[1])+'</b><br>'+rader.map(([k,v,f])=>esc(k)+': '+(f?'<b style="font-size:15px">':'<b>')+esc(String(v))+'</b>').join('<br>')); });
    } catch(e){ const lag=spar[2]||(post[5]||[])[0]||'0';
      lankar.push('<a href="'+wms+'?'+q({service:'WMS',request:'GetFeatureInfo',version:'1.3.0',layers:lag,query_layers:lag,styles:'',crs:'EPSG:3006',bbox:[a[1],a[0],z[1],z[0]].join(','),width:sz.x,height:sz.y,i:Math.round(pt.x),j:Math.round(pt.y),info_format:'text/html'})+'" target="_blank" rel="noopener">'+esc(post[1])+'</a>'); } }
  if (delar.length) pop.setContent(delar.join('<hr>')+(lankar.length?'<hr>Öppna i webbläsaren: '+lankar.join(', '):''));
  else if (lankar.length) pop.setContent('Uppgifterna kunde inte läsas direkt i appen. Öppna i webbläsaren: '+lankar.join(', '));
  else m.closePopup(pop);
}
const kortV=v=>v.replace(/^https:.*Publikt\//,'');
async function sksTest(){
  const ut=K.el.querySelector('.ksksTest'); if(!ut) return; if(!navigator.onLine){ ut.innerHTML='<p class="mut">Ingen nätanslutning.</p>'; return; }
  const c=franLL(K.karta.getCenter()), b=[c[0]-1000,c[1]-1000,c[0]+1000,c[1]+1000].map(x=>x.toFixed(0));
  const bild=u=>new Promise(r=>{ const im=new Image(), t=setTimeout(()=>{ im.src=''; r('tidsgräns'); },10000); im.onload=()=>{ clearTimeout(t); r(im.naturalWidth>1?'ok':'tom bild'); }; im.onerror=()=>{ clearTimeout(t); r('fel'); }; im.src=u; });
  const rader=[]; const visa=()=>{ ut.innerHTML='<div style="font-size:13px;line-height:1.35;word-break:break-all">'+rader.join('')+'</div>'; };
  let tok=null;
  for (const post of WMS_LAGER){ const [id,namn,tj]=post; rader.push('<p><b>'+esc(namn)+'</b>: prövar…</p>'); visa();
    if (kraverInlogg(post)){ if (!tok) tok=await sksHamtaToken(); if (!tok.ok){ rader[rader.length-1]='<p><b>'+esc(namn)+'</b>: '+(tok.fel==='ingen inloggning'?'kräver inloggning (fyll i under Inloggning Skogsstyrelsen)':'✗ inloggningen fungerade inte: '+esc(tok.fel))+'</p>'; visa(); continue; } }
    const caps={}; for (const t of [].concat(tj)) caps[t]=await wmsLagerNamn(t);
    const vs=sksVarianter(post,caps); let hit=null, forsta='';
    for (const [vid,f] of vs){ const u=f(b), r=await bild(u); if (r==='ok'){ hit=vid; break; }
      if(!forsta){ forsta=vid.replace(/^https:.*Publikt\//,'')+' → '+r; try { const svar=await fetch(u); const typ=svar.headers.get('content-type')||''; forsta+=' (HTTP '+svar.status+', '+typ+(/xml|html|json|text/.test(typ)?': '+(await svar.text()).replace(/\s+/g,' ').slice(0,160):'')+')'; } catch(e){ forsta+=' (svaret kan inte läsas: '+(e.message||e)+')'; } } }
    if (hit){ localStorage.setItem('faltstodkarta.sksv2.'+id, hit); if (K.wmsLager&&K.wmsLager[id]){ K.karta.removeLayer(K.wmsLager[id]); delete K.wmsLager[id]; } }
    rader[rader.length-1]='<p><b>'+esc(namn)+'</b>: '+(hit?'✓ fungerar ('+esc(hit.replace(/^https:.*Publikt\//,''))+')':'✗ fungerar inte. Första försöket: '+esc(forsta))+'</p>'; visa(); }
  rader.push('<p class="mut">Ta gärna en skärmbild av listan och skicka den.</p>'); visa(); wmsUppd();
}
window.addEventListener('online', ()=>{ if(K){ osmUppd(); wmsUppd(); } }); window.addEventListener('offline', ()=>{ if(K){ osmUppd(); wmsUppd(); } });

function kartaVisa(m){
  m.innerHTML='';
  if (typeof L==='undefined'){ m.innerHTML='<section class="card"><p>Kartan kunde inte laddas. Öppna appen med nät en gång och försök igen.</p></section>'; return; }
  if (!K) kartaSkapa(m); else { m.appendChild(K.el); setTimeout(gpsAterupta, 0); }
  K.ytor=null; // objektet kan ha ändrats utanför kartan
  kartaLayout();
  K.karta.invalidateSize();
  ritaAvdLager(); ritaVerktyg();
}
function kartaLayout(){ if(K) kartaLayoutEl(K.el); }
function kartaLayoutEl(el){ const h=document.querySelector('header'), n=document.querySelector('nav');
  el.style.top=(h?h.getBoundingClientRect().bottom:0)+'px'; el.style.bottom=(n?n.getBoundingClientRect().height:0)+'px'; }
window.addEventListener('resize', ()=>{ if(vy.sida==='karta'){ kartaLayout(); K&&K.karta.invalidateSize(); } });

function kartaSkapa(m){
  const el=document.createElement('div'); el.id='kartvy'; m.appendChild(el); kartaLayoutEl(el);
  el.innerHTML=`<div id="kartan"></div><div class="kknappar"><button data-k="gps" aria-label="Min position" title="Min position">◎</button><button data-k="lager" aria-label="Lager och import" title="Lager">☰</button><button data-k="bakgrund" aria-label="Byt bakgrundskarta" title="Byt bakgrundskarta (t.ex. ortofoto/topografisk)" hidden>▦</button></div><div class="kkors" hidden>+</div><div class="kinfo" hidden></div><div class="kram" hidden></div><div class="kverktyg"></div><div class="kpanel" hidden></div>`;
  // Alla vektorlager ritas på EN canvas. Två canvas-lager ovanpå varandra gör att den övre tar alla tryck (ytorna gick inte att välja efter ritning).
  const rend=L.canvas({tolerance: pekskarm()?14:6});
  const karta = L.map(el.querySelector('#kartan'), {crs:skapaCRS(), preferCanvas:true, renderer:rend, attributionControl:false, minZoom:0, maxZoom:21, zoomControl:!('ontouchstart' in window), center:[62,16], zoom:2});
  el.querySelector('#kartan').style.position='absolute';
  K = {el, karta, jbbText: localStorage.getItem('faltstodkarta.jbbtext')!=='0', etikAg: localStorage.getItem('faltstodkarta.etikag')!=='0', paket:[], lagerPaket:{}, avdGrupp:L.layerGroup().addTo(karta), ytGrupp:L.layerGroup().addTo(karta), etiketter:L.layerGroup().addTo(karta), ritGrupp:L.layerGroup().addTo(karta), gpsGrupp:L.layerGroup().addTo(karta),
    lage:'normal', valdAvd:null, valdYta:null, valdLinje:null, ytor:null, hist:[], redHist:[], red:null, ltyp:+(localStorage.getItem('faltstodkarta.ltyp')||53), fyll:+(localStorage.getItem('faltstodkarta.fyll2')??0.4), bakgrund:localStorage.getItem('faltstodkarta.bakgrund'), osmPa:localStorage.getItem('faltstodkarta.osm')!=='0', webbBg: localStorage.getItem('faltstodkarta.webbbg') || (localStorage.getItem('faltstodkarta.osm')!=='0'?'osm':'av'), visaYtor:localStorage.getItem('faltstodkarta.ytor')!=='0', visaFoton:localStorage.getItem('faltstodkarta.fotokarta')==='1', wmsPa:(()=>{ try{ return JSON.parse(localStorage.getItem('faltstodkarta.wms')||'[]'); }catch(e){ return []; } })(), rend, pts:[], gps:null, gpsWatch:null, folj:false, bekr:null, fastLage:localStorage.getItem('faltstodkarta.fast')||'normal', tryck:!pekskarm(), valtHorn:null, sikt:null, siktFast:null};
  try { const v=JSON.parse(localStorage.getItem('faltstod.kartvy')); if(v) karta.setView(v.c, v.z); } catch(e){}
  karta.on('zoomend', ()=>{ if (K.paket.some(p=>p.rutBoxar)) visaLagerPaket(); });
  karta.on('move', ()=>{ if (K.ramPa) ramFolj(); });
  karta.on('moveend', ()=>{ clearTimeout(K.jbbT); K.jbbT=setTimeout(jbbTextUppd, 400); });
  karta.on('moveend', ()=>{ localStorage.setItem('faltstod.kartvy', JSON.stringify({c:karta.getCenter(), z:karta.getZoom()}));
    // Etiketterna ritas för en marginal runt skärmen, så små förflyttningar (t.ex. när kartan följer GPS:en) behöver ingen omritning.
    const v=K.etikettVy, sz=karta.getSize(); if (v && v.z===karta.getZoom() && karta.latLngToContainerPoint(v.c).distanceTo(sz.divideBy(2)) < Math.min(sz.x,sz.y)*0.25) return;
    ritaEtiketter(); });
  karta.on('move', ()=>{ if(K.lage==='rita'||K.lage==='andra'||K.lage==='mat') uppdSikte(); if(K.lage==='mat') ritaMat(); if(K.lopande==='sikte') lopandeSikte(); });
  karta.on('click', e=>{ if(K.lage==='mat'){ matPunkt(fast(franLL(e.latlng))); return; } if(K.lage==='normal'){ jbbInfo(e.latlng); sksInfo(e.latlng); } if(K.lage==='rita'){ if(K.tryck) ritaPunkt(fast(franLL(e.latlng))); } else if(K.lage==='normal' && (K.valdAvd||K.valdYta)){ K.valdAvd=null; K.valdYta=null; ritaAvdLager(); ritaVerktyg(); } else if(K.lage==='redigera' && K.valdPkYta && !K.valdLinje && !K.valdText && vaxlaSkifte(franLL(e.latlng))){ } else if(K.lage==='redigera' && (K.valdLinje||K.valdText||K.valdPkYta)){ K.valdLinje=null; textKlar(); valjPkYta(null); ritaAvdLager(); ritaEtiketter(); ritaVerktyg(); } else if(K.lage==='redigera'){ valjPkYta(pkYtaVid(franLL(e.latlng))); ritaVerktyg(); } });
  karta.on('dragstart', ()=>{ if(K.folj){ K.folj=false; gpsKnapp(); vakenUppd(); } });
  osmUppd(); if (K.wmsPa.length) wmsUppd(); if (K.visaFoton) ritaFotoLager();
  { const pn=el.querySelector('.kpanel'), kn=el.querySelector('[data-k="lager"]');
    const upp=()=>{ const oppen=!pn.hidden; kn.textContent=oppen?'✕':'☰'; kn.classList.toggle('on',oppen); kn.setAttribute('aria-label', oppen?'Stäng menyn':'Lager och import'); kn.title=oppen?'Stäng':'Lager'; };
    new MutationObserver(upp).observe(pn,{attributes:true, attributeFilter:['hidden']}); upp(); }
  laddaPaket().then(()=>{ if(!localStorage.getItem('faltstod.kartvy')) zoomaAllt(); });
  el.addEventListener('click', kartKlick);
  el.addEventListener('change', kartAndring);
  el.addEventListener('toggle', e=>{ const id=e.target&&e.target.id; if(id==='paketDet') K.paketOppen=e.target.open; else if(id==='sksDet'||id==='sjvDet'){ K.detOppen=K.detOppen||{}; K.detOppen[id]=e.target.open; } }, true);
  el.addEventListener('input', e=>{ if (e.target.dataset.kf==='textT'){ const x=(S.texter||[]).find(y=>y.id===K.valdText); if(x){ x.t=e.target.value.slice(0,80); clearTimeout(K.textT); K.textT=setTimeout(()=>{ spara(); ritaEtiketter(); }, 250); } } });
}
function zoomaAllt(){ const b=L.latLngBounds([]);
  S.avd.forEach(a=>{ if(a.geom){ const x=geomBox(a.geom); b.extend(tillLL([x[0],x[1]])); b.extend(tillLL([x[2],x[3]])); } });
  if (!b.isValid()) K.paket.forEach(p=>{ b.extend(tillLL([p.box[0],p.box[1]])); b.extend(tillLL([p.box[2],p.box[3]])); });
  if (b.isValid()) K.karta.fitBounds(b, {padding:[20,20]}); }

// ---- Kartpaket i kartan ----
async function laddaPaket(){
  const lista = await paketAlla();
  for (const id of Object.keys(K.lagerPaket)) if(!lista.find(p=>p.id===id)){ K.lagerPaket[id].forEach(l=>K.karta.removeLayer(l)); delete K.lagerPaket[id]; }
  K.paket = lista.sort((a,b)=>a.skapad-b.skapad);
  K.paket.forEach((p,i)=>{
    if (K.lagerPaket[p.id]) return;
    const lager=[];
    if (p.rutor){ const RL=RutLager(); const rl=new RL({pid:p.id, graKant:!p.kantPng, minNativeZoom:p.minZ, maxNativeZoom:p.maxZ, maxZoom:21, bounds:L.latLngBounds(tillLL([p.box[0],p.box[1]]), tillLL([p.box[2],p.box[3]])), zIndex:1+i}); rl._raster=true; lager.push(rl);
      // Ortofoto i flera rutor (t.ex. från Lantmäteriets STAC): visa rutnätet i översikten, som i Fjällkartan.
      if (p.rutBoxar){ const rg=L.featureGroup(); p.rutBoxar.forEach(b=>L.polygon([[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]]].map(tillLL),{renderer:K.rend, color:'#c62828', weight:1.2, fill:true, fillColor:'#c62828', fillOpacity:0.06, interactive:false}).addTo(rg)); rg._rutnat=true; lager.push(rg); } }
    (p.lager||[]).forEach(l=>{ if (l.iObjekt) return; // linjer som lagts in i objektet ritas och ändras där
      const g=L.featureGroup();
      if (l.roll==='text' && l.textF){ const f=l.textF; g._texter=l.obj.map(o=>{ const q=o.g.type==='Point'?o.g.coordinates:(o.g.coordinates||[])[0]; return q && o.p[f.t]!=null && o.p[f.t]!=='' ? {ll:tillLL(q), t:String(o.p[f.t]), m:textM(f.s?o.p[f.s]:null), rot:+(f.r?o.p[f.r]:0)||0} : null; }).filter(Boolean); g._lager=l; lager.push(g); return; }
      const tema=l.roll==='tema';
      l.obj.forEach(o=>{ const ll=geomLL(o.g); const st={renderer:K.rend, color:l.farg, weight:l.roll==='avd'||tema?2.5:2, fill:tema, fillColor:l.farg, fillOpacity:0.22, interactive:false, dashArray:l.roll==='avd'?'6 4':null};
        if (o.g.type.includes('Polygon')) L.polygon(ll, st).addTo(g); else if (o.g.type.includes('Line')) L.polyline(ll, st).addTo(g); else (o.g.type==='Point'?[ll]:ll).forEach(q=>L.circleMarker(q,{renderer:K.rend,radius:4,color:l.farg,interactive:false}).addTo(g)); });
      g._etikett = l.etikett ? l.obj.filter(o=>o.p && o.p[l.etikett]!=null && o.p[l.etikett]!=='').map(o=>({ll:tillLL(etikettPunkt(o.g)), t:/agoslag|ägoslag/i.test(l.etikett)?jbbAgText({agoslag:o.p[l.etikett]}):String(o.p[l.etikett])})) : [];
      g._lager=l; lager.push(g); });
    K.lagerPaket[p.id]=lager;
  });
  visaLagerPaket(); ritaEtiketter(); ritaVerktyg();
}
// Bakgrundskartor: finns flera ikryssade kartpaket med bild (t.ex. ortofoto och topografisk karta) visas en i taget,
// och knappen ▦ på kartan växlar mellan dem. Vektorlager (gränser) visas alltid.
function bakgrunder(){ return K.paket.filter(p=>!p.dold && p.rutor); }
function aktivBakgrund(){ const b=bakgrunder(); if(b.length<2) return null; return b.find(p=>p.id===K.bakgrund) || b[b.length-1]; }
function bakgrundNamn(p){ return p.namn + (p.rasterNamn && p.rasterNamn!==p.namn ? ' ('+p.rasterNamn+')' : ''); }
function visaLagerPaket(){
  const akt=aktivBakgrund();
  K.paket.forEach(p=>K.lagerPaket[p.id].forEach(l=>{ const syns = !p.dold && !(l._lager && l._lager.dold) && (!l._raster || !akt || akt.id===p.id) && (!l._rutnat || K.karta.getZoom()<9);
    if(!syns) K.karta.removeLayer(l); else if(!K.karta.hasLayer(l)) l.addTo(K.karta); }));
  const kn=K.el.querySelector('[data-k="bakgrund"]'); if(kn) kn.hidden=!akt;
}
function bytBakgrund(){
  const b=bakgrunder(); if(b.length<2) return; const akt=aktivBakgrund(), i=b.indexOf(akt), ny=b[(i+1)%b.length];
  K.bakgrund=ny.id; localStorage.setItem('faltstodkarta.bakgrund', ny.id); visaLagerPaket();
  ktoast('Bakgrund: '+bakgrundNamn(ny)+' ('+(b.indexOf(ny)+1)+' av '+b.length+')');
}
// pcSKOG:s textklasser: fältet Size → textstorlek i meter (stilfilen "Texter"), och tillbaka vid export.
const TEXT_KLASS=[[25,6],[35,8],[45,10],[55,12],[65,14],[80,16],[115,20],[Infinity,30]];
const TEXT_SIZE={6:20,8:30,10:40,12:50,14:60,16:70,20:100,30:150};
const textM = s => { s=+s; return s>0 ? TEXT_KLASS.find(k=>s<k[0])[1] : 10; };
function ritaEtiketter(){
  if(!K) return; K.etiketter.clearLayers(); const z=K.karta.getZoom(), b=K.karta.getBounds().pad(0.5); let n=0;
  K.etikettVy={c:K.karta.getCenter(), z};
  // Texter (pcSKOG: Label, Size = storlek i meter i terrängen, Rotation i radianer, texten till höger om punkten).
  let nt=0; const mpp=mPerPx();
  const tx=(ll,t,m,rot,id)=>{ const px=m/mpp; if(px<5 || nt>500 || !b.contains(ll)) return; nt++;
    const red=!!id && K.lage==='redigera', mk=L.marker(ll,{interactive:red, keyboard:false, icon:L.divIcon({className:'ktext'+(red?' kred':'')+(id&&id===K.valdText?' vald':''), html:`<span style="font-size:${Math.min(px,160).toFixed(1)}px;transform:translateY(-50%) rotate(${(-rot).toFixed(4)}rad)">${esc(t||'(text)')}</span>`, iconSize:[0,0]})});
    if (red) mk.on('click', ev=>{ L.DomEvent.stopPropagation(ev); K.valdText=id; K.valdLinje=null; K.bekr=null; ritaAvdLager(); ritaVerktyg(); });
    mk.addTo(K.etiketter); };
  for (const p of K.paket){ if(p.dold) continue; for (const l of K.lagerPaket[p.id]||[]) if(!(l._lager&&l._lager.dold)) for (const e of l._texter||[]) tx(e.ll,e.t,e.m,e.rot); }
  (S.texter||[]).forEach(x=>tx(tillLL([x.e,x.n]), x.t, textM(x.size), x.rot||0, x.id));
  if (z>=10) for (const p of K.paket){ if(p.dold) continue; for (const l of K.lagerPaket[p.id]||[]) if(!(l._lager&&l._lager.dold)) for (const e of l._etikett||[]){ if(n>300) break; if(b.contains(e.ll)){ n++; L.marker(e.ll,{interactive:false, icon:L.divIcon({className:'ketikett', html:'<span>'+esc(e.t)+'</span>', iconSize:[0,0]})}).addTo(K.etiketter); } } }
  if (z>=11) (K.ytor||[]).forEach(y=>{ if(y.avd || !b.intersects(L.latLngBounds(tillLL([y.b[0],y.b[1]]),tillLL([y.b[2],y.b[3]])))) return; L.marker(tillLL(inrePunkt(y.g)),{interactive:false, icon:L.divIcon({className:'kavdnr', html:'<span class="tomnr">?</span>', iconSize:[0,0]})}).addTo(K.etiketter); });
  S.avd.forEach(a=>{ if(!a.geom) return; L.marker(tillLL(a.idPos||etikettPunkt(a.geom)),{interactive:false, icon:L.divIcon({className:'kavdnr'+(K.valdAvd===a.id?' vald':''), html:'<span'+(a.nr?'':' class="tomnr"')+'>'+esc(a.nr||'?')+(K.etikAg!==false&&avdUnder(a)?'<small>'+esc(avdUnder(a))+'</small>':'')+'</span>', iconSize:[0,0]})}).addTo(K.etiketter); });
}

// ---- Färg efter huggningsklass och ägoslag (som i pcSKOG) ----
const HKL_FARG = [['K1','Kalmark K1','#e6a3a3'],['K2','Kalmark K2','#ff7e80'],['R1','Röjningsskog R1','#c4dcf7'],['R2','Röjningsskog R2','#99c5f2'],['G1','Gallringsskog G1','#8af389'],['G2','Gallringsskog G2','#52cf55'],['S1','Slutavverkning S1','#c9c9c9'],['S2','Slutavverkning S2','#a6a6a6'],['S3','Slutavverkning S3','#7c7c7c'],['E','Ej åtgärd (E1–E3)','#8fb08a']];
// Övrig mark färgas som pcSKOG:s ytteman ("Ytor, redigering", fältet Tema): [BM-ägoslag, namn, färg, pcSKOG Tema].
const AG_FARG = [[['41','42'],'Inägomark (åker, bete)','#f0ec97',104],[['51','52','53','54','55'],'Övrig landareal (tomt m.m.)','#ffd33c',105],[['6'],'Vatten','#24c8c4',106],[['2'],'Myr','#d39d76',102],[['3'],'Berg','#dfdfdf',103],[['8'],'Fjäll','#baba74',108]];
// pcSKOG Tema för ytor och motsvarande BM-ägoslag (skogsmark 101 = PG, fjällbarrskog 107).
const TEMA_AG = {101:'1',102:'2',103:'3',104:'41',105:'55',106:'6',107:'7',108:'8'};
const temaFor = a => { const ag=String(a.agoslag||'1'); const f=AG_FARG.find(x=>x[0].includes(ag)); return f ? f[3] : ag==='7' ? 107 : 101; };
const AVD_FARG_TOM = '#c4ffc4'; // skogsmark utan huggningsklass: pcSKOG:s färg för skogsmark (Tema 101)
const TEMA_FARG = ['#e53935','#8e24aa','#1e88e5','#00a383','#ff7a00','#6d4c41','#e6c300','#3949ab','#d81b60','#43a047'];
function avdFarg(a){
  const ag=String(a.agoslag||'1'), f=AG_FARG.find(x=>x[0].includes(ag)); if (f) return f[2];
  const h=String(a.hkl||''); if(!h) return ag==='7' ? '#008080' : AVD_FARG_TOM;
  const m=HKL_FARG.find(x=>x[0]===h.slice(0,2)) || HKL_FARG.find(x=>x[0]===h[0]); return m?m[2]:AVD_FARG_TOM;
}
function farglista(){
  const rad=(f,t)=>`<span><i style="background:${f}"></i>${esc(t)}</span>`;
  return `<div class="kfarg">${HKL_FARG.map(x=>rad(x[2],x[1])).join('')}${AG_FARG.map(x=>rad(x[2],x[1])).join('')}${rad(AVD_FARG_TOM,'Skog utan huggningsklass')}</div>`;
}

// ---- Linjer och ytor (som i pcSKOG) ----
// Objektets karta består av linjer med linjetyp (S.linjer = [{id, kod, c:[[E,N],...]}]).
// Ytorna byggs av linjerna ("Återskapa ytor") och kopplas till avdelningar med avdelningens ID-punkt (a.idPos),
// som avd-ID i pcSKOG. a.geom och a.arealKarta räknas fram ur ytan.
// [kod, namn, färg, bredd, streckning, kantfärg] – stil som i pcSKOG: avdelning svart prickad, ägoslag svart heldragen,
// traktorväg svart streckad, fastighet orangeröd streckad, allmän väg orange dubbellinje.
// Linjetyper som i pcSKOG:s stilfil (TatukGIS "Linjer, redigering"): [kod, namn, färg, bredd px, streck, kantfärg, extra kantbredd].
// Färger och streck från stilfilen. Bredderna är något grövre än i pcSKOG så att linjerna syns på ortofoto i fält.
const LTYP = [
  [53,'Avdelning','#111111',2.5,'2 5',null],[51,'Ägoslag','#111111',2,null,null],[16,'Fastighet','#cf4205',2.5,'12 7',null],
  [41,'Bäck/dike','#0000ff',2,null,null],[23,'Traktorväg','#111111',2.5,'9 6',null],[29,'Normalväg','#ffa953',2.5,null,'#000000',2],
  [21,'Allmän väg','#ffa953',4.5,null,'#000000',2.5],[25,'Stig','#111111',1.8,'9 6',null],
  [54,'Avdelning (54)','#111111',2.5,'2 5',null],[42,'Strandlinje','#0000ff',3,null,null],[22,'Huvudväg','#ffa953',3.5,null,'#000000',1.5],
  [27,'Nollväg','#ffa953',2.5,null,null],[28,'Skoterled','#ffa953',1.8,'9 6',null],[61,'Vinterväg','#cf4205',3,'2 5','#a63603',1.5],
  [24,'Vägstakning','#111111',1.8,null,'#ffa953',1.2],[26,'Järnväg','#808080',3,'9 6','#000000',1.5],[31,'Kraftledning','#111111',1.5,'2 5','#c0c0c0',2],
  [32,'Grustag','#111111',1.8,null,null],[33,'Stup','#808080',2.5,null,null],[52,'Drivningsområde','#111111',2,'6 3',null],
  [34,'Biotopskydd','#800080',3.5,null,null],[35,'Naturvårdsavtal','#e854ff',3.5,null,null],[36,'Naturreservat','#008000',3.5,null,null],
  [37,'Nyckelbiotop','#ff0000',2.5,null,null],[38,'Naturvärde','#ffa953',2.5,null,null],[39,'Vattenskyddsområde','#4fa6ff',3.5,null,null],
  [62,'Viltstängsel','#3ebba9',2.5,null,null],[63,'Fornminne','#4b64ca',2.5,null,null],
  [11,'Riket (gräns)','#cf4205',4,'12 4 2 4 2 4',null],[12,'Län','#cf4205',4,'12 4 2 4 2 4',null],[13,'Kommun','#cf4205',3,'12 4 2 4',null],
  [14,'Församling','#cf4205',2,'12 4 2 4',null],[15,'Trakt','#cf4205',2.2,'12 4 2 4',null],[17,'Samfällighet','#cf4205',1.5,'9 6',null],
  [18,'Annan gräns','#cf4205',1.5,'9 6',null],[100,'Ramlinje','#111111',1.8,null,null]];
const LTYP_OFTA = [53,51,16,41,23,29,21,25]; // visas först i listan
const ltyp = k => LTYP.find(x=>x[0]===+k) || [+k, 'Övrig linje ('+k+')', '#111111', 1.8, null, null];
const arYtgrans = k => true; // alla linjetyper kan avgränsa ytor (som i pcSKOG); lösa ändar tas bort
const linjeId = () => 'l'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const polysAv = g => g.type==='Polygon'?[g.coordinates]:g.type==='MultiPolygon'?g.coordinates:[];
const linjeLangd = c => { let s=0; for(let i=1;i<c.length;i++) s+=Math.hypot(c[i][0]-c[i-1][0],c[i][1]-c[i-1][1]); return s; };
const nastaNr = () => String(S.avd.reduce((m,x)=>Math.max(m,parseInt(x.nr)||0),0)+1);
// Avdelningar som har en ritad/inläst yta men ingen ID-punkt (äldre objekt, inlästa avdelningsytor) görs om till linjer.
function linjeModell(){
  if (!Array.isArray(S.linjer)) S.linjer=[];
  const nya=S.avd.filter(a=>a.geom && !a.idPos); if (!nya.length) return;
  S.linjer = avdLinjer(nya.flatMap(a=>polysAv(a.geom)), S.linjer).map(l=>({id:linjeId(), kod:l.kod, c:l.c}));
  nya.forEach(a=>{ a.idPos=inrePunkt(a.geom); });
  spara();
}
function aterskapaYtor(){
  linjeModell();
  const P = polygonisera(S.linjer.filter(l=>arYtgrans(l.kod)).map(l=>l.c), 0.05);
  K.ytor = P.map(p=>{ const g={type:'Polygon',coordinates:p}; return {g, b:geomBox(g), ha:geomAreal(g)/1e4, avd:null}; }).filter(y=>y.ha>=1e-4);
  K.dubbla=[]; let andrat=false;
  const ytaVid=p=>K.ytor.find(y=>p[0]>=y.b[0]&&p[0]<=y.b[2]&&p[1]>=y.b[1]&&p[1]<=y.b[3]&&iGeom(p,y.g));
  S.avd.forEach(a=>{ if(!a.idPos) return;
    // En avdelning kan bestå av flera ytor: huvudpunkten a.idPos och en punkt per extra del i a.idDelar.
    const delar=[]; [a.idPos, ...(a.idDelar||[])].forEach((p,k)=>{ const y=ytaVid(p); if(!y) return; if(y.avd && y.avd!==a){ K.dubbla.push([y.avd,a]); return; } if(y.avd===a) return; y.avd=a; delar.push(y); });
    if (!delar.length){ if(a.geom){ delete a.geom; delete a.arealKarta; andrat=true; } return; }
    const g = delar.length===1 ? delar[0].g : {type:'MultiPolygon', coordinates:delar.map(y=>y.g.coordinates)};
    if (!a.geom || JSON.stringify(a.geom.coordinates)!==JSON.stringify(g.coordinates)){ satGeom(a, g, true); andrat=true; } });
  if (andrat) spara();
}
const ytorOm = () => { K.ytor=null; aterskapaYtor(); };

function ritaAvdLager(){
  if(!K) return; if(!K.ytor) aterskapaYtor();
  K.avdGrupp.clearLayers(); K.ytGrupp.clearLayers();
  const r=K.rend, normal=K.lage==='normal';
  K.ytor.forEach(y=>{ const a=y.avd, vald = (a && K.valdAvd===a.id) || K.valdYta===y;
    const pg=L.polygon(geomLL(y.g), {renderer:r, stroke:vald, color:'#fff', weight:2, fillColor:a?avdFarg(a):'#ff1744', fillOpacity: vald?Math.max(K.fyll,0.3)+0.15 : a?K.fyll:Math.max(K.fyll,0.14), interactive:normal});
    pg.on('click', e=>{ if(K.lage!=='normal') return; L.DomEvent.stopPropagation(e); K.bekr=null; jbbInfo(e.latlng); sksInfo(e.latlng);
      K.klickYta=y; if (y.avd){ K.valdAvd=y.avd.id; K.valdYta=null; } else { K.valdAvd=null; K.valdYta=y; K.nyNr=nastaNr(); } ritaAvdLager(); ritaVerktyg(); });
    pg.addTo(K.avdGrupp); });
  S.linjer.forEach(l=>{ if (K.lage==='andra' && K.red && K.red.id===l.id) return;
    const [,,farg,w,streck,kant,kw]=ltyp(l.kod), vald=K.valdLinje===l.id, ll=l.c.map(tillLL);
    if (vald) L.polyline(ll, {renderer:r, color:'#000', weight:w+6, opacity:0.7, interactive:false}).addTo(K.avdGrupp);
    else if (kant) L.polyline(ll, {renderer:r, color:kant, weight:w+(kw||3), opacity:0.95, interactive:false}).addTo(K.avdGrupp);
    else if (farg==='#111111') L.polyline(ll, {renderer:r, color:'#fff', weight:w+2, opacity:0.3, interactive:false, dashArray:streck}).addTo(K.avdGrupp);
    const pl=L.polyline(ll, {renderer:r, color: vald?'#fff':farg, weight: vald?w+2:w, opacity:0.95, interactive: K.lage==='redigera', dashArray: vald?null:streck, lineCap: streck==='2 5'?'round':'butt'});
    pl.on('click', e=>{ if(K.lage!=='redigera') return; L.DomEvent.stopPropagation(e); if(K.valdText){ textKlar(); ritaEtiketter(); } K.valdLinje=l.id; K.bekr=null; ritaAvdLager(); ritaVerktyg(); });
    pl.addTo(K.avdGrupp); });
  if (K.visaYtor) S.avd.forEach(a=>(a.ytor||[]).forEach((y,i)=>{ if(!y.pos) return;
      const mk=L.marker(tillLL([y.pos.e,y.pos.n]), {icon:L.divIcon({className:'kyta'+(K.valdAvd===a.id?' vald':''), html:String(i+1), iconSize:[26,26]}), keyboard:false});
      mk.on('click', e=>{ L.DomEvent.stopPropagation(e); if(K.lage!=='normal') return; vy={sida:'avd',avd:a.id,yta:i,bekr:null}; rita(); setTimeout(()=>{ const s=document.getElementById('steg-ytor'); if(s) window.scrollTo(0,s.getBoundingClientRect().top+window.scrollY-60); },50); });
      mk.addTo(K.ytGrupp); }));
  ritaEtiketter();
}
function satGeom(a, g, tyst){
  const ha = Math.round(geomAreal(g)/100)/100, fore=a.arealKarta;
  a.geom = g; a.arealKarta = ha;
  // Arealfältet fylls i automatiskt om det är tomt eller fortfarande har förra kartarealen.
  const ang=tal(a.areal); if (ang==='' || (fore!=null && Math.abs(ang-fore)<0.005)) a.areal = ha.toFixed(2).replace('.',',');
  if (!tyst) spara();
}
// Ångra i redigeringen: hela linjelagret och ID-punkterna sparas före varje ändring.
function linjeHist(){ K.hist.push(JSON.stringify({l:S.linjer, id:S.avd.map(a=>[a.id,a.idPos||null,a.idDelar||null])})); if(K.hist.length>50) K.hist.shift(); }
function linjeAngra(){ const h=K.hist.pop(); if(!h) return; const d=JSON.parse(h); S.linjer=d.l; d.id.forEach(([id,p,dl])=>{ const a=S.avd.find(x=>x.id===id); if(a){ if(p) a.idPos=p; else delete a.idPos; if(dl) a.idDelar=dl; else delete a.idDelar; } }); K.valdLinje=null; ytorOm(); spara(); ritaAvdLager(); ritaVerktyg(); }
function borjaRedigera(){
  if (!K.bildTagen){ bild('Före kartredigering'); K.bildTagen=true; }
  K.lage='redigera'; K.valdAvd=null; K.valdYta=null; K.valdLinje=null; K.valdText=null; K.bekr=null; ritaAvdLager(); ritaEtiketter(); ritaVerktyg();
}
function slutaRedigera(){ textKlar(); valjPkYta(null); K.lage='normal'; K.valdLinje=null; K.bildTagen=false; K.hist=[]; K.ritGrupp.clearLayers(); uppdSikte(); ritaAvdLager(); ritaEtiketter(); ritaVerktyg(); }
// Linjeändar som inte sitter fast i någon annan linje ger ingen ny yta.
// Ligger punkten på någon annan linje (ände, brytpunkt eller sträcka)?
const arFast=(p, egenId)=>S.linjer.some(l=>l.id!==egenId && l.c.some((q,i)=>{ if(Math.hypot(q[0]-p[0],q[1]-p[1])<0.06) return true; if(!i) return false; const a=l.c[i-1], vx=q[0]-a[0], vy=q[1]-a[1], L2=vx*vx+vy*vy; if(!L2) return false; let t=((p[0]-a[0])*vx+(p[1]-a[1])*vy)/L2; if(t<0||t>1) return false; return Math.hypot(a[0]+t*vx-p[0],a[1]+t*vy-p[1])<0.06; }));
function losaAndar(c, egenId){
  const pa=p=>arFast(p, egenId);
  const slut = Math.hypot(c[0][0]-c[c.length-1][0], c[0][1]-c[c.length-1][1])<0.06;
  return slut ? 0 : (pa(c[0])?0:1) + (pa(c[c.length-1])?0:1);
}

// Som pcSKOG: en linje som korsar andra linjer klipps där, så att lösa ändar inte sticker in i grannbeståndet.
// Lösa ändar efter första/sista korsningen tas bort, och korsningspunkterna blir gemensamma brytpunkter i båda linjerna.
// Bara gränslinjer (avdelning, ägoslag, fastighet) klipps. Väg och vattendrag ritas igenom utan att klippas.
const KLIPP_KODER=[53,54,51,16,11,12,13,14,15,17,18];
// Linjens korsningar med sig själv (segment som inte ligger bredvid varandra). a = läget på den tidigare delen, b = på den senare.
function sjalvKorsningar(c){ const ut=[];
  for (let i=2;i<c.length;i++) for (let j=1;j<i-1;j++){ const k=korsningar([c[i-1],c[i]],[{id:0,c:[c[j-1],c[j]]}]);
    k.forEach(x=>ut.push({a:j-1+x.u, b:i-1+x.s, p:x.p})); }
  return ut; }
// Närmaste punkt på linjen c (bara segmenten i intervallet [i0,i1)) till p.
function narmastPa(c, p, i0=1, i1=c.length){ let best=null;
  for (let i=Math.max(1,i0);i<Math.min(c.length,i1);i++){ const a=c[i-1], q=c[i], vx=q[0]-a[0], vy=q[1]-a[1], L2=vx*vx+vy*vy; let t=L2?((p[0]-a[0])*vx+(p[1]-a[1])*vy)/L2:0; t=Math.max(0,Math.min(1,t));
    const x=[a[0]+t*vx, a[1]+t*vy], d=Math.hypot(x[0]-p[0],x[1]-p[1]); if (!best || d<best.d) best={d, p:x.map(rund), j:i-1, t}; }
  return best; }
// Laga ändar: (1) en yta ritad som en enda linje som går förbi sin startpunkt (överlapp) stängs i korsningen,
// (2) en ände som nästan når en annan gränslinje (eller linjens egen början) fästs på den om den ligger inom toleransen.
function lagaAndar(l){
  let kort=0, andrat=0; const n0=l.c.length-1, L0=linjeLangd(l.c);
  const sk=sjalvKorsningar(l.c);
  if (sk.length){ const x=sk.reduce((m,y)=>(y.b-y.a)>(m.b-m.a)?y:m);
    const fore=linjeLangd(delAvLinje(l.c,0,Math.max(x.a,1e-9))), efter=linjeLangd(delAvLinje(l.c,Math.min(x.b,n0-1e-9),n0)), lim=Math.max(5, L0*0.1);
    if ((x.a>1e-6 || x.b<n0-1e-6) && fore<lim && efter<lim){ const c=delAvLinje(l.c,x.a,x.b); c[c.length-1]=c[0].slice(); l.c=c; delete l.b; kort+=L0-linjeLangd(c); andrat++; } }
  const sluten=()=>{ const a=l.c[0], b=l.c[l.c.length-1]; return Math.hypot(a[0]-b[0],a[1]-b[1])<0.01; };
  const tol=Math.min(3, Math.max(0.5, 10*mPerPx()));
  // Slutet passerar strax förbi startpunkten (eller tvärtom) utan att korsa: stäng linjen i startpunkten och ta bort stumpen.
  if (!sluten() && l.c.length>=4){ const c=l.c, n=c.length-1, Lt=linjeLangd(c);
    const mE=narmastPa(c, c[0], n-1, n+1); // startpunkten mot de två sista segmenten
    const mS=narmastPa(c, c[n], 1, 3);     // slutpunkten mot de två första segmenten
    if (mE && mE.d<tol && mE.j>=1){ const stump=linjeLangd([mE.p].concat(c.slice(mE.j+1))); if (stump<Math.max(tol*3, Lt*0.1)){ l.c=c.slice(0,mE.j+1).concat([c[0].slice()]); kort+=stump; andrat++; delete l.b; } }
    else if (mS && mS.d<tol && mS.j<=n-2){ const stump=linjeLangd(c.slice(0,mS.j+1).concat([mS.p])); if (stump<Math.max(tol*3, Lt*0.1)){ l.c=[c[n].slice()].concat(c.slice(mS.j+1)); kort+=stump; andrat++; delete l.b; } } }
  for (const slut of [0,1]){ if (sluten()) break; const c=l.c, i=slut?c.length-1:0, p=c[i]; if (arFast(p, l.id)) continue;
    let best=null;
    S.linjer.forEach(o=>{ if(o===l || !KLIPP_KODER.includes(+o.kod)) return; const m=narmastPa(o.c,p); if(m && m.d<tol && (!best||m.d<best.d)) best={...m, o}; });
    const egen = slut ? narmastPa(c,p,1,c.length-2) : narmastPa(c,p,3,c.length);
    if (egen && egen.d<tol && (!best||egen.d<best.d)) best={...egen, o:l};
    if (!best) continue;
    c[i]=best.p.slice(); andrat++;
    if (best.o!==l){ const o=best.o; if(!o.c.some(q=>Math.hypot(q[0]-best.p[0],q[1]-best.p[1])<0.01)){ o.c.splice(best.j+1,0,best.p.slice()); delete o.b; } }
    else if (!c.some((q,k)=>k!==i && Math.hypot(q[0]-best.p[0],q[1]-best.p[1])<0.01)){ c.splice(best.j+1+(slut?0:1),0,best.p.slice()); }
    delete l.b; }
  return {kort, andrat};
}
function klippLinje(l){
  if (!KLIPP_KODER.includes(+l.kod)) return {kort:0, korsningar:0, ej:true};
  const lag=lagaAndar(l);
  const andra=S.linjer.filter(x=>x!==l), n=l.c.length-1;
  const k=korsningar(l.c, andra.filter(x=>KLIPP_KODER.includes(+x.kod))).filter(x=>x.s>1e-6 && x.s<n-1e-6);
  let s0=0, s1=n, kort=0;
  // Bara korta lösa ändar klipps (som en stump förbi en gräns), inte långa delar av linjen.
  if (k.length){ const Lt=linjeLangd(l.c), lim=Math.min(15, Lt*0.3);
    if(!arFast(l.c[0], l.id) && linjeLangd(delAvLinje(l.c,0,Math.max(k[0].s,1e-9)))<lim) s0=k[0].s;
    if(!arFast(l.c[n], l.id) && linjeLangd(delAvLinje(l.c,Math.min(k[k.length-1].s,n-1e-9),n))<lim) s1=k[k.length-1].s; }
  if ((s0>0 || s1<n) && s1-s0>1e-6){ const L0=linjeLangd(l.c); l.c=delAvLinje(l.c, s0, s1); kort=L0-linjeLangd(l.c); delete l.b; }
  // Gemensamma brytpunkter vid korsningarna.
  const kx=korsningar(l.c, andra), na=(c,p)=>c.some(q=>Math.hypot(q[0]-p[0],q[1]-p[1])<0.01);
  const perLinje=new Map(); kx.forEach(x=>(perLinje.get(x.id)||perLinje.set(x.id,[]).get(x.id)).push(x));
  for (const [id,lst] of perLinje){ const o=S.linjer.find(y=>y.id===id); lst.sort((a,b)=>b.j-a.j||b.u-a.u).forEach(x=>{ if(!na(o.c,x.p)) o.c.splice(x.j+1,0,x.p.slice()); }); delete o.b; }
  kx.slice().sort((a,b)=>b.s-a.s).forEach(x=>{ if(!na(l.c,x.p)) l.c.splice(Math.floor(x.s)+1,0,x.p.slice()); });
  return {kort:kort+lag.kort, korsningar:kx.length, lagade:lag.andrat};
}

// ---- Verktygsrad ----
// Noggrann ritning: brytpunkter sätts vid siktet mitt i kartan (flytta kartan under siktet), så att fingret inte skymmer.
// På dator med mus kan man också klicka direkt. Vidhäftning: siktet fäster mot brytpunkter och linjer inom sökavståndet.
const FAST_PX = {av:0, liten:6, normal:12, stor:24};
const pekskarm = () => window.matchMedia && matchMedia('(pointer: coarse)').matches;
const ltypVal = (namn, val) => { const opt=([k,t])=>`<option value="${k}" ${+val===k?'selected':''}>${t} (${k})</option>`;
  return `<select data-kf="${namn}" style="min-height:38px;padding:4px 8px;width:auto">${LTYP.filter(x=>LTYP_OFTA.includes(x[0])).map(opt).join('')}<optgroup label="Fler linjetyper">${LTYP.filter(x=>!LTYP_OFTA.includes(x[0])).map(opt).join('')}</optgroup>${LTYP.some(x=>x[0]===+val)?'':`<option value="${val}" selected>Linjekod ${val}</option>`}</select>`; };
function ritaVerktyg(){
  if(!K) return; const v=K.el.querySelector('.kverktyg'), info=K.el.querySelector('.kinfo'), kors=K.el.querySelector('.kkors');
  const redLage = K.lage==='rita' || K.lage==='andra' || K.lage==='mat';
  if (K.lage!=='mat' && K.matLager){ K.karta.removeLayer(K.matLager); K.matLager=null; }
  kors.hidden = !(redLage || K.lage==='redigera' || (K.lage==='normal' && !K.gps));
  kors.classList.toggle('sok', redLage && (FAST_PX[K.fastLage]||0)>0); kors.style.setProperty('--r', (FAST_PX[K.fastLage]||0)+'px');
  gpsKnapp();
  const fastText = K.siktFast ? `<span class="kfastok">● vidhäftar mot ${K.siktFast}</span>` : (K.fastLage==='av'?'<span class="mut">vidhäftning av</span>':'');
  if (K.lage==='rita'){
    const lg = linjeLangd(K.pts), sista = K.pts.length && K.sikt ? Math.hypot(K.sikt[0]-K.pts[K.pts.length-1][0], K.sikt[1]-K.pts[K.pts.length-1][1]) : null;
    info.hidden=false; info.innerHTML = (K.lopande==='sikte'?'<div class="kfastok">● Löpande: dra i kartan så läggs punkter efter siktet. Zooma in för tätare punkter.</div>':K.lopande==='gps'?'<div class="kfastok">● GPS-spår: gå längs gränsen så läggs punkter automatiskt (vid noggrannhet bättre än 20 m).</div>':'')+`<b>Ny linje</b> ${ltypVal('ltyp', K.ltyp)} · ${K.pts.length} brytpunkter${K.pts.length>1?' · '+fmt(lg,0)+' m':''}${sista!=null?' · '+fmt(sista,1)+' m från förra':''} ${fastText}<br><span class="mut">Flytta kartan så att siktet hamnar rätt och tryck <b>+ Punkt</b>.${K.tryck?' Du kan också klicka direkt i kartan.':''} Börja och sluta på en befintlig linje så bildas nya ytor.</span>`;
    v.innerHTML = `<button class="pri kstor" data-k="korsPunkt">+ Punkt</button><button data-k="gpsPunkt">+ GPS-punkt</button><button data-k="lopande" data-l="sikte" ${K.lopande==='sikte'?'class="pri"':''} title="Punkter läggs automatiskt när du drar i kartan">${K.lopande==='sikte'?'● Löpande på':'Löpande'}</button><button data-k="lopande" data-l="gps" ${K.lopande==='gps'?'class="pri"':''} title="Punkter läggs automatiskt när du går">${K.lopande==='gps'?'● GPS-spår på':'GPS-spår'}</button><button data-k="raderaSista" ${K.pts.length?'':'disabled'}>Radera sista</button><button data-k="kastaOm" ${K.pts.length>1?'':'disabled'}>Kasta om</button><button data-k="rensaSkiss" ${K.pts.length?'':'disabled'}>Rensa skiss</button><button data-k="avbrytSkiss">Avbryt</button><button class="pri" data-k="linjeKlar" ${K.pts.length>=2?'':'disabled'}>Linje klar</button>`;
    return;
  }
  if (K.lage==='mat'){ const m=K.mat;
    info.hidden=false; info.innerHTML=`<b>Mät ${m.typ==='yta'?'area':'avstånd'}</b> · <span class="kmatv">${matText()}</span> ${fastText}<br><span class="mut">Tryck i kartan, eller flytta kartan så att siktet hamnar rätt och tryck <b>+ Punkt</b>. Det du mäter sparas inte i objektet.</span>`;
    v.innerHTML=`<button class="pri kstor" data-k="matPunkt">+ Punkt</button><button data-k="matGps">+ GPS-punkt</button><button ${m.typ==='avst'?'class="pri"':''} data-k="matTyp" data-t="avst">Avstånd</button><button ${m.typ==='yta'?'class="pri"':''} data-k="matTyp" data-t="yta">Area</button><button data-k="matAngra" ${m.pts.length?'':'disabled'}>Ångra punkt</button><button data-k="matRensa" ${m.pts.length?'':'disabled'}>Rensa</button><button data-k="matKlar">Klar</button>`;
    return;
  }
  if (K.lage==='andra'){
    const n=K.red.v.length, h=K.valtHorn;
    info.hidden=false;
    if (h!=null){ const st=nudgeSteg();
      info.innerHTML = `<b>Brytpunkt ${h+1} av ${n} vald</b> ${fastText}<br><span class="mut">Flytta kartan så att siktet hamnar rätt och tryck <b>Flytta hit</b>, eller putta punkten ${fmt(st,st<1?2:1)} m åt gången med pilarna. Anslutande linjer följer med.</span>`;
      v.innerHTML = `<button class="pri kstor" data-k="hornHit">Flytta hit</button><span class="kpilar"><button data-k="putta" data-d="v" aria-label="Västerut">◀</button><button data-k="putta" data-d="n" aria-label="Norrut">▲</button><button data-k="putta" data-d="s" aria-label="Söderut">▼</button><button data-k="putta" data-d="o" aria-label="Österut">▶</button></span><button data-k="hornEfter" ${h<n-1?'':'disabled'}>+ Brytpunkt efter</button><button class="danger" data-k="hornBort">Ta bort punkten</button><button data-k="hornKlar">Klar med punkten</button><button data-k="angraRed" ${K.redHist.length?'':'disabled'}>Ångra</button>`;
    } else {
      info.innerHTML = `<b>Ändra linje</b> (${esc(ltyp(K.red.kod)[1])}) ${fastText}<br><span class="mut">Tryck på en brytpunkt för att välja och finjustera den. Du kan också dra i punkterna, eller dra i en liten vit punkt för att lägga till en brytpunkt.</span>`;
      v.innerHTML = `<button data-k="angraRed" ${K.redHist.length?'':'disabled'}>Ångra</button><button data-k="avbrytAndra">Avbryt</button><button class="pri" data-k="sparaAndring">Linje klar</button>`;
    }
    return;
  }
  if (K.lage==='redigera'){
    const l=S.linjer.find(x=>x.id===K.valdLinje); info.hidden=false;
    const tt=(S.texter||[]).find(x=>x.id===K.valdText);
    if (K.valdPkYta && !l && !tt){ const y=K.valdPkYta, n=y.skiften.length, valda=y.skiften.filter(x=>x.pa), ha=valda.reduce((t,x)=>t+x.ha,0);
      info.innerHTML=`<b>${esc(y.namn||'Yta i kartpaketet')}</b>${n>1?` · ${valda.length} av ${n} skiften valda`:''} · ${fmt(ha,2)} ha<br><span class="mut">${n>1?'Turkosa skiften kopieras. Tryck på ett skifte för att släcka eller tända det. ':''}Kopiera gränsen till objektet för att dela ytan i bestånd och sätta avd-ID. Bakgrundslagret ändras inte.</span>`;
      v.innerHTML=`<button class="pri" data-k="kopieraPkYta" ${valda.length?'':'disabled'}>${n>1?`Kopiera ${valda.length} ${valda.length===1?'skifte':'skiften'}`:'Kopiera gränsen till objektet'}</button><button data-k="avmarkera">Avbryt</button>`; return; }
    if (tt){ const m=textM(tt.size), gr=Math.round(((tt.rot||0)*180/Math.PI)%360);
      info.innerHTML = `<div class="row" style="gap:6px;margin-bottom:4px"><label for="k-text" style="margin:0;color:var(--ink);font-weight:700">Text</label><input id="k-text" data-kf="textT" value="${esc(tt.t)}" placeholder="Skriv etikett" style="flex:1;min-width:120px;min-height:38px;padding:4px 8px"><select data-kf="textSize" aria-label="Storlek" style="min-height:38px;padding:4px 8px;width:auto">${Object.keys(TEXT_SIZE).map(k=>`<option value="${TEXT_SIZE[k]}" ${+k===m?'selected':''}>${k} m</option>`).join('')}</select></div><span class="mut">Storleken är i meter i terrängen, som i pcSKOG. Vridning ${gr}°. <b>Flytta hit</b> flyttar texten till siktet.</span>`;
      v.innerHTML = `<button data-k="textRot" data-d="1" aria-label="Vrid moturs">↺ 15°</button><button data-k="textRot" data-d="-1" aria-label="Vrid medurs">↻ 15°</button><button data-k="textRot" data-d="0">Rak</button><button data-k="textHit">Flytta hit</button><button class="danger" data-k="textBort">Ta bort text</button><button class="pri" data-k="textKlar">Klar</button>`;
      return; }
    if (l){
      info.innerHTML = `<b>Vald linje</b> ${ltypVal('bytTyp', l.kod)} · ${fmt(linjeLangd(l.c),0)} m · ${l.c.length} brytpunkter<br><span class="mut">Byt linjetyp i listan. <b>Dela linje</b> delar den där siktet är.</span>`;
      v.innerHTML = `<button class="pri" data-k="andraLinje">Ändra brytpunkter</button><button data-k="delaLinje">Dela linje vid siktet</button>${KLIPP_KODER.includes(+l.kod)?'<button data-k="klippLinje">Klipp vid korsningar</button>':''}${K.bekr==='taBortLinje'?'<button class="confirm" data-k="taBortLinje">Bekräfta: ta bort linjen</button>':'<button class="danger" data-k="bekrLinje">Ta bort linje</button>'}<button data-k="avmarkera">Avmarkera</button>`;
    } else {
      const utan=(K.ytor||[]).filter(y=>!y.avd).length;
      const bara=K.paket.some(pk=>(pk.lager||[]).some(l=>!l.iObjekt && ((l.typ==='linje'&&(l.kod!=null||l.ytorAv))||(l.typ==='yta'&&l.ytorAv))));
      info.innerHTML = (bara?`<div class="flag" style="margin-bottom:4px">Linjerna i kartpaketet är bara bakgrund och kan inte ändras. Tryck ☰ → <b>Lägg in linjer i objektet</b> först.</div>`:'') + `<b>Redigering</b> · ${S.linjer.length} linjer · ${(K.ytor||[]).length} ytor${utan?` · <span style="color:#b3261e;font-weight:700">${utan} utan avd-ID</span>`:''}<br><span class="mut">Tryck på en linje för att ändra den, eller rita en ny. Tryck på en fastighet i bakgrunden för att kopiera dess gräns. Ytorna byggs om av linjerna automatiskt.</span>`;
      v.innerHTML = `<button class="pri" data-k="nyLinje">Ny linje</button><button data-k="nyText" title="Egen kartetikett vid siktet">+ Text</button><button data-k="linjeAngra" ${K.hist.length?'':'disabled'}>Ångra</button><button class="pri" data-k="slutaRedigera">Klar</button>`;
    }
    return;
  }
  const a = S.avd.find(x=>x.id===K.valdAvd);
  if (a){ const r=arSkog(a)?res(a):null;
    const dubbel = a.nr && S.avd.some(x=>x!==a && String(x.nr).trim()===String(a.nr).trim());
    info.hidden=false; info.innerHTML = `<div class="row" style="gap:6px;margin-bottom:4px"><label for="k-nr" style="margin:0;color:var(--ink);font-weight:700">Avd-ID</label><input id="k-nr" data-kn value="${esc(a.nr||'')}" inputmode="numeric" placeholder="Ange nr" style="width:90px;min-height:38px;padding:4px 8px">${dubbel?'<span class="flag">Numret finns redan</span>':''}</div>${a.geom?fmt(a.arealKarta,2)+' ha på kartan':'Ingen yta på kartan'}${a.geom&&tal(a.areal)!==''&&Math.abs(tal(a.areal)-a.arealKarta)>=0.005?` (angiven ${fmt(tal(a.areal),2)} ha)`:''}${a.hkl?' · '+esc(a.hkl):''}${r&&r.volym!=null?' · '+fmt(r.volym)+' m³sk/ha':''} · ${(a.ytor||[]).filter(y=>y.pos).length} provytor med position`;
    v.innerHTML = `<button class="pri" data-k="oppnaAvd">Öppna avdelningen</button><button data-k="nyYta">+ Provyta här</button><button data-k="flyttaId">Flytta avd-ID till siktet</button>${(a.idDelar||[]).length && K.klickYta && K.klickYta.avd===a ? '<button data-k="slappDel">Släpp den tryckta delen</button>' : ''}${K.bekr==='losgor'?'<button class="confirm" data-k="losgor">Bekräfta: ta bort avd-ID från ytan</button>':'<button class="danger" data-k="bekrLosgor">Ta bort avd-ID</button>'}<button data-k="avmarkera">Stäng</button>`;
    return;
  }
  if (K.valdYta){ const y=K.valdYta;
    info.hidden=false; info.innerHTML = `<b>Yta utan avd-ID</b> · ${fmt(y.ha,2)} ha<div class="row" style="gap:6px;margin-top:6px"><label for="k-nynr" style="margin:0;color:var(--ink);font-weight:700">Ny avd</label><button data-k="nrMinus" aria-label="Lägre nummer" style="min-width:44px">−</button><input id="k-nynr" data-kf="nynr" value="${esc(K.nyNr||'')}" inputmode="numeric" style="width:80px;min-height:38px;padding:4px 8px"><button data-k="nrPlus" aria-label="Högre nummer" style="min-width:44px">+</button></div>`;
    v.innerHTML = `<button class="pri" data-k="nyAvdYta">Skapa avd ${esc(K.nyNr||'')}</button>${S.avd.length?`<button data-k="kopplaLista">Koppla till befintlig avdelning</button>`:''}<button data-k="avmarkera">Stäng</button>`;
    return;
  }
  const harKarta = K.paket.length || S.linjer.length;
  const utan=(K.ytor||[]).filter(y=>!y.avd).length;
  const webb = (K.webbBg && K.webbBg!=='av') || (K.wmsPa||[]).length; // OSM/Google eller WMS visas: rutan behövs inte
  info.hidden = harKarta ? !utan : !!webb;
  info.innerHTML = harKarta ? `<b>${utan} ytor saknar avd-ID</b> (röda). Tryck på en yta för att ge den ett nummer.` : 'Ingen karta inläst ännu. Tryck på ☰ för att läsa in en fil från datorn (objekt + karta), ortofoto och gränser, eller KML från pcSKOG.';
  v.innerHTML = `<button class="pri" data-k="redigera">Redigera linjer</button><button data-k="nyYta">+ Provyta här</button><button data-k="avdTabell">Avdelningstabell</button><button data-k="mat">📏 Mät</button><button data-k="fyllning" title="Genomskinlighet för ytor">Färg ${K.fyll===0?'av':K.fyll<0.3?'svag':K.fyll<0.5?'normal':'stark'}</button>`;
}
const mPerPx = () => KART.RES0/Math.pow(2,K.karta.getZoom());
const nudgeSteg = () => { const m=4*mPerPx(); return m<0.1?0.1 : m<1 ? Math.round(m*10)/10 : Math.round(m); };
// Vidhäftning: fäster punkten mot närmaste brytpunkt, annars närmaste punkt på en linje (objektets linjer och kartpaketens lager).
// Returnerar [punkt, beskrivning] där beskrivning är null om ingen vidhäftning skedde.
function fastInfo(p){
  const px=FAST_PX[K.fastLage]||0; if(!px) return [p,null];
  const tol=px*mPerPx(), t2=tol*tol; let hp=null, hd=t2, lp=null, ld=t2;
  const horn=q=>{ const dx=q[0]-p[0], dy=q[1]-p[1], d=dx*dx+dy*dy; if(d<hd){ hd=d; hp=q; } };
  const linje=(a,b)=>{ const vx=b[0]-a[0], vy=b[1]-a[1], l=vx*vx+vy*vy; if(!l) return; let t=((p[0]-a[0])*vx+(p[1]-a[1])*vy)/l; t=Math.max(0,Math.min(1,t)); const x=a[0]+t*vx, y=a[1]+t*vy, dx=x-p[0], dy=y-p[1], d=dx*dx+dy*dy; if(d<ld){ ld=d; lp=[x,y]; } };
  const kedja=r=>{ for(let i=0;i<r.length;i++){ horn(r[i]); if(i) linje(r[i-1],r[i]); } };
  const kedjor=(g,fn)=>{ const gå=c=>{ if(typeof c[0][0]==='number') fn(c); else c.forEach(gå); }; if(g.type==='Point') return; if(g.type==='MultiPoint'||g.type==='LineString') fn(g.coordinates); else gå(g.coordinates); };
  const nara=b=>!(p[0]<b[0]-tol||p[0]>b[2]+tol||p[1]<b[1]-tol||p[1]>b[3]+tol);
  S.linjer.forEach(l=>{ if(K.red && l.id===K.red.id) return; if(nara(l.b||(l.b=geomBox({coordinates:l.c})))) kedja(l.c); });
  K.paket.forEach(pk=>{ if(!pk.dold) (pk.lager||[]).forEach(l=>!l.iObjekt && l.obj.forEach(o=>{ if(nara(o.b||(o.b=geomBox(o.g)))) kedjor(o.g, kedja); })); });
  if (K.lage==='rita' && K.pts.length>2) horn(K.pts[0]); // sluta mot första punkten
  // Egen skiss: bara segment långt bak (inte de senaste 6), annars dras tätt satta punkter i en kurva tillbaka till förra segmentet.
  if (K.lage==='rita') K.pts.slice(0,-6).forEach((q,i)=>{ if(i) linje(K.pts[i-1],q); });
  if (K.lage==='andra') K.red.v.forEach((q,i)=>{ if(i!==K.valtHorn) horn(q.p); });
  if (hp) return [hp.slice(), 'brytpunkt'];
  if (lp) return [lp.map(rund), 'linje'];
  return [p, null];
}
function fast(p){ return fastInfo(p)[0]; }
// ---- Mätverktyg: avstånd och area. Bara på skärmen, ingenting sparas i objektet. ----
// Koordinaterna är SWEREF 99 TM (meter), så längd och area räknas direkt i planet.
function langdTxt(m){ return m>=1000 ? fmt(m/1000,2)+' km' : fmt(m, m<100?1:0)+' m'; }
function areaTxt(m2){ return m2>10000 ? fmt(m2/10000,2)+' ha' : fmt(m2,0)+' m²'; }
function matYta(p){ let a=0; for (let i=0;i<p.length;i++){ const q=p[i], r=p[(i+1)%p.length]; a+=q[0]*r[1]-r[0]*q[1]; } return Math.abs(a)/2; }
function matPts(medSikt){ const m=K.mat, s=K.sikt||franLL(K.karta.getCenter()); return medSikt && m.pts.length ? m.pts.concat([s]) : m.pts.slice(); }
function matText(){ const m=K.mat, p=matPts(false), ps=matPts(true);
  if (!p.length) return 'Lägg ut första punkten';
  if (m.typ==='avst'){ const l=linjeLangd(p), ls=linjeLangd(ps); return '<b>'+langdTxt(l)+'</b>'+(ps.length>p.length?' <span class="mut">('+langdTxt(ls)+' till siktet)</span>':''); }
  const ring=p.length>=3?p:null, ringS=ps.length>=3?ps:null;
  return (ring?'<b>'+areaTxt(matYta(ring))+'</b> · omkrets '+langdTxt(linjeLangd(ring.concat([ring[0]]))):'<b>'+p.length+' punkter</b>')+(ringS&&ps.length>p.length?' <span class="mut">('+areaTxt(matYta(ringS))+' med siktet)</span>':''); }
function ritaMat(){
  if (!K || K.lage!=='mat') return; const m=K.mat;
  if (!K.matLager) K.matLager=L.layerGroup().addTo(K.karta); K.matLager.clearLayers();
  const ll=m.pts.map(tillLL), s=tillLL(K.sikt||franLL(K.karta.getCenter())), o={renderer:K.rend, interactive:false};
  if (m.typ==='yta' && ll.length>=2) L.polygon(ll,{...o, color:'#ff1744', weight:3, fillColor:'#ff1744', fillOpacity:0.18}).addTo(K.matLager);
  else if (ll.length>=2) L.polyline(ll,{...o, color:'#ff1744', weight:3}).addTo(K.matLager);
  if (ll.length) L.polyline(m.typ==='yta'&&ll.length>=2?[ll[ll.length-1],s,ll[0]]:[ll[ll.length-1],s],{...o, color:'#ff1744', weight:2, dashArray:'6 6'}).addTo(K.matLager);
  ll.forEach(p=>L.circleMarker(p,{...o, radius:5, color:'#fff', weight:2, fillColor:'#ff1744', fillOpacity:1}).addTo(K.matLager));
  const el=K.el.querySelector('.kmatv'); if (el) el.innerHTML=matText();
}
function matPunkt(p){ K.mat.pts.push(p.map(rund)); ritaVerktyg(); ritaMat(); }

// Siktet följer kartans mitt; visar var punkten hamnar vid vidhäftning.
function uppdSikte(){
  if (!K || (K.lage!=='rita' && K.lage!=='andra' && K.lage!=='mat')){ if(K&&K.siktMk){ K.karta.removeLayer(K.siktMk); K.siktMk=null; } return; }
  const [p,typ]=fastInfo(franLL(K.karta.getCenter())); K.sikt=p; K.siktFast=typ;
  if (typ){ if(!K.siktMk) K.siktMk=L.circleMarker(tillLL(p),{radius:9,color:'#00e676',weight:3,fill:false,interactive:false}).addTo(K.karta); else K.siktMk.setLatLng(tillLL(p)); }
  else if (K.siktMk){ K.karta.removeLayer(K.siktMk); K.siktMk=null; }
  if (K.lage==='rita' && K.gummi){ const ll=K.pts.length?[tillLL(K.pts[K.pts.length-1]), tillLL(p)]:[]; K.gummi.setLatLngs(ll); }
  ritaVerktyg();
}
function ritaPunkt(p){ const s=K.pts[K.pts.length-1]; if(s && Math.hypot(s[0]-p[0],s[1]-p[1])<0.01) return ktoast('Punkten ligger redan där.'); K.pts.push(p); visaRitning(); }
// Löpande ritning: punkter läggs automatiskt när siktet flyttas (dra i kartan) eller när man går (GPS-spår).
// Avstånd mellan punkterna: 10 skärmpixlar för siktet (tätare när man zoomar in), minst 2 m och bättre än noggrannheten för GPS.
function lopandeSikte(){ if (K.lage!=='rita' || K.lopande!=='sikte') return; const p=K.sikt||franLL(K.karta.getCenter()), s=K.pts[K.pts.length-1];
  if (!s){ K.pts.push(p); return visaRitning(); }
  if (Math.hypot(p[0]-s[0],p[1]-s[1]) >= Math.max(0.1, 10*mPerPx())){ K.pts.push(p.map(rund)); visaRitningLatt(); } }
function lopandeGps(g){ if (K.lage!=='rita' || K.lopande!=='gps' || !g) return; if (g.acc>20) return; const p=[rund(g.e),rund(g.n)], s=K.pts[K.pts.length-1];
  if (!s || Math.hypot(p[0]-s[0],p[1]-s[1]) >= Math.max(2, g.acc*0.6)){ K.pts.push(p); visaRitning(); ritaVerktyg(); } }
// Lättare omritning under löpande ritning: uppdatera bara linjen, och verktygsraden högst var 300:e ms.
function visaRitningLatt(){ if (!K.ritLinjer){ return visaRitning(); } const ll=K.pts.map(tillLL); K.ritLinjer.forEach(l=>l.setLatLngs(ll));
  clearTimeout(K.lopT); K.lopT=setTimeout(()=>{ visaRitning(); ritaVerktyg(); }, 300); }
function visaRitning(){
  K.ritGrupp.clearLayers(); K.gummi=null; if(K.lage!=='rita') return uppdSikte();
  const ll=K.pts.map(tillLL), farg=ltyp(K.ltyp)[2];
  K.ritLinjer=null;
  if (ll.length>=2){ K.ritLinjer=[L.polyline(ll,{color:farg==='#111111'?'#fff':'#000',weight:6,opacity:0.7,interactive:false}).addTo(K.ritGrupp), L.polyline(ll,{color:farg,weight:3,interactive:false}).addTo(K.ritGrupp)]; }
  K.gummi=L.polyline([], {color:farg,weight:1.5,dashArray:'4 4',interactive:false}).addTo(K.ritGrupp);
  ll.forEach((q,i)=>(ll.length<400 || i===0 || i===ll.length-1 || i%5===0) && L.circleMarker(q,{radius:i===ll.length-1?6:(ll.length>60?2.5:4),color:'#000',weight:1,fillColor:i===0?'#fff':farg,fillOpacity:1,interactive:false}).addTo(K.ritGrupp));
  uppdSikte();
}
// Ändra linje: brytpunkterna hålls som {p, o} där o är ursprungsläget (null för nya), så att anslutande linjer kan följa med.
function startaAndra(l){
  K.lage='andra'; K.red={id:l.id, kod:l.kod, v:l.c.map(p=>({p:p.slice(), o:p.slice()}))}; K.valtHorn=null; K.redHist=[];
  ritaAvdLager(); visaAndring();
}
function sparaHistorik(){ K.redHist.push(JSON.stringify(K.red.v)); if(K.redHist.length>100) K.redHist.shift(); }
function visaAndring(){
  K.ritGrupp.clearLayers(); const V=K.red.v, farg=ltyp(K.red.kod)[2];
  L.polyline(V.map(x=>tillLL(x.p)),{color:'#000',weight:6,opacity:0.6,interactive:false}).addTo(K.ritGrupp);
  L.polyline(V.map(x=>tillLL(x.p)),{color:farg==='#111111'?'#fff':'#000',weight:6,opacity:0.7,interactive:false}).addTo(K.ritGrupp); L.polyline(V.map(x=>tillLL(x.p)),{color:farg,weight:3,interactive:false}).addTo(K.ritGrupp);
  V.forEach((x,i)=>{
    const vald=K.valtHorn===i;
    const h=L.marker(tillLL(x.p),{draggable:true, zIndexOffset:vald?1000:0, icon:L.divIcon({className:'khorn'+(vald?' vald':''), iconSize:vald?[26,26]:[20,20]})});
    h.on('dragstart', ()=>sparaHistorik());
    h.on('dragend', ()=>{ x.p=fast(franLL(h.getLatLng())); K.valtHorn=i; visaAndring(); });
    h.on('click', e=>{ L.DomEvent.stopPropagation(e); K.valtHorn = K.valtHorn===i ? null : i; visaAndring(); });
    h.addTo(K.ritGrupp);
    if (i===V.length-1) return;
    const q=V[i+1].p, mid=[(x.p[0]+q[0])/2,(x.p[1]+q[1])/2];
    const m=L.marker(tillLL(mid),{draggable:true, icon:L.divIcon({className:'kmitt', iconSize:[14,14]})});
    m.on('dragstart', ()=>sparaHistorik());
    m.on('dragend', ()=>{ V.splice(i+1,0,{p:fast(franLL(m.getLatLng())),o:null}); K.valtHorn=i+1; visaAndring(); });
    m.on('click', e=>{ L.DomEvent.stopPropagation(e); sparaHistorik(); V.splice(i+1,0,{p:mid.map(rund),o:null}); K.valtHorn=i+1; visaAndring(); });
    m.addTo(K.ritGrupp);
  });
  uppdSikte();
}
function sparaAndring(){
  const V=K.red.v, l=S.linjer.find(x=>x.id===K.red.id); if(!l) return avslutaAndra();
  linjeHist();
  // Flyttade brytpunkter som delas med andra linjer flyttas där också, så att ytorna hänger ihop.
  const flytt=V.filter(x=>x.o && (x.o[0]!==x.p[0]||x.o[1]!==x.p[1]));
  if (flytt.length) S.linjer.forEach(m=>{ if(m===l) return; let andr=false; m.c=m.c.map(q=>{ const f=flytt.find(x=>Math.hypot(x.o[0]-q[0],x.o[1]-q[1])<0.01); if(f){ andr=true; return f.p.slice(); } return q; }); if(andr) delete m.b; });
  l.c=V.map(x=>x.p); delete l.b;
  spara(); avslutaAndra(); ytorOm(); ritaAvdLager(); ritaVerktyg(); ktoast('Linjen är ändrad. Ytorna är omräknade.');
}
function avslutaAndra(){ K.lage='redigera'; K.red=null; K.valtHorn=null; K.redHist=[]; K.ritGrupp.clearLayers(); uppdSikte(); ritaAvdLager(); ritaVerktyg(); }
function avslutaRitning(){ K.lopande=null; clearTimeout(K.lopT); K.lage='redigera'; K.pts=[]; K.ritGrupp.clearLayers(); uppdSikte(); ritaAvdLager(); ritaVerktyg(); }
function stangRing(r){ const q=r.slice(); if(q[0][0]!==q[q.length-1][0]||q[0][1]!==q[q.length-1][1]) q.push(q[0].slice()); return q; }
function normGeom(g){ const f=r=>stangRing(r); return g.type==='Polygon'?{type:'Polygon',coordinates:g.coordinates.map(f)}:{type:'MultiPolygon',coordinates:g.coordinates.map(p=>p.map(f))}; }
function nyAvdelning(nr){
  const n={id:ny(), nr: nr!=null? String(nr) : nastaNr(), areal:'',agoslag:'1',hkl:'',siArt:'',siArtV:1,terrang:'3',hkJust:'',ungskog:'',tidpAvv:'',anmKoder:'',atgard:'',anm:'',man:{andel:{},dgv:{}},ytor:[]};
  S.avd.push(n); return n;
}

// ---- GPS ----
// Kontinuerlig GPS: markören flyttas (skapas inte om) vid varje position, kartan följer med i följ-läge,
// kurspil när man rör sig, noggrannhet och avstånd till närmaste gräns i en liten ruta. Skärmen hålls vaken.
// Knappen ◎: av → på och följ → (efter att man flyttat kartan) följ igen → av.
function gpsStart(){
  if (!navigator.geolocation) return ktoast('Enheten saknar GPS i webbläsaren.');
  if (K.gpsWatch!=null && !K.folj){ K.folj=true; if(K.gps) K.karta.panTo(tillLL([K.gps.e,K.gps.n])); vakenUppd(); return gpsKnapp(); }
  if (K.gpsWatch!=null) return gpsStopp();
  K.folj=true; K.gpsSenast=null;
  K.gpsWatch = navigator.geolocation.watchPosition(gpsFix, err=>{ if(err.code===1){ ktoast('Appen får inte använda platsen. Tillåt plats i enhetens inställningar.'); gpsStopp(); } else gpsChip(); }, {enableHighAccuracy:true, maximumAge:0, timeout:20000});
  K.gpsPaus=false; vakenUppd(); gpsKnapp(); gpsChip(); ritaVerktyg();
}
function gpsStopp(){ if(K.gpsWatch!=null) navigator.geolocation.clearWatch(K.gpsWatch); K.gpsWatch=null; K.gps=null; K.folj=false; K.gpsPaus=false; clearTimeout(K.gpsTimer);
  K.gpsGrupp.clearLayers(); K.gpsLager=null; vakenUppd(); gpsKnapp(); gpsChip(); ritaVerktyg(); }
function gpsFix(p){
  setTimeout(()=>{ if(K && K.lopande==='gps') lopandeGps(gpsPunkt()); }, 0);
  const forst=!K.gps, [e,n]=SWEREF.fram(p.coords.latitude,p.coords.longitude), acc=Math.round(p.coords.accuracy);
  // Kurs: från enheten om den rör sig, annars från förflyttningen sedan förra kursen
  let kurs=K.gps&&K.gps.kurs; const sp=p.coords.speed, hd=p.coords.heading;
  if (hd!=null && !isNaN(hd) && sp!=null && sp>0.4) kurs=hd;
  else if (K.gpsSenast){ const dx=e-K.gpsSenast[0], dy=n-K.gpsSenast[1], d=Math.hypot(dx,dy); if (d>Math.max(3, acc/2)){ kurs=(Math.atan2(dx,dy)*180/Math.PI+360)%360; K.gpsSenast=[e,n]; } }
  else K.gpsSenast=[e,n];
  K.gps={e,n,acc,t:Date.now(),kurs};
  const ll=tillLL([e,n]);
  if (!K.gpsLager){ K.gpsLager={
      cirkel:L.circle(ll,{radius:acc,color:'#1a73e8',weight:1,fillOpacity:0.1,interactive:false}).addTo(K.gpsGrupp),
      punkt:L.marker(ll,{interactive:false, keyboard:false, zIndexOffset:1000, icon:L.divIcon({className:'kgps', html:'<svg class="pil" viewBox="-20 -20 40 40" width="40" height="40"><path d="M0,-21 L6,-9 L-6,-9Z" fill="#1a73e8" stroke="#fff" stroke-width="1.5"/></svg><b></b>', iconSize:[22,22]})}).addTo(K.gpsGrupp) }; }
  else { K.gpsLager.cirkel.setLatLng(ll).setRadius(acc); K.gpsLager.punkt.setLatLng(ll); }
  const el=K.gpsLager.punkt.getElement(); if (el) el.classList.remove('gammal'); pilUppd();
  if (K.folj && vy.sida==='karta'){ const z=K.karta.getZoom(); if (forst && z<13) K.karta.setView(ll, 13); else { const pt=K.karta.latLngToContainerPoint(ll), c=K.karta.getSize().divideBy(2); if (pt.distanceTo(c)>4) K.karta.panTo(ll, {animate:true, duration:0.25}); } }
  gpsChip(); if (forst) ritaVerktyg();
  // Ingen timer som tickar hela tiden: bara en kontroll 11 s efter senaste position (blek punkt om inget nytt kommit).
  clearTimeout(K.gpsTimer); K.gpsTimer=setTimeout(gpsChip, 11000);
  if (vy.sida!=='karta') gpsPausa(); // GPS:en behövs inte när kartan inte visas
}
// Spara batteri: GPS:en pausas när appen göms eller kartfliken lämnas, och startar igen när kartan visas.
function gpsPausa(){ if (K.gpsWatch==null) return; navigator.geolocation.clearWatch(K.gpsWatch); K.gpsWatch=null; K.gpsPaus=true; clearTimeout(K.gpsTimer); vakenUppd(); }
function gpsAterupta(){ if (!K || !K.gpsPaus || document.visibilityState!=='visible' || vy.sida!=='karta') return; K.gpsPaus=false;
  K.gpsWatch = navigator.geolocation.watchPosition(gpsFix, err=>{ if(err.code!==1) gpsChip(); }, {enableHighAccuracy:true, maximumAge:0, timeout:20000}); vakenUppd(); gpsKnapp(); gpsChip(); }
// Pilen vid GPS-punkten: kompassens riktning när den finns (även när man står still), annars riktningen man rör sig i.
function pilUppd(){ const el=K.gpsLager&&K.gpsLager.punkt.getElement(); if(!el) return; const pil=el.querySelector('.pil');
  const ko=K.kompass&&Date.now()-K.kompass.t<3000?K.kompass.r:null, r=ko!=null?ko:(K.gps&&K.gps.kurs);
  pil.style.display=r==null?'none':''; if(r!=null) pil.style.transform='rotate('+r+'deg)'; el.classList.toggle('kompass', ko!=null); }
// ---- Kompass ----
// Kompassriktning (magnetisk) → kartans rutnätsriktning: r = k + m − c (Lantmäteriet), m = missvisning, c = meridiankonvergens.
// Missvisningen är en anpassning till WMM2025 för Sverige år 2027 (fel under 0,2°). Konvergensen ≈ (λ−15°)·sin φ i SWEREF 99 TM.
function missvisning(la,lo){ const a=la-62, b=lo-16; return 7.657+0.2259*a+0.417*b+0.0191*a*b; }
function kompassLyssna(e){
  let k=null; if (typeof e.webkitCompassHeading==='number' && e.webkitCompassHeading>=0) k=e.webkitCompassHeading; else if (e.absolute && e.alpha!=null) k=360-e.alpha;
  if (k==null || !Number.isFinite(+k)) return;
  const vinkel=(screen.orientation&&screen.orientation.angle)||window.orientation||0; k=(k+vinkel+360)%360;
  let m=0, c=0; if (K.gps){ const [la,lo]=SWEREF.bak(K.gps.e,K.gps.n); m=missvisning(la,lo); c=(lo-15)*Math.sin(la*Math.PI/180); }
  const r=(k+m-c+720)%360, nu=Date.now(), f=K.kompass;
  // Högst fem uppdateringar per sekund, och bara när riktningen ändrats minst 2°.
  if (f && nu-f.t<200 && Math.abs(((r-f.r+540)%360)-180)<2) return;
  K.kompass={r,t:nu}; pilUppd();
}
async function kompassTillstand(){ // måste anropas från ett tryck (iPhone/iPad frågar om lov)
  try { if (typeof DeviceOrientationEvent!=='undefined' && typeof DeviceOrientationEvent.requestPermission==='function' && !K.kompassOk){ K.kompassOk = (await DeviceOrientationEvent.requestPermission())==='granted'; } else K.kompassOk=true; } catch(e){ K.kompassOk=false; }
  kompassUppd(); }
function kompassUppd(){ const pa = K.kompassOk && K.gpsWatch!=null && K.folj;
  if (pa && !K.kompassPa){ K.kompassHandel = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation'; window.addEventListener(K.kompassHandel, kompassLyssna); K.kompassPa=true; }
  else if (!pa && K.kompassPa){ window.removeEventListener(K.kompassHandel, kompassLyssna); K.kompassPa=false; K.kompass=null; pilUppd(); } }
function gpsKnapp(){ const b=K.el.querySelector('[data-k="gps"]'); if(!b) return; b.classList.toggle('on', K.gpsWatch!=null); b.classList.toggle('folj', K.gpsWatch!=null && K.folj);
  b.title = K.gpsWatch==null ? 'Starta GPS' : K.folj ? 'GPS följer dig (tryck för att stänga av)' : 'Följ min position igen'; }
// Liten ruta under knapparna: noggrannhet och närmaste gräns
function gpsChip(){
  let c=K.el.querySelector('.kgpsinfo'); if (K.gpsWatch==null && !K.gpsPaus){ if(c) c.remove(); return; }
  if (!c){ c=document.createElement('div'); c.className='kgpsinfo'; K.el.appendChild(c); }
  const g=K.gps, alder=g?(Date.now()-g.t)/1000:null;
  if (K.gpsLager){ const el=K.gpsLager.punkt.getElement(); if(el) el.classList.toggle('gammal', alder>10); }
  if (!g){ c.innerHTML='<b>GPS</b> söker…'; c.className='kgpsinfo'; return; }
  c.className='kgpsinfo '+(alder>10?'gammal':g.acc<=5?'bra':g.acc<=15?'ok':'dalig');
  c.innerHTML=`<b>±${g.acc} m</b>${alder>10?` · ${Math.round(alder)} s sedan`:''}`;
}
// Håll skärmen vaken medan GPS:en är på (stöds i nyare Safari/Chrome)
async function vakenPa(){ try { if ('wakeLock' in navigator && !K.vaken && document.visibilityState==='visible') { K.vaken=await navigator.wakeLock.request('screen'); K.vaken.addEventListener('release', ()=>{ K.vaken=null; }); } } catch(e){} }
function vakenUppd(){ if (K.gpsWatch!=null && K.folj) vakenPa(); else vakenAv(); kompassUppd(); }
function vakenAv(){ try { if (K.vaken) K.vaken.release(); } catch(e){} K.vaken=null; }
document.addEventListener('visibilitychange', ()=>{ if (!K) return; if (document.visibilityState==='hidden') gpsPausa(); else gpsAterupta(); });
function gpsPunkt(){ // färsk position eller null
  if (K && K.gps && Date.now()-K.gps.t<15000) return K.gps; return null; }
function enGpsPosition(){ return new Promise((ok,nej)=>{ if(!navigator.geolocation) return nej(new Error('Ingen GPS')); const g=gpsPunkt(); if(g) return ok(g);
  navigator.geolocation.getCurrentPosition(p=>{ const [e,n]=SWEREF.fram(p.coords.latitude,p.coords.longitude); ok({e:rund(e),n:rund(n),acc:Math.round(p.coords.accuracy),t:Date.now()}); }, nej, {enableHighAccuracy:true, maximumAge:5000, timeout:30000}); }); }

// ---- Klick i kartvyn ----
function kartKlick(e){
  const b=e.target.closest('button[data-k]'); if(!b || !K.el.contains(b)) return; e.stopPropagation();
  const k=b.dataset.k, a=S.avd.find(x=>x.id===K.valdAvd), l=S.linjer&&S.linjer.find(x=>x.id===K.valdLinje);
  if (!['bekrLinje','bekrLosgor'].includes(k)) K.bekr=null;
  switch(k){
    case 'gps': { const r=gpsStart(); if (K.gpsWatch!=null && K.kompassOk===undefined) kompassTillstand(); return r; }
    case 'lager': { const pn=K.el.querySelector('.kpanel'); if (pn && !pn.hidden) { pn.hidden=true; return; } return visaPanel(); }
    case 'stangPanel': K.el.querySelector('.kpanel').hidden=true; return;
    case 'redigera': return borjaRedigera();
    case 'slutaRedigera': return slutaRedigera();
    case 'avmarkera': valjPkYta(null); K.valdAvd=null; K.valdYta=null; K.valdLinje=null; ritaAvdLager(); return ritaVerktyg();
    case 'avdTabell': vy={sida:'start',avd:null,yta:0,bekr:null}; return rita();
    case 'bakgrund': return bytBakgrund();
    case 'kartPdf': return kartPdf();
    case 'lopande': { const l=b.dataset.l; K.lopande = K.lopande===l ? null : l; if (K.lopande==='gps'){ if(K.gpsWatch==null) gpsStart(); lopandeGps(gpsPunkt()); } if (K.lopande==='sikte') lopandeSikte(); return ritaVerktyg(); }
    case 'mat': K.lage='mat'; K.mat={typ:(K.mat&&K.mat.typ)||'avst', pts:[]}; K.valdAvd=null; K.valdYta=null; ritaAvdLager(); uppdSikte(); ritaVerktyg(); ritaMat(); return;
    case 'matPunkt': uppdSikte(); return matPunkt(K.sikt||franLL(K.karta.getCenter()));
    case 'matGps': { const g=gpsPunkt(); if(!g){ if(K.gpsWatch==null) gpsStart(); return ktoast('Väntar på GPS-position…'); } if(g.acc>30) ktoast('Osäker position (±'+g.acc+' m).'); return matPunkt([g.e,g.n]); }
    case 'matTyp': K.mat.typ=b.dataset.t; ritaVerktyg(); return ritaMat();
    case 'matAngra': K.mat.pts.pop(); ritaVerktyg(); return ritaMat();
    case 'matRensa': K.mat.pts=[]; ritaVerktyg(); return ritaMat();
    case 'matKlar': K.lage='normal'; uppdSikte(); return ritaVerktyg();
    case 'visaRam': { K.ramPa=false; lasUtskr(); K.utskr.c=null; K.el.querySelector('.kpanel').hidden=true; return ramStart(); }
    case 'ramAv': K.ramPa=false; K.utskr.c=null; return ritaRam();
    case 'ramSkala': { const cur=utskriftRam(K.utskr).skala, L2=UTSKR_SKALOR; let j=L2.findIndex(x=>x>=cur); if (j<0) j=L2.length;
      j = +b.dataset.d>0 ? (L2[j]===cur?j+1:j) : j-1; j=Math.max(0,Math.min(L2.length-1,j)); const c=K.utskr.c=franLL(K.karta.getCenter()); K.utskr.skala=String(L2[j]); ritaRam();
      const [e0,n0,e1,n1]=utskriftRam(K.utskr).ram; K.karta.fitBounds(L.latLngBounds(tillLL([e0,n0]),tillLL([e1,n1])),{padding:[30,30], animate:false}); K.karta.panTo(tillLL(c),{animate:false}); return; }
    case 'ramVrid': K.utskr.papper = K.utskr.papper==='a4s' ? 'a4l' : 'a4s'; K.utskr.c=franLL(K.karta.getCenter()); return ritaRam();
    case 'ramInst': return visaPanel().then(()=>{ const h=[...K.el.querySelectorAll('.kpanel h3')].find(x=>/Skriv ut/.test(x.textContent)); if(h) h.scrollIntoView(); });
    case 'sksTest': return sksTest();
    case 'gSpara': { const k=((K.el.querySelector('#g-nyckel')||{}).value||'').trim(); if(!k) return ktoast('Klistra in API-nyckeln först.'); localStorage.setItem(GKEY,k); localStorage.removeItem('faltstodkarta.gsession'); K.gStatus=null; K.webbBg='google'; localStorage.setItem('faltstodkarta.webbbg','google'); localStorage.setItem('faltstodkarta.osm','0'); if(K.goog){ K.karta.removeLayer(K.goog); K.goog=null; } return osmUppd().then(visaPanel); }
    case 'gAktivera': { K.webbBg='google'; localStorage.setItem('faltstodkarta.webbbg','google'); localStorage.setItem('faltstodkarta.osm','0'); return osmUppd().then(visaPanel); }
    case 'gGlom': { localStorage.removeItem(GKEY); localStorage.removeItem('faltstodkarta.gsession'); if(K.goog){ K.karta.removeLayer(K.goog); K.goog=null; } K.gSess=null; K.gStatus=null; if(K.webbBg==='google'){ K.webbBg='osm'; localStorage.setItem('faltstodkarta.webbbg','osm'); localStorage.setItem('faltstodkarta.osm','1'); } osmUppd(); ktoast('API-nyckeln är borttagen från enheten.'); return visaPanel(); }
    case 'sksSpara': { const u=(K.el.querySelector('#sks-u')||{}).value||'', pw=(K.el.querySelector('#sks-p')||{}).value||''; if(!u.trim()||!pw) return ktoast('Fyll i både användarnamn och lösenord.'); localStorage.setItem('faltstodkarta.sksinlogg', JSON.stringify({u:u.trim(), p:pw})); K.sksToken=null; K.sksMeddelat=false; ktoast('Inloggningen är sparad på enheten. Tryck på Testa lagren för att prova den.'); return visaPanel(); }
    case 'sksGlom': { localStorage.removeItem('faltstodkarta.sksinlogg'); K.sksToken=null; ['mhojd','vol','mdiam','gy'].forEach(id=>{ if(K.wmsLager&&K.wmsLager[id]){ K.karta.removeLayer(K.wmsLager[id]); delete K.wmsLager[id]; } }); ktoast('Inloggningen är borttagen från enheten.'); return visaPanel(); }
    case 'valjBakgrund': K.bakgrund=b.dataset.id; localStorage.setItem('faltstodkarta.bakgrund', K.bakgrund); visaLagerPaket(); return visaPanel();
    case 'fyllning': K.fyll = K.fyll===0?0.2 : K.fyll<0.3?0.4 : K.fyll<0.5?0.65 : 0; localStorage.setItem('faltstodkarta.fyll2', K.fyll); ritaAvdLager(); return ritaVerktyg();
    // Ny linje
    case 'kopieraPkYta': return kopieraPkYta();
    case 'nyText': { uppdSikte(); const q=K.sikt||franLL(K.karta.getCenter()); S.texter=S.texter||[]; const x={id:linjeId(), t:'', e:Math.round(q[0]*100)/100, n:Math.round(q[1]*100)/100, size:40, rot:0}; S.texter.push(x); K.valdText=x.id; K.valdLinje=null; ritaAvdLager(); ritaEtiketter(); ritaVerktyg(); const i=K.el.querySelector('#k-text'); if(i) i.focus(); return; }
    case 'textRot': case 'textHit': case 'textBort': { const x=(S.texter||[]).find(y=>y.id===K.valdText); if(!x) return;
      if (k==='textRot'){ const d=+b.dataset.d; x.rot = d ? Math.round(((x.rot||0)+d*Math.PI/12)*1e4)/1e4 : 0; }
      if (k==='textHit'){ uppdSikte(); const q=K.sikt||franLL(K.karta.getCenter()); x.e=Math.round(q[0]*100)/100; x.n=Math.round(q[1]*100)/100; }
      if (k==='textBort'){ S.texter=S.texter.filter(y=>y!==x); K.valdText=null; }
      spara(); ritaEtiketter(); return ritaVerktyg(); }
    case 'textKlar': textKlar(); ritaEtiketter(); return ritaVerktyg();
    case 'nyLinje': K.valdText=null; K.lage='rita'; K.pts=[]; K.valdLinje=null; ritaAvdLager(); return visaRitning();
    case 'gpsPunkt': { const g=gpsPunkt(); if(!g){ if(K.gpsWatch==null) gpsStart(); return ktoast('Väntar på GPS-position…'); } if(g.acc>30) ktoast('Osäker position (±'+g.acc+' m).'); return ritaPunkt(fast([rund(g.e),rund(g.n)])); }
    case 'korsPunkt': return ritaPunkt(fast(franLL(K.karta.getCenter())));
    case 'raderaSista': K.pts.pop(); return visaRitning();
    case 'kastaOm': K.pts.reverse(); return visaRitning();
    case 'rensaSkiss': K.pts=[]; return visaRitning();
    case 'avbrytSkiss': return avslutaRitning();
    case 'linjeKlar': {
      if (K.pts.length<2) return; linjeHist();
      const ny={id:linjeId(), kod:+K.ltyp, c:K.pts.slice()}; S.linjer.push(ny); const kl=klippLinje(ny); spara();
      const fore=(K.ytor||[]).length, lo=KLIPP_KODER.includes(ny.kod)?losaAndar(ny.c, ny.id):0; ytorOm(); const efter=K.ytor.length;
      avslutaRitning();
      return ktoast(`Linjen (${ltyp(ny.kod)[1]}) är sparad (${fmt(linjeLangd(ny.c),0)} m).`+(kl.kort>0.05?` Utstickande ände klipptes av (${fmt(kl.kort,1)} m).`:'')+(efter!==fore?` Ytor: ${fore} → ${efter}.`:'')+(lo?` Obs! ${lo===2?'Båda ändarna':'En ände'} sitter inte fast i någon linje.`:'')); }
    // Vald linje
    case 'andraLinje': if(l) startaAndra(l); return;
    case 'bekrLinje': K.bekr='taBortLinje'; return ritaVerktyg();
    case 'taBortLinje': if(l){ linjeHist(); S.linjer=S.linjer.filter(x=>x!==l); K.valdLinje=null; spara(); ytorOm(); ritaAvdLager(); ritaVerktyg(); ktoast('Linjen är borttagen. Ångra finns i verktygsraden.'); } return;
    case 'delaLinje': { if(!l) return; const p=franLL(K.karta.getCenter()); let bi=-1, bt=0, bd=Infinity, bp=null;
      for (let i=1;i<l.c.length;i++){ const A=l.c[i-1], B=l.c[i], vx=B[0]-A[0], vy=B[1]-A[1], L2=vx*vx+vy*vy; if(!L2) continue; let t=((p[0]-A[0])*vx+(p[1]-A[1])*vy)/L2; t=Math.max(0,Math.min(1,t)); const q=[A[0]+t*vx,A[1]+t*vy], d=Math.hypot(q[0]-p[0],q[1]-p[1]); if(d<bd){ bd=d; bi=i; bt=t; bp=q.map(rund); } }
      if (bd>30*mPerPx()) return ktoast('Flytta kartan så att siktet ligger på linjen.');
      let c1, c2; if (bt<1e-6){ if(bi===1) return ktoast('Siktet är vid linjens ände.'); c1=l.c.slice(0,bi); c2=l.c.slice(bi-1); } else if (bt>1-1e-6){ if(bi===l.c.length-1) return ktoast('Siktet är vid linjens ände.'); c1=l.c.slice(0,bi+1); c2=l.c.slice(bi); } else { c1=[...l.c.slice(0,bi),bp]; c2=[bp,...l.c.slice(bi)]; }
      linjeHist(); const i=S.linjer.indexOf(l); S.linjer.splice(i,1,{id:linjeId(),kod:l.kod,c:c1},{id:linjeId(),kod:l.kod,c:c2}); K.valdLinje=S.linjer[i].id; spara(); ritaAvdLager(); ritaVerktyg(); return ktoast('Linjen är delad i två.'); }
    case 'linjeAngra': return linjeAngra();
    case 'klippLinje': { if(!l) return; linjeHist(); const kl=klippLinje(l); spara(); ytorOm(); ritaAvdLager(); ritaVerktyg(); return ktoast(kl.ej?ltyp(l.kod)[1]+' klipps inte (bara avdelnings-, ägoslags- och fastighetslinjer).':kl.kort>0.05?`Utstickande ände klipptes av (${fmt(kl.kort,1)} m).`:kl.lagade?'Linjens ände fästes på gränsen intill.':kl.korsningar?'Inga lösa ändar att klippa. Korsningarna är nu gemensamma brytpunkter.':'Linjen korsar inga andra linjer.'); }
    // Ändra brytpunkter
    case 'hornHit': if(K.valtHorn!=null){ sparaHistorik(); K.red.v[K.valtHorn].p=fast(franLL(K.karta.getCenter())); visaAndring(); } return;
    case 'putta': if(K.valtHorn!=null){ sparaHistorik(); const st=nudgeSteg(), d={v:[-st,0],o:[st,0],n:[0,st],s:[0,-st]}[b.dataset.d], x=K.red.v[K.valtHorn]; x.p=[rund(x.p[0]+d[0]), rund(x.p[1]+d[1])]; visaAndring(); } return;
    case 'hornBort': { const V=K.red.v; if(K.valtHorn==null) return; if(V.length<=2) return ktoast('En linje behöver minst två brytpunkter. Ta bort hela linjen i stället.'); sparaHistorik(); V.splice(K.valtHorn,1); K.valtHorn=null; return visaAndring(); }
    case 'hornEfter': { const V=K.red.v; if(K.valtHorn==null || K.valtHorn>=V.length-1) return; sparaHistorik(); const i=K.valtHorn, p=V[i].p, q=V[i+1].p; V.splice(i+1,0,{p:[rund((p[0]+q[0])/2),rund((p[1]+q[1])/2)],o:null}); K.valtHorn=i+1; return visaAndring(); }
    case 'hornKlar': K.valtHorn=null; return visaAndring();
    case 'angraRed': if(K.redHist.length){ K.red.v=JSON.parse(K.redHist.pop()); if(K.valtHorn!=null && K.valtHorn>=K.red.v.length) K.valtHorn=null; visaAndring(); } return;
    case 'avbrytAndra': return avslutaAndra();
    case 'sparaAndring': return sparaAndring();
    // Avd-ID
    case 'nrMinus': case 'nrPlus': { const m=String(K.nyNr||'').match(/^(.*?)(\d+)$/); const n=m?Math.max(1,+m[2]+(k==='nrPlus'?1:-1)):1; K.nyNr=(m?m[1]:'')+n; return ritaVerktyg(); }
    case 'nyAvdYta': { const y=K.valdYta; if(!y) return; const nr=String(K.nyNr||'').trim();
      if (nr && S.avd.some(x=>String(x.nr).trim()===nr)) return ktoast('Avd '+nr+' finns redan. Välj ett annat nummer eller Koppla till befintlig.');
      linjeHist(); const x=nyAvdelning(nr); x.idPos=inrePunkt(y.g); ytorOm(); K.valdYta=null; K.valdAvd=x.id; spara(); ritaAvdLager(); ritaVerktyg();
      return ktoast('Avd '+(x.nr||'?')+' är skapad: '+fmt(x.arealKarta,2)+' ha.'); }
    case 'kopplaLista': { const p=K.el.querySelector('.kpanel'), fria=S.avd.filter(x=>!x.idPos), med=S.avd.filter(x=>x.idPos);
      p.innerHTML=`<h2>Koppla ytan till avdelning</h2>${fria.length?`<p class="mut">Avdelningar utan yta på kartan:</p><div class="row">${fria.map(x=>`<button data-k="koppla" data-id="${esc(x.id)}">Avd ${esc(x.nr||'?')}</button>`).join('')}</div>`:''}${med.length?`<p class="mut">Lägg till som en extra del i avdelningen (avdelningen består då av flera ytor):</p><div class="row">${med.map(x=>`<button data-k="koppla" data-id="${esc(x.id)}">Avd ${esc(x.nr||'?')} (${fmt(x.arealKarta,2)} ha)</button>`).join('')}</div>`:''}<div class="row" style="margin-top:12px"><button data-k="stangPanel">Avbryt</button></div>`; p.hidden=false; return; }
    case 'slappDel': { const y=K.klickYta; if(!a||!y) return; linjeHist(); a.idDelar=(a.idDelar||[]).filter(q=>!iGeom(q,y.g)); if(a.idPos && iGeom(a.idPos,y.g)){ a.idPos=a.idDelar.shift(); } if(!a.idDelar.length) delete a.idDelar; ytorOm(); spara(); K.valdAvd=null; ritaAvdLager(); ritaVerktyg(); return ktoast('Delen är släppt från avd '+(a.nr||'?')+' och saknar nu avd-ID.'); }
    case 'koppla': { const y=K.valdYta, x=S.avd.find(z=>z.id===b.dataset.id); if(!y||!x) return; linjeHist(); if (x.idPos) (x.idDelar=x.idDelar||[]).push(inrePunkt(y.g)); else x.idPos=inrePunkt(y.g); ytorOm(); K.valdYta=null; K.valdAvd=x.id; spara(); K.el.querySelector('.kpanel').hidden=true; ritaAvdLager(); ritaVerktyg();
      return ktoast('Ytan är kopplad till avd '+(x.nr||'?')+': '+fmt(x.arealKarta,2)+' ha.'); }
    case 'flyttaId': { if(!a) return; const p=franLL(K.karta.getCenter()), y=(K.ytor||[]).find(y=>iGeom(p,y.g)); if(!y) return ktoast('Siktet ligger inte i någon yta.');
      if (y.avd && y.avd!==a) return ktoast('Ytan har redan avd '+(y.avd.nr||'?')+'.'); linjeHist(); a.idPos=p; ytorOm(); spara(); ritaAvdLager(); ritaVerktyg(); return ktoast('Avd '+(a.nr||'?')+' har nu ytan där siktet är: '+fmt(a.arealKarta,2)+' ha.'); }
    case 'bekrLosgor': K.bekr='losgor'; return ritaVerktyg();
    case 'losgor': if(a){ bild('Före borttaget avd-ID avd '+(a.nr||'')); delete a.idPos; delete a.idDelar; delete a.geom; delete a.arealKarta; K.valdAvd=null; ytorOm(); spara(); ritaAvdLager(); ritaVerktyg(); ktoast('Avd '+(a.nr||'?')+' är inte längre kopplad till ytan. Avdelningens uppgifter finns kvar.'); } return;
    case 'oppnaAvd': if(a){ vy={sida:'avd',avd:a.id,yta:0,bekr:null}; rita(); } return;
    case 'nyYta': return nyYtaHar();
    // Kartpaket
    case 'visaPaket': { const p=K.paket.find(x=>x.id===b.dataset.id); if(p){ K.karta.fitBounds(L.latLngBounds(tillLL([p.box[0],p.box[1]]),tillLL([p.box[2],p.box[3]]))); K.el.querySelector('.kpanel').hidden=true; } return; }
    case 'bekrPaket': K.bekr='paket:'+b.dataset.id; return visaPanel();
    case 'taBortPaket': return paketTaBort(b.dataset.id).then(laddaPaket).then(()=>{ ktoast('Kartpaketet är borttaget.'); visaPanel(); });
    case 'sparaPaket': return exporteraPaket(b.dataset.obj==='1');
    case 'bekrObjekt': K.bekr='objekt'; return visaObjektVal();
    case 'bytObjekt': return bytObjekt();
    case 'delaFore': return Promise.resolve(delaKopia()).then(()=>visaObjektVal());
    case 'behallObjekt': K.vantandeObjekt=null; K.el.querySelector('.kpanel').hidden=true; return ktoast('Kartan är inläst. Objektet i appen är oförändrat.');
    case 'avdFranPaket': return avdFranPaket(b.dataset.id);
    case 'linjerFranPaket': return linjerFranPaket(b.dataset.id);
    case 'geojson': return exporteraGeojson();
    case 'kml': return exporteraKml();
    case 'shape': return exporteraShape();
    case 'forestand': return exporteraForestand();
    case 'forbered': return visaForbered();
    case 'fsIn': { const d=K.forberedda&&K.forberedda.fs[+b.dataset.i]; if(!d||d.inlast) return; forestandIn(d); d.inlast=true; const F=K.forberedda; if(!F.raster.length && !F.vektor.length){ K.el.querySelector('.kpanel').hidden=true; return; } return visaForbered(); }
    case 'skapaPaket': return skapaPaket();
  }
}
// Avsluta textredigering: en text utan innehåll tas bort.
// ---- Kopiera en yta ur kartpaketet (t.ex. fastighetsgräns från Lantmäteriet) till objektets linjer ----
function pkYtaVid(p){ let bast=null, ba=Infinity;
  K.paket.forEach(pk=>{ if(pk.dold) return; (pk.lager||[]).forEach(l=>{ if(l.iObjekt||l.dold||l.roll==='text'||l.typ!=='yta') return;
    l.obj.forEach(o=>{ const b=o.b||(o.b=geomBox(o.g)); if(p[0]<b[0]||p[0]>b[2]||p[1]<b[1]||p[1]>b[3]) return; if(!iGeom(p,o.g)) return; const a=geomAreal(o.g); if(a<ba){ ba=a; bast={g:o.g, ha:a/10000, namn:l.etikett&&o.p?String(o.p[l.etikett]??''):'', lager:l.namn, avd:l.roll==='avd', l}; } }); }); });
  // Fastighet med flera skiften: alla ytor i samma lager med samma beteckning.
  if (bast){ const sk=bast.namn ? bast.l.obj.filter(o=>o.p && String(o.p[bast.l.etikett]??'')===bast.namn) : []; bast.skiften=(sk.length>1?sk.map(o=>o.g):[bast.g]).map(g=>({g, pa:true, ha:geomAreal(g)/10000})); }
  return bast; }
function valjPkYta(y){ K.valdPkYta=y; if(K.pkMark){ K.karta.removeLayer(K.pkMark); K.pkMark=null; }
  if (y) K.pkMark=L.featureGroup(y.skiften.flatMap(sk=>polysAv(sk.g).map(pp=>L.polygon(pp.map(r=>r.map(tillLL)), sk.pa ? {renderer:K.rend, color:'#00e5ff', weight:4, dashArray:'8 6', fill:true, fillColor:'#00e5ff', fillOpacity:0.18, interactive:false} : {renderer:K.rend, color:'#888', weight:2, dashArray:'4 6', fill:false, interactive:false})))).addTo(K.karta); }
function vaxlaSkifte(p){ const y=K.valdPkYta; if(!y || y.skiften.length<2) return false; const sk=y.skiften.find(x=>iGeom(p,x.g)); if(!sk) return false; sk.pa=!sk.pa; valjPkYta(y); ritaVerktyg(); return true; }
function kopieraPkYta(){ const y=K.valdPkYta; if(!y) return; const valda=y.skiften.filter(x=>x.pa); if(!valda.length) return ktoast('Inget skifte är valt.'); linjeModell(); linjeHist();
  const kod = y.avd ? 53 : 16;
  const finns=new Set(S.linjer.map(l=>JSON.stringify(l.c)));
  let nya=0; avdLinjer(valda.flatMap(x=>polysAv(x.g)), []).forEach(l=>{ const c=l.c.map(q=>q.map(rund)); const k=JSON.stringify(c), kr=JSON.stringify(c.slice().reverse()); if(finns.has(k)||finns.has(kr)) return; finns.add(k); S.linjer.push({id:linjeId(), kod, c}); nya++; });
  valjPkYta(null); spara(); ytorOm(); ritaAvdLager(); ritaVerktyg();
  ktoast(nya ? `Gränsen är kopierad (${nya} ${nya===1?'linje':'linjer'}, ${ltyp(kod)[1].toLowerCase()}). Rita nya linjer över ytan för att dela den i bestånd, och tryck på ytan för att ge den ett avd-ID.` : 'Gränsen finns redan i objektet.'); }
function textKlar(){ if (K.valdText){ const n=(S.texter||[]).length; S.texter=(S.texter||[]).filter(x=>x.id!==K.valdText || String(x.t||'').trim()); if (S.texter.length!==n) spara(); } K.valdText=null; }
function kartAndring(e){
  const t=e.target;
  if (t.dataset.kf==='textT' || t.dataset.kf==='textSize'){ const x=(S.texter||[]).find(y=>y.id===K.valdText); if(!x) return; if(t.dataset.kf==='textT') x.t=t.value.slice(0,80); else { x.size=+t.value; ritaVerktyg(); } spara(); return ritaEtiketter(); }
  if (t.dataset.kf==='visaFoton'){ K.visaFoton=t.checked; localStorage.setItem('faltstodkarta.fotokarta', t.checked?'1':'0'); return ritaFotoLager(); }
  if (t.dataset.kf==='visaYtor'){ K.visaYtor=t.checked; localStorage.setItem('faltstodkarta.ytor', t.checked?'1':'0'); return ritaAvdLager(); }
  if (t.dataset.ku!==undefined){ lasUtskr(); if (K.ramPa){ if(!K.utskr.c) K.utskr.c=franLL(K.karta.getCenter()); ritaRam(); } return; }
  if (t.dataset.kf==='jbbtext'){ K.jbbText=t.checked; localStorage.setItem('faltstodkarta.jbbtext', t.checked?'1':'0'); K.jbbVy=null; return jbbTextUppd(); }
  if (t.dataset.kf==='etikag'){ K.etikAg=t.checked; localStorage.setItem('faltstodkarta.etikag', t.checked?'1':'0'); return ritaEtiketter(); }
  if (t.dataset.kf==='wms'){ const id=t.dataset.id; K.wmsPa=K.wmsPa.filter(x=>x!==id); if (t.checked) K.wmsPa.push(id); localStorage.setItem('faltstodkarta.wms', JSON.stringify(K.wmsPa)); if (t.checked && !navigator.onLine) ktoast('Lagret visas när du har nät.'); return wmsUppd(); }
  if (t.dataset.kf==='webbbg'){ K.webbBg=t.value; localStorage.setItem('faltstodkarta.webbbg', t.value); localStorage.setItem('faltstodkarta.osm', t.value==='osm'?'1':'0'); if (t.value==='google' && !gNyckel()) ktoast('Fyll i en API-nyckel i rutan Google flygbild.'); osmUppd().then(visaPanel); return; }
  if (t.dataset.kf==='lagerVisa' || t.dataset.kf==='lagerFarg'){ const p=K.paket.find(x=>x.id===t.dataset.id), l=p&&p.lager[+t.dataset.i]; if(!l) return;
    if (t.dataset.kf==='lagerVisa'){ l.dold=!t.checked; kdb('paket','readwrite',st=>st.put(p)); visaLagerPaket(); ritaEtiketter(); return; }
    l.farg=t.value; kdb('paket','readwrite',st=>st.put(p)); (K.lagerPaket[p.id]||[]).forEach(x=>K.karta.removeLayer(x)); delete K.lagerPaket[p.id]; return laddaPaket(); }
  if (t.dataset.kf==='filer' && t.files.length){ const f=[...t.files]; t.value=''; return lasInFiler(f); }
  if (t.dataset.kf==='filerTill' && t.files.length){ const f=[...t.files]; t.value=''; return lasInFiler(f, true); }
  if (t.dataset.kf==='visa'){ const p=K.paket.find(x=>x.id===t.dataset.id); if(p){ p.dold=!t.checked; kdb('paket','readwrite',st=>st.put(p)); laddaPaket(); } }
  if (t.dataset.kn!==undefined){ const a=S.avd.find(x=>x.id===K.valdAvd); if(a){ a.nr=t.value.trim(); spara(); ritaEtiketter(); ritaVerktyg(); ktoast(a.nr?'Avdelningen har nr '+a.nr+'.':'Numret är borttaget.'); } return; }
  if (t.dataset.kf==='nynr'){ K.nyNr=t.value.trim(); return ritaVerktyg(); }
  if (t.dataset.kf==='ltyp'){ K.ltyp=+t.value; localStorage.setItem('faltstodkarta.ltyp', t.value); return visaRitning(); }
  if (t.dataset.kf==='bytTyp'){ const l=S.linjer.find(x=>x.id===K.valdLinje); if(l){ linjeHist(); const fore=arYtgrans(l.kod); l.kod=+t.value; spara(); if(fore!==arYtgrans(l.kod)) ytorOm(); ritaAvdLager(); ritaVerktyg(); ktoast('Linjetypen är ändrad till '+ltyp(l.kod)[1]+'.'); } return; }
  if (t.dataset.kf==='fast'){ K.fastLage=t.value; localStorage.setItem('faltstodkarta.fast', t.value); }
  if (t.dataset.kf==='tryck'){ K.tryck=t.checked; }
}
async function nyYtaHar(){
  let pos=gpsPunkt(), kalla='GPS';
  if (!pos){ const c=franLL(K.karta.getCenter()); pos={e:c[0],n:c[1],acc:null,t:Date.now()}; kalla='korset'; }
  const pt=[pos.e,pos.n]; const vald=S.avd.find(x=>x.id===K.valdAvd); let a=(vald&&vald.geom&&iGeom(pt,vald.geom)?vald:null) || S.avd.find(x=>x.geom && iGeom(pt,x.geom)) || vald;
  if (!a) return ktoast('Positionen ligger inte i någon avdelning. Ge ytan ett avd-ID först (tryck på den röda ytan).');
  const y=tomYta(); y.pos={e:rund(pos.e),n:rund(pos.n),acc:pos.acc,t:pos.t,kalla}; a.ytor.push(y); spara();
  ktoast('Yta '+a.ytor.length+' i avd '+(a.nr||'?')+' (position från '+kalla+').');
  vy={sida:'avd',avd:a.id,yta:a.ytor.length-1,bekr:null}; rita();
  setTimeout(()=>{ const s=document.getElementById('steg-ytor'); if(s) window.scrollTo(0,s.getBoundingClientRect().top+window.scrollY-60); },50);
}
// Linjer från ett kartpaket (t.ex. förtolkning från pcSKOG) läggs in i objektet.
function linjerFranPaket(id){
  const p=K.paket.find(x=>x.id===id); if(!p) return; linjeModell();
  const tLager=(p.lager||[]).filter(l=>l.roll==='text' && l.textF && !l.iObjekt);
  const lager=(p.lager||[]).filter(l=>l.roll!=='text' && ((l.typ==='linje' && (l.kod!=null || l.ytorAv)) || (l.typ==='yta' && l.ytorAv)));
  if (!lager.length && !tLager.length) return ktoast('Kartpaketet har inga linjer att lägga in.');
  bild('Före inläsning av linjer'); const fore=S.linjer.length, finns=new Set(S.linjer.map(l=>JSON.stringify(l.c)));
  let nya=0, hopp=0, nyaT=0;
  // pcSKOG-texter blir egna kartetiketter i objektet (samma fält: text, storlek, vridning).
  S.texter=S.texter||[]; const tFinns=new Set(S.texter.map(x=>x.t+'|'+Math.round(x.e)+'|'+Math.round(x.n)));
  tLager.forEach(l=>{ const f=l.textF; l.obj.forEach(o=>{ const q=o.g.type==='Point'?o.g.coordinates:(o.g.coordinates||[])[0]; const t=q&&o.p[f.t]!=null?String(o.p[f.t]).trim():''; if(!t) return;
    const k=t+'|'+Math.round(q[0])+'|'+Math.round(q[1]); if(tFinns.has(k)) return; tFinns.add(k);
    S.texter.push({id:linjeId(), t, e:Math.round(q[0]*100)/100, n:Math.round(q[1]*100)/100, size:+(f.s?o.p[f.s]:0)||40, rot:+(f.r?o.p[f.r]:0)||0}); nyaT++; }); l.iObjekt=true; });
  lager.forEach(l=>{ const kod = l.kod!=null ? l.kod : /fastighet/i.test(l.namn) ? 16 : /ägoslag/i.test(l.namn) ? 51 : 53;
    // Ytor (t.ex. fastighetsindelning): gemensamma gränser blir en linje.
    const kedjor = l.typ==='yta' ? avdLinjer(l.obj.flatMap(o=>polysAv(o.g)), []).map(x=>x.c) : l.obj.flatMap(o=>o.g.type==='LineString'?[o.g.coordinates]:o.g.type==='MultiLineString'?o.g.coordinates:[]);
    const kod2 = l.typ==='yta' && l.kod==null ? (/avd|best/i.test(l.namn)?53:16) : kod;
    kedjor.forEach(c=>{
      const k=JSON.stringify(c), kr=JSON.stringify(c.slice().reverse()); if(finns.has(k)||finns.has(kr)){ hopp++; return; } finns.add(k); S.linjer.push({id:linjeId(), kod:kod2, c:c.map(q=>q.slice())}); nya++; }); });
  // Paketets kopia av linjerna döljs, så att det bara finns en linje att trycka på och ändra.
  lager.forEach(l=>{ l.iObjekt=true; }); kdb('paket','readwrite',st=>st.put(p)).catch(()=>{});
  (K.lagerPaket[p.id]||[]).forEach(x=>K.karta.removeLayer(x)); delete K.lagerPaket[p.id]; laddaPaket();
  spara(); ytorOm(); ritaAvdLager(); ritaVerktyg(); K.el.querySelector('.kpanel').hidden=true;
  const utan=K.ytor.filter(y=>!y.avd).length;
  ktoast(`${nya} linjer inlagda${hopp?` (${hopp} fanns redan)`:''}${nyaT?`, ${nyaT} texter`:''}. ${K.ytor.length} ytor${utan?`, ${utan} utan avd-ID (röda): tryck på en yta för att ge den ett nummer`:''}.`);
  zoomaAllt();
}

// ---- Lagerpanel ----
// Lägger varje avsnitt (h3 + innehållet fram till nästa h3) i en egen ram, så att avgränsningarna syns tydligt.
function ramaIn(P){ let cur=null; for (const k of [...P.children]){ if (k.tagName==='H3'){ cur=document.createElement('section'); cur.className='ksek'; P.insertBefore(cur,k); cur.appendChild(k); } else if (cur) cur.appendChild(k); } }
async function visaPanel(){
  const p=K.el.querySelector('.kpanel'); let est='';
  try { const e=await navigator.storage.estimate(); if(e&&e.usage!=null) est=`Använt i enheten: ${mb(e.usage)}${e.quota?' av ca '+mb(e.quota):''}.`; } catch(e){}
  const akt=aktivBakgrund();
  const avdMed=S.avd.filter(a=>a.geom).length, ytMed=S.avd.reduce((s,a)=>s+(a.ytor||[]).filter(y=>y.pos).length,0);
  p.innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Karta och lager</h2><button data-k="stangPanel">Stäng</button></div>
   <h3>Kartpaket i den här enheten</h3>
   ${K.paket.length?`<details class="fler" id="paketDet"${K.paketOppen?' open':''}><summary>${K.paket.length} kartpaket (${K.paket.filter(x=>!x.dold).length} visas) – tryck för att visa eller dölja listan</summary>`:''}${K.paket.length? K.paket.map(x=>{ const nAvd=(x.lager||[]).filter(l=>l.roll==='avd').reduce((s,l)=>s+l.obj.length,0), nLin=(x.lager||[]).filter(l=>!l.iObjekt && ((l.typ==='linje'&&(l.kod!=null||l.ytorAv))||(l.typ==='yta'&&l.ytorAv)||l.roll==='text')).reduce((s,l)=>s+l.obj.length,0);
     return `<div class="kpaket"><label class="row" style="margin:0;color:var(--ink);font-size:16px"><input type="checkbox" data-kf="visa" data-id="${esc(x.id)}" ${x.dold?'':'checked'} style="width:22px;min-height:22px"> <b>${esc(x.namn)}</b>${akt&&x.rutor?(akt.id===x.id?' <span class="mut">(visas som bakgrund)</span>':` <button class="lank" data-k="valjBakgrund" data-id="${esc(x.id)}">Visa som bakgrund</button>`):''}</label>
     <div class="mut">${x.rasterNamn?esc(x.rasterNamn)+': ':''}${x.rutor?x.rutor+' kartbilder, '+fmt(KART.RES0/Math.pow(2,x.maxZ),2)+' m/pixel':'Inget ortofoto'}${(x.lager||[]).map(l=>', '+esc(l.namn)+' ('+l.obj.length+')').join('')} · ${mb(x.storlek||0)}</div>
     ${(x.lager||[]).filter(l=>!l.iObjekt).length>1||(x.lager||[]).some(l=>l.roll==='tema'||l.roll==='text')?`<div class="klager">${(x.lager||[]).map((l,li)=>l.iObjekt?'':`<label class="row"><input type="checkbox" data-kf="lagerVisa" data-id="${esc(x.id)}" data-i="${li}" ${l.dold?'':'checked'}><input type="color" data-kf="lagerFarg" data-id="${esc(x.id)}" data-i="${li}" value="${esc(l.farg||'#ffffff')}" aria-label="Färg"> ${esc(l.namn.replace(/^.*\(KML\) – /,''))} <span class="mut">(${l.obj.length})</span></label>`).join('')}</div>`:''}
     <div class="row" style="margin-top:6px"><button data-k="visaPaket" data-id="${esc(x.id)}">Visa</button>${nLin?`<button data-k="linjerFranPaket" data-id="${esc(x.id)}">Lägg in ${nLin} linjer i objektet</button>`:''}${nAvd?`<button data-k="avdFranPaket" data-id="${esc(x.id)}">Lägg in ${nAvd} avdelningsgränser</button>`:''}${K.bekr==='paket:'+x.id?`<button class="confirm" data-k="taBortPaket" data-id="${esc(x.id)}">Bekräfta: ta bort paketet</button>`:`<button class="danger" data-k="bekrPaket" data-id="${esc(x.id)}">Ta bort</button>`}</div></div>`; }).join('')+'</details>' : '<p class="mut">Inga kartpaket ännu.</p>'}
   ${K.paket.length?`<h3>Skicka till iPad/iPhone</h3><p class="mut" style="margin-top:0">Alla ikryssade kartpaket (${K.paket.filter(x=>!x.dold).length} st, t.ex. ortofoto och gränser) kommer med i samma fil.</p>
   <div class="row"><button class="pri" data-k="sparaPaket" data-obj="1">Skicka objekt + karta</button><button data-k="sparaPaket">Bara kartan</button></div>`:''}
   <h3>Läs in</h3>
   <p class="mut" style="margin-top:0">Välj ett <b>kartpaket</b> (.zip som skapats i Fältstöd), eller förbered ett nytt från <b>ortofoto</b> (.tif, gärna med .tfw) och <b>gränser</b> (shapefil: .shp + .dbf + .prj, eller .gpkg). Markera alla filer på en gång. Gör det helst på datorn och skicka sedan paketet till iPad/iPhone.</p>
   <label class="kfilknapp"><span>Välj filer…</span><input type="file" multiple data-kf="filer" hidden></label>
   <h3>Ritverktyg</h3><div class="grid"><div><label for="k-fast">Vidhäftning (sökavstånd)</label><select id="k-fast" data-kf="fast">${[['av','Av'],['liten','Nära (6 px)'],['normal','Normalt (12 px)'],['stor','Långt (24 px)']].map(([v,t])=>`<option value="${v}" ${K.fastLage===v?'selected':''}>${t}</option>`).join('')}</select></div></div>
   <label class="row" style="margin:8px 0 0;color:var(--ink);font-size:16px"><input type="checkbox" data-kf="tryck" ${K.tryck?'checked':''} style="width:22px;min-height:22px"> Sätt punkter även genom att trycka direkt i kartan (bra med mus, mindre noggrant med finger)</label>
   <h3>Etiketter</h3><label class="row" style="margin:0 0 4px;color:var(--ink);font-size:16px"><input type="checkbox" data-kf="etikag" ${K.etikAg!==false?'checked':''} style="width:22px;min-height:22px"> Visa huggningsklass (skog) eller ägoslag (övrig mark) under avd-nr</label>
   <h3>Provytor</h3><label class="row" style="margin:0;color:var(--ink);font-size:16px"><input type="checkbox" data-kf="visaYtor" ${K.visaYtor?'checked':''} style="width:22px;min-height:22px"> Visa provytorna i kartan (${S.avd.reduce((t,a)=>t+(a.ytor||[]).filter(y=>y.pos).length,0)} med sparad position)</label>
   <p class="mut" style="margin-top:4px">Positionerna finns kvar när de är släckta. I PDF-utskriften väljer du provytor separat (normalt av).</p>
   <label class="row" style="margin:0;color:var(--ink);font-size:16px"><input type="checkbox" data-kf="visaFoton" ${K.visaFoton?'checked':''} style="width:22px;min-height:22px"> Visa foton i kartan (📷)</label>
   <h3>Bakgrundskarta på nätet</h3>
   <label class="row" style="margin:0 0 4px;color:var(--ink);font-size:16px"><input type="radio" name="webbbg" data-kf="webbbg" value="osm" ${K.webbBg==='osm'?'checked':''} style="width:22px;min-height:22px"> OpenStreetMap</label>
   <label class="row" style="margin:0 0 4px;color:var(--ink);font-size:16px"><input type="radio" name="webbbg" data-kf="webbbg" value="google" ${K.webbBg==='google'?'checked':''} style="width:22px;min-height:22px"> Google flygbild 🔒</label>
   <label class="row" style="margin:0 0 4px;color:var(--ink);font-size:16px"><input type="radio" name="webbbg" data-kf="webbbg" value="av" ${K.webbBg==='av'?'checked':''} style="width:22px;min-height:22px"> Ingen (bara kartpaketen)</label>
   <p class="mut" style="margin-top:4px">Visas under ortofotot och bara när det finns nät. Den hämtas medan du tittar och sparas inte, så utan nät syns bara kartpaketen.</p>
   <div class="klas"><h3>🔒 Google flygbild (egen API-nyckel)</h3>
   ${gNyckel()?`<p style="margin:0">Nyckel sparad (…${esc(gNyckel().slice(-4))}). Status: <b>${esc(K.webbBg==='google'?(K.gStatus||'startar'):'inte vald')}</b>. Hämtade rutor denna månad på den här enheten: <b>${gRutorManad()}</b>.</p><div class="row">${K.webbBg!=='google'?'<button data-k="gAktivera">Aktivera</button>':''}<button data-k="gGlom">Glöm nyckel</button></div>`
     :`<div><label for="g-nyckel">API-nyckel (Google Maps Platform)</label><input id="g-nyckel" autocomplete="off" autocapitalize="off" spellcheck="false"></div><div class="row"><button data-k="gSpara">Spara och aktivera</button></div>`}
   <details><summary>Hjälp: så skaffar man en nyckel</summary><p class="mut">1. Logga in på Google Cloud Console och skapa ett projekt med fakturering. 2. Aktivera <b>Map Tiles API</b>. 3. Skapa en API-nyckel och begränsa den till webbplatsen <b>https://johnforum.github.io/*</b> (HTTP-hänvisare) och till Map Tiles API. 4. Sätt en budget och en kvot per dag så att kostnaden inte kan skena. Nyckeln kan vara gemensam för Forum eller personlig. Den sparas bara på den här enheten och följer inte med i export eller säkerhetskopia. Google tillåter inte att bilderna sparas för användning utan nät.</p></details></div>
   <h3>Skogsstyrelsens lager</h3>${(()=>{ const ids=WMS_LAGER.filter(w=>!w[7]).map(w=>w[0]), n=ids.filter(id=>K.wmsPa.includes(id)).length; return `<details class="fler" id="sksDet"${K.detOppen&&K.detOppen.sksDet?' open':''}><summary>${ids.length} lager${n?` · ${n} tänt`:''}</summary>`; })()}${WMS_LAGER.filter(w=>!w[7]&&!w[6]).map(([id,namn,,,forkl])=>`<label class="row" style="margin:0 0 4px;color:var(--ink);font-size:16px"><input type="checkbox" data-kf="wms" data-id="${id}" ${K.wmsPa.includes(id)?'checked':''} style="width:22px;min-height:22px"> ${namn}${forkl?` <span class="mut" style="font-size:13px">(${forkl})</span>`:''}</label>`).join('')}
   <div class="klas"><h3>🔒 Kräver inloggning hos Skogsstyrelsen</h3>
   <p class="mut" style="margin-top:0">Skogliga grunddata. Lagren nedan fungerar bara med ett eget konto hos Skogsstyrelsen. Användarnamn och lösenord sparas bara på den här enheten och följer inte med i export eller säkerhetskopia.</p>
   ${WMS_LAGER.filter(w=>w[6]).map(([id,namn,,,forkl])=>`<label class="row" style="margin:0 0 4px;color:var(--ink);font-size:16px"><input type="checkbox" data-kf="wms" data-id="${id}" ${K.wmsPa.includes(id)?'checked':''} style="width:22px;min-height:22px"> ${namn}${forkl?` <span class="mut" style="font-size:13px">(${forkl})</span>`:''}</label>`).join('')}
   ${sksInlogg()?`<p style="margin:8px 0 0">Inloggad som <b>${esc(sksInlogg().u)}</b>.</p><div class="row"><button data-k="sksGlom">Glöm inloggning</button></div>`:`<div class="grid" style="margin-top:8px"><div><label for="sks-u">Användarnamn</label><input id="sks-u" autocomplete="off" autocapitalize="off" spellcheck="false"></div><div><label for="sks-p">Lösenord</label><input id="sks-p" type="password" autocomplete="off"></div></div><div class="row"><button data-k="sksSpara">Spara inloggning</button></div>`}</div>
   <p class="mut" style="margin-top:4px">Hämtas direkt från Skogsstyrelsen (öppna data) och bara när det finns nät. Släckta lager hämtar ingenting. De syns från översiktsnivå och inåt, men kommer inte med i PDF-utskriften.</p>
   </details>
   <h3>Jordbruksverkets lager</h3>${(()=>{ const ids=WMS_LAGER.filter(w=>w[7]==='sjv').map(w=>w[0]), n=ids.filter(id=>K.wmsPa.includes(id)).length; return `<details class="fler" id="sjvDet"${K.detOppen&&K.detOppen.sjvDet?' open':''}><summary>${ids.length} lager${n?` · ${n} tänt`:''}</summary>`; })()}${WMS_LAGER.filter(w=>w[7]==='sjv').map(([id,namn,,,forkl])=>`<label class="row" style="margin:0 0 4px;color:var(--ink);font-size:16px"><input type="checkbox" data-kf="wms" data-id="${id}" ${K.wmsPa.includes(id)?'checked':''} style="width:22px;min-height:22px"> ${namn}${forkl?` <span class="mut" style="font-size:13px">(${forkl})</span>`:''}</label>`).join('')}
   <label class="row" style="margin:0 0 4px 28px;color:var(--ink);font-size:15px"><input type="checkbox" data-kf="jbbtext" ${K.jbbText!==false?'checked':''} style="width:22px;min-height:22px"> Visa ägoslaget som text på blocken <span class="mut" style="font-size:13px">(från skala ca 1:8 000)</span></label>
   </details>
   <div class="row"><button data-k="sksTest">Testa lagren (Skogsstyrelsen och Jordbruksverket)</button></div><div class="ksksTest"></div>
   ${utskriftPanel()}
   <h3>Färger på avdelningarna</h3><p class="mut" style="margin-top:0">Som i pcSKOG: efter huggningsklass för skogsmark och efter ägoslag för övrig mark. Knappen <b>Färg</b> i verktygsraden ändrar hur starka färgerna är.</p>${farglista()}
   <h3>Exportera</h3><p class="mut" style="margin-top:0">All export (pcSKOG-plan, shapefil, KML och BM-filer) finns under <button class="lank" data-go="res">Resultat</button>.</p>
   <p class="mut">${est}</p>`;
  ramaIn(p); if (typeof infoIkoner==='function') infoIkoner(p);
  p.hidden=false;
}

// ---- Inläsning av filer ----
// tillagg: filerna läggs till de redan valda (ortofoto och gränser ligger ofta i olika mappar).
async function lasInFiler(filer, tillagg){
  const p=K.el.querySelector('.kpanel'); p.hidden=false; p.innerHTML='<h2>Läser filer…</h2>';
  try {
    // Packa upp zip-filer och känn igen färdiga kartpaket.
    let alla=[], installerat=false;
    for (const f of filer){
      if (/\.(zip|kmz)$/i.test(f.name)){ const lista=await zipLista(f);
        if (lista.some(x=>/(^|\/)faltstod-kartpaket\.json$/.test(x.namn) || x.namn==='faltstod-objekt.json')) { await installeraAlla(lista, f.name); installerat=true; continue; }
        for (const x of lista) if(!/(^|\/)(__MACOSX|\.)/.test(x.namn)) alla.push({name:x.namn.split('/').pop(), stig:/\.kmz$/i.test(f.name)&&/\.kml$/i.test(x.namn)?f.name.replace(/\.kmz$/i,'.kml'):x.namn, size:x.size, hamta:()=>x.blob()}); }
      else alla.push({name:f.name, stig:f.name, size:f.size, hamta:()=>Promise.resolve(f)});
    }
    if (!alla.length){ if(tillagg && K.forberedda) return visaForbered(); if(!installerat){ await laddaPaket(); return visaPanel(); } return; }
    const ny = await analysera(alla), F = tillagg && K.forberedda;
    if (F){ const har=new Set(F.raster.map(r=>r.namn)), harV=new Set(F.vektor.map(v=>v.namn));
      ny.raster.forEach(r=>{ if(!har.has(r.namn)) F.raster.push(r); }); ny.vektor.forEach(v=>{ if(!harV.has(v.namn)) F.vektor.push(v); });
      F.fs=(F.fs||[]).concat(ny.fs||[]); F.fel=F.fel.concat(ny.fel); }
    else K.forberedda = ny;
    visaForbered();
  } catch(e){ p.innerHTML=`<h2>Filerna kunde inte läsas</h2><p>${esc(e.message||e)}</p>${tillagg&&K.forberedda?'<button data-k="forbered">Tillbaka till de valda filerna</button>':'<button data-k="lager">Tillbaka</button>'}`; }
}
const basnamn = n => n.replace(/\.[^.]+$/,'').toLowerCase();
async function analysera(alla){
  const per = {}; alla.forEach(f=>{ const k=(f.stig.replace(/\.[^.\/]+$/,'')).toLowerCase(); (per[k]=per[k]||{})[f.name.split('.').pop().toLowerCase()]=f; });
  const raster=[], vektor=[], fel=[], fs=[];
  const text = f => f ? f.hamta().then(b=>b.text()) : Promise.resolve('');
  for (const [k,g] of Object.entries(per)){
    const namn=(g.shp||g.tif||g.tiff||g.jpg||g.jpeg||g.png||g.gpkg||g.kml||g.geojson||g.json||Object.values(g)[0]).name;
    try {
      if (g.shp){ const [shp,dbf]=await Promise.all([g.shp.hamta().then(b=>b.arrayBuffer()), g.dbf?g.dbf.hamta().then(b=>b.arrayBuffer()):null]);
        const r=shpLas(new Uint8Array(shp), dbf&&new Uint8Array(dbf), await text(g.prj), await text(g.cpg));
        vektor.push(vektorLager(namn, r.geom.map((x,i)=>({g:x, p:r.rader[i]||{}})).filter(o=>o.g), r.prj, r.falt.map(f=>f.namn))); }
      else if (g.gpkg){ (await lasGpkg(g.gpkg)).forEach(v=>vektor.push(v)); }
      else if (g.xml && /ForestandData/.test((await text(g.xml)).slice(0,3000))){ fs.push(forestandLas(await text(g.xml))); }
      else if (g.kml){ const r=kmlLas(await text(g.kml)); if(!r.obj.length) throw new Error('Inga objekt i KML-filen'); const bas=g.kml.name.replace(/\.kml$/i,'')+' (KML)', W={epsg:4326, namn:'WGS 84 (KML)'};
        // pcSKOG lägger alla linjer i en fil med linjetypen i description: dela upp per linjetyp.
        const lin=r.obj.filter(o=>o.g.type.includes('Line')), ovr=r.obj.filter(o=>!o.g.type.includes('Line')), typer=[...new Set(lin.map(o=>o.p.description||''))];
        if (lin.length && typer.length>1 && typer.length<=15 && typer.every(t=>t && t.length<40)){
          typer.forEach(t=>vektor.push(vektorLager(bas+' – '+t, lin.filter(o=>o.p.description===t), W, r.falt, true)));
          const pk=ovr.filter(o=>o.g.type.includes('Polygon')); if (pk.length) vektor.push(vektorLager(bas+' – ytor', pk, W, r.falt, true)); }
        else { const mappar=[...new Set(r.obj.map(o=>o.mapp||''))];
          if (mappar.length>1 && mappar.length<=30) mappar.forEach(m=>vektor.push(vektorLager(bas+' – '+(m||'övrigt'), r.obj.filter(o=>(o.mapp||'')===m), W, r.falt, true)));
          else vektor.push(vektorLager(bas, r.obj, W, r.falt, true)); } }
      else if (g.geojson || g.json){ const j=JSON.parse(await text(g.geojson||g.json)); const fs=(j.features||[]).filter(f=>f.geometry);
        const crs=JSON.stringify(j.crs||''); const ep = /3006/.test(crs)?3006: /3021/.test(crs)?3021 : null;
        vektor.push(vektorLager(namn, fs.map(f=>({g:f.geometry,p:f.properties||{}})), ep?{epsg:ep,namn:'EPSG:'+ep}:{epsg:null,namn:''}, Object.keys((fs[0]||{}).properties||{}))); }
      else if (g.tif || g.tiff || g.jpg || g.jpeg || g.png){ raster.push(await rasterKalla(g.tif||g.tiff||g.jpg||g.jpeg||g.png, g.tfw||g.jgw||g.pgw||g.wld||g.tifw||g.jpgw)); }
      else if (!g.aux && !g.xml && !g.ovr) fel.push(namn+': okänd filtyp');
    } catch(e){ fel.push(namn+': '+(e.message||e)); }
  }
  return {raster, vektor, fel, fs};
}
function vektorLager(namn, obj, prj, falt, kml){
  let fn=null, sys=prj&&prj.epsg;
  if (prj && prj.fel) throw new Error(prj.fel);
  if (!sys){ const p=obj.length&&geomPunkter(obj[0].g)[0]; sys = p ? gissaSystem(p[0],p[1]) : 3006; if(!sys) throw new Error('Okänt koordinatsystem. Spara filen i SWEREF 99 TM.'); }
  fn=tillSweref(sys); if(!fn) throw new Error('Koordinatsystemet (EPSG:'+sys+') stöds inte. Spara filen i SWEREF 99 TM.');
  const o2 = obj.map(o=>{ const g=geomKonv(o.g, fn); return {g, p:o.p, b:geomBox(g)}; });
  const typ = o2.some(o=>o.g.type.includes('Polygon'))?'yta':o2.some(o=>o.g.type.includes('Line'))?'linje':'punkt';
  const avdFalt = typ!=='yta' ? '' : falt.find(f=>/^(avd|avd_?nr|avdnr|avdelning|bestnr|best_nr|bestand|nr)$/i.test(f)) || (kml && o2.length && o2.every(o=>/^\d{1,4}[a-z]?$/i.test(String(o.p.name||'').trim())) ? 'name' : '');
  // pcSKOG-linjekod: från fältet LINJEKOD eller (KML) name + description.
  const kodF = falt.find(f=>/^(linjekod|lkod|linekode?|kod)$/i.test(f)) || (kml ? 'name' : '');
  const koder = typ==='linje' && kodF ? [...new Set(o2.map(o=>String(o.p[kodF]??'').trim()))] : [];
  const kod = koder.length===1 && /^\d{1,3}$/.test(koder[0]) ? +koder[0] : null;
  const ltyp = kod!=null ? (PCS_KOD[kod] || String((o2[0].p||{}).description||'')) : '';
  const labF = typ==='punkt' && falt.find(f=>/^label$/i.test(f));
  if (labF) return {namn, typ, sys, obj:o2, falt, med:true, roll:'text', textF:{t:labF, s:falt.find(f=>/^size$/i.test(f))||'', r:falt.find(f=>/^rotation$/i.test(f))||''}, avdFalt:'', etikett:'', farg:null};
  if (typ==='linje') return {namn, typ, sys, obj:o2, falt, med:true, farg:(obj.find(o=>o.farg)||{}).farg||null, roll: kml && kod==null && !/avdelning|ägoslag/i.test(namn) ? 'tema' : 'grans', avdFalt:'', etikett:'', kod, ltyp, ytorAv: kod!=null || /avdelning|ägoslag/i.test(namn)};
  const etikett = falt.find(f=>/^(agoslag|ägoslag|agoslagstyp)$/i.test(f)) || falt.find(f=>/beteckn|fastighet|fastbet|^fbet|^namn$|^name$/i.test(f)) || (typ==='yta'?avdFalt:'') || '';
  const farg=(obj.find(o=>o.farg)||{}).farg||null;
  return {namn, typ, sys, obj:o2, falt, med:true, roll: typ==='yta' && avdFalt && (kml || /avd|best/i.test(namn)) ? 'avd' : kml ? 'tema' : 'grans', avdFalt, etikett, farg};
}
async function lasGpkg(fil){
  if (!window.initSqlJs) await laddaSkript('sql-wasm.js');
  const SQL = await window.initSqlJs({locateFile:f=>f});
  const db = new SQL.Database(new Uint8Array(await (await fil.hamta()).arrayBuffer())), ut=[];
  try {
    const q=(s,p)=>{ const st=db.prepare(s); if(p) st.bind(p); const r=[]; while(st.step()) r.push(st.getAsObject()); st.free(); return r; };
    const tabeller=q('SELECT table_name, column_name, srs_id FROM gpkg_geometry_columns');
    // Lantmäteriets Fastighetsindelning (STAC/Nedladdning) har många lager. Fastighetsytorna (registerenhetsomradesyta i STAC-filen,
    // registerenhet_yta i äldre leveranser) räcker i fält:
    // de ger gränserna och fastighetsbeteckningen (fältet "fastighet") som etikett. Tunga lager som gränspunkter och texter läses inte alls.
    const lm = tabeller.some(t=>/registerenhet_yta$|registerenhetsomradesyta$/i.test(t.table_name));
    for (const t of tabeller){
      if (lm && /(granspunkt|text_\w+|lansyta|kommunyta|ovriga_admgranser|registerenhet_punkt)$/i.test(t.table_name)){ ut.push({namn:fil.name.replace(/\.gpkg$/i,'')+' / '+t.table_name, typ:'?', obj:[], falt:[], med:false, fel:'läses inte in (behövs inte i fält)'}); continue; }
      const srs = q('SELECT organization, organization_coordsys_id, definition FROM gpkg_spatial_ref_sys WHERE srs_id=?',[t.srs_id])[0]||{};
      const prj = String(srs.organization||'').toUpperCase()==='EPSG' && tillSweref(srs.organization_coordsys_id) ? {epsg:+srs.organization_coordsys_id, namn:'EPSG:'+srs.organization_coordsys_id} : tolkaPrj(srs.definition);
      const n = q(`SELECT count(*) AS n FROM "${t.table_name.replace(/"/g,'""')}"`)[0].n;
      if (n>300000){ ut.push({namn:fil.name+' / '+t.table_name, typ:'?', obj:[], falt:[], med:false, fel:n+' objekt – för stort lager'}); continue; }
      const st=db.prepare(`SELECT * FROM "${t.table_name.replace(/"/g,'""')}"`), obj=[]; let falt=null;
      while (st.step()){ const r=st.getAsObject(), gb=r[t.column_name]; delete r[t.column_name];
        if (lm && r.trakt!=null && r.etikett!=null && r.fastighet==null) r.beteckning=(String(r.trakt)+' '+String(r.etikett)).trim(); // t.ex. "PRÄSTTORP 1:12"
        if(!falt) falt=Object.keys(r);
        try { const g=gpkgGeom(gb); if(g) obj.push({g, p:r}); } catch(e){} }
      st.free();
      try { const v=vektorLager(fil.name.replace(/\.gpkg$/i,'')+' / '+t.table_name, obj, prj, falt||[]); v.med = v.obj.length>0;
        if (lm){ if (/registerenhet_yta$|registerenhetsomradesyta$/i.test(t.table_name)){ v.roll='grans'; v.avdFalt=''; v.etikett = v.falt.includes('beteckning')?'beteckning' : v.falt.includes('fastighet')?'fastighet' : v.falt.includes('etikett')?'etikett' : v.etikett; v.farg='#ff7a00'; v.ytorAv=false; } else v.med=false; }
        ut.push(v); }
      catch(e){ ut.push({namn:fil.name+' / '+t.table_name, typ:'?', obj:[], falt:[], med:false, fel:e.message}); }
    }
  } finally { db.close(); }
  if (!ut.length) throw new Error('Inga kartlager hittades i GeoPackage-filen.');
  return ut;
}
async function rasterKalla(fil, vf){
  const vfText = vf ? await (await vf.hamta()).text() : null, blob=await fil.hamta();
  let w = vfText ? tolkaVarldsfil(vfText) : null; if (w && w.fel) throw new Error(w.fel);
  if (/\.tiff?$/i.test(fil.name)){
    if (!window.GeoTIFF) await laddaSkript('geotiff.min.js');
    const tiff=await GeoTIFF.fromBlob(blob), img=await tiff.getImage(), bredd=img.getWidth(), hojd=img.getHeight();
    if (!w){ let o, r; try { o=img.getOrigin(); r=img.getResolution(); } catch(e){ throw new Error('Saknar koordinater. Lägg med .tfw-filen.'); }
      const gk=img.getGeoKeys? img.getGeoKeys(): img.geoKeys||{}, ep=gk.ProjectedCSTypeGeoKey;
      if (ep && ep!==3006 && ep!==32767) throw new Error('Ortofotot är i EPSG:'+ep+'. Bara SWEREF 99 TM (EPSG:3006) stöds för ortofoton.');
      w={px:r[0], py:r[1], x0:o[0], y0:o[1]}; }
    const k={namn:fil.name, typ:'tiff', bredd, hojd, w, img, storlek:blob.size, antalOvr: await tiff.getImageCount()};
    k.ovr=[]; for(let i=1;i<k.antalOvr;i++){ try{ const o=await tiff.getImage(i); if(o.fileDirectory && (o.fileDirectory.NewSubfileType&1)) k.ovr.push(o); }catch(e){} }
    return rasterBox(k);
  }
  if (!w) throw new Error('Saknar världsfil (.jgw/.pgw) med koordinater.');
  const bm = await createImageBitmap(blob);
  return rasterBox({namn:fil.name, typ:'bild', bredd:bm.width, hojd:bm.height, w, bm, storlek:blob.size});
}
function rasterBox(k){ const {px,py,x0,y0}=k.w; const ax=Math.abs(px), ay=Math.abs(py);
  if (!(x0>-1.3e6 && x0<3e6 && y0>5e6 && y0<8.5e6)) throw new Error('Koordinaterna ser inte ut som SWEREF 99 TM.');
  k.res=Math.min(ax,ay); k.box=[x0, y0-ay*k.hojd, x0+ax*k.bredd, y0]; k.ax=ax; k.ay=ay; return k; }

function visaForbered(){
  const p=K.el.querySelector('.kpanel'), F=K.forberedda, f0=(F.raster[0]||F.vektor[0]||{}).namn||'Karta';
  const resBast = F.raster.length? Math.min(...F.raster.map(r=>r.res)) : null;
  const lagerRad=(v,i)=> v.fel ? `<div class="kpaket"><b>${esc(v.namn)}</b><div class="mut">${esc(v.fel)}</div></div>` : `<div class="kpaket"><label class="row" style="margin:0;color:var(--ink);font-size:16px"><input type="checkbox" data-kv="med" data-i="${i}" ${v.med?'checked':''} style="width:22px;min-height:22px"> <b>${esc(v.namn)}</b></label>
     <div class="mut">${v.obj.length} ${v.typ==='yta'?'ytor':v.typ==='linje'?'linjer':'punkter'} · EPSG:${v.sys}${v.sys!==3006?' (räknas om till SWEREF 99 TM)':''}</div>
     ${v.typ!=='punkt'?`<label class="row" style="margin:6px 0 0;color:var(--ink);font-size:15px"><input type="checkbox" data-kv="ytorAv" data-i="${i}" ${v.ytorAv?'checked':''} style="width:22px;min-height:22px"> ${v.typ==='yta'?'Lägg in ytornas gränser som linjer i objektet':'Lägg in som linjer i objektet'}${v.kod!=null?` <span class="mut">(pcSKOG linjekod ${v.kod}, ${esc(ltyp(v.kod)[1])})</span>`:''}</label>`:''}
     <div class="grid" style="margin-top:6px"><div><label>Används som</label><select data-kv="roll" data-i="${i}"><option value="grans" ${v.roll==='grans'?'selected':''}>Gränser (bakgrund)</option><option value="tema" ${v.roll==='tema'?'selected':''}>Tema (t.ex. intrång, eget lager)</option>${v.typ==='yta'?`<option value="avd" ${v.roll==='avd'?'selected':''}>Avdelningar</option>`:''}${v.textF?`<option value="text" ${v.roll==='text'?'selected':''}>Texter (pcSKOG)</option>`:''}</select></div>
     <div><label>Avdelningsnummer i fält</label><select data-kv="avdFalt" data-i="${i}"><option value="">–</option>${v.falt.map(f=>`<option ${f===v.avdFalt?'selected':''}>${esc(f)}</option>`).join('')}</select></div>
     <div><label>Etikett</label><select data-kv="etikett" data-i="${i}"><option value="">Ingen</option>${v.falt.map(f=>`<option ${f===v.etikett?'selected':''}>${esc(f)}</option>`).join('')}</select></div></div></div>`;
  p.innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Förbered kartpaket</h2><button data-k="lager">Avbryt</button></div>
   <div class="row" style="margin:8px 0"><label class="kfilknapp"><span>+ Lägg till fler filer…</span><input type="file" multiple data-kf="filerTill" hidden></label><span class="mut">Ortofoto och gränser kan väljas var för sig, från olika mappar. Det du redan valt finns kvar.</span></div>
   ${(F.fs||[]).map((d,i)=>`<h3>pcSKOG-plan (Forestand)</h3><div class="kpaket"><b>${esc(d.namn||'Plan')}</b><div class="mut">${d.avd.length} avdelningar, ${d.linjer.length} linjer</div><div class="row" style="margin-top:6px">${d.inlast?'<span class="kfastok">✓ Inläst i objektet</span>':`<button class="pri" data-k="fsIn" data-i="${i}">Läs in avdelningar och linjer i objektet</button>`}</div></div>`).join('')}
   ${F.fel.length?`<div class="msgs">${F.fel.map(x=>`<p>${esc(x)}</p>`).join('')}</div>`:''}
   <h3>Ortofoto (${F.raster.length})</h3>${F.raster.length>4?`<p class="mut" style="margin-top:0">${F.raster.length} ortofotorutor blir ett kartpaket. I kartan läses bara de rutor som syns.</p>`:''}${F.raster.slice(0,4).map(r=>`<div class="mut">${esc(r.namn)} · ${r.bredd}×${r.hojd} px · ${fmt(r.res,2)} m/pixel · ${mb(r.storlek)}</div>`).join('')+(F.raster.length>4?`<div class="mut">… och ${F.raster.length-4} till (${mb(F.raster.reduce((t,r)=>t+r.storlek,0))} totalt)</div>`:'')||'<p class="mut">Inget ortofoto valt.</p>'}
   ${F.raster.length?`<div class="grid" style="margin-top:8px"><div><label for="kp-upp">Upplösning i paketet</label><select id="kp-upp" data-kv="upplosning">${[[14,'0,25 m (skarpast, stor fil)'],[13,'0,5 m (rekommenderas)'],[12,'1 m (liten fil)']].map(([z,t])=>`<option value="${z}" ${z===13?'selected':''}>${t}</option>`).join('')}</select></div>
   </div>`:''}
   ${F.vektor.length?`<label class="row" style="margin:8px 0 0;color:var(--ink);font-size:16px"><input type="checkbox" data-kv="beskar" checked style="width:22px;min-height:22px"> Ta bara med gränser inom ${F.raster.length?'ortofotots yta':'objektet + 1 km'} <span class="mut" style="font-size:13px">(håller kartan snabb, t.ex. när fastighetsgränserna gäller hela kommunen)</span></label>`:''}
   ${F.raster.length||F.vektor.length||!(F.fs||[]).length?`<h3>Gränslager (${F.vektor.length})</h3>`:''}${F.vektor.map(lagerRad).join('')||'<p class="mut">Inga gränser valda.</p>'}
   <div class="grid" style="margin-top:10px"><div class="wide"><label for="kp-namn">Namn på kartpaketet</label><input id="kp-namn" data-kv="namn" value="${esc(S.objekt.fastighet||f0.replace(/\.[^.]+$/,''))}"></div></div>
   <div class="row" style="margin-top:12px"><button class="pri" data-k="skapaPaket" ${F.raster.length||F.vektor.some(v=>!v.fel)?'':'disabled'}>Skapa kartpaket</button></div><div class="kframsteg mut"></div>`;
  p.hidden=false;
  p.querySelectorAll('[data-kv]').forEach(el=>el.addEventListener('change', ()=>{ const v=F.vektor[+el.dataset.i]; const k=el.dataset.kv;
    if (k==='med') v.med=el.checked; else if (k==='ytorAv') v.ytorAv=el.checked; else if (k==='roll'){ v.roll=el.value; } else if (k==='avdFalt') v.avdFalt=el.value; else if (k==='etikett') v.etikett=el.value; }));
}

// ---- Bygg kartbilder (rutor) ----
const vanta = () => new Promise(r=>setTimeout(r,0));
function canvas(w,h){ if (typeof OffscreenCanvas!=='undefined') return new OffscreenCanvas(w,h); const c=document.createElement('canvas'); c.width=w; c.height=h; return c; }
// Rutor helt täckta av ortofoto sparas som JPEG. Kantrutor (t.ex. runt ortofotorutor från STAC) sparas som PNG med
// genomskinlig bakgrund, så att översiktskartan syns utanför ortofotot.
async function tillRuta(c){ const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; for (let i=3;i<d.length;i+=4) if (d[i]<255) return c.convertToBlob ? c.convertToBlob({type:'image/png'}) : new Promise(ok=>c.toBlob(ok,'image/png')); return tillJpg(c); }
const tillJpg = c => c.convertToBlob ? c.convertToBlob({type:'image/jpeg', quality:0.72}) : new Promise(ok=>c.toBlob(ok,'image/jpeg',0.72));
// Ritar den del av källan som ligger i världsrektangeln R=[e0,n0,e1,n1] på ctx (bredd w, höjd h pixlar).
async function ritaKalla(k, ctx, R, w, h){
  const I=[Math.max(R[0],k.box[0]), Math.max(R[1],k.box[1]), Math.min(R[2],k.box[2]), Math.min(R[3],k.box[3])];
  if (I[0]>=I[2] || I[1]>=I[3]) return false;
  const sx=(I[0]-k.box[0])/k.ax, sy=(k.box[3]-I[3])/k.ay, sw=(I[2]-I[0])/k.ax, sh=(I[3]-I[1])/k.ay;
  const dx=(I[0]-R[0])/(R[2]-R[0])*w, dy=(R[3]-I[3])/(R[3]-R[1])*h, dw=(I[2]-I[0])/(R[2]-R[0])*w, dh=(I[3]-I[1])/(R[3]-R[1])*h;
  if (dw<0.5 || dh<0.5) return false;
  ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality='high';
  if (k.typ==='bild'){ ctx.drawImage(k.bm, sx, sy, sw, sh, dx, dy, dw, dh); return true; }
  // GeoTIFF: läs fönstret (från översiktsbild om den räcker) i högst dubbla målstorleken och skala ner i canvas.
  let img=k.img, f=1; for (const o of k.ovr){ const ff=k.bredd/o.getWidth(); if (sw/ff >= dw*1.5) { img=o; f=ff; } }
  const win=[Math.floor(sx/f), Math.floor(sy/f), Math.min(Math.ceil((sx+sw)/f), img.getWidth()), Math.min(Math.ceil((sy+sh)/f), img.getHeight())];
  const ww=win[2]-win[0], wh=win[3]-win[1]; if (ww<1||wh<1) return false;
  const lw=Math.max(1,Math.min(ww, Math.ceil(dw*2))), lh=Math.max(1,Math.min(wh, Math.ceil(dh*2)));
  const rgb=await img.readRGB({window:win, width:lw, height:lh, interleave:true});
  const id=new ImageData(lw,lh), d=id.data; for (let i=0,j=0;i<lw*lh;i++,j+=3){ d[4*i]=rgb[j]; d[4*i+1]=rgb[j+1]; d[4*i+2]=rgb[j+2]; d[4*i+3]=255; }
  const t=canvas(lw,lh); t.getContext('2d').putImageData(id,0,0);
  // Fönstret är avrundat till hela pixlar: justera målrutan efter det.
  const ex0=k.box[0]+win[0]*f*k.ax, ey1=k.box[3]-win[1]*f*k.ay, ex1=k.box[0]+win[2]*f*k.ax, ey0=k.box[3]-win[3]*f*k.ay;
  ctx.drawImage(t, (ex0-R[0])/(R[2]-R[0])*w, (R[3]-ey1)/(R[3]-R[1])*h, (ex1-ex0)/(R[2]-R[0])*w, (ey1-ey0)/(R[3]-R[1])*h);
  return true;
}
async function byggRutor(kallor, box, maxZ, framsteg){
  const TS=KART.TS, rutor=new Map(); // "z/x/y" -> Blob
  const span=rutStorlek(maxZ), x0=Math.floor((box[0]-KART.OX)/span), x1=Math.floor((box[2]-KART.OX-1e-6)/span), y0=Math.floor((KART.OY-box[3])/span), y1=Math.floor((KART.OY-box[1]+1e-6)/span);
  const totalt=(x1-x0+1)*(y1-y0+1); let klara=0;
  const BLOCK=16; // rutor per remsa i x-led
  for (let ty=y0; ty<=y1; ty++) for (let bx=x0; bx<=x1; bx+=BLOCK){
    const n=Math.min(BLOCK, x1-bx+1), R=[KART.OX+bx*span, KART.OY-(ty+1)*span, KART.OX+(bx+n)*span, KART.OY-ty*span];
    const rem=canvas(n*TS, TS), ctx=rem.getContext('2d'); let nagot=false;
    for (const k of kallor) if (await ritaKalla(k, ctx, R, n*TS, TS)) nagot=true;
    if (nagot) for (let i=0;i<n;i++){ const RR=[R[0]+i*span, R[1], R[0]+(i+1)*span, R[3]];
      if (!kallor.some(k=>k.box[0]<RR[2]&&k.box[2]>RR[0]&&k.box[1]<RR[3]&&k.box[3]>RR[1])) continue;
      const c=canvas(TS,TS); c.getContext('2d').drawImage(rem, i*TS, 0, TS, TS, 0, 0, TS, TS); rutor.set(maxZ+'/'+(bx+i)+'/'+ty, await tillRuta(c)); }
    klara+=n; framsteg(`Kartbilder ${Math.round(100*klara/totalt)} %`); await vanta();
  }
  // Översiktsnivåer: fyra rutor blir en, tills hela ytan ryms i en ruta (dock lägst nivå 5).
  let z=maxZ, minZ=maxZ;
  while (z>5){ const nivå=[...rutor.keys()].filter(k=>k.startsWith(z+'/')).map(k=>k.split('/').map(Number)); if(nivå.length<=1 && z<=maxZ-2) break;
    const foraldrar=new Map(); nivå.forEach(([,x,y])=>{ const k=(x>>1)+'/'+(y>>1); if(!foraldrar.has(k)) foraldrar.set(k,[x>>1,y>>1]); });
    for (const [,[px,py]] of foraldrar){ const c=canvas(TS,TS), ctx=c.getContext('2d'); ctx.imageSmoothingQuality='high';
      for (let dy=0;dy<2;dy++) for (let dx=0;dx<2;dx++){ const b=rutor.get(z+'/'+(2*px+dx)+'/'+(2*py+dy)); if(!b) continue; const bm=await createImageBitmap(b); ctx.drawImage(bm, dx*TS/2, dy*TS/2, TS/2, TS/2); bm.close&&bm.close(); }
      rutor.set((z-1)+'/'+px+'/'+py, await tillRuta(c)); }
    z--; minZ=z; framsteg(`Översiktsbilder nivå ${z}`); await vanta(); }
  return {rutor, minZ};
}
async function skapaPaket(){
  const F=K.forberedda, p=K.el.querySelector('.kpanel'), fr=p.querySelector('.kframsteg'), knapp=p.querySelector('[data-k="skapaPaket"]');
  const framsteg=t=>{ fr.textContent=t; }; knapp.disabled=true;
  try {
    const id='p'+Date.now().toString(36), namn=(p.querySelector('[data-kv="namn"]').value||'Karta').trim();
    const maxZ=+(p.querySelector('[data-kv="upplosning"]')||{}).value||13, beskar=(p.querySelector('[data-kv="beskar"]')||{}).checked;
    let box=null; F.raster.forEach(r=>{ box = box ? [Math.min(box[0],r.box[0]),Math.min(box[1],r.box[1]),Math.max(box[2],r.box[2]),Math.max(box[3],r.box[3])] : r.box.slice(); });
    // Utan ortofoto: beskär till objektets avdelningar och linjer (eller små lager som KML-förtolkningen) + 1 km.
    let kbox=box;
    if (!kbox){ const ut=(b)=>{ kbox = kbox ? [Math.min(kbox[0],b[0]),Math.min(kbox[1],b[1]),Math.max(kbox[2],b[2]),Math.max(kbox[3],b[3])] : b.slice(); };
      S.avd.forEach(a=>{ if(a.geom) ut(geomBox(a.geom)); }); (S.linjer||[]).forEach(l=>l.c.forEach(q=>ut([q[0],q[1],q[0],q[1]])));
      if (!kbox) F.vektor.filter(v=>v.med && !v.fel && v.obj.length<=2000 && (v.kod!=null || v.roll==='avd' || /\.km[lz]/i.test(v.namn))).forEach(v=>v.obj.forEach(o=>ut(o.b)));
      if (kbox) kbox=[kbox[0]-1000,kbox[1]-1000,kbox[2]+1000,kbox[3]+1000]; }
    const klippInfo=[];
    const lager = F.vektor.filter(v=>v.med && !v.fel).map((v,i)=>{ let obj=v.obj; if (kbox && beskar){ obj=obj.filter(o=>boxSkar(o.b,kbox)); if (obj.length<v.obj.length) klippInfo.push(`${v.namn}: ${fmt(obj.length,0)} av ${fmt(v.obj.length,0)}`); }
      if (obj.length>5000) klippInfo.push(`Obs! ${v.namn} har fortfarande ${fmt(obj.length,0)} objekt, vilket kan göra kartan seg i fält.`);
      return {namn:v.namn, roll:v.roll, typ:v.typ, avdFalt:v.avdFalt, etikett:v.etikett, textF:v.textF, farg: v.farg || (v.roll==='avd'?'#00e5ff': v.roll==='tema'? TEMA_FARG[i%TEMA_FARG.length] : ['#ffd400','#ff4fd8','#ffffff','#7CFC00'][i%4]),
        obj: obj.map(o=>({g:o.g, p:Object.fromEntries(Object.entries(o.p||{}).filter(([,x])=>x!=null && typeof x!=='object').slice(0,25))}))}; });
    lager.forEach((l,i)=>{ const v=F.vektor.filter(v=>v.med && !v.fel)[i]; if (v.typ!=='punkt'){ l.kod=v.kod; l.ltyp=v.ltyp; l.ytorAv=!!v.ytorAv; if(v.typ==='linje' && (v.kod!=null||v.ytorAv)) l.farg=ltyp(v.kod!=null?v.kod:53)[2]; } });
    let vbox=null; lager.forEach(l=>l.obj.forEach(o=>{ const b=geomBox(o.g); vbox = vbox ? [Math.min(vbox[0],b[0]),Math.min(vbox[1],b[1]),Math.max(vbox[2],b[2]),Math.max(vbox[3],b[3])] : b; }));
    if (!box && !vbox) throw new Error('Inget att lägga i paketet.');
    const meta={id, namn, skapad:Date.now(), box: box||vbox, lager, rutor:0, minZ:0, maxZ:0, storlek:0, rasterNamn: F.raster.length>3 ? F.raster.length+' ortofotorutor' : F.raster.map(r=>r.namn).filter(Boolean).join(', '), rutBoxar: F.raster.length>1 ? F.raster.map(r=>r.box.map(Math.round)) : null, kantPng:true};
    if (F.raster.length){ const {rutor, minZ}=await byggRutor(F.raster, box, maxZ, framsteg); framsteg('Sparar i enheten…');
      const par=[...rutor].map(([k,b])=>[id+'/'+k,b]); await rutorSpara(par);
      Object.assign(meta, {rutor:rutor.size, minZ, maxZ, storlek:par.reduce((s,[,b])=>s+b.size,0)}); }
    meta.storlek += JSON.stringify(lager).length;
    await kdb('paket','readwrite',st=>st.put(meta));
    F.raster.forEach(r=>r.bm&&r.bm.close&&r.bm.close()); K.forberedda=null;
    await laddaPaket(); K.karta.fitBounds(L.latLngBounds(tillLL([meta.box[0],meta.box[1]]),tillLL([meta.box[2],meta.box[3]])));
    p.innerHTML = `<h2>Kartpaketet är klart</h2><p><b>${esc(namn)}</b> (${mb(meta.storlek)}) är sparat i den här enheten och visas i kartan.</p>
     ${klippInfo.length?`<p class="mut">Gränser som togs med: ${klippInfo.map(esc).join(' · ')}.</p>`:''}${!kbox&&beskar&&F.vektor.some(v=>v.med&&v.obj.length>5000)?`<p class="flag">Det fanns inget ortofoto eller objekt att beskära efter, så alla gränser togs med. Lägg till ortofotot eller läs in förtolkningen först om kartan blir seg.</p>`:''}
     <p><b>Förbered objektet här innan du skickar:</b> fyll i fastighet, län och kommun under <b>Avdelningar</b>, och tryck <b>Lägg in linjerna i objektet</b> (förtolkningen från pcSKOG). Avd-ID kan sättas här eller i fält. Tryck sedan <b>Skicka objekt + karta</b>. Då hamnar objektet, avdelningarna och alla ikryssade kartpaket (ortofoto och gränser) i en enda fil.</p>
     <p>Skicka filen till iPad/iPhone (OneDrive, e-post eller AirDrop). Öppna Fältstöd där, gå till Karta → ☰ → Välj filer och välj zip-filen.</p>
     <div class="row"><button class="pri" data-k="sparaPaket" data-obj="1">Skicka objekt + karta</button><button data-k="sparaPaket">Bara kartan</button>${lager.some(l=>(l.typ==='linje'&&(l.kod!=null||l.ytorAv))||(l.typ==='yta'&&l.ytorAv)||l.roll==='text')?`<button class="pri" data-k="linjerFranPaket" data-id="${id}">Lägg in linjerna i objektet</button>`:''}${lager.some(l=>l.roll==='avd')?`<button data-k="avdFranPaket" data-id="${id}">Lägg in avdelningsgränser här</button>`:''}<button data-k="stangPanel">Stäng</button></div>`;
  } catch(e){ framsteg(''); knapp.disabled=false; ktoast('Kartpaketet kunde inte skapas: '+(e.message||e)); fr.textContent='Fel: '+(e.message||e); }
}
// Alla ikryssade (synliga) kartpaket skickas i samma fil. Ett paket: som förut i roten. Flera: paket/<id>/...
async function exporteraPaket(medObjekt){
  const lista=K.paket.filter(x=>!x.dold); if(!lista.length && !medObjekt) return ktoast('Kryssa i minst ett kartpaket.');
  ktoast('Packar filen…'); const filer=[];
  for (const p of lista){ const id=p.id, pre = lista.length===1 ? '' : 'paket/'+id+'/';
    const rutor = await kdb('rutor','readonly',st=>st.getAllKeys(IDBKeyRange.bound(id+'/', id+'/\uffff')));
    filer.push([pre+'faltstod-kartpaket.json', new TextEncoder().encode(JSON.stringify(Object.assign({}, p, {format:1, dold:undefined})))]);
    for (let i=0;i<(rutor||[]).length;i+=200){ const del=rutor.slice(i,i+200); const blobs=await kdb('rutor','readonly',st=>{ const ut=[]; del.forEach(k=>{ const r=st.get(k); r.onsuccess=()=>ut.push([k,r.result]); }); return {get result(){ return ut; }}; });
      for (const [k,b] of blobs) filer.push([pre+'rutor/'+k.slice(id.length+1)+'.jpg', new Uint8Array(await b.arrayBuffer())]); } }
  if (medObjekt) filer.push(['faltstod-objekt.json', new TextEncoder().encode(JSON.stringify(S))]);
  let fotoIds=[]; if (medObjekt){ const fl=await fotoAlla(); fotoIds=fl.map(f=>f.id); for (const f of fl) filer.push(['foton/'+f.id+'.jpg', new Uint8Array(await f.blob.arrayBuffer())]); if (fl.length) filer.push(['faltstod-foton.json', new TextEncoder().encode(JSON.stringify(fl.map(fotoMeta)))]); }
  const namn=(medObjekt && S.objekt.fastighet ? S.objekt.fastighet : (lista[0]||{}).namn||'Karta').replace(/[^\wåäöÅÄÖ\-]+/g,'_');
  const ok=await sparaFil((medObjekt?'Objekt_':'Kartpaket_')+namn+'.zip', zipFiler(filer), 'application/zip');
  if (ok!==false && fotoIds.length) await fotoMarkeraSkickade(fotoIds);
}
// En zip kan innehålla ett eller flera kartpaket, och objektet.
async function installeraAlla(lista, filnamn){
  const pre=lista.filter(x=>/(^|\/)faltstod-kartpaket\.json$/.test(x.namn)).map(x=>x.namn.slice(0, x.namn.length-'faltstod-kartpaket.json'.length));
  for (const p of pre) await installeraPaket(lista.filter(x=>x.namn.startsWith(p)).map(x=>Object.assign({}, x, {namn:x.namn.slice(p.length), blob:x.blob})), filnamn, true);
  const fotoF=lista.find(x=>x.namn==='faltstod-foton.json');
  if (fotoF){ const metas=JSON.parse(await (await fotoF.blob()).text()); let n=0; for (const m of metas){ if (await fotoHamta(m.id)) continue; const fb=lista.find(x=>x.namn==='foton/'+m.id+'.jpg'); if(!fb) continue; const blob=new Blob([await (await fb.blob()).arrayBuffer()],{type:'image/jpeg'}); const t=await fotoBearbeta(blob, 240); await fotoSpara(Object.assign({}, m, {blob, tumme:t.blob, skickad:true})); n++; } if (n) ktoast(n+' foton är inlästa.'); }
  const objF=lista.find(x=>x.namn==='faltstod-objekt.json');
  if (objF){ const d=JSON.parse(await (await objF.blob()).text());
    if (d && Array.isArray(d.avd)){ K.vantandeObjekt=d;
      if (!S.avd.length && !S.objekt.fastighet) return bytObjekt();
      K.bekr=null; return visaObjektVal(); } }
  K.el.querySelector('.kpanel').hidden=true;
  ktoast(pre.length>1 ? pre.length+' kartpaket är inlästa.' : 'Kartpaketet är inläst.');
}
async function installeraPaket(lista, filnamn, utanObjekt){
  const p=K.el.querySelector('.kpanel'), metaF=lista.find(x=>x.namn==='faltstod-kartpaket.json'), meta=JSON.parse(await (await metaF.blob()).text());
  if (K.paket.find(x=>x.id===meta.id)) await paketTaBort(meta.id);
  const rut=lista.filter(x=>x.namn.startsWith('rutor/')); let par=[];
  for (let i=0;i<rut.length;i++){ const x=rut[i]; par.push([meta.id+'/'+x.namn.slice(6).replace(/\.jpg$/,''), await (async()=>{ const u=new Uint8Array(await (await x.blob()).arrayBuffer()); return new Blob([u],{type:u[0]===0x89&&u[1]===0x50?'image/png':'image/jpeg'}); })()]);
    if (par.length>=150 || i===rut.length-1){ await rutorSpara(par); par=[]; p.innerHTML=`<h2>Läser in kartpaket…</h2><p>${Math.round(100*(i+1)/rut.length)} %</p>`; } }
  delete meta.format; await kdb('paket','readwrite',st=>st.put(meta));
  await laddaPaket(); K.karta.fitBounds(L.latLngBounds(tillLL([meta.box[0],meta.box[1]]),tillLL([meta.box[2],meta.box[3]])));
  if (utanObjekt) return;
  return installeraAlla(lista.filter(x=>x.namn==='faltstod-objekt.json' || x.namn==='faltstod-foton.json' || x.namn.startsWith('foton/')), filnamn);
}
function visaObjektVal(){
  const d=K.vantandeObjekt, p=K.el.querySelector('.kpanel'); if(!d) return;
  const samma = d.id && d.id===S.id;
  p.innerHTML=`<h2>Kartan är inläst</h2><p>Filen innehåller också objektet <b>${esc(d.objekt&&d.objekt.fastighet||'utan namn')}</b> med ${d.avd.length} avdelningar.</p>
   <p>I appen finns nu <b>${esc(S.objekt.fastighet||'ett objekt utan namn')}</b> med ${S.avd.length} avdelningar${samma?' (samma objekt, kanske med nyare fältdata)':''}.</p>
   ${S.avd.length && (S.savedAt||0)>(S.senastKopia||0) ? `<div class="msgs"><p><b>Det nuvarande objektet har ändringar som inte har skickats som kopia.</b> Skicka en kopia innan du byter.</p><div class="row" style="margin-top:6px"><button class="pri" data-k="delaFore">Skicka kopia av ${esc(S.objekt.fastighet||'nuvarande objekt')}</button></div></div>` : ''}
   <p class="mut">Byter du ligger det nuvarande objektet kvar i objektlistan och kan öppnas igen. Det sparas också som en version som kan återställas.</p>
   <div class="row">${K.bekr==='objekt'?'<button class="confirm" data-k="bytObjekt">Bekräfta: byt till objektet i filen</button>':'<button '+(samma?'':'class="pri" ')+'data-k="bekrObjekt">Byt till objektet i filen</button>'}<button ${samma?'class="pri" ':''}data-k="behallObjekt">Behåll nuvarande, använd bara kartan</button></div>`;
  p.hidden=false;
}
function bytObjekt(){
  const d=K.vantandeObjekt; if(!d) return; K.vantandeObjekt=null; K.bekr=null;
  // Det nuvarande objektet läggs i objektlistan (och sparas som version) innan objektet i filen öppnas.
  Promise.resolve(bytTillObjekt(d, 'Före inläsning av objekt från kartfil')).then(()=>{
    vy={sida:'karta',avd:null,yta:0,bekr:null}; rita(); K.el.querySelector('.kpanel').hidden=true; zoomaAllt();
    ktoast('Objektet '+(S.objekt.fastighet||'')+' är inläst med '+S.avd.length+' avdelningar.'); });
}
// Anropas av appen när ett annat objekt öppnas.
function kartaObjektBytt(){ if(!K) return; K.valdText=null; if(K.pkMark) valjPkYta(null); K.valdAvd=null; K.valdYta=null; K.valdLinje=null; K.ytor=null; K.hist=[]; K.bildTagen=false;
  if (K.lage!=='normal'){ K.lage='normal'; K.pts=[]; K.red=null; K.ritGrupp.clearLayers(); }
  if (vy.sida==='karta'){ ritaAvdLager(); ritaVerktyg(); } }
function avdFranPaket(id){
  const p=K.paket.find(x=>x.id===id); if(!p) return; let nya=0, upd=0, hopp=0;
  bild('Före inläsning av avdelningsgränser');
  (p.lager||[]).filter(l=>l.roll==='avd').forEach(l=>{
    // Samma nummer i flera objekt slås ihop till en avdelning med flera delar.
    const grp=new Map(); l.obj.forEach((o,i)=>{ if(!o.g.type.includes('Polygon')) return; const nr=l.avdFalt && o.p[l.avdFalt]!=null && o.p[l.avdFalt]!=='' ? String(o.p[l.avdFalt]).trim() : null; const k=nr||('#'+i); (grp.get(k)||grp.set(k,{nr,polys:[],attr:o.p}).get(k)).polys.push(...(o.g.type==='Polygon'?[o.g.coordinates]:o.g.coordinates)); });
    for (const {nr, polys, attr} of grp.values()){
      const g = polys.length===1 ? {type:'Polygon', coordinates:polys[0]} : {type:'MultiPolygon', coordinates:polys};
      let a = nr!=null ? S.avd.find(x=>String(x.nr).trim()===nr) : null;
      if (a && a.geom){ hopp++; continue; }
      // Samma yta redan inläst (t.ex. samma förtolkning en gång till)? Hoppa över.
      const ar=geomAreal(g), bx=geomBox(g);
      if (!a && S.avd.some(x=>x.geom && Math.abs(geomAreal(x.geom)-ar)<1 && geomBox(x.geom).every((v,j)=>Math.abs(v-bx[j])<0.5))){ hopp++; continue; }
      // Utan nummer i filen sätts numret i fält (lämnas tomt).
      if (!a){ a=nyAvdelning(nr!=null?nr:''); nya++; } else upd++;
      if (attr) a.kartAttr = attr;
      // pcSKOG:s ytteman (Tema 101–108) ger ägoslaget om avdelningen inte redan har ett annat.
      const tk = attr && Object.keys(attr).find(k=>/^tema$/i.test(k)), tag = tk && TEMA_AG[parseInt(attr[tk])];
      if (tag && (!a.agoslag || a.agoslag==='1')) a.agoslag = tag;
      satGeom(a, normGeom(g));
    }
  });
  spara(); K.ytor=null; ritaAvdLager(); ritaVerktyg(); K.el.querySelector('.kpanel').hidden=true;
  ktoast([nya?nya+' nya avdelningar skapade':'', upd?upd+' avdelningar fick gräns':'', hopp?hopp+' hade redan gräns och ändrades inte':''].filter(Boolean).join(', ')+'.');
}

// ---- Export av gränser och provytor ----
function exportPoster(){
  const avd=[], ytor=[];
  S.avd.forEach(a=>{ const r=arSkog(a)?res(a):null;
    if (a.geom) avd.push({geom:(q=>q.length===1?{type:"Polygon",coordinates:q[0]}:{type:"MultiPolygon",coordinates:q})(losUpp(polysAv(a.geom))), props:{AVD:String(a.nr||''), AREAL_HA:a.arealKarta, AREAL_ANG:tal(a.areal)===''?null:tal(a.areal), AGOSLAG:a.agoslag||'', TEMA:temaFor(a), HKL:a.hkl||'', VOL_HA:r&&r.volym!=null?Math.round(r.volym):null, SI:r?siText(a,r):'', ALDER:r&&r.alder!=null?Math.round(r.alder):null, YTOR:(a.ytor||[]).length}});
    (a.ytor||[]).forEach((y,i)=>{ if(!y.pos) return; const gy=Object.values(y.ga||{}).reduce((s,v)=>s+(tal(v)||0),0);
      ytor.push({geom:{type:'Point',coordinates:[y.pos.e,y.pos.n]}, props:{AVD:String(a.nr||''), YTA:i+1, GY:Math.round(gy*10)/10, NOGGR_M:y.pos.acc, KALLA:y.pos.kalla||'GPS'}}); });
  });
  // Egna kartetiketter och inlästa pcSKOG-texter, med pcSKOG:s fält Label, Size och Rotation (radianer).
  const texter=(S.texter||[]).filter(x=>String(x.t||'').trim()).map(x=>({geom:{type:'Point',coordinates:[x.e,x.n]}, props:{Label:x.t, Size:x.size||40, Rotation:x.rot||0}}));
  return {avd, ytor, texter};
}
function exporteraKml(){
  const {avd,ytor,texter}=exportPoster(), avdel=S.avd.filter(a=>a.geom);
  const pa = avd.map((p,i)=>({geom:p.geom, namn:p.props.AVD||'', props:Object.assign({}, avdel[i].kartAttr||{}, p.props)}));
  const py = ytor.map(p=>({geom:p.geom, namn:'Avd '+p.props.AVD+' yta '+p.props.YTA, props:p.props}));
  const utan = avd.filter(p=>!p.props.AVD).length;
  sparaFil(filnamn('karta','kml'), [kmlSkriv(S.objekt.fastighet||'Fältstöd', [{namn:'Avdelningar',poster:pa,stil:'avd'},{namn:'Provytor',poster:py,stil:'yta'}].concat(texter.length?[{namn:'Texter',poster:texter.map(p=>({geom:p.geom, namn:p.props.Label, props:p.props})),stil:'yta'}]:[]))], 'application/vnd.google-earth.kml+xml');
  if (utan) ktoast(utan+' avdelningar saknar nummer.');
}
function exporteraGeojson(){
  const {avd,ytor,texter}=exportPoster();
  const fc={type:'FeatureCollection', crs:{type:'name',properties:{name:'urn:ogc:def:crs:EPSG::3006'}}, features:[...avd,...ytor,...texter].map(p=>({type:'Feature', geometry:p.geom, properties:p.props}))};
  sparaFil(filnamn('karta','geojson'), [JSON.stringify(fc)], 'application/geo+json');
}
function exporteraShape(){
  const {avd,ytor,texter}=exportPoster(), enc=new TextEncoder(), filer=[];
  const fa=[{namn:'AVD',typ:'C',len:10},{namn:'AREAL_HA',typ:'N',len:12,dec:2},{namn:'AREAL_ANG',typ:'N',len:12,dec:2},{namn:'AGOSLAG',typ:'C',len:4},{namn:'HKL',typ:'C',len:4},{namn:'VOL_HA',typ:'N',len:8},{namn:'SI',typ:'C',len:6},{namn:'ALDER',typ:'N',len:6},{namn:'YTOR',typ:'N',len:6}];
  const fy=[{namn:'AVD',typ:'C',len:10},{namn:'YTA',typ:'N',len:6},{namn:'GY',typ:'N',len:8,dec:1},{namn:'NOGGR_M',typ:'N',len:6},{namn:'KALLA',typ:'C',len:8}];
  const lagg=(namn,poster,typ,falt)=>{ if(!poster.length) return; const s=shpSkriv(poster,typ,falt); filer.push([namn+'.shp',s.shp],[namn+'.shx',s.shx],[namn+'.dbf',s.dbf],[namn+'.prj',enc.encode(PRJ_3006)],[namn+'.cpg',enc.encode('UTF-8')]); };
  lagg('avdelningar', avd, 5, fa); lagg('provytor', ytor, 1, fy);
  // Linjer för pcSKOG (Importera linjer → Tilldela efter kolumn LINJEKOD).
  linjeModell();
  lagg('pcskog_linjer', S.linjer.map(l=>({geom:{type:'LineString',coordinates:l.c}, props:{LINJEKOD:+l.kod, LINJETYP:ltyp(l.kod)[1]}})), 3, [{namn:'LINJEKOD',typ:'N',len:4},{namn:'LINJETYP',typ:'C',len:20}]);
  lagg('pcskog_texter', texter, 1, [{namn:'Label',typ:'C',len:80},{namn:'Size',typ:'N',len:6},{namn:'Rotation',typ:'N',len:12,dec:6}]);
  sparaFil(filnamn('karta_shape','zip'), zipFiler(filer), 'application/zip');
}

// ---- Forestand (XML) för pcSKOG ----
// Samma struktur som pcSKOG:s "Export Forestand" (schema 2020.1.00, överenskommelse pcSKOG–Splan).
// pcSKOG öppnar filen via Arkiv → Öppna pcSKOG arkiv och skapar planen med avdelningar, data och karta.
const FS_LINJE = {16:'fastighet', 51:'agoslag', 53:'avdelning', 41:'back_dike', 23:'traktorvag', 29:'normalvag'};
// Övriga linjetyper: pcSKOG:s namn i Forestand är okända (bara de sex ovan är bekräftade). En linje som lästs in från Forestand med
// annan typ behåller sitt namn (l.fsTyp) och skrivs tillbaka likadant. Nyritade linjer av andra typer följer med i KML och shape.
const fsSlug = t => String(t).toLowerCase().replace(/[åä]/g,'a').replace(/ö/g,'o').replace(/[\/ ]+/g,'_').replace(/[^a-z0-9_]/g,'');
const FS_LINJE_KOD = Object.assign(Object.fromEntries(LTYP.map(x=>[fsSlug(x[1]),x[0]])), Object.fromEntries(Object.entries(FS_LINJE).map(([k,v])=>[v,+k])));
const FS_OKAND = {}; // okänd Forestand-linjetyp -> tillfällig kod (900+) så att typen följer med tillbaka
const fsTypFor = l => FS_LINJE[l.kod] || (+l.kod===54?'avdelning':null) || l.fsTyp || null;
// Ägoslag BM → Forestand (codeTrad). Skog = E1.
// Bekräftat av John (Kolbuxeröd): E2_2 impediment, E4_0 åker, E5_0 tomt, E3_0 vatten. Bete har ingen egen kod i exemplet och skrivs som åker.
const FS_AGOSLAG = {'1':'E1','91':'E1','92':'E1','93':'E1','7':'E1','2':'E2_2','3':'E2_2','8':'E2_2','6':'E3_0','41':'E4_0','42':'E4_0','51':'E5_0','52':'E5_0','53':'E5_0','54':'E5_0','55':'E5_0'};
const FS_AGOSLAG_IN = {'E1':'1','E2_2':'2','E3_0':'6','E4_0':'41','E5_0':'51'};
// Trädslag: kod eller artgrupp (som pcSKOG skriver dem).
const FS_ART = {T:{k:'E1_1_1'}, G:{k:'E1_2_1'}, C:{k:'E1_1_4'}, B:{g:'InhemsktTrivialLov'}, A:{g:'InhemsktTrivialLov'}, L:{g:'InhemsktTrivialLov'}, E:{g:'InhemskEk'}, F:{k:'E2_4_1'}};
const LAN_SCB = {AB:'01',C:'03',D:'04',E:'05',F:'06',G:'07',H:'08',I:'09',K:'10',M:'12',N:'13',O:'14',S:'17',T:'18',U:'19',W:'20',X:'21',Y:'22',Z:'23',AC:'24',BD:'25'};
function forestandSkriv(){
  linjeModell(); let gid=0; const G=()=>'G'+(++gid), x=xmlEsc, n=(v,d)=>Number(v).toFixed(d);
  const pos=c=>c.map(p=>p[0].toFixed(3)+' '+p[1].toFixed(3)).join(' ');
  const ring=r=>{ const q=stangRing(r); return `<gml:LinearRing><gml:posList>${pos(q)}</gml:posList></gml:LinearRing>`; };
  const artXml=(x2,tag)=>{ const a=FS_ART[x2]; return a.k ? `<sis:${tag}>${a.k}</sis:${tag}>` : `<sis:${tag}_ref xlink:href="http://forestand.skogforsk.se/SpeciesGroups/${a.g}"/>`; };
  const box=[Infinity,Infinity,-Infinity,-Infinity]; const ut=p=>{ box[0]=Math.min(box[0],p[0]); box[1]=Math.min(box[1],p[1]); box[2]=Math.max(box[2],p[0]); box[3]=Math.max(box[3],p[1]); };
  S.linjer.forEach(l=>l.c.forEach(ut)); S.avd.forEach(a=>a.geom&&geomPunkter(a.geom).forEach(ut));
  // Linjer
  const linjer = S.linjer.filter(l=>fsTypFor(l)).map(l=>`
      <sis:encloses>
        <sis:Place_Transect gml:id="${G()}">
          <sis:factors><sis:Factors_OtherFactors><sis:type_ref xlink:href="http://forestand.pcskog.se/linjer/${fsTypFor(l)}"/></sis:Factors_OtherFactors></sis:factors>
          <sis:width uom="m">0</sis:width>
          <sis:curve><gml:LineString gml:id="${G()}"><gml:posList>${pos(l.c)}</gml:posList></gml:LineString></sis:curve>
        </sis:Place_Transect>
      </sis:encloses>`).join('');
  // Avdelningar
  const avd = S.avd.filter(a=>String(a.nr||'').trim()).map(a=>{
    const skog=arSkog(a), r=skog?res(a):null, ha=tal(a.areal)!==''?tal(a.areal):(a.arealKarta||0);
    const id=a.idPos || (a.geom && inrePunkt(a.geom));
    let obj='';
    if (skog && r){
      // Trädslag som pcSKOG grupperar (björk, asp, övrigt löv) slås ihop.
      const per={}; ARTER.forEach(k=>{ const v=r.andel[k]; if(!v) return; const nyk=FS_ART[k].k||FS_ART[k].g; const p=per[nyk]||(per[nyk]={art:k,andel:0,dv:0}); p.andel+=v; if(r.diam[k]!=null) p.dv+=v*r.diam[k]; });
      const lista=Object.values(per), sum=lista.reduce((s,p)=>s+p.andel,0)||1;
      const dgv = lista.some(p=>p.dv) ? lista.reduce((s,p)=>s+p.dv,0)/lista.filter(p=>p.dv).reduce((s,p)=>s+p.andel,0) : null;
      const pop = [];
      if (r.alder!=null) pop.push(`<sis:obs><sis:ObsP_MeanAge gml:id="${G()}"><sis:result uom="year">${Math.round(r.alder)}</sis:result></sis:ObsP_MeanAge></sis:obs>`);
      if (lista.length) pop.push(`<sis:obs><sis:ObsP_SpeciesDistributionVolume gml:id="${G()}"><sis:result><sis:SpeciesDistribution>${lista.map(p=>`<sis:value><sis:SpeciesAmount>${artXml(p.art,'species').replace('species_ref','treeSpecies_ref')}<sis:amount>${n(p.andel/sum,2)}</sis:amount></sis:SpeciesAmount></sis:value>`).join('')}</sis:SpeciesDistribution></sis:result></sis:ObsP_SpeciesDistributionVolume></sis:obs>`);
      if (dgv!=null) pop.push(`<sis:obs><sis:ObsP_WeightedDiameter gml:id="${G()}"><sis:result uom="cm">${n(dgv,2)}</sis:result></sis:ObsP_WeightedDiameter></sis:obs>`);
      if (r.volym!=null) pop.push(`<sis:obs><sis:ObsP_AreaStandVolume gml:id="${G()}"><sis:result uom="m3_per_ha">${n(r.volym,2)}</sis:result></sis:ObsP_AreaStandVolume></sis:obs>`);
      if (pop.length) obj += `<sis:object><sis:Object_Population gml:id="${G()}"><sis:treeLayer>produktionsskikt</sis:treeLayer>${pop.join('')}</sis:Object_Population></sis:object>`;
      if (r.volym!=null) lista.forEach(p=>{ obj += `<sis:object><sis:Object_Population gml:id="${G()}"><sis:treeLayer>produktionsskikt</sis:treeLayer>${artXml(p.art,'treeSpecies')}<sis:obs><sis:ObsP_AreaStandVolume gml:id="${G()}"><sis:result uom="m3_per_ha">${n(r.volym*p.andel/sum,2)}</sis:result></sis:ObsP_AreaStandVolume></sis:obs>${p.dv?`<sis:obs><sis:ObsP_WeightedDiameter gml:id="${G()}"><sis:result uom="cm">${n(p.dv/p.andel,2)}</sis:result></sis:ObsP_WeightedDiameter></sis:obs>`:''}</sis:Object_Population></sis:object>`; });
      const site=[]; if (a.hkl) site.push(`<sis:obs><sis:ObsS_MaturityClass gml:id="${G()}"><sis:result>${x(a.hkl)}</sis:result></sis:ObsS_MaturityClass></sis:obs>`);
      if (r.si!=null){ const sa=(r.siArtEff||a.siArt||'T'); site.push(`<sis:obs><sis:ObsS_SIS gml:id="${G()}"><sis:spec><sis:SiteIndexSpec><sis:age>H100</sis:age><sis:species>${x(sa)}</sis:species></sis:SiteIndexSpec></sis:spec><sis:result uom="m">${Math.round(r.si)}</sis:result></sis:ObsS_SIS></sis:obs>`); }
      if (site.length) obj += `<sis:object><sis:Object_Site gml:id="${G()}">${site.join('')}</sis:Object_Site></sis:object>`;
    }
    const yta = a.geom ? `<sis:multiSurface><gml:MultiSurface gml:id="${G()}">${losUpp(polysAv(a.geom)).map(p=>`<gml:surfaceMember><gml:Polygon gml:id="${G()}"><gml:exterior>${ring(p[0])}</gml:exterior>${p.slice(1).map(h=>`<gml:interior>${ring(h)}</gml:interior>`).join('')}</gml:Polygon></gml:surfaceMember>`).join('')}</gml:MultiSurface></sis:multiSurface>` : '';
    return `
          <sis:compartment>
            <sis:Place_Compartment gml:id="${G()}">
              <sis:placeId>${x(String(a.nr).trim())}</sis:placeId>
              <sis:area uom="ha">${n(ha,6)}</sis:area>${id?`
              <sis:encloses><sis:Place_Circle gml:id="${G()}"><sis:factors><sis:Factors_OtherFactors><sis:type_ref xlink:href="http://forestand.pcskog.se/symboler/centrumpunkt"/></sis:Factors_OtherFactors></sis:factors><sis:radius uom="m">0</sis:radius><sis:point><gml:Point gml:id="${G()}"><gml:pos>${id[0].toFixed(3)} ${id[1].toFixed(3)}</gml:pos></gml:Point></sis:point></sis:Place_Circle></sis:encloses>`:''}
              ${obj}${yta}
              <sis:characterising><sis:LandUseSet><sis:landUse><sis:LandUse><sis:codeTrad>${FS_AGOSLAG[a.agoslag]||'E1'}</sis:codeTrad><sis:share>1.00</sis:share></sis:LandUse></sis:landUse></sis:LandUseSet></sis:characterising>
            </sis:Place_Compartment>
          </sis:compartment>`; }).join('');
  const lan=lanFor ? (lanFor(S.objekt)||[])[1] : S.objekt.lan; const lk=LAN_SCB[S.objekt.lanKod||lan||'']||'';
  const fast=S.objekt.fastighet||'Fältstöd';
  const lat = box[1]<Infinity ? Math.round(SWEREF.bak((box[0]+box[2])/2,(box[1]+box[3])/2)[0]) : null;
  const d=new Date(), dag=d.toISOString().slice(0,10);
  const env = box[0]<Infinity ? `<gml:boundedBy><gml:Envelope srsName="urn:ogc:def:crs:EPSG::3006"><gml:lowerCorner>${box[0].toFixed(3)} ${box[1].toFixed(3)}</gml:lowerCorner><gml:upperCorner>${box[2].toFixed(3)} ${box[3].toFixed(3)}</gml:upperCorner></gml:Envelope></gml:boundedBy>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<ForestandData xmlns="http://www.skogforsk.se" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:sf="http://www.skogforsk.se" xmlns:sis="http://www.sis.se/ss637009" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" gml:id="${G()}" xsi:schemaLocation="http://www.skogforsk.se http://www.forestand.org/forestand/schema/schema_package_2020_1_00/root637009.xsd" rootSchemaVersion="2020.1.00" sisSchemaPackageVersion="2020.1.00">
  ${env}
  <meta noteKey="SysInfo">Exporterad från Fältstöd</meta>
  <meta noteKey="GeneratedDate">${dag} ${d.toTimeString().slice(0,8)}</meta>${lk?`
  <administrative>
    <sis:Place_Administrative gml:id="${G()}">
      <sis:placeId>${lk}</sis:placeId>
      <sis:encloses><sis:Place_Administrative gml:id="${G()}"><sis:placeId>${x(fast)}</sis:placeId><sis:unitType>E7</sis:unitType></sis:Place_Administrative></sis:encloses>
      <sis:unitType>E3</sis:unitType>
    </sis:Place_Administrative>
  </administrative>`:''}
  <plan>
    <sis:Place_Plan gml:id="${G()}">
      <sis:placeName>${x(fast)}</sis:placeName>
      <sis:inventory><sis:Inventory gml:id="${G()}"><sis:projectionDate>${x(S.objekt.faltarbete||dag)}</sis:projectionDate></sis:Inventory></sis:inventory>${linjer}${lat!=null?`
      <sis:object><sis:Object_Site gml:id="${G()}"><sis:obs><sis:ObsS_Latitude gml:id="${G()}"><sis:result uom="grad">${lat}</sis:result></sis:ObsS_Latitude></sis:obs></sis:Object_Site></sis:object>`:''}
      <sis:parcel>
        <sis:Place_Parcel gml:id="${G()}">
          <sis:placeName>Skifte 0</sis:placeName>
          <sis:placeId>0</sis:placeId>${avd}
        </sis:Place_Parcel>
      </sis:parcel>
    </sis:Place_Plan>
  </plan>
</ForestandData>
`;
}
function exporteraForestand(){
  const utanNr=S.avd.filter(a=>!String(a.nr||'').trim() && a.geom).length;
  sparaFil(filnamn('forestand','xml'), [forestandSkriv()], 'application/xml');
  const utanTyp=S.linjer.filter(l=>!fsTypFor(l)), typer=[...new Set(utanTyp.map(l=>ltyp(l.kod)[1]))];
  if (utanNr || utanTyp.length) ktoast([utanNr?utanNr+' ytor saknar avd-ID och kom inte med.':'', utanTyp.length?utanTyp.length+' linjer ('+typer.join(', ')+') kom inte med, eftersom Forestand bara tar avdelning, ägoslag, fastighet, bäck/dike, traktorväg och normalväg. Använd KML eller shape för dem.':''].filter(Boolean).join(' '));
}
// Läser en Forestand-fil från pcSKOG: linjer, avdelningar (nr, areal, ägoslag, hkl, yta, avd-ID-punkt).
function forestandLas(text){
  const doc=new DOMParser().parseFromString(text,'application/xml'); if (doc.getElementsByTagName('parsererror').length) throw new Error('XML-filen kunde inte läsas');
  const T=(el,nm)=>[...el.getElementsByTagNameNS('*',nm)], ett=(el,nm)=>T(el,nm)[0], txt=(el,nm)=>{ const e=ett(el,nm); return e?e.textContent.trim():''; };
  const pl=t=>{ const v=t.trim().split(/\s+/).map(Number), c=[]; for(let i=0;i+1<v.length;i+=2) c.push([rund(v[i]),rund(v[i+1])]); return c; };
  const linjer=[]; T(doc,'Place_Transect').forEach(t=>{ const ref=(ett(t,'type_ref')||{getAttribute:()=>''}).getAttribute('xlink:href')||'', typ=ref.split('/').pop(), kod=FS_LINJE_KOD[typ]; const ls=ett(t,'posList'); if(ls && typ){ const k2 = kod || (FS_OKAND[typ] ??= 900+Object.keys(FS_OKAND).length); linjer.push(Object.assign({kod:k2, c:pl(ls.textContent)}, FS_LINJE[k2]?{}:{fsTyp:typ})); } });
  const avd=T(doc,'Place_Compartment').map(cp=>{
    const nr=[...cp.children].find(e=>e.localName==='placeId'); const polys=T(cp,'Polygon').map(p=>[...T(p,'exterior'),...T(p,'interior')].map(r=>pl(txt(r,'posList'))));
    let idPos=null; T(cp,'Place_Circle').forEach(c=>{ const ref=(ett(c,'type_ref')||{getAttribute:()=>''}).getAttribute('xlink:href')||''; if(/centrumpunkt/.test(ref)){ const p=pl(txt(c,'pos')); if(p.length) idPos=p[0]; } });
    const hkl=(()=>{ const m=ett(cp,'ObsS_MaturityClass'); return m?txt(m,'result'):''; })();
    return {nr: nr?nr.textContent.trim():'', area: parseFloat(txt(cp,'area'))||null, agoslag: (FS_AGOSLAG_IN[txt(cp,'codeTrad')] || ({E2:'2',E3:'6',E4:'41',E5:'51'})[txt(cp,'codeTrad').split('_')[0]] || '1'), hkl, idPos,
      geom: polys.length ? (polys.length===1?{type:'Polygon',coordinates:polys[0]}:{type:'MultiPolygon',coordinates:polys}) : null}; });
  const namn = (()=>{ const p=ett(doc,'Place_Plan'); return p?txt(p,'placeName'):''; })();
  return {namn, linjer, avd};
}
function forestandIn(d){
  linjeModell(); bild('Före inläsning av plan från pcSKOG (Forestand)');
  const finns=new Set(S.linjer.map(l=>JSON.stringify(l.c))); let nl=0, na=0, hopp=0;
  // pcSKOG:s avdelningsytor kan ha gränser som inte finns som linjer i filen: komplettera med ytornas kanter (kod 53).
  const delarAlla = d.avd.filter(x=>x.geom).flatMap(x=>polysAv(x.geom));
  const lin = delarAlla.length ? avdLinjer(delarAlla, d.linjer) : d.linjer;
  lin.forEach(l=>{ const k=JSON.stringify(l.c); if(finns.has(k)) return; finns.add(k); const ft = l.fsTyp || (l.kod>=900 ? Object.keys(FS_OKAND).find(t=>FS_OKAND[t]===l.kod) : (!FS_LINJE[l.kod] ? (d.linjer.find(x=>x.kod===l.kod&&x.fsTyp)||{}).fsTyp : null)); S.linjer.push(Object.assign({id:linjeId(), kod:l.kod, c:l.c}, ft?{fsTyp:ft}:{})); nl++; });
  aterskapaYtor();
  // Varje fri yta (byggd av linjerna) knyts till den pcSKOG-avdelning vars yta den ligger i. Ligger den i flera, väljs den
  // avdelningsdel vars areal är närmast ytans.
  const delAr = g => polysAv(g).map(p=>geomAreal({type:'Polygon',coordinates:p})/1e4);
  const till = new Map(); // avdelning (index i d.avd) -> [punkter]
  K.ytor.filter(y=>!y.avd).forEach(y=>{ const p=inrePunkt(y.g); let bast=-1, bd=Infinity;
    d.avd.forEach((x,k)=>{ if(!x.geom || !iGeom(p,x.geom)) return; const dd=Math.min(...delAr(x.geom).map(v=>Math.abs(v-y.ha))); if(dd<bd){ bd=dd; bast=k; } });
    if (bast>=0) (till.get(bast)||till.set(bast,[]).get(bast)).push({p, y}); });
  d.avd.forEach((x,k)=>{ if (x.nr && S.avd.some(a=>String(a.nr).trim()===x.nr)){ hopp++; return; }
    const a=nyAvdelning(x.nr); a.agoslag=x.agoslag; if(x.hkl){ a.hkl=x.hkl; if(typeof ungskogForval==='function') ungskogForval(a); } if(x.area!=null) a.areal=String(x.area).replace('.',',');
    const pkt=till.get(k)||[]; const i0 = x.idPos ? pkt.findIndex(q=>iGeom(x.idPos,q.y.g)) : -1;
    if (i0>=0){ a.idPos=x.idPos; pkt.splice(i0,1); } else a.idPos = (pkt.shift()||{}).p || x.idPos || (x.geom && inrePunkt(x.geom));
    if (pkt.length) a.idDelar=pkt.map(q=>q.p); na++; });
  ytorOm();
  if (!S.objekt.fastighet && d.namn) S.objekt.fastighet=d.namn;
  spara(); ytorOm(); ritaAvdLager(); ritaVerktyg(); zoomaAllt();
  ktoast(`${nl} linjer och ${na} avdelningar inlästa från pcSKOG${hopp?` (${hopp} avdelningar fanns redan och ändrades inte)`:''}. ${K.ytor.filter(y=>!y.avd).length} ytor saknar avd-ID.`);
}

// ---- Krokar i avdelningsvyn ----
function kartaAvdRad(a){
  if (!a.geom) return `<div class="wide kartrad mut">Ingen gräns på kartan. <button class="lank" data-kk="ritaAvd">Rita gränsen</button></div>`;
  const ha=a.arealKarta, ang=tal(a.areal), lika = ang!=='' && Math.abs(ang-ha)<0.005;
  return `<div class="wide kartrad">Areal enligt kartan: <b>${fmt(ha,2)} ha</b>${lika?' <span class="mut">(samma som arealfältet)</span>':` <button data-kk="anvandAreal">Använd ${fmt(ha,2)} ha</button>`} <button class="lank" data-kk="visaAvd">Visa på kartan</button></div>`;
}
function kartaYtaRad(a, y){
  if ((y.foton||[]).length) setTimeout(fyllTummar,0);
  return `<div class="wide kartrad">${y.pos?`Position sparad${y.pos.acc!=null?' (±'+y.pos.acc+' m)':''}. <button class="lank" data-kk="visaYta">Visa på kartan</button> · <button class="lank" data-kk="ytaGps">Uppdatera med GPS</button>`:`<button data-kk="ytaGps">Spara ytans GPS-position</button>`}<div class="kfotorad"><button data-kk="foto">📷 Foto</button>${(y.foton||[]).map(id=>`<img class="ktumme" data-fid="${esc(id)}" alt="Foto">`).join('')}</div></div>`;
}
// ---- Foton på provytor ----
// Fotona förminskas direkt (högst 1600 px, JPEG) och sparas i en egen databas, skild från objektdatan, så att appen förblir snabb.
// Ytan får bara en lista med foto-id (y.foton). Fotona följer med i "Skicka objekt + karta" och i Foton (zip), inte i de automatiska ögonblicksbilderna.
let FDB=null;
function fdb(){ if(!FDB) FDB=new Promise((ok,fel)=>{ const r=indexedDB.open('faltstodkarta-foto',1); r.onupgradeneeded=()=>{ const st=r.result.createObjectStore('foton',{keyPath:'id'}); st.createIndex('oid','oid'); }; r.onsuccess=()=>ok(r.result); r.onerror=()=>fel(r.error); }); return FDB; }
async function fTx(mode, fn){ const db=await fdb(); return new Promise((ok,fel)=>{ const tx=db.transaction('foton',mode), r=fn(tx.objectStore('foton')); let res; if(r) r.onsuccess=()=>{ res=r.result; }; tx.oncomplete=()=>ok(res); tx.onerror=()=>fel(tx.error); tx.onabort=()=>fel(tx.error); }); }
const fotoSpara=f=>fTx('readwrite',st=>st.put(f));
const fotoHamta=id=>fTx('readonly',st=>st.get(id));
const fotoAlla=()=>fTx('readonly',st=>st.index('oid').getAll(S.id)).then(l=>l||[]);
const fotoTaBortDb=id=>fTx('readwrite',st=>st.delete(id));
const fotoMeta=f=>({id:f.id, oid:f.oid, avdId:f.avdId, avdNr:f.avdNr, yta:f.yta, t:f.t, pos:f.pos||null, w:f.w, h:f.h});
async function fotoMarkeraSkickade(ids){ for (const id of ids){ const f=await fotoHamta(id); if (f && !f.skickad){ f.skickad=true; await fotoSpara(f); } } fotoStatusUppd(); }
async function fotoBearbeta(blob, max){
  let bm; try { bm=await createImageBitmap(blob,{imageOrientation:'from-image'}); } catch(e){ bm=await createImageBitmap(blob); }
  const f=Math.min(1, max/Math.max(bm.width,bm.height)), c=document.createElement('canvas'); c.width=Math.round(bm.width*f); c.height=Math.round(bm.height*f);
  c.getContext('2d').drawImage(bm,0,0,c.width,c.height); if (bm.close) bm.close();
  return {blob:await new Promise(ok=>c.toBlob(ok,'image/jpeg', max>400?0.78:0.7)), w:c.width, h:c.height};
}
const FOTO_URL={};
const fotoUrl=(id,b)=>FOTO_URL[id]||(FOTO_URL[id]=URL.createObjectURL(b));
async function fyllTummar(){ for (const im of document.querySelectorAll('img.ktumme[data-fid]:not([src])')){ const f=await fotoHamta(im.dataset.fid); if (f) im.src=fotoUrl('t'+f.id, f.tumme||f.blob); else im.remove(); } }
function fotoTa(a, yi){
  let inp=document.getElementById('kfotoinput');
  if (!inp){ inp=document.createElement('input'); inp.type='file'; inp.accept='image/*'; inp.setAttribute('capture','environment'); inp.id='kfotoinput'; inp.hidden=true; document.body.appendChild(inp);
    inp.addEventListener('change', ()=>{ const fil=inp.files&&inp.files[0], mal=inp._mal; inp.value=''; if (fil && mal) fotoNytt(fil, mal); }); }
  inp._mal={avdId:a.id, yi}; inp.click();
}
async function fotoNytt(fil, mal){
  const a=S.avd.find(x=>x.id===mal.avdId); if(!a) return; const y=a.ytor[mal.yi]; if(!y) return;
  ktoast('Sparar fotot…');
  try {
    const stor=await fotoBearbeta(fil, 1600), liten=await fotoBearbeta(stor.blob, 240);
    const f={id:ny(), oid:S.id, avdId:a.id, avdNr:a.nr||'', yta:mal.yi+1, t:Date.now(), pos:y.pos?{e:y.pos.e,n:y.pos.n,acc:y.pos.acc}:null, w:stor.w, h:stor.h, blob:stor.blob, tumme:liten.blob, skickad:false};
    await fotoSpara(f); (y.foton=y.foton||[]).push(f.id); spara(); rita();
    ktoast('Fotot är sparat ('+Math.round(stor.blob.size/1024)+' kB).');
    if (!f.pos && navigator.geolocation) navigator.geolocation.getCurrentPosition(p=>{ const [e,n]=SWEREF.fram(p.coords.latitude,p.coords.longitude); f.pos={e:rund(e),n:rund(n),acc:Math.round(p.coords.accuracy)}; fotoSpara(f); }, ()=>{}, {enableHighAccuracy:true, timeout:8000, maximumAge:60000});
  } catch(e){ ktoast('Fotot kunde inte sparas: '+(e.message||e)); }
}
function fotoText(f){ const a=S.avd.find(x=>x.id===f.avdId); return 'Avd '+((a&&a.nr)||f.avdNr||'?')+' · Yta '+f.yta+' · '+new Date(f.t).toLocaleString('sv-SE',{dateStyle:'short',timeStyle:'short'}); }
async function fotoVisa(id){
  const f=await fotoHamta(id); if(!f) return;
  let v=document.querySelector('.kfotovy'); if(v) v.remove();
  v=document.createElement('div'); v.className='kfotovy';
  v.innerHTML=`<img src="${fotoUrl(f.id,f.blob)}" alt="Foto"><div class="kfototext">${esc(fotoText(f))}${f.pos?' · ±'+(f.pos.acc??'?')+' m':''}</div><div class="row"><button data-fv="stang">Stäng</button><button data-fv="bort">Ta bort fotot</button></div>`;
  v.addEventListener('click', async e=>{ const b=e.target.closest('button[data-fv]'); if(!b) return;
    if (b.dataset.fv==='stang') return v.remove();
    if (!b.classList.contains('confirm')){ b.classList.add('confirm'); b.textContent='Tryck igen för att ta bort'; return; }
    await fotoTaBortDb(f.id); S.avd.forEach(a=>(a.ytor||[]).forEach(y=>{ if(y.foton) y.foton=y.foton.filter(x=>x!==f.id); })); spara(); v.remove(); rita(); if (K) ritaFotoLager(); ktoast('Fotot är borttaget.'); });
  document.body.appendChild(v);
}
document.addEventListener('click', e=>{ const im=e.target.closest('img.ktumme[data-fid]'); if(im) fotoVisa(im.dataset.fid); });
async function ritaFotoLager(){
  if (!K) return; if (!K.fotoGrupp) K.fotoGrupp=L.layerGroup().addTo(K.karta); K.fotoGrupp.clearLayers(); if (!K.visaFoton) return;
  for (const f of await fotoAlla()){ if(!f.pos) continue; L.marker(tillLL([f.pos.e,f.pos.n]),{keyboard:false, icon:L.divIcon({className:'kfotoikon', html:'📷', iconSize:[26,26]})}).on('click', ev=>{ L.DomEvent.stopPropagation(ev); fotoVisa(f.id); }).addTo(K.fotoGrupp); }
}
async function fotoStatusUppd(){ const el=document.querySelector('.kfotostatus'); if(!el) return; const l=await fotoAlla(), ej=l.filter(f=>!f.skickad).length; el.textContent=l.length? ' '+l.length+' foton'+(ej?', '+ej+' inte skickade ännu':', alla skickade') : ' Inga foton'; }
async function exporteraFoton(){
  const l=await fotoAlla(); if(!l.length) return ktoast('Det finns inga foton i objektet.');
  const filer=[]; const namn=f=>{ const a=S.avd.find(x=>x.id===f.avdId); return ('Avd'+((a&&a.nr)||f.avdNr||'X')+'_Yta'+f.yta+'_'+new Date(f.t).toISOString().slice(0,16).replace(/[-:T]/g,'')+'_'+f.id).replace(/[^\w\-]+/g,'_')+'.jpg'; };
  for (const f of l) filer.push([namn(f), new Uint8Array(await f.blob.arrayBuffer())]);
  filer.push(['faltstod-foton.json', new TextEncoder().encode(JSON.stringify(l.map(f=>Object.assign(fotoMeta(f),{fil:namn(f), text:fotoText(f)}))))]);
  const ok=await sparaFil('Foton_'+(S.objekt.fastighet||'objekt').replace(/[^\wåäöÅÄÖ\-]+/g,'_')+'.zip', zipFiler(filer), 'application/zip');
  if (ok!==false) await fotoMarkeraSkickade(l.map(f=>f.id));
}
// Fotobilaga i PDF: fyra foton per sida, sorterade efter avdelning och yta, med bildtext.
async function fotoSidor(PW, PH){
  const l=await fotoAlla(); if(!l.length) return [];
  const nr=f=>{ const a=S.avd.find(x=>x.id===f.avdId); return String((a&&a.nr)||f.avdNr||''); };
  l.sort((a,b)=>nr(a).localeCompare(nr(b),'sv',{numeric:true}) || a.yta-b.yta || a.t-b.t);
  const DPI=150, mm=DPI/25.4, W=Math.round(PW*mm), H=Math.round(PH*mm), M=10*mm, HUV=12*mm, sidor=[];
  for (let i=0;i<l.length;i+=4){ const c=document.createElement('canvas'); c.width=W; c.height=H; const g=c.getContext('2d'); g.fillStyle='#fff'; g.fillRect(0,0,W,H);
    g.fillStyle='#002D70'; g.fillRect(M,M,W-2*M,HUV-3*mm); g.fillStyle='#fff'; g.font=`700 ${4.5*mm}px system-ui,sans-serif`; g.textBaseline='middle'; g.fillText('Foton – '+((S.objekt||{}).fastighet||'Objekt')+'  ('+(i/4+1)+'/'+Math.ceil(l.length/4)+')', M+3*mm, M+(HUV-3*mm)/2);
    const cw=(W-2*M-6*mm)/2, ch=(H-2*M-HUV-6*mm)/2;
    for (let k=0;k<4 && i+k<l.length;k++){ const f=l[i+k], cx=M+(k%2)*(cw+6*mm), cy=M+HUV+Math.floor(k/2)*(ch+6*mm);
      const bm=await createImageBitmap(f.blob), ah=ch-8*mm, sk=Math.min(cw/bm.width, ah/bm.height), bw=bm.width*sk, bh=bm.height*sk;
      g.drawImage(bm, cx+(cw-bw)/2, cy+(ah-bh)/2, bw, bh); if(bm.close) bm.close();
      g.fillStyle='#111'; g.font=`700 ${3.4*mm}px system-ui,sans-serif`; g.textBaseline='top'; g.fillText(fotoText(f), cx, cy+ah+2*mm); }
    const jpg=new Uint8Array(await (await new Promise(r=>c.toBlob(r,'image/jpeg',0.85))).arrayBuffer());
    sidor.push({jpg, iw:W, ih:H, pw:PW/25.4*72, ph:PH/25.4*72}); }
  return sidor;
}
// ---- Kartutskrift (PDF) ----
// Körs bara när man trycker Skapa PDF. Kartan ritas på en canvas i 200 dpi och läggs som en JPEG-bild i en PDF-sida.
const UTSKR_SKALOR=[1000,2000,2500,4000,5000,7500,10000,15000,20000,25000,50000];
const PAPPER={a4l:[297,210,'A4 liggande'], a4s:[210,297,'A4 stående'], a3l:[420,297,'A3 liggande']};
function utskriftPanel(){
  const bg=bakgrunder(), akt=aktivBakgrund()||bg[0], v=K.utskr||{};
  return `<h3>Skriv ut karta (PDF)</h3><div class="grid">
   <div><label for="ku-uts">Utsnitt</label><select id="ku-uts" data-ku="uts"><option value="alla">Hela objektet</option><option value="vy" ${v.uts==='vy'?'selected':''}>Det som syns på skärmen</option></select></div>
   <div><label for="ku-skala">Skala</label><select id="ku-skala" data-ku="skala"><option value="">Anpassa</option>${UTSKR_SKALOR.map(s=>`<option value="${s}" ${+v.skala===s?'selected':''}>1:${fmt(s,0)}</option>`).join('')}</select></div>
   <div><label for="ku-papper">Papper</label><select id="ku-papper" data-ku="papper">${Object.entries(PAPPER).map(([k,x])=>`<option value="${k}" ${v.papper===k?'selected':''}>${x[2]}</option>`).join('')}</select></div>
   <div><label for="ku-bg">Bakgrund</label><select id="ku-bg" data-ku="bg">${K.paket.filter(p=>p.rutor).map(p=>`<option value="${esc(p.id)}" ${(v.bg?v.bg===p.id:akt&&akt.id===p.id)?'selected':''}>${esc(p.namn)}</option>`).join('')}<option value="" ${v.bg===''?'selected':''}>Ingen</option></select></div></div>
   <label class="row" style="margin:6px 0 0;color:var(--ink);font-size:16px"><input type="checkbox" data-ku="ytor" ${v.ytor?'checked':''} style="width:22px;min-height:22px"> Ta med provytor</label>
   <label class="row" style="margin:6px 0 0;color:var(--ink);font-size:16px"><input type="checkbox" data-ku="foton" ${v.foton?'checked':''} style="width:22px;min-height:22px"> Ta med foton (bilaga sist i PDF:en)</label>
   <div class="row"><button data-k="visaRam">Visa utskriftsram i kartan</button><button class="pri" data-k="kartPdf">Skapa PDF</button></div>`;
}
function niceSkala(s){ return UTSKR_SKALOR.find(x=>x>=s) || Math.ceil(s/10000)*10000; }
// Läser utskriftsvalen från panelen om den är öppen, annars de senast valda.
function lasUtskr(){
  const P=K.el.querySelector('.kpanel'); if (P.hidden || !P.querySelector('[data-ku="uts"]')) return K.utskr=K.utskr||{uts:'alla', skala:'', papper:'a4l', bg:(aktivBakgrund()||{}).id||''};
  const val=k=>(P.querySelector(`[data-ku="${k}"]`)||{}).value;
  const c=K.ramPa&&K.utskr?K.utskr.c:null;
  return K.utskr={uts:val('uts'), skala:val('skala'), papper:val('papper')||'a4l', bg:val('bg'), ytor:!!(P.querySelector('[data-ku="ytor"]')||{}).checked, foton:!!(P.querySelector('[data-ku="foton"]')||{}).checked, c};
}
// Utsnitt, skala och sidlayout för utskriften. Används både av PDF:en och av den röda ramen i kartan, så de alltid stämmer överens.
function utskriftRam(o){
  const [PW,PH]=PAPPER[o.papper]||PAPPER.a4l, DPI=200, mm=DPI/25.4, W=Math.round(PW*mm), H=Math.round(PH*mm);
  const M=10*mm, HUV=14*mm, SID=58*mm, mx=M, my=M+HUV, mw=W-2*M-SID-4*mm, mh=H-2*M-HUV;
  let box;
  if (o.uts==='vy'){ const b=K.karta.getBounds(), a=franLL(b.getSouthWest()), z=franLL(b.getNorthEast()); box=[a[0],a[1],z[0],z[1]]; }
  else { S.avd.forEach(a=>{ if(!a.geom) return; const x=geomBox(a.geom); box=box?[Math.min(box[0],x[0]),Math.min(box[1],x[1]),Math.max(box[2],x[2]),Math.max(box[3],x[3])]:x; });
    if(!box) S.linjer.forEach(l=>l.c.forEach(p=>{ box=box?[Math.min(box[0],p[0]),Math.min(box[1],p[1]),Math.max(box[2],p[0]),Math.max(box[3],p[1])]:[p[0],p[1],p[0],p[1]]; }));
    if(!box){ const b=K.karta.getBounds(), a=franLL(b.getSouthWest()), z=franLL(b.getNorthEast()); box=[a[0],a[1],z[0],z[1]]; } }
  const cx=o.c?o.c[0]:(box[0]+box[2])/2, cy=o.c?o.c[1]:(box[1]+box[3])/2;
  const behov=Math.max((box[2]-box[0])*1.08/(mw/mm), (box[3]-box[1])*1.08/(mh/mm))*1000; // skaltal som får plats
  const skala=+o.skala || niceSkala(Math.max(behov, 500));
  const mpp=skala/1000/mm; // meter per pixel
  const E0=cx-mw/2*mpp, N1=cy+mh/2*mpp;
  return {PW,PH,DPI,mm,W,H,M,HUV,SID,mx,my,mw,mh,skala,mpp,E0,N1, ram:[E0, N1-mh*mpp, E0+mw*mpp, N1]};
}
// Röd ram i kartan som visar vad som kommer med i utskriften. Ramen ligger mitt på skärmen: flytta kartan för att flytta ramen,
// ändra skala med − / + och vrid pappret med Stående/Liggande. PDF:en använder exakt samma ram.
function ramHorn(){ const [e0,n0,e1,n1]=utskriftRam(K.utskr).ram; return [[e0,n0],[e1,n0],[e1,n1],[e0,n1]].map(tillLL); }
function ramFolj(){ if (!K.ramPa || !K.ramLager) return; K.utskr.c=franLL(K.karta.getCenter()); K.ramLager.setLatLngs(ramHorn()); }
function ritaRam(){
  if (!K) return; const bar=K.el.querySelector('.kram');
  if (K.ramLager){ K.karta.removeLayer(K.ramLager); K.ramLager=null; }
  if (!K.ramPa){ bar.hidden=true; return; }
  const o=K.utskr, r=utskriftRam(o);
  K.ramLager=L.polygon(ramHorn(),{renderer:K.rend, interactive:false, color:'#e00000', weight:3, dashArray:'10 6', fill:true, fillOpacity:0.04, fillColor:'#e00000'}).addTo(K.karta);
  const st=(PAPPER[o.papper]||PAPPER.a4l);
  bar.innerHTML=`<span>Röd ram = det som kommer med (${esc(st[2])}, 1:${fmt(r.skala,0)}). Flytta kartan för att flytta ramen.</span><div class="row" style="margin:6px 0 0"><button data-k="ramSkala" data-d="1" aria-label="Zooma ut: större område" ${r.skala>=UTSKR_SKALOR[UTSKR_SKALOR.length-1]?'disabled':''}>− <small>1:${fmt(UTSKR_SKALOR.find(x=>x>r.skala)||r.skala,0)}</small></button><button data-k="ramSkala" data-d="-1" aria-label="Zooma in: mindre område" ${r.skala<=UTSKR_SKALOR[0]?'disabled':''}>+ <small>1:${fmt([...UTSKR_SKALOR].reverse().find(x=>x<r.skala)||r.skala,0)}</small></button><button data-k="ramVrid">${o.papper==='a4s'?'Liggande':'Stående'}</button><button class="pri" data-k="kartPdf">Skapa PDF</button><button data-k="ramInst">Ändra</button><button data-k="ramAv">✕</button></div>`;
  bar.hidden=false;
}
function ramStart(){ // visa ramen: lås skala och mittpunkt, och lägg ramen mitt på skärmen
  const r=utskriftRam(K.utskr); K.utskr.skala=String(r.skala); K.utskr.c=[(r.ram[0]+r.ram[2])/2,(r.ram[1]+r.ram[3])/2]; K.ramPa=true;
  K.karta.fitBounds(L.latLngBounds(tillLL([r.ram[0],r.ram[1]]),tillLL([r.ram[2],r.ram[3]])),{padding:[30,30], animate:false});
  K.karta.panTo(tillLL(K.utskr.c),{animate:false}); ritaRam();
}
async function kartPdf(){
  lasUtskr();
  ktoast('Skapar PDF…'); await new Promise(r=>setTimeout(r,30));
  try { if(!K.ytor) aterskapaYtor(); const bytes=await ritaUtskrift(K.utskr); await sparaFil(filnamn('karta','pdf'), [bytes], 'application/pdf'); }
  catch(e){ ktoast('PDF:en kunde inte skapas: '+(e.message||e)); }
}
async function ritaUtskrift(o){
  const {PW,PH,mm,W,H,M,HUV,SID,mx,my,mw,mh,skala,mpp,E0,N1}=utskriftRam(o), X=e=>mx+(e-E0)/mpp, Y=n=>my+(N1-n)/mpp;
  const c=document.createElement('canvas'); c.width=W; c.height=H; const g=c.getContext('2d');
  g.fillStyle='#fff'; g.fillRect(0,0,W,H);
  g.save(); g.beginPath(); g.rect(mx,my,mw,mh); g.clip();
  g.fillStyle='#eef0ea'; g.fillRect(mx,my,mw,mh);
  // Bakgrund
  const p=K.paket.find(x=>x.id===o.bg && x.rutor);
  if (p){ let z=Math.ceil(Math.log2(KART.RES0/mpp)); z=Math.max(p.minZ, Math.min(p.maxZ, z)); const span=rutStorlek(z);
    const x0=Math.floor((E0-KART.OX)/span), x1=Math.floor((E0+mw*mpp-KART.OX)/span), y0=Math.floor((KART.OY-N1)/span), y1=Math.floor((KART.OY-(N1-mh*mpp))/span);
    for (let ty=y0; ty<=y1; ty++) for (let tx=x0; tx<=x1; tx++){ const b=await rutaHamta(p.id+'/'+z+'/'+tx+'/'+ty); if(!b) continue;
      const bm=await createImageBitmap(b), e=KART.OX+tx*span, n=KART.OY-ty*span; g.drawImage(bm, X(e), Y(n), span/mpp+0.6, span/mpp+0.6); bm.close&&bm.close(); } }
  const lw=mm*0.25; // 0,25 mm per skärmpixel ungefär
  const vag=(c)=>{ g.beginPath(); c.forEach((q,i)=>i?g.lineTo(X(q[0]),Y(q[1])):g.moveTo(X(q[0]),Y(q[1]))); };
  // Ytor
  const alfa=p?0.45:0.85;
  (K.ytor||[]).forEach(y=>{ if(!y.avd) return; g.beginPath(); const ringar=y.g.type==='Polygon'?y.g.coordinates:y.g.coordinates.flat();
    ringar.forEach(r=>{ r.forEach((q,i)=>i?g.lineTo(X(q[0]),Y(q[1])):g.moveTo(X(q[0]),Y(q[1]))); g.closePath(); });
    g.globalAlpha=alfa; g.fillStyle=avdFarg(y.avd); g.fill('evenodd'); g.globalAlpha=1; });
  // Kartpaketens gränser som inte lagts in i objektet
  K.paket.forEach(pk=>{ if(pk.dold) return; (pk.lager||[]).forEach(l=>{ if(l.iObjekt||l.dold) return; if(l.roll==='tema'){ g.globalAlpha=0.3; g.fillStyle=l.farg; l.obj.forEach(ob=>{ if(!ob.g.type.includes('Polygon')) return; const ps=ob.g.type==='Polygon'?[ob.g.coordinates]:ob.g.coordinates; g.beginPath(); ps.forEach(pp=>pp.forEach(r=>{ r.forEach((q,i)=>i?g.lineTo(X(q[0]),Y(q[1])):g.moveTo(X(q[0]),Y(q[1]))); g.closePath(); })); g.fill('evenodd'); }); g.globalAlpha=1; } g.strokeStyle=l.farg; g.lineWidth=2*lw; g.setLineDash(l.roll==='avd'?[6*lw,4*lw]:[]);
    l.obj.forEach(ob=>{ const gg=ob.g, ls=gg.type==='Polygon'?gg.coordinates:gg.type==='MultiPolygon'?gg.coordinates.flat():gg.type==='LineString'?[gg.coordinates]:gg.type==='MultiLineString'?gg.coordinates:[]; ls.forEach(c=>{ vag(c); g.stroke(); }); }); }); });
  // Linjer med pcSKOG-stil
  S.linjer.forEach(l=>{ const [,,farg,w,streck,kant,kw]=ltyp(l.kod), d=streck?streck.split(' ').map(x=>x*lw*1.3):[];
    if (kant){ g.setLineDash([]); g.strokeStyle=kant; g.lineWidth=(w+(kw||3))*lw; vag(l.c); g.stroke(); }
    g.setLineDash(d); g.lineCap=streck==='2 5'?'round':'butt'; g.strokeStyle=farg; g.lineWidth=w*lw; vag(l.c); g.stroke(); });
  g.setLineDash([]); g.lineCap='butt';
  // Provytor
  if (o.ytor) S.avd.forEach(a=>(a.ytor||[]).forEach((y,i)=>{ if(!y.pos) return; const x=X(y.pos.e), yy=Y(y.pos.n), r=2.2*mm;
    g.beginPath(); g.arc(x,yy,r,0,7); g.fillStyle='#fff'; g.fill(); g.lineWidth=0.4*mm; g.strokeStyle='#1f4d2b'; g.stroke();
    g.fillStyle='#1f4d2b'; g.font=`bold ${2.6*mm}px system-ui,sans-serif`; g.textAlign='center'; g.textBaseline='middle'; g.fillText(String(i+1), x, yy+0.1*mm); }));
  // Etiketter: avd-ID och huggningsklass (skog) eller ägoslag (övrig mark)
  const text=(t,x,y,sz)=>{ g.font=`800 ${sz}px system-ui,sans-serif`; g.textAlign='center'; g.textBaseline='middle'; g.lineJoin='round'; g.lineWidth=sz*0.22; g.strokeStyle='#000'; g.strokeText(t,x,y); g.fillStyle='#ffe600'; g.fillText(t,x,y); };
  // Kartetiketter i skala (storlek i meter), svart med vit kant som i kartan.
  (S.texter||[]).forEach(t=>{ if(!String(t.t||'').trim()) return; const sz=textM(t.size)/mpp; if(sz<1.5*mm) return; g.save(); g.translate(X(t.e),Y(t.n)); g.rotate(-(t.rot||0)); g.font=`600 ${sz}px system-ui,sans-serif`; g.textAlign='left'; g.textBaseline='middle'; g.lineJoin='round'; g.lineWidth=sz*0.18; g.strokeStyle='#fff'; g.strokeText(' '+t.t,0,0); g.fillStyle='#000'; g.fillText(' '+t.t,0,0); g.restore(); });
  K.paket.forEach(pk=>{ if(pk.dold) return; (pk.lager||[]).forEach(l=>{ if(l.iObjekt||l.dold||l.roll!=='text'||!l.textF) return; const f=l.textF; l.obj.forEach(o=>{ const q=o.g.type==='Point'?o.g.coordinates:null, tt=q&&o.p[f.t]; if(!tt) return; const sz=textM(f.s?o.p[f.s]:null)/mpp; if(sz<1.5*mm) return; g.save(); g.translate(X(q[0]),Y(q[1])); g.rotate(-(+(f.r?o.p[f.r]:0)||0)); g.font=`600 ${sz}px system-ui,sans-serif`; g.textAlign='left'; g.textBaseline='middle'; g.lineJoin='round'; g.lineWidth=sz*0.18; g.strokeStyle='#fff'; g.strokeText(' '+tt,0,0); g.fillStyle='#000'; g.fillText(' '+tt,0,0); g.restore(); }); }); });
  S.avd.forEach(a=>{ if(!a.geom) return; const q=a.idPos||etikettPunkt(a.geom), x=X(q[0]), y=Y(q[1]); const sz=4.8*mm;
    const hk=K.etikAg!==false?avdUnder(a):''; text(String(a.nr||'?'), x, hk?y-sz*0.48:y, sz); if(hk) text(hk, x, y+sz*0.62, sz*0.82); });
  g.restore();
  g.strokeStyle='#222'; g.lineWidth=0.3*mm; g.strokeRect(mx,my,mw,mh);
  // Sidhuvud
  const o2=S.objekt||{};
  g.fillStyle='#002D70'; g.fillRect(M, M, W-2*M, HUV-3*mm);
  const logo=document.querySelector('header img.logga'); let lx=M+3*mm;
  if (logo && logo.complete && logo.naturalWidth){ const lh=HUV-6*mm, lwid=lh*logo.naturalWidth/logo.naturalHeight; g.drawImage(logo, lx, M+1.5*mm, lwid, lh); lx+=lwid+4*mm; }
  g.fillStyle='#fff'; g.textAlign='left'; g.textBaseline='middle'; g.font=`700 ${5*mm}px system-ui,sans-serif`;
  g.fillText('Skogskarta – '+(o2.fastighet||'Objekt'), lx, M+(HUV-3*mm)/2);
  g.textAlign='right'; g.font=`${3*mm}px system-ui,sans-serif`; g.fillText([o2.kommun,o2.lan].filter(Boolean).join(', '), W-M-3*mm, M+(HUV-3*mm)/2);
  // Teckenförklaring
  let sx=W-M-SID, sy=my; g.textAlign='left'; g.textBaseline='middle'; g.fillStyle='#111';
  const rub=t=>{ g.font=`700 ${3.4*mm}px system-ui,sans-serif`; g.fillStyle='#111'; g.fillText(t, sx, sy+2*mm); sy+=6*mm; };
  const rad=(fn,t)=>{ fn(sx, sy); g.font=`${2.9*mm}px system-ui,sans-serif`; g.fillStyle='#111'; g.fillText(t, sx+10*mm, sy+2*mm); sy+=5*mm; };
  const ruta=f=>(x,y)=>{ g.globalAlpha=Math.max(alfa,0.7); g.fillStyle=f; g.fillRect(x,y,8*mm,4*mm); g.globalAlpha=1; g.strokeStyle='#555'; g.lineWidth=0.15*mm; g.strokeRect(x,y,8*mm,4*mm); };
  const hk=new Set(), ag=new Set(); let utan=false;
  S.avd.forEach(a=>{ if(!a.geom) return; const f=AG_FARG.find(x=>x[0].includes(String(a.agoslag||'1'))); if(f) ag.add(f); else if(a.hkl){ const m=HKL_FARG.find(x=>x[0]===String(a.hkl).slice(0,2))||HKL_FARG.find(x=>x[0]===String(a.hkl)[0]); if(m) hk.add(m); else utan=true; } else utan=true; });
  if (hk.size||ag.size||utan){ rub('Avdelningar');
    HKL_FARG.filter(x=>hk.has(x)).forEach(x=>rad(ruta(x[2]),x[1])); AG_FARG.filter(x=>ag.has(x)).forEach(x=>rad(ruta(x[2]),x[1])); if(utan) rad(ruta(AVD_FARG_TOM),'Skog utan huggningsklass'); sy+=2*mm; }
  const koder=[...new Set(S.linjer.map(l=>+l.kod))];
  if (koder.length){ rub('Linjer');
    LTYP.filter(x=>koder.includes(x[0])).forEach(([,namn,farg,w,streck,kant,kw])=>rad((x,y)=>{ const yy=y+2*mm; if(kant){ g.setLineDash([]); g.strokeStyle=kant; g.lineWidth=(w+(kw||3))*lw; g.beginPath(); g.moveTo(x,yy); g.lineTo(x+8*mm,yy); g.stroke(); }
      g.setLineDash(streck?streck.split(' ').map(v=>v*lw*1.3):[]); g.lineCap=streck==='2 5'?'round':'butt'; g.strokeStyle=farg; g.lineWidth=w*lw; g.beginPath(); g.moveTo(x,yy); g.lineTo(x+8*mm,yy); g.stroke(); g.setLineDash([]); g.lineCap='butt'; }, namn)); sy+=2*mm; }
  const teman=[]; K.paket.forEach(pk=>{ if(!pk.dold) (pk.lager||[]).forEach(l=>{ if(!l.iObjekt && !l.dold && l.roll==='tema') teman.push(l); }); });
  if (teman.length){ rub('Teman'); teman.forEach(l=>rad((x,y)=>{ if(l.typ==='linje'){ g.strokeStyle=l.farg; g.lineWidth=2.5*lw; g.beginPath(); g.moveTo(x,y+2*mm); g.lineTo(x+8*mm,y+2*mm); g.stroke(); return; } g.globalAlpha=0.35; g.fillStyle=l.farg; g.fillRect(x,y,8*mm,4*mm); g.globalAlpha=1; g.strokeStyle=l.farg; g.lineWidth=2*lw; g.strokeRect(x,y,8*mm,4*mm); }, l.namn.replace(/^.*\(KML\) – /,''))); sy+=2*mm; }
  if (o.ytor && S.avd.some(a=>(a.ytor||[]).some(y=>y.pos))){ rad((x,y)=>{ g.beginPath(); g.arc(x+4*mm,y+2*mm,1.8*mm,0,7); g.fillStyle='#fff'; g.fill(); g.strokeStyle='#1f4d2b'; g.lineWidth=0.4*mm; g.stroke(); }, 'Provyta'); sy+=2*mm; }
  // Skala, skalstock och norrpil längst ner i spalten
  let by=my+mh-30*mm; g.fillStyle='#111'; g.font=`700 ${3.4*mm}px system-ui,sans-serif`; g.fillText('Skala 1:'+fmt(skala,0)+' ('+PAPPER[o.papper||'a4l'][2].split(' ')[0]+')', sx, by); by+=5*mm;
  const stegM=[5000,2000,1000,500,250,200,100,50,25,20,10,5].find(s=>4*s/mpp<=SID-8*mm) || 5, stegPx=stegM/mpp;
  for (let i=0;i<4;i++){ g.fillStyle=i%2?'#fff':'#111'; g.fillRect(sx+i*stegPx, by, stegPx, 2*mm); } g.strokeStyle='#111'; g.lineWidth=0.2*mm; g.strokeRect(sx, by, 4*stegPx, 2*mm);
  g.font=`${2.6*mm}px system-ui,sans-serif`; g.fillStyle='#111'; g.textAlign='center'; [0,2,4].forEach(i=>g.fillText(String(i*stegM)+(i===4?' m':''), sx+i*stegPx, by+4.5*mm));
  const nx=W-M-8*mm, ny=my+mh-44*mm; g.beginPath(); g.moveTo(nx,ny-6*mm); g.lineTo(nx+3*mm,ny+3*mm); g.lineTo(nx,ny+1*mm); g.lineTo(nx-3*mm,ny+3*mm); g.closePath(); g.fillStyle='#111'; g.fill();
  g.font=`700 ${3.4*mm}px system-ui,sans-serif`; g.fillText('N', nx, ny-9*mm);
  g.textAlign='left'; g.font=`${2.4*mm}px system-ui,sans-serif`; g.fillStyle='#555';
  g.fillText('SWEREF 99 TM · '+new Date().toLocaleDateString('sv-SE')+' · Fältstöd', sx, my+mh-2*mm);
  // PDF med en sida och en JPEG-bild
  const jpg=new Uint8Array(await (await new Promise(r=>c.toBlob(r,'image/jpeg',0.9))).arrayBuffer());
  const sidor=[{jpg, iw:W, ih:H, pw:PW/25.4*72, ph:PH/25.4*72}];
  if (o.foton) for (const sd of await fotoSidor(PW, PH)) sidor.push(sd);
  return pdfSidor(sidor);
}
// PDF med en JPEG-bild per sida.
function pdfSidor(sidor){
  const enc=new TextEncoder(), delar=[], ofs=[]; let len=0; const n=sidor.length;
  const lagg=x=>{ const b=typeof x==='string'?enc.encode(x):x; delar.push(b); len+=b.length; };
  const obj=(k,s)=>{ ofs[k]=len; lagg(k+' 0 obj\n'); if(Array.isArray(s)) s.forEach(lagg); else lagg(s); lagg('\nendobj\n'); };
  lagg('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
  obj(2,`<< /Type /Pages /Kids [${sidor.map((_,i)=>(3+i*3)+' 0 R').join(' ')}] /Count ${n} >>`);
  sidor.forEach((sd,i)=>{ const b=3+i*3, inn=`q ${sd.pw.toFixed(2)} 0 0 ${sd.ph.toFixed(2)} 0 0 cm /Im0 Do Q`;
    obj(b,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${sd.pw.toFixed(2)} ${sd.ph.toFixed(2)}] /Resources << /XObject << /Im0 ${b+1} 0 R >> >> /Contents ${b+2} 0 R >>`);
    obj(b+1,[`<< /Type /XObject /Subtype /Image /Width ${sd.iw} /Height ${sd.ih} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${sd.jpg.length} >>\nstream\n`, sd.jpg, '\nendstream']);
    obj(b+2,`<< /Length ${inn.length} >>\nstream\n${inn}\nendstream`); });
  const tot=3+n*3, xref=len; let x='xref\n0 '+tot+'\n0000000000 65535 f \n'; for(let i=1;i<tot;i++) x+=String(ofs[i]).padStart(10,'0')+' 00000 n \n';
  lagg(x+`trailer\n<< /Size ${tot} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const ut=new Uint8Array(len); let o=0; delar.forEach(b=>{ ut.set(b,o); o+=b.length; }); return ut;
}
function pdfMedBild(jpg, iw, ih, pw, ph){
  const enc=new TextEncoder(), delar=[], ofs=[]; let len=0;
  const lagg=x=>{ const b=typeof x==='string'?enc.encode(x):x; delar.push(b); len+=b.length; };
  const obj=(n,s)=>{ ofs[n]=len; lagg(n+' 0 obj\n'); if(Array.isArray(s)) s.forEach(lagg); else lagg(s); lagg('\nendobj\n'); };
  const inn=`q ${pw.toFixed(2)} 0 0 ${ph.toFixed(2)} 0 0 cm /Im0 Do Q`;
  lagg('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
  obj(2,'<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw.toFixed(2)} ${ph.toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  obj(4,[`<< /Type /XObject /Subtype /Image /Width ${iw} /Height ${ih} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, jpg, '\nendstream']);
  obj(5,`<< /Length ${inn.length} >>\nstream\n${inn}\nendstream`);
  const xref=len; let x='xref\n0 6\n0000000000 65535 f \n'; for(let i=1;i<=5;i++) x+=String(ofs[i]).padStart(10,'0')+' 00000 n \n';
  lagg(x+`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const ut=new Uint8Array(len); let o=0; delar.forEach(b=>{ ut.set(b,o); o+=b.length; }); return ut;
}

// Kartexporten visas under Resultat, så att all export finns på ett ställe.
function kartaResKort(){
  setTimeout(fotoStatusUppd,0);
  const avdMed=S.avd.filter(a=>a.geom).length, ytMed=S.avd.reduce((s,a)=>s+(a.ytor||[]).filter(y=>y.pos).length,0), nLin=(S.linjer||[]).length;
  return `<section class="card noprint"><h2>Till pcSKOG (karta)</h2><p class="mut" style="margin-top:-4px">${nLin} linjer, ${avdMed} avdelningar med yta, ${ytMed} provytor med position. SWEREF 99 TM.</p>
   <div class="row"><button class="pri" data-kx="forestand" ${avdMed+nLin?'':'disabled'}>pcSKOG-plan (Forestand)</button><button data-kx="shape" ${avdMed+ytMed+nLin?'':'disabled'}>Shapefil (zip)</button><button data-kx="kml" ${avdMed+ytMed?'':'disabled'}>KML (pcSKOG, Google Earth)</button><button data-kx="geojson" ${avdMed+ytMed?'':'disabled'}>GeoJSON</button></div>
   <p class="mut"><b>pcSKOG-plan (Forestand)</b> innehåller avdelningarna med avd-ID, areal, ägoslag, huggningsklass, SI, ålder, volym och trädslag, ytorna och alla linjer. Öppna den i pcSKOG med Arkiv → Öppna pcSKOG arkiv.</p>
   <div class="row" style="margin-top:6px"><button data-kx="foton">Foton (zip)</button><span class="mut kfotostatus"></span></div>
   <p class="mut"><b>Shapefil</b> innehåller <b>pcskog_linjer</b> med kolumnen LINJEKOD (pcSKOG: Importera linjer → Tilldela efter kolumn), avdelningsytor med avd-ID och areal, och provytor.</p></section>`;
}
document.addEventListener('click', e=>{
  const b=e.target.closest('button[data-kx]'); if(!b) return;
  ({forestand:exporteraForestand, shape:exporteraShape, kml:exporteraKml, geojson:exporteraGeojson, foton:exporteraFoton})[b.dataset.kx]();
});
document.addEventListener('click', e=>{
  const b=e.target.closest('button[data-kk]'); if(!b) return; const a=getAvd(); if(!a) return;
  const k=b.dataset.kk;
  if (k==='anvandAreal'){ a.areal=Number(a.arealKarta).toFixed(2).replace('.',','); spara(); rita(); ktoast('Arealen är satt till '+fmt(a.arealKarta,2)+' ha.'); }
  else if (k==='visaAvd' || k==='ritaAvd'){ vy.sida='karta'; rita(); K.valdAvd=a.id;
    if (k==='ritaAvd'){ borjaRedigera(); ktoast('Rita linjerna runt avdelningen med Ny linje. Tryck sedan Klar, tryck på den röda ytan och välj Koppla till befintlig.'); }
    else { const x=geomBox(a.geom); K.karta.fitBounds(L.latLngBounds(tillLL([x[0],x[1]]),tillLL([x[2],x[3]])),{padding:[30,30]}); }
    ritaAvdLager(); ritaVerktyg(); }
  else if (k==='visaYta'){ const y=a.ytor[vy.yta]; if(!y||!y.pos) return; vy.sida='karta'; rita(); K.valdAvd=a.id; ritaAvdLager(); ritaVerktyg(); K.karta.setView(tillLL([y.pos.e,y.pos.n]), Math.max(K.karta.getZoom(),14)); }
  else if (k==='foto'){ fotoTa(a, vy.yta); }
  else if (k==='ytaGps'){ const y=a.ytor[vy.yta]; if(!y) return; b.disabled=true; b.textContent='Hämtar position…';
    enGpsPosition().then(p=>{ y.pos={e:rund(p.e),n:rund(p.n),acc:p.acc,t:p.t,kalla:'GPS'}; spara(); rita(); ktoast('Position sparad (±'+p.acc+' m).'); })
      .catch(err=>{ ktoast(err&&err.code===1?'Appen får inte använda platsen. Tillåt plats i enhetens inställningar.':'Ingen GPS-position. Försök igen.'); rita(); }); }
});

// Instruktionsavsnitt för kartan (visas i ?-sidan).
function kartaHjalp(st){ return st('8. Karta: ortofoto, linjer, avdelningar och provytor',`
   <p>Kartan fungerar som i pcSKOG: man ritar <b>linjer</b> med linjetyp (Avdelning, Ägoslag, Fastighet, Riket, Bäck/dike, Traktorväg), och <b>ytorna byggs automatiskt av linjerna</b>. Varje yta får ett <b>avd-ID</b>. Arealen räknas fram ur ytan.</p>
   <p><b>Förbered på datorn (en gång per objekt).</b> Exportera planen eller förtolkningen från pcSKOG med <b>Arkiv → Exportera plan → Export Forestand</b> (.xml). Då följer avdelningarna med sina nummer, ägoslag och ytor med. En Google Earth-fil (.kml) går också, men den innehåller bara linjer. Öppna Fältstöd med karta i Chrome eller Edge på datorn, gå till <b>Karta</b> → <b>☰</b> → <b>Välj filer</b> och välj ortofotot (<b>.tif</b>, gärna med <b>.tfw</b>). Ligger gränserna i en annan mapp trycker du <b>+ Lägg till fler filer</b> och väljer xml- eller KML-filen, eller fastighetsgränser som shapefil (<b>.shp, .shx, .dbf, .prj</b>) eller <b>.gpkg</b>. Det du redan valt finns kvar. Tryck <b>Läs in avdelningar och linjer i objektet</b> (xml) eller <b>Skapa kartpaket</b> och sedan <b>Lägg in linjerna i objektet</b> (KML).</p>
   <ul><li>pcSKOG:s KML innehåller bara linjer och inga avdelningsnummer. Linjerna delas upp per linjetyp med pcSKOG:s linjekoder (16 Fastighet, 51 Ägoslag, 53 Avdelning, 29 Riket, 41 Bäck/dike, 23 Traktorväg). Bäck/dike och traktorväg följer med men bildar inga ytor.</li>
   <li>En avdelning kan bestå av flera ytor: tryck på ytan och <b>Koppla till befintlig avdelning</b>. Ytor utan avd-ID visas <b>röda med ?</b>. Avd-ID kan sättas på datorn eller i fält.</li>
   <li>Ortofotot måste vara i SWEREF 99 TM. Gränser får också vara i RT 90 2,5 gon V eller SWEREF 99 lokal zon; de räknas om. 0,5 m upplösning räcker oftast.</li></ul>
   <p><b>Flytta till iPad/iPhone.</b> Fyll i fastighet, län och kommun under <b>Avdelningar</b>. Tryck <b>Skicka objekt + karta</b> och skicka zip-filen till enheten (OneDrive, e-post eller AirDrop). På enheten: Karta → ☰ → Välj filer → välj zip-filen. Alla ikryssade kartpaket kommer med, även om ortofoto och gränser lästes in vid olika tillfällen. Objektet, linjerna, gränserna och ortofotot läses in på en gång och fungerar sedan utan nät.</p>
   <p><b>Avd-ID.</b> Tryck på en röd yta. Appen föreslår nästa lediga nummer; ändra med <b>−/+</b> eller skriv in det och tryck <b>Skapa avd</b>. Finns avdelningen redan i listan men utan yta, tryck <b>Koppla till befintlig</b>. Tryck på en avdelning för att byta nummer, öppna den, lägga en provyta, <b>Flytta avd-ID till siktet</b> (om ytan delats) eller <b>Ta bort avd-ID</b>.</p>
   <p><b>Linjetyper.</b> Linjetyperna och deras utseende kommer från pcSKOG:s stilfil, med samma koder. De vanligaste ligger först i listan när du ritar (avdelning, ägoslag, fastighet, bäck/dike, traktorväg, normalväg, allmän väg och stig) och resten under Fler linjetyper. Koden följer med i KML och shape tillbaka till pcSKOG. Forestand-filen tar bara avdelning, ägoslag, fastighet, bäck/dike, traktorväg och normalväg, samt typer som redan fanns i en inläst Forestand-fil.</p>
   <p><b>Jordbruksblock med ägoslag som fil.</b> Jordbruksverkets server tillåter inte att appen läser ägoslagen direkt. Gör så här i QGIS: lägg till Jordbruksverkets WFS (https://epub.sjv.se/inspire/inspire/ows, lagret senaste_arslager_block), välj blocken runt objektet och spara dem som gpkg eller shape. Läs in filen i Förbered tillsammans med ortofotot. Har filen ett fält som heter ägoslag (agoslag) blir det etikett automatiskt, och texten visas på blocken även utan nät.</p>
   <p><b>Uppgifter i Skogsstyrelsens lager.</b> När till exempel Avverkningsanmälningar är tänt och du har nät kan du trycka i kartan för att se uppgifterna om anmälan, med datumet då den skickades in överst.</p>
   <p><b>Utgå från fastighetsgränsen.</b> Har objektet ingen förtolkning: tryck <b>Redigera linjer</b> och sedan på fastigheten i bakgrunden (t.ex. Lantmäteriets fastighetsindelning). Tryck <b>Kopiera gränsen till objektet</b>. Gränsen blir fastighetslinjer i objektet, och ytan kan få avd-ID. Rita sedan avdelningslinjer tvärs över ytan. Linjerna fäster mot gränsen, och ytan delas i bestånd.</p>
   <p><b>Texter och egna kartetiketter.</b> Texter från pcSKOG (ett punktlager med fälten Label, Size och Rotation, som shapefil eller gpkg) visas med samma storlek i meter och samma vridning som i pcSKOG, med texten till höger om punkten. Med <b>Lägg in linjerna i objektet</b> följer texterna med in i objektet och kan ändras. Egna etiketter sätter du under <b>Redigera linjer → + Text</b>: texten hamnar vid siktet, och du väljer storlek (6–30 m), vrider 15° åt gången eller flyttar den. Tryck på en text i redigeringsläget för att ändra den. Texterna följer med i kartutskriften och i exporten som shapefilen pcskog_texter med fälten Label, Size och Rotation, så att de går att läsa in i pcSKOG igen.</p>
   <p><b>Täta punkter och rundningar.</b> När du ritar en ny linje kan du trycka <b>Löpande</b>. Då läggs punkter automatiskt efter siktet medan du drar i kartan, ungefär var 10:e skärmpixel. Zoomar du in blir punkterna tätare och rundningarna mjukare. <b>GPS-spår</b> lägger punkter automatiskt när du går längs gränsen. Det fungerar bara när GPS-noggrannheten är bättre än 20 m. Tryck på knappen igen för att stänga av. Vidhäftningen drar inte längre nya punkter tillbaka mot de närmast föregående, så du kan sätta punkterna så tätt du vill även för hand.</p>
   <p><b>Redigera linjer.</b> Tryck <b>Redigera linjer</b> och sedan <b>Ny linje</b>, välj linjetyp i listan. Flytta kartan så att siktet <b>+</b> ligger rätt och tryck <b>+ Punkt</b> för varje brytpunkt; fingret skymmer då aldrig det du pekar på. Du kan också gå längs gränsen och trycka <b>+ GPS-punkt</b>. <b>Vidhäftning:</b> ringen runt siktet visar sökavståndet; när en befintlig linje eller brytpunkt är inom ringen visas en grön ring och punkten hamnar exakt på den. <b>Börja och sluta på en befintlig linje</b>, så delas ytan. Som i pcSKOG klipps avdelnings-, ägoslags- och fastighetslinjer av där de korsar andra gränslinjer, så att inga ändar sticker in i grannbeståndet; korsningen blir en gemensam brytpunkt. Väg och vattendrag klipps inte. Under ritningen finns <b>Radera sista</b>, <b>Kasta om</b> (fortsätt från början av linjen), <b>Rensa skiss</b> och <b>Linje klar</b>.</p>
   <p><b>Ändra en linje.</b> I redigeringen trycker du på linjen. Byt linjetyp i listan, <b>Dela linje vid siktet</b>, <b>Ta bort linje</b> eller <b>Ändra brytpunkter</b>. Där trycker du på en brytpunkt (blir röd), flyttar kartan och trycker <b>Flytta hit</b>, eller puttar den med pilarna. Anslutande linjer följer med när en gemensam brytpunkt flyttas. Ytor och arealer räknas om direkt. <b>Ångra</b> finns i redigeringen, och appen sparar en version före varje redigering (Inställningar → Återställ tidigare version). Sökavståndet ställer du in under ☰ → Ritverktyg.</p>
   <p><b>Provytor.</b> Tryck ◎ för att visa din position. Stå på provytan och tryck <b>+ Provyta här</b>; en ny yta skapas i den avdelning du står i, med GPS-positionen. I ytformuläret kan du också trycka <b>Spara ytans GPS-position</b>.</p>
   <p><b>Flera bakgrundskartor.</b> Ortofoto och topografisk karta (GeoTIFF) läses in som var sitt kartpaket. Ge dem tydliga namn, till exempel Orto och Topo. När båda är ikryssade visas en i taget, och knappen <b>▦</b> på kartan växlar mellan dem. Gränser och linjer syns hela tiden. Båda följer med när du trycker Skicka objekt + karta.</p>
   <p><b>Skogsstyrelsens lager.</b> Under ☰ → Skogsstyrelsens lager kan du tända avverkningsanmälningar, utförda avverkningar, nyckelbiotoper, objekt med naturvärden, sumpskogar, biotopskydd och naturvårdsavtal, samt medelhöjd, medeldiameter, grundyta och volym från skogliga grunddata. De fyra sista är färgskalor som ger en bild av skogen men inte ersätter mätningar. Dessa fyra kräver ett konto hos Skogsstyrelsen. Användarnamn och lösenord fyller du i under ☰ → Inloggning Skogsstyrelsen. De sparas bara på enheten och kan tas bort med Glöm inloggning. Lagren hämtas direkt från Skogsstyrelsen och kräver nät. Alla är släckta från början, och ett släckt lager hämtar ingenting. Lagren följer inte med när du är utan nät och kommer inte med i PDF-utskriften. Vissa lager, till exempel nyckelbiotoper, ritas bara när du har zoomat in. Om ett lager inte syns kan du trycka på <b>Testa lagren</b>, så prövar appen alla sätt att hämta lagren där kartan står och visar resultatet. Klicka i Skogens karta på Skogsstyrelsens webbplats om du behöver detaljer om ett objekt.</p>
   <p><b>Jordbruksblock.</b> Under ☰ → Jordbruksverkets lager finns jordbruksblocken från senaste året. När lagret är tänt skrivs ägoslaget (t.ex. åker eller bete) ut på varje block när du har zoomat in till ungefär 1:8 000. Det kan stängas av med kryssrutan under lagret. Tryck på ett block för att se blocknummer och areal. Avdelningar som inte är skog visar ägoslaget under avd-nr i stället för huggningsklass.</p>
   <p><b>Foton.</b> Under en provyta finns knappen <b>📷 Foto</b>. Den öppnar kameran, och fotot märks automatiskt med avdelning, yta, datum och position. Fotot förminskas direkt (ca 200–300 kB) och sparas i en egen del av appen, så att inmatningen förblir snabb. Tryck på en miniatyr för att se fotot i full storlek eller ta bort det. Fotona följer med i <b>Skicka objekt + karta</b> och kan exporteras för sig under Resultat → <b>Foton (zip)</b>. Där ser du också hur många foton som inte har skickats ännu. De följer inte med i de automatiska ögonblicksbilderna. Byter du objekt finns fotona kvar och kommer tillbaka när du öppnar objektet igen. I PDF-utskriften kan du kryssa i <b>Ta med foton</b> för att få en bilaga med fyra foton per sida. Under ☰ → Provytor kan du visa fotona som 📷 i kartan.</p>
   <p><b>Provytor i kartan.</b> När du sparar en provytas GPS-position blir den en numrerad punkt i kartan. Under ☰ → Provytor tänder och släcker du punkterna, så att kartan inte blir plottrig. Positionerna finns kvar och följer med i exporten. I PDF-utskriften är provytorna normalt avstängda, så att avdelningsnummer och huggningsklass syns tydligt. Kryssa i ”Ta med provytor” om du vill ha dem med.</p>
   <p><b>Kompass.</b> När kartan följer dig visar pilen vid GPS-punkten åt vilket håll telefonen pekar, även när du står still. Riktningen är rättad för missvisning och kartans rutnät (SWEREF 99 TM), så pilen stämmer mot kartan. iPhone/iPad frågar en gång om appen får använda rörelse och orientering: svara Tillåt. Kompassen störs av metall och magneter (till exempel ett fodral med magnetlås) och behöver ibland kalibreras genom att telefonen vrids i en åtta.</p>
   <p><b>Google flygbild.</b> Under ☰ → Bakgrundskarta på nätet kan du välja Google flygbild i stället för OpenStreetMap. Det kräver en egen API-nyckel från Google Maps Platform (Map Tiles API). Nyckeln kan vara gemensam för Forum eller personlig. Den fylls i i den inramade rutan och sparas bara på enheten. Glöm nyckel tar bort den. Flygbilden visas bara med nät och sparas inte för användning utan nät, eftersom Googles villkor inte tillåter det. Google tar betalt per hämtad ruta över en gratisnivå, och rutan visar hur många rutor enheten hämtat denna månad. Sätt därför en budget i Google Cloud.</p>
   <p><b>Översiktskarta och ortofoto i rutor.</b> När det finns nät visas OpenStreetMap som översiktskarta under ortofotot (stängs av under ☰). Den hämtas bara medan du tittar och finns inte utan nät. Ortofoto från Lantmäteriets STAC kan läsas in som många rutor (GeoTIFF) på en gång, utan att slås ihop i QGIS först. Rutorna blir ett kartpaket, och i översikten syns ett rött rutnät som visar var det finns ortofoto.</p>
   <p><b>GPS i fält.</b> Tryck <b>◎</b> för att starta. Kartan följer då med när du går (knappen är helfylld), och en pil visar åt vilket håll du rör dig. Flyttar du kartan med fingret slutar den följa. Tryck ◎ igen för att följa igen, och en gång till för att stänga av. Rutan bredvid visar noggrannheten (grön under 5 m, gul upp till 15 m, röd sämre). Skärmen hålls vaken medan kartan följer dig. För att spara batteri pausas GPS:en när appen göms eller när du lämnar kartfliken, och den startar igen när du kommer tillbaka till kartan. Mobilens GPS ger oftast 3–10 m under trädkronor. För bättre noggrannhet går en extern GNSS-mottagare att para med telefonen.</p>
   <p><b>Teman, till exempel vid intrång.</b> KML-lager som vägrätt, tillfällig nyttjanderätt, mark som återgår och enskild väg blir egna lager. Det gäller både när de ligger i olika KML-filer och när de ligger i mappar i samma fil. Under ☰ tänder och släcker du varje lager med bocken, och färgen ändrar du med färgrutan. Färger från KML-filen används om de finns. Lagren följer med i Skicka objekt + karta och syns i PDF-utskriften med teckenförklaring (släckta lager kommer inte med).</p>
   <p><b>Mäta.</b> Tryck på <b>📏 Mät</b> under kartan. Välj Avstånd eller Area och lägg ut punkter genom att trycka i kartan, eller genom att flytta siktet och trycka + Punkt (eller + GPS-punkt). Siktet fäster mot linjer och hörn som när du ritar. Avstånd visas i meter, och över 1 000 m i km. Area visas i m², och över 10 000 m² i hektar med två decimaler. Omkretsen visas också. Mätningen sparas inte och påverkar inte avdelningarna.</p>
   <p><b>Skriv ut karta (PDF).</b> Under ☰ → Skriv ut karta väljer du utsnitt (hela objektet eller det som syns på skärmen), skala, papper (A4 eller A3) och bakgrund (ortofoto, topografisk karta eller ingen). PDF:en får avdelningar i pcSKOG-färger med avd-ID och huggningsklass, linjer, provytor, teckenförklaring, skala, skalstock och norrpil. Med <b>Visa utskriftsram i kartan</b> ritas en röd ram som visar exakt vad som kommer med på pappret. Ramen ligger mitt på skärmen, så du flyttar den genom att flytta kartan. Som vid zoom visar − ett större område och + ett mindre, med mer detaljer. Knapparna visar vilken skala du får, och knappen Stående/Liggande vrider pappret. Tryck Skapa PDF när ramen ligger rätt. Den skapas bara när du trycker Skapa PDF, så kartan går inte långsammare.</p>
   <p><b>Färger som i pcSKOG.</b> Skogsavdelningarna färgas efter huggningsklass (K röd/rosa, R blå, G grön, S grå) och övrig mark efter ägoslag med pcSKOG:s ytfärger (inägomark ljusgul, övrig landareal gul, myr brun, berg ljusgrå, vatten turkos, fjäll olivgrå). Skog utan huggningsklass blir ljusgrön som skogsmark i pcSKOG. I KML och GeoJSON får avdelningarna fältet TEMA med pcSKOG:s ytkod (101 skogsmark, 102 myr, 103 berg, 104 inägomark, 105 övrig landareal, 106 vatten). En inläst ytfil med fältet Tema ger avdelningarna rätt ägoslag. Etiketten visar avd-ID och huggningsklass. Linjerna ritas som i pcSKOG: avdelningsgräns svart prickad, ägoslagsgräns svart heldragen, traktorväg svart streckad, bäck/dike mörkblå, fastighetsgräns orangeröd streckad och allmän väg orange. Knappen <b>Färg</b> ändrar hur starka färgerna är, och teckenförklaringen finns under ☰.</p>
   <p><b>Tillbaka till pcSKOG.</b> Under <b>Resultat → Till pcSKOG (karta)</b> → <b>pcSKOG-plan (Forestand)</b> får du en xml-fil med avdelningarna (avd-ID, areal, ägoslag, huggningsklass, SI, ålder, volym, trädslag med dgv), ytorna och alla linjer. Öppna den i pcSKOG med <b>Arkiv → Öppna pcSKOG arkiv</b> och välj att lägga till den som ny plan. Bara kartans linjer: <b>Shapefil</b> får du en zip med <b>pcskog_linjer</b> (alla linjer med kolumnen <b>LINJEKOD</b>), avdelningsytor med avd-ID och areal, och provytor, i SWEREF 99 TM. I pcSKOG: lägg till filen som tema, <b>Importera linjer</b> → <b>Tilldela efter kolumn</b> → LINJEKOD. KML och GeoJSON finns också. BM-filerna påverkas inte.</p>
   <p class="mut">Linjer, avd-ID och provytepositioner följer med i säkerhetskopian. Själva ortofotot gör det inte; spara kartpaketet på datorn så att du kan läsa in det igen.</p>`); }
