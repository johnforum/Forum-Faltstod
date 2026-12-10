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
const RutLager = () => L.GridLayer.extend({ createTile(c, done){ const img=document.createElement('img'); img.alt='';
  rutaHamta(this.options.pid+'/'+c.z+'/'+c.x+'/'+c.y).then(b=>{ if(!b) return done(null,img); const u=URL.createObjectURL(b); img.onload=img.onerror=()=>{ URL.revokeObjectURL(u); done(null,img); }; img.src=u; }).catch(()=>done(null,img));
  return img; } });

function kartaVisa(m){
  m.innerHTML='';
  if (typeof L==='undefined'){ m.innerHTML='<section class="card"><p>Kartan kunde inte laddas. Öppna appen med nät en gång och försök igen.</p></section>'; return; }
  if (!K) kartaSkapa(m); else m.appendChild(K.el);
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
  el.innerHTML=`<div id="kartan"></div><div class="kknappar"><button data-k="gps" aria-label="Min position" title="Min position">◎</button><button data-k="lager" aria-label="Lager och import" title="Lager">☰</button></div><div class="kkors" hidden>+</div><div class="kinfo" hidden></div><div class="kverktyg"></div><div class="kpanel" hidden></div>`;
  const karta = L.map(el.querySelector('#kartan'), {crs:skapaCRS(), preferCanvas:true, attributionControl:false, minZoom:0, maxZoom:17, zoomControl:!('ontouchstart' in window), center:[62,16], zoom:2});
  el.querySelector('#kartan').style.position='absolute';
  K = {el, karta, paket:[], lagerPaket:{}, avdGrupp:L.layerGroup().addTo(karta), ytGrupp:L.layerGroup().addTo(karta), etiketter:L.layerGroup().addTo(karta), ritGrupp:L.layerGroup().addTo(karta), gpsGrupp:L.layerGroup().addTo(karta),
    lage:'normal', valdAvd:null, pts:[], ritaFor:null, gps:null, gpsWatch:null, folj:false, fast:true, bekr:null};
  try { const v=JSON.parse(localStorage.getItem('faltstod.kartvy')); if(v) karta.setView(v.c, v.z); } catch(e){}
  karta.on('moveend', ()=>{ localStorage.setItem('faltstod.kartvy', JSON.stringify({c:karta.getCenter(), z:karta.getZoom()})); ritaEtiketter(); });
  karta.on('click', e=>{ if(K.lage==='rita'){ ritaPunkt(fast(franLL(e.latlng))); } else if(K.lage==='normal' && K.valdAvd){ K.valdAvd=null; ritaAvdLager(); ritaVerktyg(); } });
  karta.on('dragstart', ()=>{ K.folj=false; });
  laddaPaket().then(()=>{ if(!localStorage.getItem('faltstod.kartvy')) zoomaAllt(); });
  el.addEventListener('click', kartKlick);
  el.addEventListener('change', kartAndring);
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
    if (p.rutor){ const RL=RutLager(); lager.push(new RL({pid:p.id, minNativeZoom:p.minZ, maxNativeZoom:p.maxZ, maxZoom:20, bounds:L.latLngBounds(tillLL([p.box[0],p.box[1]]), tillLL([p.box[2],p.box[3]])), zIndex:1+i})); }
    (p.lager||[]).forEach(l=>{ const g=L.featureGroup();
      l.obj.forEach(o=>{ const ll=geomLL(o.g); const st={color:l.farg, weight:l.roll==='avd'?2.5:2, fill:false, interactive:false, dashArray:l.roll==='avd'?'6 4':null};
        if (o.g.type.includes('Polygon')) L.polygon(ll, st).addTo(g); else if (o.g.type.includes('Line')) L.polyline(ll, st).addTo(g); else (o.g.type==='Point'?[ll]:ll).forEach(q=>L.circleMarker(q,{radius:4,color:l.farg,interactive:false}).addTo(g)); });
      g._etikett = l.etikett ? l.obj.filter(o=>o.p && o.p[l.etikett]!=null && o.p[l.etikett]!=='').map(o=>({ll:tillLL(etikettPunkt(o.g)), t:String(o.p[l.etikett])})) : [];
      lager.push(g); });
    K.lagerPaket[p.id]=lager;
  });
  K.paket.forEach(p=>K.lagerPaket[p.id].forEach(l=>{ if(p.dold) K.karta.removeLayer(l); else if(!K.karta.hasLayer(l)) l.addTo(K.karta); }));
  ritaEtiketter(); ritaVerktyg();
}
function ritaEtiketter(){
  if(!K) return; K.etiketter.clearLayers(); const z=K.karta.getZoom(), b=K.karta.getBounds(); let n=0;
  if (z>=10) for (const p of K.paket){ if(p.dold) continue; for (const l of K.lagerPaket[p.id]||[]) for (const e of l._etikett||[]){ if(n>300) break; if(b.contains(e.ll)){ n++; L.marker(e.ll,{interactive:false, icon:L.divIcon({className:'ketikett', html:'<span>'+esc(e.t)+'</span>', iconSize:[0,0]})}).addTo(K.etiketter); } } }
  S.avd.forEach(a=>{ if(!a.geom) return; L.marker(tillLL(etikettPunkt(a.geom)),{interactive:false, icon:L.divIcon({className:'kavdnr'+(K.valdAvd===a.id?' vald':''), html:'<span>'+esc(a.nr||'?')+'</span>', iconSize:[0,0]})}).addTo(K.etiketter); });
}

// ---- Avdelningar och provytor ----
function ritaAvdLager(){
  if(!K) return; K.avdGrupp.clearLayers(); K.ytGrupp.clearLayers();
  S.avd.forEach(a=>{
    if (a.geom && !(K.lage==='andra' && K.ritaFor===a.id)){ const vald=K.valdAvd===a.id;
      const pg=L.polygon(geomLL(a.geom), {color:vald?'#fff':'#f26b1d', weight:vald?4:3, fillColor:'#f26b1d', fillOpacity:vald?0.25:0.08});
      pg.on('click', e=>{ if(K.lage!=='normal') return; L.DomEvent.stopPropagation(e); K.valdAvd=a.id; K.bekr=null; ritaAvdLager(); ritaVerktyg(); });
      pg.addTo(K.avdGrupp); }
    (a.ytor||[]).forEach((y,i)=>{ if(!y.pos) return;
      const mk=L.marker(tillLL([y.pos.e,y.pos.n]), {icon:L.divIcon({className:'kyta'+(K.valdAvd===a.id?' vald':''), html:String(i+1), iconSize:[26,26]}), keyboard:false});
      mk.on('click', e=>{ L.DomEvent.stopPropagation(e); if(K.lage!=='normal') return; vy={sida:'avd',avd:a.id,yta:i,bekr:null}; rita(); setTimeout(()=>{ const s=document.getElementById('steg-ytor'); if(s) window.scrollTo(0,s.getBoundingClientRect().top+window.scrollY-60); },50); });
      mk.addTo(K.ytGrupp); });
  });
  ritaEtiketter();
}
function satGeom(a, g){
  const ha = Math.round(geomAreal(g)/100)/100, fore=a.arealKarta;
  a.geom = g; a.arealKarta = ha;
  // Arealfältet fylls i automatiskt om det är tomt eller fortfarande har förra kartarealen.
  const ang=tal(a.areal); if (ang==='' || (fore!=null && Math.abs(ang-fore)<0.005)) a.areal = ha.toFixed(2).replace('.',',');
  spara();
}

// ---- Verktygsrad ----
function ritaVerktyg(){
  if(!K) return; const v=K.el.querySelector('.kverktyg'), info=K.el.querySelector('.kinfo'), kors=K.el.querySelector('.kkors');
  kors.hidden = !(K.lage==='rita' || (K.lage==='normal' && !K.gps));
  K.el.querySelector('[data-k="gps"]').classList.toggle('on', !!K.gpsWatch);
  if (K.lage==='rita'){
    const ha = K.pts.length>=3 ? geomAreal({type:'Polygon',coordinates:[K.pts]})/1e4 : null, a=S.avd.find(x=>x.id===K.ritaFor);
    info.hidden=false; info.innerHTML = `<b>${a?'Gräns för avd '+esc(a.nr):'Ny gräns'}</b> · ${K.pts.length} punkter${ha!=null?' · '+fmt(ha,2)+' ha':''}<br><span class="mut">Tryck i kartan för varje hörn, eller gå längs gränsen och tryck GPS-punkt.</span>`;
    v.innerHTML = `<button data-k="gpsPunkt">+ GPS-punkt</button><button data-k="korsPunkt">+ Vid korset</button><button data-k="angra" ${K.pts.length?'':'disabled'}>Ångra</button><button data-k="avbryt">Avbryt</button><button class="pri" data-k="klar" ${K.pts.length>=3?'':'disabled'}>Klar</button>`;
    return;
  }
  if (K.lage==='andra'){
    info.hidden=false; info.innerHTML = `<b>Ändra gräns</b><br><span class="mut">Dra i hörnen. Dra i en liten punkt för att lägga till ett hörn. Tryck på ett hörn för att ta bort det.</span>`;
    v.innerHTML = `<button data-k="avbryt">Avbryt</button><button class="pri" data-k="sparaAndring">Spara gränsen</button>`; return;
  }
  const a = S.avd.find(x=>x.id===K.valdAvd);
  if (a){ const r=arSkog(a)?res(a):null;
    info.hidden=false; info.innerHTML = `<b>Avd ${esc(a.nr||'?')}</b> · ${fmt(a.arealKarta,2)} ha på kartan${tal(a.areal)!==''&&Math.abs(tal(a.areal)-a.arealKarta)>=0.005?` (angiven ${fmt(tal(a.areal),2)} ha)`:''}${a.hkl?' · '+esc(a.hkl):''}${r&&r.volym!=null?' · '+fmt(r.volym)+' m³sk/ha':''} · ${(a.ytor||[]).filter(y=>y.pos).length} ytor med position`;
    v.innerHTML = `<button class="pri" data-k="oppnaAvd">Öppna avdelningen</button><button data-k="nyYta">+ Provyta här</button><button data-k="andra">Ändra gräns</button><button data-k="ritaOm">Rita om</button>${K.bekr==='taBortGrans'?'<button class="confirm" data-k="taBortGrans">Bekräfta: ta bort gränsen</button>':'<button class="danger" data-k="bekrTaBort">Ta bort gräns</button>'}`;
    return;
  }
  info.hidden = !!(K.paket.length || S.avd.some(x=>x.geom));
  info.innerHTML = 'Ingen karta inläst ännu. Tryck på ☰ för att läsa in en fil från datorn (objekt + karta), eller ortofoto och gränser.';
  v.innerHTML = `<button class="pri" data-k="ritaNy">+ Rita avdelning</button><button data-k="nyYta">+ Provyta här</button>`;
}
function fast(p){ // fäster mot närmaste hörn i gränslager och avdelningar inom ca 14 skärmpixlar
  if (!K.fast) return p; const tol = 14*KART.RES0/Math.pow(2,K.karta.getZoom()); let bast=null, bd=tol*tol;
  const prova=q=>{ const dx=q[0]-p[0], dy=q[1]-p[1], d=dx*dx+dy*dy; if(d<bd){ bd=d; bast=q; } };
  S.avd.forEach(a=>{ if(a.geom && a.id!==K.ritaFor) geomPunkter(a.geom).forEach(prova); });
  K.paket.forEach(pk=>{ if(!pk.dold) (pk.lager||[]).forEach(l=>l.obj.forEach(o=>{ const b=o.b||(o.b=geomBox(o.g)); if(p[0]>=b[0]-tol&&p[0]<=b[2]+tol&&p[1]>=b[1]-tol&&p[1]<=b[3]+tol) geomPunkter(o.g).forEach(prova); })); });
  return bast ? bast.slice() : p;
}
function ritaPunkt(p){ K.pts.push(p); visaRitning(); }
function visaRitning(){
  K.ritGrupp.clearLayers(); if(K.lage!=='rita') return;
  const ll=K.pts.map(tillLL);
  if (ll.length>=3) L.polygon(ll,{color:'#ffd400',weight:3,fillOpacity:0.15,dashArray:'6 4',interactive:false}).addTo(K.ritGrupp);
  else if (ll.length===2) L.polyline(ll,{color:'#ffd400',weight:3,interactive:false}).addTo(K.ritGrupp);
  ll.forEach((q,i)=>L.circleMarker(q,{radius:i===ll.length-1?7:5,color:'#000',weight:1.5,fillColor:'#ffd400',fillOpacity:1,interactive:false}).addTo(K.ritGrupp));
  ritaVerktyg();
}
function startaAndra(a){
  K.lage='andra'; K.ritaFor=a.id; K.valdAvd=a.id;
  const g=a.geom; K.redGeom = JSON.parse(JSON.stringify(g)); ritaAvdLager(); visaAndring(); ritaVerktyg();
  const x=geomBox(g); K.karta.fitBounds(L.latLngBounds(tillLL([x[0],x[1]]),tillLL([x[2],x[3]])),{padding:[60,60]});
  if (g.type==='MultiPolygon' || g.coordinates.length>1) toast('Gränsen har flera delar eller hål. Bara den största ytterkanten kan ändras här.');
}
function redRing(){ const g=K.redGeom; if(g.type==='Polygon') return g.coordinates[0]; return g.coordinates.slice().sort((x,y)=>Math.abs(ringAreal(y[0]))-Math.abs(ringAreal(x[0])))[0][0]; }
function visaAndring(){
  K.ritGrupp.clearLayers(); const ring=redRing(); const stang = ring.length>1 && ring[0][0]===ring[ring.length-1][0] && ring[0][1]===ring[ring.length-1][1]; if(stang) ring.pop();
  L.polygon(geomLL(K.redGeom),{color:'#ffd400',weight:3,fillOpacity:0.12,interactive:false}).addTo(K.ritGrupp);
  ring.forEach((p,i)=>{
    const h=L.marker(tillLL(p),{draggable:true, icon:L.divIcon({className:'khorn', iconSize:[22,22]})});
    h.on('dragend', ()=>{ ring[i]=fast(franLL(h.getLatLng())); visaAndring(); });
    h.on('click', ()=>{ if(ring.length<=3) return toast('En gräns behöver minst tre hörn.'); ring.splice(i,1); visaAndring(); });
    h.addTo(K.ritGrupp);
    const q=ring[(i+1)%ring.length], mid=[(p[0]+q[0])/2,(p[1]+q[1])/2];
    const m=L.marker(tillLL(mid),{draggable:true, icon:L.divIcon({className:'kmitt', iconSize:[16,16]})});
    m.on('dragend', ()=>{ ring.splice(i+1,0,fast(franLL(m.getLatLng()))); visaAndring(); });
    m.addTo(K.ritGrupp);
  });
}
function avslutaRitning(){ K.lage='normal'; K.pts=[]; K.ritaFor=null; K.redGeom=null; K.ritGrupp.clearLayers(); ritaAvdLager(); ritaVerktyg(); }
function stangRing(r){ const q=r.slice(); if(q[0][0]!==q[q.length-1][0]||q[0][1]!==q[q.length-1][1]) q.push(q[0].slice()); return q; }
function normGeom(g){ const f=r=>stangRing(r); return g.type==='Polygon'?{type:'Polygon',coordinates:g.coordinates.map(f)}:{type:'MultiPolygon',coordinates:g.coordinates.map(p=>p.map(f))}; }
function nyAvdelning(nr){
  const n={id:ny(), nr: nr!=null? String(nr) : String(S.avd.reduce((m,x)=>Math.max(m,parseInt(x.nr)||0),0)+1), areal:'',agoslag:'1',hkl:'',siArt:'T',terrang:'3',hkJust:'',ungskog:'',tidpAvv:'',anmKoder:'',atgard:'',anm:'',man:{andel:{},dgv:{}},ytor:[]};
  S.avd.push(n); return n;
}

// ---- GPS ----
function gpsStart(){
  if (!navigator.geolocation) return toast('Enheten saknar GPS i webbläsaren.');
  if (K.gpsWatch!=null){ navigator.geolocation.clearWatch(K.gpsWatch); K.gpsWatch=null; K.gps=null; K.gpsGrupp.clearLayers(); ritaVerktyg(); return; }
  K.folj=true;
  K.gpsWatch = navigator.geolocation.watchPosition(p=>{
    const [e,n]=SWEREF.fram(p.coords.latitude,p.coords.longitude); K.gps={e,n,acc:Math.round(p.coords.accuracy),t:Date.now()};
    K.gpsGrupp.clearLayers(); const ll=tillLL([e,n]);
    L.circle(ll,{radius:p.coords.accuracy,color:'#1a73e8',weight:1,fillOpacity:0.1,interactive:false}).addTo(K.gpsGrupp);
    L.circleMarker(ll,{radius:7,color:'#fff',weight:2,fillColor:'#1a73e8',fillOpacity:1,interactive:false}).addTo(K.gpsGrupp);
    if (K.folj && vy.sida==='karta'){ K.karta.setView(ll, Math.max(K.karta.getZoom(),13)); K.folj=false; }
    ritaVerktyg();
  }, err=>{ toast(err.code===1?'Appen får inte använda platsen. Tillåt plats i enhetens inställningar.':'Ingen GPS-position ännu.'); }, {enableHighAccuracy:true, maximumAge:3000, timeout:30000});
  ritaVerktyg();
}
function gpsPunkt(){ // färsk position eller null
  if (K && K.gps && Date.now()-K.gps.t<15000) return K.gps; return null; }
function enGpsPosition(){ return new Promise((ok,nej)=>{ if(!navigator.geolocation) return nej(new Error('Ingen GPS')); const g=gpsPunkt(); if(g) return ok(g);
  navigator.geolocation.getCurrentPosition(p=>{ const [e,n]=SWEREF.fram(p.coords.latitude,p.coords.longitude); ok({e:rund(e),n:rund(n),acc:Math.round(p.coords.accuracy),t:Date.now()}); }, nej, {enableHighAccuracy:true, maximumAge:5000, timeout:30000}); }); }

// ---- Klick i kartvyn ----
function kartKlick(e){
  const b=e.target.closest('button[data-k]'); if(!b || !K.el.contains(b)) return; e.stopPropagation();
  const k=b.dataset.k, a=S.avd.find(x=>x.id===K.valdAvd);
  if (k!=='bekrTaBort') K.bekr=null;
  switch(k){
    case 'gps': return gpsStart();
    case 'lager': return visaPanel();
    case 'stangPanel': K.el.querySelector('.kpanel').hidden=true; return;
    case 'ritaNy': K.lage='rita'; K.pts=[]; K.ritaFor=null; K.valdAvd=null; ritaAvdLager(); return visaRitning();
    case 'ritaOm': if(a){ K.lage='rita'; K.pts=[]; K.ritaFor=a.id; visaRitning(); } return;
    case 'gpsPunkt': { const g=gpsPunkt(); if(!g){ if(K.gpsWatch==null) gpsStart(); return toast('Väntar på GPS-position…'); } if(g.acc>30) toast('Osäker position (±'+g.acc+' m).'); return ritaPunkt(fast([rund(g.e),rund(g.n)])); }
    case 'korsPunkt': return ritaPunkt(fast(franLL(K.karta.getCenter())));
    case 'angra': K.pts.pop(); return visaRitning();
    case 'avbryt': return avslutaRitning();
    case 'klar': {
      if (K.pts.length<3) return; const g={type:'Polygon', coordinates:[stangRing(K.pts)]};
      if (K.ritaFor){ const x=S.avd.find(y=>y.id===K.ritaFor); bild('Före ny gräns avd '+(x.nr||'')); satGeom(x,g); K.valdAvd=x.id; toast('Gränsen för avd '+(x.nr||'?')+' är sparad: '+fmt(x.arealKarta,2)+' ha.'); return avslutaRitning(); }
      K.nyGeom=g; return visaValjAvd(); }
    case 'valjAvd': { const g=K.nyGeom; let x = b.dataset.id==='ny' ? nyAvdelning() : S.avd.find(y=>y.id===b.dataset.id); if(!x||!g) return;
      if (x.geom) bild('Före ny gräns avd '+(x.nr||'')); satGeom(x,g); K.nyGeom=null; K.valdAvd=x.id; K.el.querySelector('.kpanel').hidden=true;
      toast('Gränsen är sparad på avd '+(x.nr||'?')+': '+fmt(x.arealKarta,2)+' ha.'); return avslutaRitning(); }
    case 'andra': if(a) startaAndra(a); return;
    case 'sparaAndring': { const x=S.avd.find(y=>y.id===K.ritaFor); if(x){ bild('Före ändrad gräns avd '+(x.nr||'')); satGeom(x, normGeom(K.redGeom)); toast('Gränsen är sparad: '+fmt(x.arealKarta,2)+' ha.'); } return avslutaRitning(); }
    case 'bekrTaBort': K.bekr='taBortGrans'; return ritaVerktyg();
    case 'taBortGrans': if(a){ bild('Före borttagen gräns avd '+(a.nr||'')); delete a.geom; delete a.arealKarta; K.valdAvd=null; spara(); ritaAvdLager(); ritaVerktyg(); toast('Gränsen är borttagen. Arealfältet är oförändrat.'); } return;
    case 'oppnaAvd': if(a){ vy={sida:'avd',avd:a.id,yta:0,bekr:null}; rita(); } return;
    case 'nyYta': return nyYtaHar();
    case 'visaPaket': { const p=K.paket.find(x=>x.id===b.dataset.id); if(p){ K.karta.fitBounds(L.latLngBounds(tillLL([p.box[0],p.box[1]]),tillLL([p.box[2],p.box[3]]))); K.el.querySelector('.kpanel').hidden=true; } return; }
    case 'bekrPaket': K.bekr='paket:'+b.dataset.id; return visaPanel();
    case 'taBortPaket': return paketTaBort(b.dataset.id).then(laddaPaket).then(()=>{ toast('Kartpaketet är borttaget.'); visaPanel(); });
    case 'sparaPaket': return exporteraPaket(b.dataset.id, b.dataset.obj==='1');
    case 'bekrObjekt': K.bekr='objekt'; return visaObjektVal();
    case 'bytObjekt': return bytObjekt();
    case 'delaFore': return Promise.resolve(delaKopia()).then(()=>visaObjektVal());
    case 'behallObjekt': K.vantandeObjekt=null; K.el.querySelector('.kpanel').hidden=true; return toast('Kartan är inläst. Objektet i appen är oförändrat.');
    case 'avdFranPaket': return avdFranPaket(b.dataset.id);
    case 'geojson': return exporteraGeojson();
    case 'shape': return exporteraShape();
    case 'skapaPaket': return skapaPaket();
  }
}
function kartAndring(e){
  const t=e.target;
  if (t.dataset.kf==='filer' && t.files.length){ const f=[...t.files]; t.value=''; return lasInFiler(f); }
  if (t.dataset.kf==='visa'){ const p=K.paket.find(x=>x.id===t.dataset.id); if(p){ p.dold=!t.checked; kdb('paket','readwrite',st=>st.put(p)); laddaPaket(); } }
  if (t.dataset.kf==='fast'){ K.fast=t.checked; }
}
async function nyYtaHar(){
  let pos=gpsPunkt(), kalla='GPS';
  if (!pos){ const c=franLL(K.karta.getCenter()); pos={e:c[0],n:c[1],acc:null,t:Date.now()}; kalla='korset'; }
  const pt=[pos.e,pos.n]; const vald=S.avd.find(x=>x.id===K.valdAvd); let a=(vald&&vald.geom&&iGeom(pt,vald.geom)?vald:null) || S.avd.find(x=>x.geom && iGeom(pt,x.geom)) || vald;
  if (!a) return toast('Positionen ligger inte inom någon ritad avdelning. Rita gränsen först eller markera avdelningen.');
  const y=tomYta(); y.pos={e:rund(pos.e),n:rund(pos.n),acc:pos.acc,t:pos.t,kalla}; a.ytor.push(y); spara();
  toast('Yta '+a.ytor.length+' i avd '+(a.nr||'?')+' (position från '+kalla+').');
  vy={sida:'avd',avd:a.id,yta:a.ytor.length-1,bekr:null}; rita();
  setTimeout(()=>{ const s=document.getElementById('steg-ytor'); if(s) window.scrollTo(0,s.getBoundingClientRect().top+window.scrollY-60); },50);
}
function visaValjAvd(){
  const p=K.el.querySelector('.kpanel'), ha=geomAreal(K.nyGeom)/1e4;
  const utan=S.avd.filter(a=>!a.geom), med=S.avd.filter(a=>a.geom);
  p.innerHTML = `<h2>Vilken avdelning? (${fmt(ha,2)} ha)</h2><div class="row"><button class="pri" data-k="valjAvd" data-id="ny">+ Ny avdelning</button>${utan.map(a=>`<button data-k="valjAvd" data-id="${esc(a.id)}">Avd ${esc(a.nr||'?')}</button>`).join('')}</div>
   ${med.length?`<h3>Ersätt gränsen för</h3><div class="row">${med.map(a=>`<button data-k="valjAvd" data-id="${esc(a.id)}">Avd ${esc(a.nr||'?')}</button>`).join('')}</div>`:''}
   <div class="row" style="margin-top:12px"><button data-k="stangPanel">Tillbaka till ritningen</button></div>`;
  p.hidden=false;
}

// ---- Lagerpanel ----
async function visaPanel(){
  const p=K.el.querySelector('.kpanel'); let est='';
  try { const e=await navigator.storage.estimate(); if(e&&e.usage!=null) est=`Använt i enheten: ${mb(e.usage)}${e.quota?' av ca '+mb(e.quota):''}.`; } catch(e){}
  const avdMed=S.avd.filter(a=>a.geom).length, ytMed=S.avd.reduce((s,a)=>s+(a.ytor||[]).filter(y=>y.pos).length,0);
  p.innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Karta och lager</h2><button data-k="stangPanel">Stäng</button></div>
   <h3>Kartpaket i den här enheten</h3>
   ${K.paket.length? K.paket.map(x=>{ const nAvd=(x.lager||[]).filter(l=>l.roll==='avd').reduce((s,l)=>s+l.obj.length,0);
     return `<div class="kpaket"><label class="row" style="margin:0;color:var(--ink);font-size:16px"><input type="checkbox" data-kf="visa" data-id="${esc(x.id)}" ${x.dold?'':'checked'} style="width:22px;min-height:22px"> <b>${esc(x.namn)}</b></label>
     <div class="mut">${x.rutor?x.rutor+' kartbilder, '+fmt(KART.RES0/Math.pow(2,x.maxZ),2)+' m/pixel':'Inget ortofoto'}${(x.lager||[]).map(l=>', '+esc(l.namn)+' ('+l.obj.length+')').join('')} · ${mb(x.storlek||0)}</div>
     <div class="row" style="margin-top:6px"><button data-k="visaPaket" data-id="${esc(x.id)}">Visa</button><button data-k="sparaPaket" data-obj="1" data-id="${esc(x.id)}">Skicka objekt + karta</button><button data-k="sparaPaket" data-id="${esc(x.id)}">Bara kartan</button>${nAvd?`<button data-k="avdFranPaket" data-id="${esc(x.id)}">Lägg in ${nAvd} avdelningsgränser</button>`:''}${K.bekr==='paket:'+x.id?`<button class="confirm" data-k="taBortPaket" data-id="${esc(x.id)}">Bekräfta: ta bort paketet</button>`:`<button class="danger" data-k="bekrPaket" data-id="${esc(x.id)}">Ta bort</button>`}</div></div>`; }).join('') : '<p class="mut">Inga kartpaket ännu.</p>'}
   <h3>Läs in</h3>
   <p class="mut" style="margin-top:0">Välj ett <b>kartpaket</b> (.zip som skapats i Fältstöd), eller förbered ett nytt från <b>ortofoto</b> (.tif, gärna med .tfw) och <b>gränser</b> (shapefil: .shp + .dbf + .prj, eller .gpkg). Markera alla filer på en gång. Gör det helst på datorn och skicka sedan paketet till iPad/iPhone.</p>
   <label class="kfilknapp"><span>Välj filer…</span><input type="file" multiple data-kf="filer" hidden accept=".zip,.tif,.tiff,.tfw,.jpg,.jpeg,.jgw,.png,.pgw,.wld,.shp,.shx,.dbf,.prj,.cpg,.gpkg,.geojson,.json"></label>
   <h3>Ritverktyg</h3><label class="row" style="margin:0;color:var(--ink);font-size:16px"><input type="checkbox" data-kf="fast" ${K.fast?'checked':''} style="width:22px;min-height:22px"> Fäst nya hörn mot närliggande gränspunkter</label>
   <h3>Exportera gränser och provytor</h3><p class="mut" style="margin-top:0">${avdMed} avdelningar med gräns, ${ytMed} provytor med position. SWEREF 99 TM, kan läsas i pcSKOG, QGIS m.fl.</p>
   <div class="row"><button data-k="shape" ${avdMed+ytMed?'':'disabled'}>Shapefil (zip)</button><button data-k="geojson" ${avdMed+ytMed?'':'disabled'}>GeoJSON</button></div>
   <p class="mut">${est}</p>`;
  p.hidden=false;
}

// ---- Inläsning av filer ----
async function lasInFiler(filer){
  const p=K.el.querySelector('.kpanel'); p.hidden=false; p.innerHTML='<h2>Läser filer…</h2>';
  try {
    // Packa upp zip-filer och känn igen färdiga kartpaket.
    let alla=[], installerat=false;
    for (const f of filer){
      if (/\.zip$/i.test(f.name)){ const lista=await zipLista(f);
        if (lista.some(x=>x.namn==='faltstod-kartpaket.json')) { await installeraPaket(lista, f.name); installerat=true; continue; }
        for (const x of lista) if(!/(^|\/)(__MACOSX|\.)/.test(x.namn)) alla.push({name:x.namn.split('/').pop(), stig:x.namn, size:x.size, hamta:()=>x.blob()}); }
      else alla.push({name:f.name, stig:f.name, size:f.size, hamta:()=>Promise.resolve(f)});
    }
    if (!alla.length){ if(!installerat){ await laddaPaket(); return visaPanel(); } return; }
    K.forberedda = await analysera(alla); visaForbered();
  } catch(e){ p.innerHTML=`<h2>Filerna kunde inte läsas</h2><p>${esc(e.message||e)}</p><button data-k="lager">Tillbaka</button>`; }
}
const basnamn = n => n.replace(/\.[^.]+$/,'').toLowerCase();
async function analysera(alla){
  const per = {}; alla.forEach(f=>{ const k=(f.stig.replace(/\.[^.\/]+$/,'')).toLowerCase(); (per[k]=per[k]||{})[f.name.split('.').pop().toLowerCase()]=f; });
  const raster=[], vektor=[], fel=[];
  const text = f => f ? f.hamta().then(b=>b.text()) : Promise.resolve('');
  for (const [k,g] of Object.entries(per)){
    const namn=(g.shp||g.tif||g.tiff||g.jpg||g.jpeg||g.png||g.gpkg||g.geojson||g.json||Object.values(g)[0]).name;
    try {
      if (g.shp){ const [shp,dbf]=await Promise.all([g.shp.hamta().then(b=>b.arrayBuffer()), g.dbf?g.dbf.hamta().then(b=>b.arrayBuffer()):null]);
        const r=shpLas(new Uint8Array(shp), dbf&&new Uint8Array(dbf), await text(g.prj), await text(g.cpg));
        vektor.push(vektorLager(namn, r.geom.map((x,i)=>({g:x, p:r.rader[i]||{}})).filter(o=>o.g), r.prj, r.falt.map(f=>f.namn))); }
      else if (g.gpkg){ (await lasGpkg(g.gpkg)).forEach(v=>vektor.push(v)); }
      else if (g.geojson || g.json){ const j=JSON.parse(await text(g.geojson||g.json)); const fs=(j.features||[]).filter(f=>f.geometry);
        const crs=JSON.stringify(j.crs||''); const ep = /3006/.test(crs)?3006: /3021/.test(crs)?3021 : null;
        vektor.push(vektorLager(namn, fs.map(f=>({g:f.geometry,p:f.properties||{}})), ep?{epsg:ep,namn:'EPSG:'+ep}:{epsg:null,namn:''}, Object.keys((fs[0]||{}).properties||{}))); }
      else if (g.tif || g.tiff || g.jpg || g.jpeg || g.png){ raster.push(await rasterKalla(g.tif||g.tiff||g.jpg||g.jpeg||g.png, g.tfw||g.jgw||g.pgw||g.wld||g.tifw||g.jpgw)); }
      else if (!g.aux && !g.xml && !g.ovr) fel.push(namn+': okänd filtyp');
    } catch(e){ fel.push(namn+': '+(e.message||e)); }
  }
  return {raster, vektor, fel};
}
function vektorLager(namn, obj, prj, falt){
  let fn=null, sys=prj&&prj.epsg;
  if (prj && prj.fel) throw new Error(prj.fel);
  if (!sys){ const p=obj.length&&geomPunkter(obj[0].g)[0]; sys = p ? gissaSystem(p[0],p[1]) : 3006; if(!sys) throw new Error('Okänt koordinatsystem. Spara filen i SWEREF 99 TM.'); }
  fn=tillSweref(sys); if(!fn) throw new Error('Koordinatsystemet (EPSG:'+sys+') stöds inte. Spara filen i SWEREF 99 TM.');
  const o2 = obj.map(o=>{ const g=geomKonv(o.g, fn); return {g, p:o.p, b:geomBox(g)}; });
  const typ = o2.some(o=>o.g.type.includes('Polygon'))?'yta':o2.some(o=>o.g.type.includes('Line'))?'linje':'punkt';
  const avdFalt = falt.find(f=>/^(avd|avd_?nr|avdnr|avdelning|bestnr|best_nr|bestand|nr)$/i.test(f)) || '';
  const etikett = falt.find(f=>/beteckn|fastighet|fastbet|^fbet|^namn$|^name$/i.test(f)) || (typ==='yta'?avdFalt:'') || '';
  return {namn, typ, sys, obj:o2, falt, med:true, roll: /avd|best/i.test(namn)&&typ==='yta'&&avdFalt ? 'avd':'grans', avdFalt, etikett};
}
async function lasGpkg(fil){
  if (!window.initSqlJs) await laddaSkript('sql-wasm.js');
  const SQL = await window.initSqlJs({locateFile:f=>f});
  const db = new SQL.Database(new Uint8Array(await (await fil.hamta()).arrayBuffer())), ut=[];
  try {
    const q=(s,p)=>{ const st=db.prepare(s); if(p) st.bind(p); const r=[]; while(st.step()) r.push(st.getAsObject()); st.free(); return r; };
    for (const t of q('SELECT table_name, column_name, srs_id FROM gpkg_geometry_columns')){
      const srs = q('SELECT organization, organization_coordsys_id, definition FROM gpkg_spatial_ref_sys WHERE srs_id=?',[t.srs_id])[0]||{};
      const prj = String(srs.organization||'').toUpperCase()==='EPSG' && tillSweref(srs.organization_coordsys_id) ? {epsg:+srs.organization_coordsys_id, namn:'EPSG:'+srs.organization_coordsys_id} : tolkaPrj(srs.definition);
      const n = q(`SELECT count(*) AS n FROM "${t.table_name.replace(/"/g,'""')}"`)[0].n;
      if (n>300000){ ut.push({namn:fil.name+' / '+t.table_name, typ:'?', obj:[], falt:[], med:false, fel:n+' objekt – för stort lager'}); continue; }
      const st=db.prepare(`SELECT * FROM "${t.table_name.replace(/"/g,'""')}"`), obj=[]; let falt=null;
      while (st.step()){ const r=st.getAsObject(), gb=r[t.column_name]; delete r[t.column_name]; if(!falt) falt=Object.keys(r);
        try { const g=gpkgGeom(gb); if(g) obj.push({g, p:r}); } catch(e){} }
      st.free();
      try { const v=vektorLager(fil.name.replace(/\.gpkg$/i,'')+' / '+t.table_name, obj, prj, falt||[]); v.med = v.obj.length>0; ut.push(v); }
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
     <div class="grid" style="margin-top:6px"><div><label>Används som</label><select data-kv="roll" data-i="${i}"><option value="grans" ${v.roll==='grans'?'selected':''}>Gränser (bakgrund)</option>${v.typ==='yta'?`<option value="avd" ${v.roll==='avd'?'selected':''}>Avdelningar</option>`:''}</select></div>
     <div><label>Avdelningsnummer i fält</label><select data-kv="avdFalt" data-i="${i}"><option value="">–</option>${v.falt.map(f=>`<option ${f===v.avdFalt?'selected':''}>${esc(f)}</option>`).join('')}</select></div>
     <div><label>Etikett</label><select data-kv="etikett" data-i="${i}"><option value="">Ingen</option>${v.falt.map(f=>`<option ${f===v.etikett?'selected':''}>${esc(f)}</option>`).join('')}</select></div></div></div>`;
  p.innerHTML = `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Förbered kartpaket</h2><button data-k="lager">Avbryt</button></div>
   ${F.fel.length?`<div class="msgs">${F.fel.map(x=>`<p>${esc(x)}</p>`).join('')}</div>`:''}
   <h3>Ortofoto (${F.raster.length})</h3>${F.raster.map(r=>`<div class="mut">${esc(r.namn)} · ${r.bredd}×${r.hojd} px · ${fmt(r.res,2)} m/pixel · ${mb(r.storlek)}</div>`).join('')||'<p class="mut">Inget ortofoto valt.</p>'}
   ${F.raster.length?`<div class="grid" style="margin-top:8px"><div><label for="kp-upp">Upplösning i paketet</label><select id="kp-upp" data-kv="upplosning">${[[14,'0,25 m (skarpast, stor fil)'],[13,'0,5 m (rekommenderas)'],[12,'1 m (liten fil)']].map(([z,t])=>`<option value="${z}" ${z===13?'selected':''}>${t}</option>`).join('')}</select></div>
   ${F.vektor.length?`<div class="wide"><label class="row" style="margin:0;color:var(--ink);font-size:16px"><input type="checkbox" data-kv="beskar" checked style="width:22px;min-height:22px"> Ta bara med gränser inom ortofotots yta</label></div>`:''}</div>`:''}
   <h3>Gränslager (${F.vektor.length})</h3>${F.vektor.map(lagerRad).join('')||'<p class="mut">Inga gränser valda.</p>'}
   <div class="grid" style="margin-top:10px"><div class="wide"><label for="kp-namn">Namn på kartpaketet</label><input id="kp-namn" data-kv="namn" value="${esc(S.objekt.fastighet||f0.replace(/\.[^.]+$/,''))}"></div></div>
   <div class="row" style="margin-top:12px"><button class="pri" data-k="skapaPaket" ${F.raster.length||F.vektor.some(v=>!v.fel)?'':'disabled'}>Skapa kartpaket</button></div><div class="kframsteg mut"></div>`;
  p.hidden=false;
  p.querySelectorAll('[data-kv]').forEach(el=>el.addEventListener('change', ()=>{ const v=F.vektor[+el.dataset.i]; const k=el.dataset.kv;
    if (k==='med') v.med=el.checked; else if (k==='roll'){ v.roll=el.value; } else if (k==='avdFalt') v.avdFalt=el.value; else if (k==='etikett') v.etikett=el.value; }));
}

// ---- Bygg kartbilder (rutor) ----
const vanta = () => new Promise(r=>setTimeout(r,0));
function canvas(w,h){ if (typeof OffscreenCanvas!=='undefined') return new OffscreenCanvas(w,h); const c=document.createElement('canvas'); c.width=w; c.height=h; return c; }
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
    const rem=canvas(n*TS, TS), ctx=rem.getContext('2d'); ctx.fillStyle='#cfd4cc'; ctx.fillRect(0,0,n*TS,TS); let nagot=false;
    for (const k of kallor) if (await ritaKalla(k, ctx, R, n*TS, TS)) nagot=true;
    if (nagot) for (let i=0;i<n;i++){ const RR=[R[0]+i*span, R[1], R[0]+(i+1)*span, R[3]];
      if (!kallor.some(k=>k.box[0]<RR[2]&&k.box[2]>RR[0]&&k.box[1]<RR[3]&&k.box[3]>RR[1])) continue;
      const c=canvas(TS,TS); c.getContext('2d').drawImage(rem, i*TS, 0, TS, TS, 0, 0, TS, TS); rutor.set(maxZ+'/'+(bx+i)+'/'+ty, await tillJpg(c)); }
    klara+=n; framsteg(`Kartbilder ${Math.round(100*klara/totalt)} %`); await vanta();
  }
  // Översiktsnivåer: fyra rutor blir en, tills hela ytan ryms i en ruta (dock lägst nivå 5).
  let z=maxZ, minZ=maxZ;
  while (z>5){ const nivå=[...rutor.keys()].filter(k=>k.startsWith(z+'/')).map(k=>k.split('/').map(Number)); if(nivå.length<=1 && z<=maxZ-2) break;
    const foraldrar=new Map(); nivå.forEach(([,x,y])=>{ const k=(x>>1)+'/'+(y>>1); if(!foraldrar.has(k)) foraldrar.set(k,[x>>1,y>>1]); });
    for (const [,[px,py]] of foraldrar){ const c=canvas(TS,TS), ctx=c.getContext('2d'); ctx.fillStyle='#cfd4cc'; ctx.fillRect(0,0,TS,TS); ctx.imageSmoothingQuality='high';
      for (let dy=0;dy<2;dy++) for (let dx=0;dx<2;dx++){ const b=rutor.get(z+'/'+(2*px+dx)+'/'+(2*py+dy)); if(!b) continue; const bm=await createImageBitmap(b); ctx.drawImage(bm, dx*TS/2, dy*TS/2, TS/2, TS/2); bm.close&&bm.close(); }
      rutor.set((z-1)+'/'+px+'/'+py, await tillJpg(c)); }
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
    const lager = F.vektor.filter(v=>v.med && !v.fel).map((v,i)=>{ let obj=v.obj; if (box && beskar) obj=obj.filter(o=>boxSkar(o.b,box));
      return {namn:v.namn, roll:v.roll, typ:v.typ, avdFalt:v.avdFalt, etikett:v.etikett, farg: v.roll==='avd'?'#00e5ff':['#ffd400','#ff4fd8','#ffffff','#7CFC00'][i%4],
        obj: obj.map(o=>({g:o.g, p:Object.fromEntries(Object.entries(o.p||{}).filter(([,x])=>x!=null && typeof x!=='object').slice(0,25))}))}; });
    let vbox=null; lager.forEach(l=>l.obj.forEach(o=>{ const b=geomBox(o.g); vbox = vbox ? [Math.min(vbox[0],b[0]),Math.min(vbox[1],b[1]),Math.max(vbox[2],b[2]),Math.max(vbox[3],b[3])] : b; }));
    if (!box && !vbox) throw new Error('Inget att lägga i paketet.');
    const meta={id, namn, skapad:Date.now(), box: box||vbox, lager, rutor:0, minZ:0, maxZ:0, storlek:0};
    if (F.raster.length){ const {rutor, minZ}=await byggRutor(F.raster, box, maxZ, framsteg); framsteg('Sparar i enheten…');
      const par=[...rutor].map(([k,b])=>[id+'/'+k,b]); await rutorSpara(par);
      Object.assign(meta, {rutor:rutor.size, minZ, maxZ, storlek:par.reduce((s,[,b])=>s+b.size,0)}); }
    meta.storlek += JSON.stringify(lager).length;
    await kdb('paket','readwrite',st=>st.put(meta));
    F.raster.forEach(r=>r.bm&&r.bm.close&&r.bm.close()); K.forberedda=null;
    await laddaPaket(); K.karta.fitBounds(L.latLngBounds(tillLL([meta.box[0],meta.box[1]]),tillLL([meta.box[2],meta.box[3]])));
    p.innerHTML = `<h2>Kartpaketet är klart</h2><p><b>${esc(namn)}</b> (${mb(meta.storlek)}) är sparat i den här enheten och visas i kartan.</p>
     <p><b>Förbered objektet här innan du skickar:</b> fyll i fastighet, län och kommun under <b>Avdelningar</b>, och lägg in eller rita avdelningsgränserna. Tryck sedan <b>Skicka objekt + karta</b>. Då hamnar objektet, avdelningarna och kartan i en enda fil.</p>
     <p>Skicka filen till iPad/iPhone (OneDrive, e-post eller AirDrop). Öppna Fältstöd där, gå till Karta → ☰ → Välj filer och välj zip-filen.</p>
     <div class="row"><button class="pri" data-k="sparaPaket" data-obj="1" data-id="${id}">Skicka objekt + karta</button><button data-k="sparaPaket" data-id="${id}">Bara kartan</button>${lager.some(l=>l.roll==='avd')?`<button data-k="avdFranPaket" data-id="${id}">Lägg in avdelningsgränser här</button>`:''}<button data-k="stangPanel">Stäng</button></div>`;
  } catch(e){ framsteg(''); knapp.disabled=false; toast('Kartpaketet kunde inte skapas: '+(e.message||e)); fr.textContent='Fel: '+(e.message||e); }
}
async function exporteraPaket(id, medObjekt){
  const p=K.paket.find(x=>x.id===id); if(!p) return; toast('Packar filen…');
  const rutor = await kdb('rutor','readonly',st=>st.getAllKeys(IDBKeyRange.bound(id+'/', id+'/￿')));
  const filer=[['faltstod-kartpaket.json', new TextEncoder().encode(JSON.stringify(Object.assign({}, p, {format:1, dold:undefined})))]];
  for (let i=0;i<(rutor||[]).length;i+=200){ const del=rutor.slice(i,i+200); const blobs=await kdb('rutor','readonly',st=>{ const ut=[]; del.forEach(k=>{ const r=st.get(k); r.onsuccess=()=>ut.push([k,r.result]); }); return {get result(){ return ut; }}; });
    for (const [k,b] of blobs) filer.push(['rutor/'+k.slice(id.length+1)+'.jpg', new Uint8Array(await b.arrayBuffer())]); }
  if (medObjekt) filer.push(['faltstod-objekt.json', new TextEncoder().encode(JSON.stringify(S))]);
  const namn=(medObjekt && S.objekt.fastighet ? S.objekt.fastighet : p.namn).replace(/[^\wåäöÅÄÖ\-]+/g,'_');
  sparaFil((medObjekt?'Objekt_':'Kartpaket_')+namn+'.zip', zipFiler(filer), 'application/zip');
}
async function installeraPaket(lista, filnamn){
  const p=K.el.querySelector('.kpanel'), metaF=lista.find(x=>x.namn==='faltstod-kartpaket.json'), meta=JSON.parse(await (await metaF.blob()).text());
  if (K.paket.find(x=>x.id===meta.id)) await paketTaBort(meta.id);
  const rut=lista.filter(x=>x.namn.startsWith('rutor/')); let par=[];
  for (let i=0;i<rut.length;i++){ const x=rut[i]; par.push([meta.id+'/'+x.namn.slice(6).replace(/\.jpg$/,''), new Blob([await x.blob()],{type:'image/jpeg'})]);
    if (par.length>=150 || i===rut.length-1){ await rutorSpara(par); par=[]; p.innerHTML=`<h2>Läser in kartpaket…</h2><p>${Math.round(100*(i+1)/rut.length)} %</p>`; } }
  delete meta.format; await kdb('paket','readwrite',st=>st.put(meta));
  await laddaPaket(); K.karta.fitBounds(L.latLngBounds(tillLL([meta.box[0],meta.box[1]]),tillLL([meta.box[2],meta.box[3]])));
  const objF=lista.find(x=>x.namn==='faltstod-objekt.json');
  if (objF){ const d=JSON.parse(await (await objF.blob()).text());
    if (d && Array.isArray(d.avd)){ K.vantandeObjekt=d;
      if (!S.avd.length && !S.objekt.fastighet) return bytObjekt();
      K.bekr=null; return visaObjektVal(); } }
  K.el.querySelector('.kpanel').hidden=true;
  toast('Kartpaketet '+meta.namn+' är inläst.');
}
function visaObjektVal(){
  const d=K.vantandeObjekt, p=K.el.querySelector('.kpanel'); if(!d) return;
  const samma = d.id && d.id===S.id;
  p.innerHTML=`<h2>Kartan är inläst</h2><p>Filen innehåller också objektet <b>${esc(d.objekt&&d.objekt.fastighet||'utan namn')}</b> med ${d.avd.length} avdelningar.</p>
   <p>I appen finns nu <b>${esc(S.objekt.fastighet||'ett objekt utan namn')}</b> med ${S.avd.length} avdelningar${samma?' (samma objekt, kanske med nyare fältdata)':''}.</p>
   ${S.avd.length && (S.savedAt||0)>(S.senastKopia||0) ? `<div class="msgs"><p><b>Det nuvarande objektet har ändringar som inte har skickats som kopia.</b> Skicka en kopia innan du byter.</p><div class="row" style="margin-top:6px"><button class="pri" data-k="delaFore">Skicka kopia av ${esc(S.objekt.fastighet||'nuvarande objekt')}</button></div></div>` : ''}
   <p class="mut">Byter du sparas dessutom det nuvarande objektet som en version som kan återställas under Inställningar → Återställ tidigare version.</p>
   <div class="row">${K.bekr==='objekt'?'<button class="confirm" data-k="bytObjekt">Bekräfta: byt till objektet i filen</button>':'<button '+(samma?'':'class="pri" ')+'data-k="bekrObjekt">Byt till objektet i filen</button>'}<button ${samma?'class="pri" ':''}data-k="behallObjekt">Behåll nuvarande, använd bara kartan</button></div>`;
  p.hidden=false;
}
function bytObjekt(){
  const d=K.vantandeObjekt; if(!d) return; K.vantandeObjekt=null; K.bekr=null;
  const klar=()=>{ S=Object.assign(standard(),d); S.objekt=Object.assign(standard().objekt,S.objekt); sparaNu(); K.valdAvd=null;
    K.el.querySelector('.kpanel').hidden=true; ritaAvdLager(); ritaVerktyg(); zoomaAllt(); rita();
    toast('Objektet '+(S.objekt.fastighet||'')+' är inläst med '+S.avd.length+' avdelningar.'); };
  if (S.avd.length) bild('Före inläsning av objekt från kartfil').then(klar); else klar();
}
function avdFranPaket(id){
  const p=K.paket.find(x=>x.id===id); if(!p) return; let nya=0, upd=0, hopp=0;
  bild('Före inläsning av avdelningsgränser');
  (p.lager||[]).filter(l=>l.roll==='avd').forEach(l=>{
    // Samma nummer i flera objekt slås ihop till en avdelning med flera delar.
    const grp=new Map(); l.obj.forEach((o,i)=>{ if(!o.g.type.includes('Polygon')) return; const nr=l.avdFalt && o.p[l.avdFalt]!=null && o.p[l.avdFalt]!=='' ? String(o.p[l.avdFalt]).trim() : null; const k=nr||('#'+i); (grp.get(k)||grp.set(k,{nr,polys:[]}).get(k)).polys.push(...(o.g.type==='Polygon'?[o.g.coordinates]:o.g.coordinates)); });
    for (const {nr, polys} of grp.values()){
      const g = polys.length===1 ? {type:'Polygon', coordinates:polys[0]} : {type:'MultiPolygon', coordinates:polys};
      let a = nr!=null ? S.avd.find(x=>String(x.nr).trim()===nr) : null;
      if (a && a.geom){ hopp++; continue; }
      if (!a){ a=nyAvdelning(nr); nya++; } else upd++;
      satGeom(a, normGeom(g));
    }
  });
  spara(); ritaAvdLager(); ritaVerktyg(); K.el.querySelector('.kpanel').hidden=true;
  toast([nya?nya+' nya avdelningar skapade':'', upd?upd+' avdelningar fick gräns':'', hopp?hopp+' hade redan gräns och ändrades inte':''].filter(Boolean).join(', ')+'.');
}

// ---- Export av gränser och provytor ----
function exportPoster(){
  const avd=[], ytor=[];
  S.avd.forEach(a=>{ const r=arSkog(a)?res(a):null;
    if (a.geom) avd.push({geom:a.geom, props:{AVD:String(a.nr||''), AREAL_HA:a.arealKarta, AREAL_ANG:tal(a.areal)===''?null:tal(a.areal), AGOSLAG:a.agoslag||'', HKL:a.hkl||'', VOL_HA:r&&r.volym!=null?Math.round(r.volym):null, SI:r?siText(a,r):'', ALDER:r&&r.alder!=null?Math.round(r.alder):null, YTOR:(a.ytor||[]).length}});
    (a.ytor||[]).forEach((y,i)=>{ if(!y.pos) return; const gy=Object.values(y.ga||{}).reduce((s,v)=>s+(tal(v)||0),0);
      ytor.push({geom:{type:'Point',coordinates:[y.pos.e,y.pos.n]}, props:{AVD:String(a.nr||''), YTA:i+1, GY:Math.round(gy*10)/10, NOGGR_M:y.pos.acc, KALLA:y.pos.kalla||'GPS'}}); });
  });
  return {avd, ytor};
}
function exporteraGeojson(){
  const {avd,ytor}=exportPoster();
  const fc={type:'FeatureCollection', crs:{type:'name',properties:{name:'urn:ogc:def:crs:EPSG::3006'}}, features:[...avd,...ytor].map(p=>({type:'Feature', geometry:p.geom, properties:p.props}))};
  sparaFil(filnamn('karta','geojson'), [JSON.stringify(fc)], 'application/geo+json');
}
function exporteraShape(){
  const {avd,ytor}=exportPoster(), enc=new TextEncoder(), filer=[];
  const fa=[{namn:'AVD',typ:'C',len:10},{namn:'AREAL_HA',typ:'N',len:12,dec:2},{namn:'AREAL_ANG',typ:'N',len:12,dec:2},{namn:'AGOSLAG',typ:'C',len:4},{namn:'HKL',typ:'C',len:4},{namn:'VOL_HA',typ:'N',len:8},{namn:'SI',typ:'C',len:6},{namn:'ALDER',typ:'N',len:6},{namn:'YTOR',typ:'N',len:6}];
  const fy=[{namn:'AVD',typ:'C',len:10},{namn:'YTA',typ:'N',len:6},{namn:'GY',typ:'N',len:8,dec:1},{namn:'NOGGR_M',typ:'N',len:6},{namn:'KALLA',typ:'C',len:8}];
  const lagg=(namn,poster,typ,falt)=>{ if(!poster.length) return; const s=shpSkriv(poster,typ,falt); filer.push([namn+'.shp',s.shp],[namn+'.shx',s.shx],[namn+'.dbf',s.dbf],[namn+'.prj',enc.encode(PRJ_3006)],[namn+'.cpg',enc.encode('UTF-8')]); };
  lagg('avdelningar', avd, 5, fa); lagg('provytor', ytor, 1, fy);
  sparaFil(filnamn('karta_shape','zip'), zipFiler(filer), 'application/zip');
}

// ---- Krokar i avdelningsvyn ----
function kartaAvdRad(a){
  if (!a.geom) return `<div class="wide kartrad mut">Ingen gräns på kartan. <button class="lank" data-kk="ritaAvd">Rita gränsen</button></div>`;
  const ha=a.arealKarta, ang=tal(a.areal), lika = ang!=='' && Math.abs(ang-ha)<0.005;
  return `<div class="wide kartrad">Areal enligt kartan: <b>${fmt(ha,2)} ha</b>${lika?' <span class="mut">(samma som arealfältet)</span>':` <button data-kk="anvandAreal">Använd ${fmt(ha,2)} ha</button>`} <button class="lank" data-kk="visaAvd">Visa på kartan</button></div>`;
}
function kartaYtaRad(a, y){
  return `<div class="wide kartrad">${y.pos?`Position sparad${y.pos.acc!=null?' (±'+y.pos.acc+' m)':''}. <button class="lank" data-kk="visaYta">Visa på kartan</button> · <button class="lank" data-kk="ytaGps">Uppdatera med GPS</button>`:`<button data-kk="ytaGps">Spara ytans GPS-position</button>`}</div>`;
}
document.addEventListener('click', e=>{
  const b=e.target.closest('button[data-kk]'); if(!b) return; const a=getAvd(); if(!a) return;
  const k=b.dataset.kk;
  if (k==='anvandAreal'){ a.areal=Number(a.arealKarta).toFixed(2).replace('.',','); spara(); rita(); toast('Arealen är satt till '+fmt(a.arealKarta,2)+' ha.'); }
  else if (k==='visaAvd' || k==='ritaAvd'){ vy.sida='karta'; rita(); K.valdAvd=a.id;
    if (k==='ritaAvd'){ K.lage='rita'; K.pts=[]; K.ritaFor=a.id; visaRitning(); }
    else { const x=geomBox(a.geom); K.karta.fitBounds(L.latLngBounds(tillLL([x[0],x[1]]),tillLL([x[2],x[3]])),{padding:[30,30]}); }
    ritaAvdLager(); ritaVerktyg(); }
  else if (k==='visaYta'){ const y=a.ytor[vy.yta]; if(!y||!y.pos) return; vy.sida='karta'; rita(); K.valdAvd=a.id; ritaAvdLager(); ritaVerktyg(); K.karta.setView(tillLL([y.pos.e,y.pos.n]), Math.max(K.karta.getZoom(),14)); }
  else if (k==='ytaGps'){ const y=a.ytor[vy.yta]; if(!y) return; b.disabled=true; b.textContent='Hämtar position…';
    enGpsPosition().then(p=>{ y.pos={e:rund(p.e),n:rund(p.n),acc:p.acc,t:p.t,kalla:'GPS'}; spara(); rita(); toast('Position sparad (±'+p.acc+' m).'); })
      .catch(err=>{ toast(err&&err.code===1?'Appen får inte använda platsen. Tillåt plats i enhetens inställningar.':'Ingen GPS-position. Försök igen.'); rita(); }); }
});

// Instruktionsavsnitt för kartan (visas i ?-sidan).
function kartaHjalp(st){ return st('8. Karta: ortofoto, gränser och provytor',`
   <p><b>Förbered på datorn (en gång per objekt).</b> Öppna Fältstöd i Chrome eller Edge på datorn och gå till <b>Karta</b> → <b>☰</b> → <b>Välj filer</b>. Markera alla filer på en gång: ortofotot (<b>.tif</b>, gärna med <b>.tfw</b>) och gränserna (shapefil: <b>.shp, .shx, .dbf, .prj</b>, eller <b>.gpkg</b> från Lantmäteriet). Zip-filer går också bra. Tryck <b>Skapa kartpaket</b>.</p>
   <ul><li>Ortofotot måste vara i SWEREF 99 TM. Gränser får också vara i RT 90 2,5 gon V eller SWEREF 99 lokal zon; de räknas om.</li>
   <li>Har du en shapefil med avdelningar från pcSKOG, välj <b>Används som: Avdelningar</b> och vilket fält som har avdelningsnumret.</li>
   <li>0,5 m upplösning räcker oftast och ger en liten fil. Ett stort område tar någon minut att bygga.</li></ul>
   <p><b>Förbered objektet på datorn.</b> Fyll i fastighet, län och kommun under <b>Avdelningar</b>. Tryck <b>Lägg in avdelningsgränser</b> om paketet har avdelningar, eller rita dem.</p>
   <p><b>Flytta till iPad/iPhone.</b> Tryck <b>Skicka objekt + karta</b> och skicka zip-filen till enheten (OneDrive, e-post eller AirDrop). På enheten: Karta → ☰ → Välj filer → välj zip-filen. Objektet, avdelningarna och kartan läses in på en gång och fungerar sedan utan nät. Finns redan ett annat objekt i enheten får du välja om det ska bytas ut (det gamla sparas som återställbar version). <b>Bara kartan</b> skickar bara ortofoto och gränser.</p>
   <p><b>Rita en avdelning.</b> Tryck <b>+ Rita avdelning</b> och tryck i kartan för varje hörn, eller gå längs gränsen och tryck <b>+ GPS-punkt</b>. Hörn nära en fastighetsgräns fästs mot den. Tryck <b>Klar</b> och välj avdelning. Arealen räknas fram och skrivs i arealfältet om det är tomt.</p>
   <p><b>Ändra en gräns.</b> Tryck på avdelningen i kartan och sedan <b>Ändra gräns</b>. Dra i hörnen, dra i de små punkterna för nya hörn, tryck på ett hörn för att ta bort det.</p>
   <p><b>Provytor.</b> Tryck ◎ för att visa din position. Stå på provytan och tryck <b>+ Provyta här</b>; en ny yta skapas i den avdelning du står i, med GPS-positionen. I ytformuläret kan du också trycka <b>Spara ytans GPS-position</b>.</p>
   <p><b>Export.</b> Under ☰ → Exportera finns avdelningsgränser och provytor som shapefil eller GeoJSON (SWEREF 99 TM) för pcSKOG, QGIS m.fl. BM-filerna påverkas inte.</p>
   <p class="mut">Gränser och provytepositioner följer med i säkerhetskopian. Själva ortofotot gör det inte; spara kartpaketet på datorn så att du kan läsa in det igen.</p>`); }
