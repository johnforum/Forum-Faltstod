{
// ==== DATA ====
const NYCKEL = 'faltstod.v1';
const ANMKODER = '24 Olikåldrigt · 28 Stor dim. spridning · 36 Röjning · 152 Ojämnt · 163 Lodvägg · 164 Transformator · 165 Damm';
const HKL = ['','K1','K11','K2','K21','R1','R11','R2','R21','G1','G2','S1','S2','S21','S3','E1','E2','E3'];
// Beskrivningar enligt BM-win:s hjälpblankett R51.
const HKLTEXT = {K1:'Kalmark',K11:'Kalmark med fröträd',K2:'Mark med ej säkerställd plantering',K21:'Mark under föryngring med fröträd',R1:'Plantskog',R11:'Plantskog med fröträd',R2:'Ungskog',R21:'Ungskog med fröträd',G1:'Yngre gallringsskog',G2:'Äldre gallringsskog',S1:'Uppnått lägsta avverkningsålder',S2:'Föryngringsavverkningsmogen skog',S21:'Föryngr.mogen skog, fröträd lämnas',S3:'Föryngr.bar ålder, bör ej avverkas',E1:'Restskog',E2:'Gles skog',E3:'Skog av hagmarkskaraktär'};
const ny = () => Math.random().toString(36).slice(2,10);
const tomYta = () => ({id:ny(), ga:{}, h:{}, d:{}, si:'', alder:'', mark:'', skv:'', anm:''});
const standard = () => ({
  version:1, id:ny(),
  objekt:{fastighet:'', kommun:'', lan:'', varderare:'', faltarbete:idag(), anm:'', forsamling:'', lanKod:'', lansdel:'1', kartunderlag:'Ortofoto', vardtidp:'', bmNr:''},
  fk:{T:0.65,G:0.65,B:0.55,A:0.55,L:0.55,C:0.65,E:0.55,F:0.55},
  aktiva:['T','G','B','L'],
  separat:{B:true,C:true,E:true,F:true},
  avd:[]
});
function idag(){const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
let S;
try { S = JSON.parse(localStorage.getItem(NYCKEL)) || standard(); } catch(e){ S = standard(); }
// Äldre data: ägoslag som namn + målkod -> BM-kod.
const GAMLA = {'Skog':null,'Berg':'3','Myr':'2','Skog imp':'3','Åker':'41','Bete':'42','Tomt':'51','Övr mark':'55','Vatten':'6'};
function normalisera(d){
  const S = Object.assign(standard(), d); S.objekt = Object.assign(standard().objekt, S.objekt); S.fk = Object.assign(standard().fk, S.fk);
  if (!S.id) S.id = ny(); if (!Array.isArray(S.avd)) S.avd = [];
S.avd.forEach(a=>{ if (a.agoslag in GAMLA) a.agoslag = a.agoslag==='Skog' ? ({PF:'91',NS:'92',NO:'93'}[a.malkod]||'1') : GAMLA[a.agoslag]; if(a.natur!==undefined && a.hkJust===undefined){ a.hkJust=''; } });
// SI-trädslag: tomt = automatiskt från provytornas dominerande trädslag. Äldre data hade alltid 'T' förvalt.
S.avd.forEach(a=>{ if (a.siArtV===undefined){ if (!(a.man && String(a.man.si??'').trim()!=='')) a.siArt=''; a.siArtV=1; } });
  return S;
}
S = normalisera(S);
let vy = {sida:'start', avd:null, yta:0, bekr:null};
let sparTimer;
// ==== LAGRING: sparas dubbelt (localStorage + IndexedDB) och med ögonblicksbilder ====
let lagringsfel = false, senastSparat = null, senastBild = 0;
const DB = (()=>{ let p=null; return () => p || (p = new Promise((ok,nej)=>{ try{
  const r = indexedDB.open('faltstod', 1);
  r.onupgradeneeded = () => { const d=r.result; d.createObjectStore('kv'); d.createObjectStore('bilder',{keyPath:'id',autoIncrement:true}); };
  r.onsuccess = () => ok(r.result); r.onerror = () => nej(r.error); }catch(e){ nej(e); } })); })();
function idb(store, mode, fn){ return DB().then(d=>new Promise((ok,nej)=>{ const tx=d.transaction(store,mode), st=tx.objectStore(store); const res=fn(st); tx.oncomplete=()=>ok(res&&res.result); tx.onerror=()=>nej(tx.error); tx.onabort=()=>nej(tx.error); })); }
function sammanfatta(d){ const ytor=(d.avd||[]).reduce((s,x)=>s+(x.ytor||[]).length,0); return `${(d.avd||[]).length} avd, ${ytor} ytor`; }
function sparaNu(behallTid){
  clearTimeout(sparTimer); sparTimer=null;
  if (!behallTid || !S.savedAt) S.savedAt = Date.now(); const json = JSON.stringify(S); let ok1=true;
  try{ localStorage.setItem(NYCKEL, json); }catch(e){ ok1=false; }
  idb('kv','readwrite',st=>st.put(json,'state')).then(()=>{ visaStatus(true); }).catch(()=>{ if(!ok1) visaStatus(false); });
  if (ok1) visaStatus(true);
  if (Date.now()-senastBild > 5*60*1000) bild('Automatisk');
  odSchema(30000);
}
function spara(){ S.savedAt = Date.now(); clearTimeout(sparTimer); sparTimer = setTimeout(sparaNu, 300); }
function visaStatus(ok){ lagringsfel = !ok; if(ok) senastSparat = new Date(); const el=document.getElementById('sparstatus'); if(el){ el.textContent = ok ? 'Sparat '+senastSparat.toLocaleTimeString('sv-SE',{hour:'2-digit',minute:'2-digit'}) : 'EJ SPARAT!'; el.style.color = ok ? '' : '#ffb4a8'; }
  const b=document.getElementById('lagringsfel'); if(b) b.hidden = ok; }
// Ögonblicksbild av hela datat. Tas automatiskt var 5:e minut vid ändringar, när appen öppnas och före allt som tar bort data.
function bild(orsak){
  if (!S.avd.length) return Promise.resolve();
  senastBild = Date.now();
  const post = {t:Date.now(), orsak, sammanfattning:sammanfatta(S), data:JSON.stringify(S)};
  return idb('bilder','readwrite',st=>{ st.add(post); const r=st.getAllKeys(); r.onsuccess=()=>{ const k=r.result; k.slice(0,Math.max(0,k.length-60)).forEach(id=>st.delete(id)); }; return null; }).catch(()=>{});
}
const hamtaBilder = () => idb('bilder','readonly',st=>st.getAll()).then(x=>(x||[]).sort((p,q)=>q.t-p.t)).catch(()=>[]);
// ==== FLERA OBJEKT ====
// Det objekt man arbetar i ligger i S (som förut). Övriga objekt ligger i ARKIV, sparat dubbelt (localStorage + IndexedDB).
// Vid byte sparas först det nuvarande objektet i arkivet, så att inget kan försvinna om appen stängs mitt i bytet.
const ARKIVNYCKEL = NYCKEL + '.arkiv';
let ARKIV = {};
try { ARKIV = JSON.parse(localStorage.getItem(ARKIVNYCKEL)) || {}; } catch(e){ ARKIV = {}; }
function sparaArkiv(){
  const json = JSON.stringify(ARKIV); let ok=true;
  try{ localStorage.setItem(ARKIVNYCKEL, json); }catch(e){ ok=false; }
  return idb('kv','readwrite',st=>st.put(json,'arkiv')).then(()=>true).catch(()=>{ if(!ok) visaStatus(false); return ok; });
}
const klon = d => JSON.parse(JSON.stringify(d));
function allaObjekt(){ return [S, ...Object.values(ARKIV)]; }
function nyareAn(a, b){ return (a.savedAt||0) > (b.savedAt||0); }
// Lägger ett objekt i arkivet om det är nyare än det som redan finns där (eller i S).
function arkivera(d){
  if (!d || !d.id) return;
  if (d.id === S.id) { if (nyareAn(d, S)) { S = normalisera(d); } return; }
  if (!ARKIV[d.id] || nyareAn(d, ARKIV[d.id]) || (d.savedAt||0)===(ARKIV[d.id].savedAt||0)) ARKIV[d.id] = klon(d);
}
async function bytTillObjekt(nytt, orsak){
  if (sparTimer) sparaNu();
  if (S.avd.length || S.objekt.fastighet) { await bild(orsak||'Före byte av objekt'); ARKIV[S.id] = klon(S); }
  await sparaArkiv();
  S = normalisera(nytt); sparaNu();
  if (ARKIV[S.id]) { delete ARKIV[S.id]; await sparaArkiv(); }
  vy = {sida:'start', avd:null, yta:0, bekr:null};
  if (typeof kartaObjektBytt === 'function') kartaObjektBytt();
  rita();
}
function oppnaObjekt(id){ const d = ARKIV[id]; if (!d) return; return bytTillObjekt(klon(d)).then(()=>toast('Objektet '+(S.objekt.fastighet||'utan namn')+' är öppnat.')); }
function nyttObjekt(){
  const n = standard(); n.fk = klon(S.fk); n.aktiva = klon(S.aktiva); n.separat = klon(S.separat||n.separat); n.objekt.varderare = S.objekt.varderare||'';
  return bytTillObjekt(n).then(()=>toast('Nytt objekt skapat. Det förra finns kvar under Byt objekt.'));
}
async function taBortObjekt(id){
  const d = ARKIV[id]; if (!d) return;
  if ((d.avd||[]).length) await idb('bilder','readwrite',st=>{ st.add({t:Date.now(), orsak:'Före borttagning av objektet '+(d.objekt&&d.objekt.fastighet||''), sammanfattning:sammanfatta(d), data:JSON.stringify(d)}); return null; }).catch(()=>{});
  delete ARKIV[id]; await sparaArkiv(); toast('Objektet är borttaget. Det kan återställas under Inställningar → Återställ tidigare version.');
}
// Säkerhetskopia av alla objekt i en fil.
function kopiaAlla(){ return {typ:'faltstod-alla-objekt', version:1, skapad:Date.now(), aktivt:S.id, objekt:allaObjekt()}; }
function kopiaText(){ return JSON.stringify(kopiaAlla(), null, 1); }
// Läser in en säkerhetskopia (ett objekt eller alla). Ett objekt ersätter bara samma objekt om kopian är nyare. Inget annat tas bort.
async function lasInKopia(d){
  const lista = d && d.typ==='faltstod-alla-objekt' && Array.isArray(d.objekt) ? d.objekt : (d && Array.isArray(d.avd) ? [d] : null);
  if (!lista) throw new Error('fel format');
  await bild('Före inläsning av säkerhetskopia');
  let nya=0, uppd=0, aldre=0;
  for (const o of lista){ if (!o || !Array.isArray(o.avd)) continue; if (!o.id) o.id = ny();
    const finns = o.id===S.id ? S : ARKIV[o.id];
    if (!finns) { nya++; ARKIV[o.id] = klon(o); }
    else if (nyareAn(o, finns)) { uppd++; if (o.id===S.id) { ARKIV['_tmp']=null; delete ARKIV['_tmp']; S = normalisera(o); sparaNu(true); } else ARKIV[o.id] = klon(o); }
    else aldre++;
  }
  await sparaArkiv();
  // Var appen tom öppnas det objekt som var aktivt i kopian.
  if (!S.avd.length && !S.objekt.fastighet) { const mal = (lista.length===1 ? lista[0].id : d.aktivt); if (ARKIV[mal]) await bytTillObjekt(klon(ARKIV[mal])); }
  vy = {sida:'start', avd:null, yta:0, bekr:null}; rita();
  toast(`Säkerhetskopian är inläst: ${nya} nya, ${uppd} uppdaterade${aldre?`, ${aldre} oförändrade (appen hade nyare data)`:''}.`);
}

window.addEventListener('pagehide', ()=>{ if(sparTimer) sparaNu(); });
document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState==='hidden' && sparTimer) sparaNu(); });
let skyddad = null;
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(v=>{skyddad=v; const el=document.getElementById('skyddad'); if(el) el.textContent = v?'ja':'nej (installera appen på hemskärmen)';}).catch(()=>{});
// Vid start: använd den nyaste av localStorage och IndexedDB (om den ena har rensats finns den andra kvar).
idb('kv','readonly',st=>st.get('state')).then(json=>{
  if (!json) { if (S.avd.length) sparaNu(); return; }
  const d = JSON.parse(json);
  if ((d.savedAt||0) > (S.savedAt||0)) { S = Object.assign(standard(), d); S.objekt = Object.assign(standard().objekt, S.objekt); rita(); toast('Data återlästes från reservlagringen.'); }
  else if ((d.savedAt||0) < (S.savedAt||0)) sparaNu();
}).catch(()=>{}).finally(()=>{ bild('Appen öppnades'); });
idb('kv','readonly',st=>st.get('arkiv')).then(json=>{
  const d = json ? JSON.parse(json) : {}; let andrat = false;
  for (const [id,o] of Object.entries(d)) if (id!==S.id && (!ARKIV[id] || nyareAn(o, ARKIV[id]))) { ARKIV[id]=o; andrat=true; }
  if (ARKIV[S.id]) { if (nyareAn(ARKIV[S.id], S)) { S = normalisera(ARKIV[S.id]); sparaNu(true); } delete ARKIV[S.id]; andrat=true; }
  if (andrat || Object.keys(ARKIV).length) sparaArkiv();
  if (vy.sida==='start' || vy.sida==='objekt') rita();
}).catch(()=>{});

// ==== PLATTFORM ====
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
const INSTALLERAD = window.navigator.standalone===true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
let installPrompt = null;
window.addEventListener('beforeinstallprompt', e=>{ e.preventDefault(); installPrompt=e; if(vy.sida==='start') rita(); });
function installRuta(){
  if (INSTALLERAD || location.protocol==='file:') return '';
  const harData = S.avd.length>0;
  if (IOS) return `<section class="msgs" style="margin-bottom:12px"><p><b>Installera appen innan du börjar.</b> Tryck på Dela-knappen i Safari och välj <b>Lägg till på hemskärmen</b>. Öppna sedan appen från hemskärmen. I Safari kan iOS radera sparade data om sidan inte används på 7 dagar. Det händer inte i den installerade appen.</p>${harData?'<p>Data du har matat in här i Safari följer <b>inte</b> med till den installerade appen. Dela en kopia nedan och läs in den i appen (Inställningar → Läs in säkerhetskopia).</p>':''}</section>`;
  if (installPrompt) return `<section class="msgs" style="margin-bottom:12px"><p><b>Installera appen</b> så att den fungerar utan nät och datan skyddas bättre.</p><div class="row" style="margin-top:6px"><button class="pri" data-act="installera">Installera</button></div></section>`;
  return '';
}

// ==== HJÄLP ====
const $ = s => document.querySelector(s);
const esc = v => String(v??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const tal = v => { if (v===''||v==null) return ''; const x = parseFloat(String(v).replace(',','.')); return isNaN(x)?'':x; };
const fmt = (v,d=0) => (v==null||v===''||isNaN(v)) ? '–' : Number(v).toLocaleString('sv-SE',{minimumFractionDigits:d,maximumFractionDigits:d});
const getAvd = () => S.avd.find(a=>a.id===vy.avd);
function toast(t){ const el=document.createElement('div'); el.className='toast'; el.textContent=t; document.body.appendChild(el); setTimeout(()=>el.remove(),2600); }
// Avrunda andelar till heltal som summerar till 100 (som i BM-utskriften).
function heltal100(andel){
  const k = Object.keys(andel).filter(a=>andel[a]!=null);
  const bas = k.map(a=>({a, f:Math.floor(andel[a]), r:andel[a]-Math.floor(andel[a])}));
  let rest = 100 - bas.reduce((s,x)=>s+x.f,0);
  bas.sort((x,y)=>y.r-x.r).forEach(x=>{ if(rest>0){x.f++;rest--;} });
  const ut={}; bas.forEach(x=>ut[x.a]=x.f); return ut;
}
const arSkog = a => SKOGSKODER.includes(a.agoslag);
const agNamn = k => BM_AGOSLAG[k] || k || '';
function res(a){ const r = beraknaAvd(a, S.fk); const m=a.man||{}; r.siYtor = r.si;
  if (tal(m.volym)!=='') r.volym=tal(m.volym); if (tal(m.alder)!=='') r.alder=tal(m.alder); if (tal(m.si)!=='') r.si=tal(m.si);
  if (ARTER.some(x=>tal((m.andel||{})[x])!=='')) ARTER.forEach(x=>{ const v=tal(m.andel[x]); r.andel[x]= v===''||v===0 ? null : v; });
  ARTER.forEach(x=>{ const v=tal((m.dgv||{})[x]); if(v!=='') r.diam[x]=v; });
  r.tot = (r.volym!=null && tal(a.areal)!=='') ? r.volym*tal(a.areal) : null; r.andel100 = heltal100(r.andel);
  r.siArtAuto = dominantArt(a, r); r.siArtEff = a.siArt || r.siArtAuto || 'T';
  if (r.si==null && arSkog(a)) { // Inget SI inskrivet: föreslå automatiskt från provytorna.
    const art = SI_FRAN_BM[r.siArtEff], ya = SI_YTART[art]||art;
    const hojder = ytHojder(a, ya);
    if (art && art!=='bjork' && hojder.length && r.alder!=null) {
      const f = siBerakna(art, Math.max(...hojder), Math.round(r.alder), S.siRegion||'S');
      if (f) { r.si=f.si; r.siAuto=true; r.siArtEff=f.kod; }
    }
  }
  return r; }
// Ythöjder för ett trädslag. Asp och övrigt löv används som reserv för varandra.
function ytHojder(a, ya){
  const h = x => a.ytor.map(y=>tal((y.h||{})[x])).filter(v=>v!==''&&v>0);
  let l = h(ya); if (!l.length && ya==='A') l = h('L'); else if (!l.length && ya==='L') l = h('A'); return l;
}
// Dominerande trädslag på provytorna: störst volym, annars störst grundyta.
function dominantArt(a, r){
  let best='', v=0; for (const x of ARTER){ const w=r.andel[x]||0; if (w>v){ v=w; best=x; } }
  if (best) return best==='A' ? 'L' : best;
  const ga={}; for (const y of a.ytor) for (const x of ARTER){ const g=tal((y.ga||{})[x]); if(g!=='') ga[x]=(ga[x]||0)+g; }
  for (const x of ARTER) if ((ga[x]||0)>v){ v=ga[x]; best=x; }
  return best==='A' ? 'L' : best; // asp har ingen egen SI-kod i BM, redovisas som L
}
const siText = (a,r) => r.si==null ? '' : (r.siArtEff||a.siArt||'') + Math.round(r.si);
const arterMedData = r => ARTER.filter(x=>r.andel[x]>0);

// Mjuka kontroller, samma gränser som Excel-mallens datavalidering.
function varning(falt, v){
  if (v===''||v==null) return '';
  if (falt==='ga' && (v<0||v>50)) return 'Grundyta över 50 m²/ha – stämmer det?';
  if (falt==='h' && (v<4||v>35)) return 'Höjdtabellen gäller 4–35 m. Under 4 m ger volym 0, över 35 m räknas som 35 m.';
  if (falt==='d' && (v<8||v>50)) return 'Diameter under 8 eller över 50 cm – stämmer det?';
  if (falt==='si' && (v<10||v>36)) return 'SI under 10 (impediment) eller över 36 – stämmer det?';
  return '';
}

// ==== VYER ====
let ritaNyckel='';
function rita(){
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on', b.dataset.go===vy.sida || (vy.sida==='avd'&&b.dataset.go==='start')));
  $('#titel').textContent = S.objekt.fastighet || 'Fältstöd';
  $('#undertitel').textContent = vy.sida==='avd' && getAvd() ? 'Avdelning '+(getAvd().nr||'?') : vy.sida==='hjalp' ? 'Instruktion' : vy.sida==='objekt' ? 'Objekt' : vy.sida==='karta' ? 'Karta' : 'Skoglig inventering';
  $('#tillbaka').hidden = vy.sida!=='avd' && vy.sida!=='hjalp' && vy.sida!=='objekt';
  const m = $('main');
  if (vy.sida==='start') m.innerHTML = vStart();
  else if (vy.sida==='avd' && getAvd()) { m.innerHTML = vAvd(); uppdAvd(); }
  else if (vy.sida==='res') m.innerHTML = vRes();
  else if (vy.sida==='inst') { m.innerHTML = vInst(); ritaBilder(); }
  else if (vy.sida==='hjalp') m.innerHTML = vHjalp();
  else if (vy.sida==='objekt') m.innerHTML = vObjekt();
  else if (vy.sida==='karta' && typeof kartaVisa==='function') kartaVisa(m);
  else { vy.sida='start'; return rita(); }
  document.body.classList.toggle('kartlage', vy.sida==='karta');
  const nyckel = vy.sida+'|'+(vy.sida==='avd'?vy.avd:'');
  if (nyckel!==ritaNyckel && vy.sida!=='karta') window.scrollTo(0,0);
  ritaNyckel = nyckel;
}

function vStart(){
  const o=S.objekt;
  const rader = S.avd.map(a=>{
    const r=res(a);
    const meta = [a.areal!==''&&a.areal!=null? fmt(tal(a.areal),2)+' ha':'', a.agoslag!=='1'?agNamn(a.agoslag):'', a.hkl||'', siText(a,r), arSkog(a)? a.ytor.length+' ytor':''].filter(Boolean).join(' · ');
    return `<button class="item" data-avd="${esc(a.id)}"><span class="nr">${esc(a.nr||'?')}</span><span class="meta">${esc(meta)}${r.saknas?'<span class="flag">Data saknas</span>':''}</span><span class="vol">${arSkog(a)&&r.volym!=null?fmt(r.volym)+' <small>m³sk/ha</small>':''}</span></button>`;
  }).join('');
  return `${installRuta()}<section class="card"><div class="row" style="justify-content:space-between;margin-bottom:6px"><h2 style="margin:0">Objekt</h2><button data-go="objekt">Byt objekt${Object.keys(ARKIV).length?' ('+(Object.keys(ARKIV).length+1)+')':''}</button></div><div class="grid">
    <div class="wide"><label for="o-fastighet">Fastighet</label><input id="o-fastighet" data-o="fastighet" value="${esc(o.fastighet)}" placeholder="t.ex. Ekbacken 1:2"></div>
    <div><label for="o-lan">Län</label><select id="o-lan" data-olan>${lanOpt(o)}</select></div>
    <div><label for="o-kommun">Kommun</label><select id="o-kommun" data-o="kommun">${kommunOpt(o)}</select></div>
    <div><label for="o-varderare">Värderare</label><input id="o-varderare" data-o="varderare" value="${esc(o.varderare)}"></div>
    <div><label for="o-faltarbete">Fältarbete</label><input id="o-faltarbete" type="date" data-o="faltarbete" value="${esc(o.faltarbete)}"></div>
  </div></section>
  ${allaObjekt().some(o=>(o.avd||[]).length && (o.savedAt||0) > (o.senastKopia||0)) ? `<section class="msgs" style="margin-bottom:12px"><p><b>Ändringar sedan senaste säkerhetskopia</b>${S.senastKopia?' ('+esc(new Date(S.senastKopia).toLocaleString('sv-SE',{dateStyle:'short',timeStyle:'short'}))+')':' (ingen kopia gjord)'}. Skicka en kopia från enheten så snart du har täckning.</p><div class="row" style="margin-top:6px">${OD_PA && od.behoverInlogg?'<button class="pri" data-act="odLogin">Logga in till OneDrive</button>':''}${OD_PA && !od.behoverInlogg?'<span class="mut">OneDrive: '+esc(od.text)+'</span>':''}<button ${OD_PA?'':'class="pri"'} data-act="dela">Dela kopia</button><button data-act="backup">Ladda ner kopia</button></div></section>`:''}
  <section><div class="row" style="justify-content:space-between;margin:4px 0 8px"><h2 style="margin:0">Avdelningar (${S.avd.length})</h2><button class="pri" data-act="nyAvd">+ Ny avdelning</button></div>
  <div class="list">${rader || '<p class="mut">Inga avdelningar ännu. Lägg till den första med knappen ovan. Första gången? <button class="lank" data-go="hjalp">Läs instruktionen</button>.</p>'}</div></section>`;
}

function vAvd(){
  const a=getAvd();
  const opt=(lista,v)=>lista.map(x=>`<option ${x===v?'selected':''}>${esc(x)}</option>`).join('');
  let h = `<section class="card" id="steg-avd"><h2>1. Avdelning</h2><div class="grid">
    <div><label for="a-nr">Avd nr</label><input id="a-nr" data-a="nr" value="${esc(a.nr)}" inputmode="numeric"></div>
    <div><label for="a-areal">Areal (ha)</label><input id="a-areal" data-a="areal" data-tal value="${esc(a.areal)}" inputmode="decimal"></div>
    <div><label for="a-agoslag">Ägoslag</label><select id="a-agoslag" data-a="agoslag" data-rerender>${Object.entries(BM_AGOSLAG).map(([k,t])=>`<option value="${k}" ${k===a.agoslag?'selected':''}>${esc(t)} (${k})</option>`).join('')}</select></div>`;
  if (arSkog(a)) h += `
    <div><label for="a-hkl">Huggningsklass</label><select id="a-hkl" data-a="hkl">${HKL.map(k=>`<option value="${k}" ${k===a.hkl?'selected':''}>${k?esc(k+' – '+HKLTEXT[k]):''}</option>`).join('')}</select></div>`;
  if (typeof kartaAvdRad==='function') h += kartaAvdRad(a);
  h += `</div><details class="fler" ${arSkog(a)?'':'open'}><summary>${arSkog(a)?'BM-uppgifter, åtgärd och anteckning':'Anmärkning och anteckning'}</summary><div class="grid">`;
  if (arSkog(a)) h += `
    <div><label for="a-terrang">Avstånd terrängtr. (100 m)</label><input id="a-terrang" data-a="terrang" value="${esc(a.terrang)}" inputmode="numeric"></div>
    <div><label for="a-terrKostn">Kostnadsjust. terrängtr.</label><input id="a-terrKostn" data-a="terrKostn" value="${esc(a.terrKostn??'')}" inputmode="numeric"></div>
    <div><label for="a-hkJust">Huggn.kostn. just. (%)</label><input id="a-hkJust" data-a="hkJust" value="${esc(a.hkJust)}" inputmode="numeric"></div>
    <div><label for="a-ungskog">Ungskogskorr.</label><input id="a-ungskog" data-a="ungskog" value="${esc(a.ungskog)}" inputmode="numeric"></div>
    <div><label for="a-tidpAvv">Tidp. för avv. (år)</label><input id="a-tidpAvv" data-a="tidpAvv" value="${esc(a.tidpAvv)}" inputmode="numeric"></div>
    <div class="wide"><label for="a-atgard">Skogsvård / åtgärd (fritext)</label><input id="a-atgard" data-a="atgard" value="${esc(a.atgard)}" placeholder="t.ex. Röjning"></div>`;
  h += `<div class="wide"><label for="a-anmKoder">Anmärkningskoder till BM (högst 5, mellanslag emellan)</label><input id="a-anmKoder" data-a="anmKoder" value="${esc(a.anmKoder)}" inputmode="numeric" placeholder="t.ex. 28 152 24"><div class="mut" style="font-size:13px;margin-top:3px">${ANMKODER}</div></div>
  <div class="wide"><label for="a-anm">Anteckning (fritext, följer inte med till BM)</label><input id="a-anm" data-a="anm" value="${esc(a.anm)}"></div></div></section>`;
  h = h.replace(/<\/div><\/section>$/,'</div></details></section>');
  if (!arSkog(a)) return h + `<p class="mut">Ingen provyteinventering för ägoslaget ${esc(agNamn(a.agoslag))}. Bara areal och anmärkning sparas.</p>` + avdKnappar();
  const m=a.man||{}, harMan=Object.values(m).some(v=>typeof v==='object'?Object.values(v).some(x=>x!==''):v!=='');
  let man = `<details class="card" ${harMan?'open':''}><summary style="font-weight:600;min-height:32px;cursor:pointer">Ange beståndsdata manuellt${harMan?' (används)':''}</summary>
   <p class="mut">Ifyllda värden ersätter det som räknas fram från provytorna, t.ex. för ungskog eller okulär skattning.</p>
   <div class="grid"><div><label for="m-volym">Volym m³sk/ha</label><input id="m-volym" data-m="volym" value="${esc(m.volym??'')}" inputmode="decimal"></div>
   <div><label for="m-alder">Ålder</label><input id="m-alder" data-m="alder" value="${esc(m.alder??'')}" inputmode="numeric"></div>
</div>
   <div class="scroll" style="margin-top:8px"><table class="plot"><thead><tr><th>Trädslag</th><th>Andel %</th><th>Dgv cm</th></tr></thead><tbody>${BM_ORDNING.map(x=>`<tr><td>${esc(ARTNAMN[x])}</td><td><input aria-label="${esc(ARTNAMN[x])} andel" data-m="andel" data-art="${x}" value="${esc((m.andel||{})[x]??'')}" inputmode="numeric"></td><td><input aria-label="${esc(ARTNAMN[x])} dgv" data-m="dgv" data-art="${x}" value="${esc((m.dgv||{})[x]??'')}" inputmode="numeric"></td></tr>`).join('')}</tbody></table></div></details>`;
  // Provytor
  const n=a.ytor.length; if (vy.yta>=n) vy.yta=Math.max(0,n-1);
  const y=a.ytor[vy.yta];
  h += `<div class="steg" role="navigation" aria-label="Hoppa till"><button data-hopp="steg-avd">1 Avd</button><button data-hopp="steg-ytor">2 Ytor</button><button data-hopp="steg-si">3 SI</button><button data-hopp="resultat">4 Bestånd</button></div>`;
  h += `<section class="card" id="steg-ytor"><div class="row" style="justify-content:space-between"><h2 style="margin:0">2. Provytor</h2><button data-act="nyYta" class="pri">+ Ny yta</button></div>
  <div class="chips" id="chips" style="margin-top:10px">${a.ytor.map((yy,i)=>`<button data-yta="${i}" class="${i===vy.yta?'on':''}">${i+1}</button>`).join('')}</div>`;
  if (y){
    h += `<h3>Yta ${vy.yta+1}</h3><div class="scroll"><table class="plot"><thead><tr><th>Trädslag</th><th>Grundyta<br>m²/ha</th><th>Höjd<br>m</th><th>Diam.<br>cm</th></tr></thead><tbody>`;
    for (const art of S.aktiva){
      h += `<tr><td><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:var(--${art});margin-right:6px"></i>${esc(ARTNAMN[art])}</td>`
        + ['ga','h','d'].map(f=>`<td><input aria-label="${esc(ARTNAMN[art])} ${f}" data-y="${f}" data-art="${art}" value="${esc((y[f]||{})[art]??'')}" inputmode="decimal" enterkeyhint="next"></td>`).join('') + `</tr>`;
    }
    h += `</tbody></table></div><div class="grid" style="margin-top:10px">
      <div><label for="y-si">SI (m)</label><input id="y-si" data-y="si" value="${esc(y.si)}" inputmode="decimal"></div>
      <div><label for="y-alder">Ålder (år)</label><input id="y-alder" data-y="alder" value="${esc(y.alder)}" inputmode="numeric"></div>
      <div><label for="y-mark">Markbeskrivning</label><input id="y-mark" data-y="mark" value="${esc(y.mark)}"></div>
      <div><label for="y-skv">Skogsvård</label><input id="y-skv" data-y="skv" value="${esc(y.skv)}"></div>
      <div class="wide"><label for="y-anm">Anm (yta)</label><input id="y-anm" data-y="anm" value="${esc(y.anm)}"></div>${typeof kartaYtaRad==='function'?kartaYtaRad(a,y):''}</div>
      <div id="ytmsg"></div>
      <div class="row" style="margin-top:12px;justify-content:space-between">
        <button data-act="forraYta" ${vy.yta===0?'disabled':''}>‹ Föregående</button>
        ${bekrKnapp('taBortYta','Ta bort yta')}
        <button data-act="nastaYta">${vy.yta===n-1?'+ Ny yta':'Nästa ›'}</button></div>`;
  } else h += `<p class="mut">Inga ytor ännu.</p>`;
  h += `</section>`;
  h += vSiForslag(a) + `<section class="card" id="resultat"></section>` + man;
  return h + avdKnappar();
}
const avdKnappar = () => `<div class="row noprint" style="margin:8px 0 20px">${bekrKnapp('taBortAvd','Ta bort avdelningen')}</div>`;
const bekrKnapp = (act, text) => vy.bekr===act ? `<button class="confirm" data-act="${act}">Bekräfta: ${text.toLowerCase()}</button>` : `<button class="danger" data-bekr="${act}">${text}</button>`;

// Uppdaterar beräknade delar utan att rita om fälten (så fokus och tangentbord står kvar).
function uppdAvd(){
  const a=getAvd(); if(!a||!arSkog(a)) return;
  const r=res(a), box=$('#resultat'); if(!box) return;
  const arts=arterMedData(r);
  box.innerHTML = `<h2>4. Beståndet</h2><div class="big"><div><span class="v">${fmt(r.volym)}</span> <span class="u">m³sk/ha</span></div><div><span class="v" style="font-size:28px">${fmt(r.tot)}</span> <span class="u">m³sk totalt</span></div></div>
   <div class="bar" role="img" aria-label="Trädslagsfördelning">${arts.map(x=>`<span style="width:${r.andel[x]}%;background:var(--${x})"></span>`).join('')}</div>
   <div class="legend">${arts.map(x=>`<span><i style="background:var(--${x})"></i>${esc(ARTNAMN[x])} ${r.andel100[x]}%</span>`).join('') || '<span class="mut">Ingen volym ännu</span>'}</div>
   <div class="kv"><div>SI<b>${esc(siText(a,r))||'–'}${r.siAuto?' <small style="font-weight:400">(förslag)</small>':''}</b></div><div>Ålder<b>${fmt(r.alder)}</b></div><div>Ytor med volym<b>${r.ytorMedVolym} av ${a.ytor.length}</b></div></div>
   ${arts.length?`<div class="scroll" style="margin-top:10px"><table><thead><tr><th>Trädslag</th><th>Andel %</th><th>Dgv cm</th><th>Medelhöjd m</th></tr></thead><tbody>${arts.map(x=>`<tr><td>${esc(ARTNAMN[x])}</td><td>${r.andel100[x]}</td><td>${fmt(r.diam[x])}</td><td>${fmt(r.hojd[x],1)}</td></tr>`).join('')}</tbody></table></div>`:''}
   ${r.saknas?`<div class="msgs"><p>Data saknas: någon yta har grundyta men saknar höjd eller diameter (markerad i orange).</p></div>`:''}`;
  // markera ytor med saknade data
  document.querySelectorAll('#chips button').forEach((b,i)=>b.classList.toggle('bad', !!r.ytor[i]&&r.ytor[i].saknas));
  // varningar för aktuell yta
  const y=a.ytor[vy.yta], msgs=new Set();
  document.querySelectorAll('[data-y]').forEach(inp=>{
    const f=inp.dataset.y, art=inp.dataset.art; if(!['ga','h','d','si'].includes(f)) return;
    const v = art? tal(y[f][art]) : tal(y[f]); let w=varning(f,v);
    if (art && (f==='h'||f==='d') && tal(y.ga[art])>0 && v==='') w = w || 'Grundyta finns men höjd eller diameter saknas.';
    inp.classList.toggle('warn', !!w); if(w) msgs.add(w);
  });
  $('#ytmsg').innerHTML = msgs.size? `<div class="msgs">${[...msgs].map(m=>`<p>${esc(m)}</p>`).join('')}</div>`:'';
  uppdSi();
}

function vRes(){
  const skog=S.avd.filter(arSkog), rs=new Map(S.avd.map(a=>[a.id,res(a)]));
  let areal={}, volTot=0, volArt={}, skogAreal=0;
  for (const a of S.avd){ const ha=tal(a.areal)||0; areal[agNamn(a.agoslag)]=(areal[agNamn(a.agoslag)]||0)+ha; }
  for (const a of skog){ const r=rs.get(a.id), ha=tal(a.areal)||0; skogAreal+=ha; if(r.tot){ volTot+=r.tot; for(const x of ARTER) if(r.andel[x]) volArt[x]=(volArt[x]||0)+r.tot*r.andel[x]/100; } }
  const o=S.objekt;
  const rader = S.avd.map(a=>{ const r=rs.get(a.id), arts=arSkog(a)?arterMedData(r):[];
    return `<tr><td>${esc(a.nr)}${r.saknas?' <span class="flag">!</span>':''}</td><td>${fmt(tal(a.areal),2)}</td><td>${esc(agNamn(a.agoslag))}</td><td>${esc(arSkog(a)?a.hkl||'':'')}</td><td>${esc(arSkog(a)?siText(a,r):'')}</td><td>${arSkog(a)?fmt(r.alder):''}</td><td>${arSkog(a)?fmt(r.volym):''}</td><td>${arSkog(a)?fmt(r.tot):''}</td>
    <td class="sp">${arts.map(x=>`${x} ${r.andel100[x]}`).join('<br>')}</td><td class="sp">${arts.map(x=>fmt(r.diam[x])).join('<br>')}</td><td class="sp">${arts.map(x=>fmt(r.hojd[x],1)).join('<br>')}</td><td class="sp">${esc([a.anmKoder?'Kod '+a.anmKoder:'',a.atgard,a.anm].filter(Boolean).join('. '))}</td></tr>`;}).join('');
  return `<section class="card"><h2>Fältuppgifter</h2><p class="mut" style="margin-top:-4px">${esc([o.fastighet,o.kommun,o.lan].filter(Boolean).join(', '))}${o.faltarbete?' · Fältarbete '+esc(o.faltarbete):''}${o.varderare?' · '+esc(o.varderare):''}</p>
   <div class="big" style="margin:8px 0 4px"><div><span class="v">${fmt(volTot)}</span> <span class="u">m³sk virkesförråd</span></div><div><span class="v" style="font-size:28px">${skogAreal?fmt(volTot/skogAreal):'–'}</span> <span class="u">m³sk/ha skogsmark</span></div></div>
   <div class="legend" style="margin-top:8px">${ARTER.filter(x=>volArt[x]).map(x=>`<span><i style="background:var(--${x})"></i>${esc(ARTNAMN[x])} ${fmt(volArt[x])} m³sk (${fmt(100*volArt[x]/volTot)}%)</span>`).join('')}</div>
   <p class="mut">Areal: ${Object.entries(areal).map(([k,v])=>esc(k)+' '+fmt(v,2)+' ha').join(' · ')||'–'}</p></section>
   <section class="card"><div class="scroll"><table><thead><tr><th>Avd</th><th>Areal ha</th><th>Ägosl</th><th>Hkl</th><th>SI</th><th>Ålder</th><th>m³sk/ha</th><th>m³sk tot</th><th style="text-align:left">Trädsl %</th><th style="text-align:left">Dgv</th><th style="text-align:left">Höjd</th><th style="text-align:left">Åtgärd / anm</th></tr></thead><tbody>${rader||'<tr><td colspan="12" class="mut">Inga avdelningar</td></tr>'}</tbody></table></div>
   <p class="mut">! = data saknas. Volym = medel av ytor med volym (som i Excel-mallen). Dgv = volymvägd medeldiameter.</p></section>
   <section class="card noprint"><h2>Till BM-win</h2>${(()=>{const d=bmData(); return d.fel.length?`<div class="msgs">${d.fel.map(x=>`<p>${esc(x)}</p>`).join('')}</div>`:'';})()}
    <p class="mut">Körningsnummer: ${esc((tolkaKorning(S.objekt.bmNr)||{}).visa||'inte angivet (Inställningar)')}. Avdelningsfilen innehåller fältuppgifterna. Huvudfilen innehåller objektuppgifter och standardvärden för prislistor och kalkylräntor.</p>
    <div class="row"><button class="pri" data-act="bmZip">Alla BM-filer (zip)</button></div><p class="mut">Zip-filen innehåller D- och M-filerna (.00A och .00E) för körningen. Packa upp dem i BM-win:s datamapp, där körningarna ligger. Då visas körningen i BM-win under Välj körningsnummer. Använd ett körningsnummer som inte redan finns i BM-win.</p></section>
   ${typeof kartaResKort==='function'?kartaResKort():''}
   <section class="card noprint"><h2>Exportera</h2><div class="row">
    <button class="pri" data-act="csvAvd">Avdelningar (CSV)</button><button data-act="csvYtor">Ytdata (CSV)</button><button data-act="skrivut">Skriv ut / PDF</button></div>
    <p class="mut">CSV-filerna öppnas direkt i svenskt Excel (semikolon, decimalkomma).</p></section>`;
}

function vInst(){
  const fkOpt = v => FORMKLASSER.map(f=>`<option value="${f}" ${f===v?'selected':''}>${fmt(f,2)}</option>`).join('');
  return `<section class="card"><h2>Formklasser</h2><p class="mut" style="margin-top:-4px">Volym = grundyta × formhöjd. Grov hjälp (Praktisk skogshandbok): gles/dålig tall 0,65 gran 0,55–0,60 · medelgod tall 0,70 gran 0,65 · mycket god tall 0,75 gran 0,70.</p>
   <div class="grid">${ARTER.map(x=>`<div><label for="fk-${x}">${esc(ARTNAMN[x])}</label><select id="fk-${x}" data-fk="${x}">${fkOpt(S.fk[x])}</select></div>`).join('')}</div></section>
   <section class="card"><h2>Trädslag i fältformuläret</h2><div class="row">${ARTER.map(x=>`<label style="display:flex;align-items:center;gap:6px;font-size:16px;color:var(--ink);min-height:44px;margin-right:10px"><input type="checkbox" style="width:22px;min-height:22px" data-aktiv="${x}" ${S.aktiva.includes(x)?'checked':''}>${esc(ARTNAMN[x])} (${x})</label>`).join('')}</div></section>
   <section class="card"><h2>Trädslag som redovisas separat i BM</h2><p class="mut" style="margin-top:-4px">Tall och gran redovisas alltid separat. Trädslag utan bock läggs ihop med Löv (L) vid export. BM tar högst 4 trädslag per avdelning. Finns det fler läggs de minsta lövslagen i Löv.</p>
   <div class="row">${['B','C','E','F'].map(x=>`<label style="display:flex;align-items:center;gap:6px;font-size:16px;color:var(--ink);min-height:44px;margin-right:10px"><input type="checkbox" style="width:22px;min-height:22px" data-separat="${x}" ${(S.separat||{})[x]?'checked':''}>${esc(ARTNAMN[x])} (${x})</label>`).join('')}</div></section>
   <section class="card"><h2>BM-win</h2><div class="grid">
    <div><label for="o-bmNr">Körningsnummer (som i BM-win)</label><input id="o-bmNr" data-o="bmNr" value="${esc(S.objekt.bmNr)}" placeholder="t.ex. 14-6-0002/00"><div class="mut" id="bmNr-tolk" style="font-size:13px">${esc(korningText(S.objekt.bmNr))}</div></div>
    <div><label for="o-lanKod">Länsbokstav</label><input id="o-lanKod" data-o="lanKod" value="${esc(S.objekt.lanKod)}" placeholder="sätts av länet"></div>
    <div><label for="o-lansdel">Länsdel</label><input id="o-lansdel" data-o="lansdel" value="${esc(S.objekt.lansdel)}" inputmode="numeric"></div>
    <div><label for="o-kartunderlag">Kartunderlag</label><input id="o-kartunderlag" data-o="kartunderlag" value="${esc(S.objekt.kartunderlag)}"></div>
    <div><label for="o-forsamling">Församling</label><input id="o-forsamling" data-o="forsamling" value="${esc(S.objekt.forsamling)}"></div>
    <div><label for="o-vardtidp">Värderingstidpunkt</label><input id="o-vardtidp" type="date" data-o="vardtidp" value="${esc(S.objekt.vardtidp)}"></div></div></section>
   <section class="card"><h2>Säkerhetskopia</h2><p class="mut" style="margin-top:-4px">Data sparas vid varje ändring på två ställen i enheten. Skyddad lagring: <b id="skyddad">${skyddad===true?'ja':skyddad===false?'nej (installera appen på hemskärmen)':'kontrolleras…'}</b>. Senaste kopia som lämnat enheten: <b>${S.senastKopia?esc(new Date(S.senastKopia).toLocaleString('sv-SE',{dateStyle:'short',timeStyle:'short'})):'ingen'}</b>.</p>
   <div class="row"><button class="pri" data-act="dela">Dela kopia (e-post, OneDrive…)</button><button data-act="backup">Ladda ner kopia</button><label class="row" style="margin:0"><span style="display:inline-flex;align-items:center;min-height:44px;padding:8px 14px;border:1.5px solid var(--line);border-radius:8px;color:var(--ink);font-size:16px;cursor:pointer">Läs in säkerhetskopia</span><input type="file" accept=".json,application/json" data-act-file="import" hidden></label></div></section>
   ${odRuta()}
   <section class="card"><h2>Återställ tidigare version</h2><p class="mut" style="margin-top:-4px">Appen sparar automatiskt de senaste 60 versionerna i enheten: var 5:e minut när du arbetar, när appen öppnas och före varje borttagning eller inläsning. När du återställer sparas nuvarande läge först, så inget försvinner.</p><div id="bilder" class="mut">Läser…</div></section>
   <section class="card"><h2>Objekt</h2><p class="mut" style="margin-top:-4px">Du kan ha flera objekt i appen och byta mellan dem. Säkerhetskopian innehåller alla objekt.</p><div class="row"><button class="pri" data-act="nyttObjekt">+ Nytt objekt</button><button data-go="objekt">Byt objekt</button>${bekrKnapp('rensa','Ta bort det här objektet')}</div></section>
   <p class="mut">Fältstöd v21 · fungerar utan nät när sidan har öppnats en gång.</p>`;
}

function korningText(v){ if(!v) return 'Län-länsdel-löpnummer/version'; const k=tolkaKorning(v); return k ? 'Filer: D'+k.nr+'.'+k.ver+'A och .'+k.ver+'E' : 'Skriv som i BM-win, t.ex. 14-6-0002/00'; }

// ==== OBJEKTLISTA ====
function vObjekt(){
  const tid = t => t ? new Date(t).toLocaleString('sv-SE',{dateStyle:'short',timeStyle:'short'}) : '–';
  const rad = (o, aktiv) => `<div class="item" style="display:block;cursor:default"><div class="row" style="justify-content:space-between;align-items:flex-start;gap:8px">
     <div style="min-width:0"><b>${esc(o.objekt.fastighet||'Utan namn')}</b>${aktiv?' <span class="flag" style="background:var(--g);color:#fff">Öppet nu</span>':''}<br>
     <span class="mut" style="font-size:14px">${esc([o.objekt.kommun, sammanfatta(o)].filter(Boolean).join(' · '))}<br>Senast ändrat ${esc(tid(o.savedAt))}${(o.avd||[]).length && (o.savedAt||0)>(o.senastKopia||0)?' · <b>ej kopierat</b>':''}</span></div>
     ${aktiv?'':`<div class="row" style="gap:6px;flex-wrap:nowrap"><button class="pri" data-act="oppnaObjekt" data-id="${esc(o.id)}">Öppna</button>${vy.bekr==='taBortObjekt:'+o.id?`<button class="confirm" data-act="taBortObjekt" data-id="${esc(o.id)}">Bekräfta</button>`:`<button class="danger" data-act="taBortObjekt" data-id="${esc(o.id)}" aria-label="Ta bort">Ta bort</button>`}</div>`}</div></div>`;
  const ovriga = Object.values(ARKIV).sort((p,q)=>(q.savedAt||0)-(p.savedAt||0));
  return `<section class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Objekt i appen (${ovriga.length+1})</h2><button class="pri" data-act="nyttObjekt">+ Nytt objekt</button></div>
   <p class="mut">Tryck <b>Öppna</b> för att arbeta i ett annat objekt. Det du gjort i det öppna objektet sparas först, och du kan hoppa tillbaka när som helst.</p></section>
   <div class="list">${rad(S,true)}${ovriga.map(o=>rad(o,false)).join('')}</div>
   <p class="mut" style="margin-top:12px">Dela kopia skickar alla objekt i en fil. Ett borttaget objekt kan återställas under Inställningar → Återställ tidigare version.</p>`;
}

// ==== LÄN OCH KOMMUN ====
const ALLA_KOMMUNER = LAN.flatMap(l=>l[2].map(k=>[k,l])).sort((x,y)=>x[0].localeCompare(y[0],'sv'));
function lanFor(o){
  const t=String(o.lan||'').trim().toLowerCase();
  return LAN.find(l=>l[0]===String(o.lanKod||'').trim().toUpperCase()) || (t && LAN.find(l=>l[1].toLowerCase().startsWith(t.replace(/s? län$/,'')))) || null;
}
function lanOpt(o){ const l=lanFor(o);
  return `<option value="">Välj län…</option>`+LAN.map(x=>`<option value="${x[0]}" ${l&&l[0]===x[0]?'selected':''}>${esc(x[1])} (${x[0]})</option>`).join(''); }
function kommunOpt(o){ const l=lanFor(o), lista = l ? l[2] : ALLA_KOMMUNER.map(x=>x[0]), v=o.kommun||'';
  return `<option value="">${l?'Välj kommun…':'Välj kommun (eller län först)…'}</option>`
    + (v && !lista.includes(v) ? `<option value="${esc(v)}" selected>${esc(v)}</option>` : '')
    + lista.map(k=>`<option ${k===v?'selected':''}>${esc(k)}</option>`).join(''); }
function sattLan(l){ const o=S.objekt; o.lan = l ? l[1] : ''; o.lanKod = l ? l[0] : '';
  const lk=document.getElementById('o-lanKod'); if(lk) lk.value=o.lanKod; }

// ==== HJÄLP ====
function vHjalp(){
  const st=(t,inner,open)=>`<details class="card hjalp" ${open?'open':''}><summary>${t}</summary>${inner}</details>`;
  return `<section class="card"><h2>Så använder du Fältstöd</h2><p class="mut" style="margin:0">Appen ersätter Excel-mallen för relaskopinventering. Allt du skriver sparas direkt i telefonen och fungerar utan täckning. Tryck på en rubrik för att läsa mer.</p><div class="row noprint" style="margin-top:10px"><button data-act="pdf">Instruktion som PDF</button></div></section>
  ${st('1. Installera appen (gör detta först)',`
   <p><b>iPhone och iPad:</b> Öppna länken i <b>Safari</b>. Tryck på dela-knappen (fyrkant med pil uppåt) och välj <b>Lägg till på hemskärmen</b>. Öppna sedan alltid appen från ikonen på hemskärmen.</p>
   <p><b>Android:</b> Öppna länken i Chrome. Tryck på menyn (tre prickar) och välj <b>Installera app</b> eller <b>Lägg till på startskärmen</b>.</p>
   <p><b>Dator:</b> Öppna länken i Chrome eller Edge och klicka på installera-ikonen i adressfältet.</p>
   <p class="mut">Varför? I Safari kan iPhone radera sparad data från webbsidor efter 7 dagar utan besök. Appen på hemskärmen är skyddad. Data i Safari och i hemskärmsappen är dessutom helt skilda åt, så använd bara hemskärmsappen. Öppna den en gång med täckning, sedan fungerar den utan nät.</p>`, true)}
  ${st('2. Objekt: starta nytt och byt mellan flera',`
   <ol><li>Tryck <b>Byt objekt</b> på startsidan och sedan <b>+ Nytt objekt</b>. Objektet du arbetade i sparas och finns kvar i listan.</li>
   <li>Skriv fastighet, välj <b>län</b> och sedan <b>kommun</b> i listorna, och fyll i värderare och datum.</li>
   <li>Du kan ha flera objekt i gång samtidigt. Under <b>Byt objekt</b> trycker du <b>Öppna</b> på det objekt du vill arbeta i. Allt du gjort i det öppna objektet sparas först.</li>
   <li>När ett objekt är klart och kopierat kan du ta bort det i listan (två tryck). Det går att återställa under Inställningar → Återställ tidigare version.</li>
   <li>Under <b>Inställningar</b>: välj formklass per trädslag, vilka trädslag som ska synas i formuläret och vilka som redovisas separat i BM. Ek och bok bör ofta redovisas separat.</li></ol>`)}
  ${st('3. Lägg upp avdelningar',`
   <ol><li>Tryck <b>+ Ny avdelning</b>. Fyll i avdelningsnummer, areal och ägoslag.</li>
   <li>För skogsmark: välj huggningsklass och fyll i de BM-uppgifter du behöver (terrängtransport, kostnadsjusteringar, ungskogskorrektion, anmärkningskoder).</li>
   <li>För myr, berg, åker med mera räcker areal. Då visas inga provytor.</li>
   <li>Pilen <b>‹</b> uppe till vänster tar dig tillbaka till listan.</li></ol>`)}
  ${st('4. Mät provytor',`
   <ol><li>Fyll i per trädslag: <b>grundyta</b> (m²/ha från relaskopet), <b>höjd</b> (m) och <b>diameter</b> (cm).</li>
   <li>Tryck <b>Nästa ›</b> eller <b>+ Ny yta</b> för nästa provyta. Siffrorna överst visar vilken yta du står på, och du kan trycka på dem för att hoppa tillbaka.</li>
   <li>Ålder och SI kan skrivas in på ytan. Avdelningen får medelvärdet av ytorna.</li>
   <li>Sammanställningen (volym/ha, trädslagsandelar, Dgv, medelhöjd) räknas om direkt och visas under <b>4. Beståndet</b>. Knapparna <b>1 Avd · 2 Ytor · 3 SI · 4 Bestånd</b> högst upp tar dig direkt dit. <b>Data saknas</b> betyder att en yta har grundyta men saknar höjd eller diameter.</li>
   <li>Ungskog eller okulär skattning: öppna <b>Ange beståndsdata manuellt</b>. Det du skriver där ersätter de beräknade värdena.</li></ol>`)}
  ${st('5. Få förslag på ståndortsindex (SI)',`
   <ol><li><b>SI föreslås automatiskt.</b> Appen tar provytornas dominerande trädslag (störst volym), den högsta ythöjden för trädslaget och avdelningens ålder. Förslaget visas med "(förslag)" under 4. Beståndet och följer med till BM. Det räknas om när du lägger till fler ytor.</li>
   <li>Vill du använda ett annat trädslag väljer du det under <b>SI-trädslag</b> i rutan <b>3. Ståndortsindex</b>. Välj <b>Auto</b> för att gå tillbaka till det automatiska valet.</li>
   <li>Har du mätt <b>övre höjd</b> (medelhöjden för de grövsta träden) eller ålder närmare kan du fylla i dem under Förslag från övre höjd och ålder och trycka <b>Använd</b>.</li>
   <li>Tall, gran, ek och bok anges med <b>total ålder</b> och ger SI vid 100 år. Björk anges med <b>brösthöjdsålder</b> (årsringar i brösthöjd) och ger SI vid 50 år, så för björk måste du fylla i åldern själv. Asp och al ger SI vid 50 år.</li>
   <li>Ett eget värde i <b>Avdelningens SI</b> går alltid före förslaget. Töm fältet för att få förslaget igen.</li></ol>`)}
  ${st('6. Skicka säkerhetskopia (varje dag)',`
   <p>Allt sparas automatiskt i enheten, men om telefonen tappas bort finns datan bara där. <b>Skicka därför en kopia minst en gång per dag</b> när du har täckning. Kopian innehåller alla objekt i appen.</p>
   <ol><li>Tryck <b>Dela kopia</b> (gul ruta på startsidan, eller under Inställningar).</li>
   <li>Välj e-post till dig själv, eller <b>Spara i Filer</b> → OneDrive.</li></ol>
   <p>Den gula rutan visas så länge det finns ändringar som inte har kopierats.</p>
   <p><b>Återställa:</b> under Inställningar → <b>Läs in säkerhetskopia</b> väljer du kopian (.json). Under <b>Återställ tidigare version</b> finns också appens egna automatiska versioner om något har gått fel.</p>`)}
  ${st('7. Resultat och export till BM-win',`
   <ol><li>Fliken <b>Resultat</b> visar fältuppgifterna för hela objektet, som BM:s rapport R10.</li>
   <li>Fyll i <b>körningsnummer</b> under Inställningar → BM-win, skrivet som i BM-win (till exempel 14-6-0002/00). Använd ett nummer som inte redan finns i BM-win. Länsbokstaven sätts av länet du valt.</li>
   <li>Tryck <b>Alla BM-filer (zip)</b> under Resultat → Till BM-win och skicka zip-filen till datorn, till exempel via e-post eller OneDrive.</li><li>Packa upp filerna i <b>BM-win:s datamapp</b>, samma mapp som dina andra körningar ligger i (filer som D1460001.00A). Då visas körningen i BM-win under <b>Välj körningsnummer</b>.</li>
   <li>Röda meddelanden ovanför knapparna visar vad som saknas, till exempel areal eller ålder.</li>
   <li>CSV-filerna öppnas i Excel, och <b>Skriv ut / PDF</b> ger en utskrift av fältuppgifterna.</li></ol>`)}
  ${typeof kartaHjalp==='function'?kartaHjalp(st):''}
  ${st('Bra att veta',`
   <ul><li>Uppe till höger står <b>Sparat</b> och klockslag. Står det <b>EJ SPARAT!</b> ska du skicka en kopia direkt.</li>
   <li>Appen uppdateras automatiskt nästa gång du öppnar den med täckning.</li>
   <li>Byter du telefon: skicka en kopia från den gamla och läs in den i den nya.</li>
   <li>Ta bort och Rensa kräver två tryck, så att inget raderas av misstag.</li></ul>`)}`;
}

// ==== SI-FÖRSLAG ====
// Trädslag i förslaget: T/G med Hägglund (standard) eller SLU 2013; övriga med SLU 2013 (Johansson m.fl., Fakta Skog 14/2013).
const SI_ARTER = [['T','Tall'],['G','Gran'],['bjork','Björk'],['asp','Asp'],['klibbal','Klibbal'],['graal','Gråal'],['ek','Ek'],['bok','Bok'],['contorta','Contorta'],['hybridasp','Hybridasp'],['poppel','Poppel']];
const SI_YTART = {T:'T',G:'G',bjork:'B',asp:'A',klibbal:'L',graal:'L',ek:'E',bok:'F',contorta:'C',hybridasp:'L',poppel:'L'};
const SI_FRAN_BM = {T:'T',G:'G',B:'bjork',L:'asp',E:'ek',F:'bok',C:'contorta'};
function siIndata(a){
  const si = a.siInd || {}, r = res(a);
  let art = si.art || SI_FRAN_BM[a.siArt || r.siArtAuto] || 'T';
  const ya = SI_YTART[art] || art, bh = art==='bjork';
  const hojder = ytHojder(a, ya);
  return {art, bh, h: si.h??'', hFor: hojder.length ? Math.max(...hojder) : '', alder: si.alder??'', alderFor: (!bh && r.alder!=null) ? Math.round(r.alder) : ''};
}
function vSiForslag(a){
  const d = siIndata(a), reg = S.siRegion||'S';
  const m=a.man||{}, r0=res(a);
  return `<section class="card" id="steg-si"><h2>3. Ståndortsindex (SI)</h2>
   <div class="grid"><div><label for="a-siArt">SI-trädslag</label><select id="a-siArt" data-a="siArt" data-rerender><option value="" ${!a.siArt?'selected':''}>Auto${r0.siArtAuto?' ('+r0.siArtAuto+')':''}</option>${['T','G','B','L','C','E','F'].map(x=>`<option ${x===a.siArt?'selected':''}>${x}</option>`).join('')}</select></div>
   <div><label for="m-si">Avdelningens SI (m)</label><input id="m-si" data-m="si" value="${esc(m.si??'')}" inputmode="decimal" placeholder="${esc(r0.siYtor!=null?fmt(r0.siYtor):'')}"></div></div>
   <p class="mut" id="si-kalla" style="margin:6px 0 12px"></p>
   <h3 style="margin:8px 0 4px">Förslag från övre höjd och ålder</h3>
   <p class="mut" style="margin-top:0">Övre höjd = medelhöjden för de 100 grövsta träden per hektar. Tomma fält fylls från ytorna. Tall, gran, ek och bok ger SI vid 100 år, björk, asp och al vid 50 år.</p>
   <div class="grid"><div><label for="si-art">Trädslag</label><select id="si-art" data-si="art">${SI_ARTER.map(([k,n])=>`<option value="${k}" ${d.art===k?'selected':''}>${n}</option>`).join('')}</select></div>
   <div><label for="si-h">Övre höjd (m)</label><input id="si-h" data-si="h" value="${esc(d.h)}" placeholder="${esc(d.hFor)}" inputmode="decimal"></div>
   <div><label for="si-alder" id="si-alder-lbl">${d.bh?'Brösthöjdsålder (år)':'Total ålder (år)'}</label><input id="si-alder" data-si="alder" value="${esc(d.alder)}" placeholder="${esc(d.alderFor)}" inputmode="numeric"></div>
   <div id="si-reg-ruta"><label for="si-reg">Kurvor för tall/gran</label><select id="si-reg" data-sireg><option value="S" ${reg==='S'?'selected':''}>Hägglund, södra Sv.</option><option value="N" ${reg==='N'?'selected':''}>Hägglund, norra Sv.</option><option value="2013" ${reg==='2013'?'selected':''}>SLU 2013 (nya kurvor)</option></select></div></div>
   <div id="si-ut" style="margin-top:10px"></div></section>`;
}
function siBerakna(art, h, al, reg){
  if ((art==='T'||art==='G') && reg!=='2013'){
    const r = siForslag(art==='T' ? 'T' : (reg==='N' ? 'Gn' : 'Gs'), h, al, S.siLat||63);
    return r && isFinite(r.h100) ? {si:r.h100, ref:100, kod:art, kalla:'Hägglunds kurvor'} : null;
  }
  const r = si2013(art==='T'?'tall':art==='G'?'gran':art, h, al);
  return r ? {si:r.si, ref:r.ref, kod:r.kod, kalla:'SLU:s kurvor 2013'} : null;
}
function uppdSi(){
  const a=getAvd(), ut=document.getElementById('si-ut'); if(!a||!ut) return;
  const d=siIndata(a), h = d.h!==''?d.h:d.hFor, al = d.alder!==''?d.alder:d.alderFor;
  const rr0=res(a), msi=tal((a.man||{}).si), kalla=document.getElementById('si-kalla'), msiEl=document.getElementById('m-si');
  if (msiEl){ msiEl.placeholder = rr0.siYtor!=null ? fmt(rr0.siYtor) : ''; }
  const eff=rr0.siArtEff||'', artNamn={T:'tall',G:'gran',B:'björk',L:'asp och övriga löv',C:'contorta',E:'ek',F:'bok'};
  if (kalla) kalla.textContent = msi!=='' ? `SI ${eff}${fmt(msi)} är inskrivet och används. Du kan ändra värdet när som helst${rr0.siYtor!=null?', eller tömma fältet för att använda medel av ytornas SI ('+fmt(rr0.siYtor)+')':', eller tömma fältet för att få automatiskt förslag'}.`
    : rr0.siYtor!=null ? `Medel av SI på ytorna (${eff}${fmt(rr0.siYtor)}) används. Skriv in ett värde för att ändra.`
    : rr0.siAuto ? `${eff}${Math.round(rr0.si)} föreslås automatiskt från ytornas ${artNamn[a.siArt||rr0.siArtAuto]||''}${a.siArt?' (valt SI-trädslag)':''} och används, även i BM-exporten. Skriv in ett eget värde eller byt SI-trädslag för att ändra.`
    : (rr0.siArtEff==='B' ? 'Björk behöver brösthöjdsålder. Fyll i den i förslaget nedan och tryck Använd.' : 'Inget SI ännu. Fyll i höjd och ålder på ytorna, så föreslås SI automatiskt.');
  const ph=document.getElementById('si-h'), pa=document.getElementById('si-alder'), lb=document.getElementById('si-alder-lbl'), rr=document.getElementById('si-reg-ruta');
  if(ph) ph.placeholder=d.hFor; if(pa) pa.placeholder=d.alderFor; if(lb) lb.textContent = d.bh?'Brösthöjdsålder (år)':'Total ålder (år)';
  if(rr) rr.style.display = (d.art==='T'||d.art==='G') ? '' : 'none';
  const r = (h!==''&&al!=='') ? siBerakna(d.art, h, al, S.siRegion||'S') : null;
  if (!r) { ut.innerHTML = `<p class="mut">Ange övre höjd (minst 2 m) och ${d.bh?'brösthöjdsålder, dvs. årsringar i brösthöjd,':'total ålder'} (minst 8 år).</p>`; return; }
  const si = Math.round(r.si), kod = r.kod + si, nuv = msi!=='' ? Math.round(msi) : rr0.si!=null ? Math.round(rr0.si) : null, sammaSom = nuv===si && eff===r.kod, namn = (SI_ARTER.find(x=>x[0]===d.art)||[])[1]||'';
  const varn = [];
  if (al>120 || al<15) varn.push('Kurvorna är osäkra vid ålder under 15 eller över 120 år.');
  if (d.art==='bjork' && al<20) varn.push('Björkkurvan är osäker i mycket unga bestånd.');
  if (d.art==='bjork') varn.push('Björk anges som höjd vid 50 år (H50) med brösthöjdsålder, som i Skogsstyrelsens boniteringshandledning.');
  else if (r.ref===50) varn.push(`SI anges som höjd vid 50 år (H50), som i Skogskunskaps kalkylator.`);
  if (r.kod==='L') varn.push(`BM-win har ingen egen kod för ${namn.toLowerCase()}, så det redovisas som L (övrigt löv).`);
  ut.innerHTML = `<div class="big"><div><span class="v">${esc(kod)}</span> <span class="u">förslag (${fmt(r.si,1)} m vid ${r.ref} år, ${esc(fmt(h,1))} m vid ${esc(String(al))} år, ${r.kalla})</span></div></div>${varn.map(v=>`<p class="mut">${esc(v)}</p>`).join('')}
    <div class="row" style="margin-top:8px">${sammaSom?`<span class="mut">✓ ${esc(kod)} används${msi===''&&rr0.siAuto?' automatiskt':''}.</span>`:`<button class="pri" data-act="siAnvand" data-sival="${si}" data-siart="${r.kod}">Använd ${esc(kod)}${nuv!=null?' (ersätter '+esc(eff+nuv)+')':''}</button>`}</div>`;
}

// ==== EXPORT ====
const csvTal = (v,d) => (v==null||v===''||isNaN(v)) ? '' : Number(v).toFixed(d).replace('.',',');
const csvTxt = v => { const s=String(v??''); return /[;"\n]/.test(s)? '"'+s.replace(/"/g,'""')+'"' : s; };
// På iPhone/iPad (särskilt installerad app) fungerar nedladdning dåligt – där används delningsmenyn (Spara i Filer, Mail, OneDrive).
function sparaFil(namn, delar, mime){
  const blob = new Blob(delar, {type:mime});
  if (IOS && navigator.canShare) { const f = new File([blob], namn, {type:mime});
    if (navigator.canShare({files:[f]})) return navigator.share({files:[f], title:namn}).then(()=>true).catch(e=>{ if(e&&e.name!=='AbortError') toast('Delningen misslyckades.'); return false; }); }
  const url = URL.createObjectURL(blob), l = document.createElement('a');
  l.href=url; l.download=namn; document.body.appendChild(l); l.click(); l.remove(); setTimeout(()=>URL.revokeObjectURL(url),4000);
  return Promise.resolve(true);
}
function ladda(namn, text, typ){
  return sparaFil(namn, [typ==='csv'?'\ufeff'+text:text], typ==='csv'?'text/csv':'application/json');
}
const filnamn = (del, ext) => ((S.objekt.fastighet||'objekt').replace(/[^\wåäöÅÄÖ\-]+/g,'_'))+'_'+del+'_'+idag()+'.'+ext;
function csvAvd(){
  const h=['Avd','Areal_ha','Agoslag_kod','Agoslag','Hkl','SI','Alder','Volym_m3sk_ha','Volym_m3sk_tot','Terrang','Huggn_kostn_just_pct','Atgard','Anm','Ytor','Data_saknas'];
  ARTER.forEach(x=>h.push(x+'_andel_pct',x+'_dgv_cm',x+'_hojd_m'));
  const rows=S.avd.map(a=>{ const r=res(a), sk=arSkog(a);
    const v=[a.nr,csvTal(tal(a.areal),2),a.agoslag,agNamn(a.agoslag),sk?a.hkl:'',sk?siText(a,r):'',sk?csvTal(r.alder,0):'',sk?csvTal(r.volym,0):'',sk?csvTal(r.tot,0):'',sk?a.terrang:'',sk?a.hkJust:'',sk?a.atgard:'',a.anm,sk?a.ytor.length:'',r.saknas&&sk?'Ja':''].map(csvTxt);
    ARTER.forEach(x=>v.push(sk&&r.andel[x]?r.andel100[x]:'', sk?csvTal(r.diam[x],0):'', sk?csvTal(r.hojd[x],1):''));
    return v.join(';'); });
  ladda(filnamn('avdelningar','csv'), [h.join(';'),...rows].join('\r\n'), 'csv');
}
function csvYtor(){
  const h=['Avd','Yta','SI','Alder','Mark','Skogsvard','Anm'];
  ARTER.forEach(x=>h.push(x+'_grundyta',x+'_hojd',x+'_diameter',x+'_volym_m3sk_ha'));
  const rows=[];
  S.avd.filter(arSkog).forEach(a=>{ const r=res(a); a.ytor.forEach((y,i)=>{
    const v=[a.nr,i+1,csvTal(tal(y.si),1),csvTal(tal(y.alder),0),y.mark,y.skv,y.anm].map(csvTxt);
    ARTER.forEach(x=>v.push(csvTal(tal(y.ga[x]),1),csvTal(tal(y.h[x]),1),csvTal(tal(y.d[x]),0),r.ytor[i].vol[x]?csvTal(r.ytor[i].vol[x],1):''));
    rows.push(v.join(';')); }); });
  ladda(filnamn('ytdata','csv'), [h.join(';'),...rows].join('\r\n'), 'csv');
}

function bmData(){
  const fel=[]; let tot=0;
  const rader = [...S.avd].sort((x,y)=>(parseInt(x.nr)||0)-(parseInt(y.nr)||0)).map((a,i)=>{
    const r=res(a), sk=arSkog(a); tot += tal(a.areal)||0;
    if (!BM_AGOSLAG[a.agoslag]) fel.push(`Avd ${a.nr}: ägoslag saknas.`);
    if (!(parseInt(a.nr)>0)) fel.push(`En avdelning saknar nummer.`);
    let arter = [];
    if (sk){ const m = bmArter(arterMedData(r).map(x=>({art:x, andel:r.andel[x], dgv:r.diam[x]})), S.separat||{});
      const a100 = heltal100(Object.fromEntries(m.arter.map(x=>[x.art,x.andel])));
      arter = m.arter.map(x=>({art:x.art, andel:a100[x.art], dgv:x.dgv}));
      if (m.sammanslagna.length) fel.push(`Avd ${a.nr}: BM tar högst 4 trädslag. ${m.sammanslagna.map(x=>ARTNAMN[x]).join(', ')} läggs i Löv.`); }
    if (sk && r.saknas) fel.push(`Avd ${a.nr}: data saknas på någon provyta.`);
    const anm = String(a.anmKoder||'').split(/[\s,;]+/).filter(Boolean);
    if (anm.length>5) fel.push(`Avd ${a.nr}: högst 5 anmärkningskoder, resten utelämnas.`);
    return bmRad({nr:a.nr, areal:tal(a.areal), agoslag:a.agoslag, terrang:a.terrang, terrKostn:a.terrKostn, si:siText(a,r), ungskog:a.ungskog, alder:r.alder, hkl:a.hkl, volym:r.volym, tidpAvv:a.tidpAvv, hkJust:a.hkJust, arter, anm, fig:i+1});
  });
  return {rader, fel, tot};
}
function latin1(text){ const b=new Uint8Array(text.length); for(let i=0;i<text.length;i++){ const c=text.charCodeAt(i); b[i]= c<256 ? c : 63; } return b; }
function bmExport(del){
  const k=tolkaKorning(S.objekt.bmNr);
  if (!k){ toast('Ange körningsnummer som i BM-win, t.ex. 14-6-0002/00, under Inställningar först.'); return; }
  const d=bmData(), o=Object.assign({},S.objekt,{bmNr:k.nr, bmVer:k.ver});
  const A=latin1(d.rader.join('\r\n')+'\r\n'), E=latin1(bmHuvud(o, d.tot)+'\r\n'), ext='.'+k.ver;
  if (del==='zip') sparaFil('BM_'+k.nr+'_'+k.ver+'.zip', zipFiler([['D'+k.nr+ext+'A',A],['D'+k.nr+ext+'E',E],['M'+k.nr+ext+'A',A],['M'+k.nr+ext+'E',E]]), 'application/zip');
  else sparaFil('D'+k.nr+ext+del, [del==='A'?A:E], 'application/octet-stream');
}

// PDF:en hämtas (från cachen utan nät). På iPhone/iPad öppnas delningsmenyn, där den kan visas, sparas i Filer eller skrivas ut.
async function oppnaPdf(){
  let r=null; try{ r = await fetch('instruktion.pdf'); }catch(e){}
  if (!r || !r.ok || !(r.headers.get('content-type')||'').includes('pdf')) { toast('PDF:en kunde inte hämtas. Öppna appen med nät en gång och försök igen.'); return; }
  const blob = await r.blob();
  if (IOS) return sparaFil('Faltstod-instruktion.pdf', [blob], 'application/pdf');
  const url = URL.createObjectURL(blob), w = window.open(url, '_blank');
  if (!w) sparaFil('Faltstod-instruktion.pdf', [blob], 'application/pdf');
  setTimeout(()=>URL.revokeObjectURL(url), 60000);
}

function kopiaKlar(){ const t=Date.now(); S.senastKopia = Math.max(t, S.savedAt||0); Object.values(ARKIV).forEach(o=>{ o.senastKopia=Math.max(t, o.savedAt||0); }); sparaArkiv(); sparaNu(true); if(vy.sida!=='avd') rita(); }
function delaKopia(){
  sparaNu();
  const namn = filnamn('sakerhetskopia','json'), fil = new File([kopiaText()], namn, {type:'application/json'});
  if (navigator.canShare && navigator.canShare({files:[fil]})) {
    navigator.share({files:[fil], title:'Fältstöd säkerhetskopia', text:allaObjekt().map(o=>(o.objekt.fastighet||'Utan namn')+' ('+sammanfatta(o)+')').join(', ')}).then(kopiaKlar).catch(e=>{ if(e && e.name!=='AbortError') toast('Delningen misslyckades – använd Ladda ner kopia.'); });
  } else { ladda(namn, kopiaText(), 'json').then(ok=>{ if(ok){ kopiaKlar(); toast('Delning stöds inte här – kopian laddades ner i stället.'); } }); }
}
function ritaBilder(){
  const el=document.getElementById('bilder'); if(!el) return;
  hamtaBilder().then(b=>{ if(!document.getElementById('bilder')) return;
    el.innerHTML = b.length ? b.slice(0,60).map(x=>`<div class="row" style="justify-content:space-between;border-bottom:1px solid var(--line);padding:6px 0"><span>${esc(new Date(x.t).toLocaleString('sv-SE',{dateStyle:'short',timeStyle:'short'}))} · ${esc(x.sammanfattning)}<br><small>${esc(x.orsak)}</small></span><button data-bild="${x.id}">Återställ</button></div>`).join('') : 'Inga sparade versioner ännu.'; });
}

// ==== ONEDRIVE: automatisk säkerhetskopia när nät finns ====
const KONF = window.FALTSTOD_CONFIG || {};
const OD_PA = !!(KONF.clientId && KONF.tenantId) && (location.protocol==='https:' || location.hostname==='localhost');
const OD_SCOPES = ['Files.ReadWrite'];
let msalApp = null, odTimer = null, odPagar = false;
let od = {text: OD_PA ? 'Startar…' : '', behoverInlogg:false, fel:false, konto:''};
function odSet(text, fel, behoverInlogg){ od.text=text; od.fel=!!fel; od.behoverInlogg=!!behoverInlogg; const el=document.getElementById('odstatus'); if(el){ el.textContent=text; el.style.color=fel?'var(--acc)':''; } if((vy.sida==='inst'||vy.sida==='start') && behoverInlogg!==undefined && !document.activeElement?.matches('input,textarea,select')) rita(); }
function laddaMsal(){ return window.msal ? Promise.resolve() : new Promise((ok,nej)=>{ const s=document.createElement('script'); s.src='msal-browser.min.js'; s.onload=ok; s.onerror=nej; document.head.appendChild(s); }); }
async function odInit(){
  if (!OD_PA) return;
  try{
    await laddaMsal();
    msalApp = new msal.PublicClientApplication({auth:{clientId:KONF.clientId, authority:'https://login.microsoftonline.com/'+KONF.tenantId, redirectUri:location.origin+location.pathname}, cache:{cacheLocation:'localStorage'}});
    await msalApp.initialize();
    const r = await msalApp.handleRedirectPromise().catch(()=>null);
    if (r && r.account) msalApp.setActiveAccount(r.account);
    else { const k=msalApp.getAllAccounts(); if(k.length) msalApp.setActiveAccount(k[0]); }
    const acc = msalApp.getActiveAccount(); od.konto = acc ? (acc.username||acc.name||'') : '';
    if (!acc) odSet('Inte inloggad till OneDrive', true, true);
    else odSet(S.odSenast ? 'Senast kopierat '+tid(S.odSenast) : 'Inloggad, väntar på nät', false, false);
    odSchema(r ? 500 : 3000);
  }catch(e){ odSet('OneDrive kunde inte startas (inget nät?)', true); }
}
const tid = t => new Date(t).toLocaleString('sv-SE',{dateStyle:'short',timeStyle:'short'});
function odSchema(ms){ if(!msalApp) return; clearTimeout(odTimer); odTimer=setTimeout(()=>odLadda(false), ms); }
async function odToken(interaktiv, tvinga){
  const acc = msalApp.getActiveAccount();
  if (!acc){ if(interaktiv){ sparaNu(); await msalApp.loginRedirect({scopes:OD_SCOPES}); } return null; }
  try { return (await msalApp.acquireTokenSilent({scopes:OD_SCOPES, account:acc, forceRefresh:!!tvinga})).accessToken; }
  catch(e){ if(interaktiv){ sparaNu(); await msalApp.acquireTokenRedirect({scopes:OD_SCOPES, account:acc}); } else odSet('Logga in igen för att kopiera till OneDrive', true, true); return null; }
}
async function odPut(token, sokvag, json){
  const url = 'https://graph.microsoft.com/v1.0/me/drive/root:/' + sokvag.map(encodeURIComponent).join('/') + ':/content';
  return fetch(url, {method:'PUT', headers:{'Authorization':'Bearer '+token, 'Content-Type':'application/json'}, body:json});
}
async function odLadda(interaktiv){
  if (!msalApp || odPagar) return;
  if (!S.avd.length) return;
  if (!interaktiv && (S.odSenast||0) >= (S.savedAt||0)) return;
  if (!navigator.onLine){ odSet('Väntar på nät – kopieras automatiskt sedan', false); return; }
  odPagar = true;
  try{
    let token = await odToken(interaktiv); if(!token) return;
    if (sparTimer) sparaNu();
    const version = S.savedAt, json = JSON.stringify(S, null, 1);
    const objekt = ((S.objekt.fastighet||'Objekt').replace(/[\\/:*?"<>|#%]+/g,'_').trim()||'Objekt') + '_' + S.id;
    const mapp = [KONF.mapp||'Fältstöd säkerhetskopior', objekt];
    let r = await odPut(token, [...mapp, objekt+'_senaste.json'], json);
    if (r.status===401){ token = await odToken(false, true); if(!token) return; r = await odPut(token, [...mapp, objekt+'_senaste.json'], json); }
    if (!r.ok) throw new Error('HTTP '+r.status);
    await odPut(token, [...mapp, 'historik', objekt+'_'+idag()+'.json'], json).catch(()=>{});
    S.odSenast = version; S.senastKopia = Math.max(S.senastKopia||0, version); sparaNu(true);
    odSet('Senast kopierat '+tid(Date.now()), false, false);
    if (interaktiv) toast('Säkerhetskopian är sparad i OneDrive.');
  }catch(e){ odSet('Kopieringen misslyckades, försöker igen om 5 min', true); clearTimeout(odTimer); odTimer=setTimeout(()=>odLadda(false), 5*60*1000); }
  finally{ odPagar = false; if ((S.savedAt||0) > (S.odSenast||0)) odSchema(30000); }
}
window.addEventListener('online', ()=>odSchema(2000));
setInterval(()=>{ if((S.savedAt||0) > (S.odSenast||0)) odLadda(false); }, 5*60*1000);
function odRuta(){
  if (!OD_PA) return `<section class="card"><h2>OneDrive</h2><p class="mut" style="margin-top:-4px">Automatisk kopiering till OneDrive är inte aktiverad. Den slås på när config.js har fyllts i (kräver en appregistrering i Microsoft Entra ID).</p></section>`;
  return `<section class="card"><h2>OneDrive</h2><p class="mut" style="margin-top:-4px">När telefonen har nät kopieras allt automatiskt till din OneDrive, mappen <b>${esc(KONF.mapp||'Fältstöd säkerhetskopior')}</b>. En fil per objekt skrivs över med senaste läget, och en fil per dag sparas i undermappen historik.</p>
   <p>Status: <b id="odstatus" style="color:${od.fel?'var(--acc)':''}">${esc(od.text)}</b>${od.konto?`<br><span class="mut">Konto: ${esc(od.konto)}</span>`:''}</p>
   <div class="row">${od.behoverInlogg?'<button class="pri" data-act="odLogin">Logga in till OneDrive</button>':'<button class="pri" data-act="odNu">Kopiera till OneDrive nu</button>'}</div></section>`;
}

/*KARTA*/
// ==== HÄNDELSER ====
document.addEventListener('input', e=>{
  const t=e.target, a=getAvd();
  if (t.dataset.olan!==undefined){ const l=LAN.find(x=>x[0]===t.value)||null; sattLan(l);
    if (l && S.objekt.kommun && !l[2].includes(S.objekt.kommun)) S.objekt.kommun='';
    const ks=document.getElementById('o-kommun'); if(ks) ks.innerHTML=kommunOpt(S.objekt); }
  else if (t.dataset.o){ S.objekt[t.dataset.o]=t.value; if(t.dataset.o==='fastighet') $('#titel').textContent=t.value||'Fältstöd';
    if (t.dataset.o==='kommun' && t.value && !lanFor(S.objekt)){ const m=ALLA_KOMMUNER.find(x=>x[0]===t.value); if(m){ sattLan(m[1]); const ls=document.getElementById('o-lan'); if(ls) ls.innerHTML=lanOpt(S.objekt); const ks=document.getElementById('o-kommun'); if(ks) ks.innerHTML=kommunOpt(S.objekt); } }
    if (t.dataset.o==='bmNr'){ const el=document.getElementById('bmNr-tolk'); if(el) el.textContent=korningText(t.value); }
    if (t.dataset.o==='lanKod'){ const l=lanFor(S.objekt); if(l) S.objekt.lan=l[1]; } }
  else if (t.dataset.a && a){ a[t.dataset.a]=t.value; if(t.dataset.a==='siArt' && a.siInd) a.siInd.art=''; if(t.dataset.a==='nr') $('#undertitel').textContent='Avdelning '+(t.value||'?'); if(t.dataset.rerender!==undefined){ spara(); return rita(); } uppdAvd(); }
  else if (t.dataset.y && a){ const y=a.ytor[vy.yta]; if(t.dataset.art){ y[t.dataset.y]=y[t.dataset.y]||{}; y[t.dataset.y][t.dataset.art]=t.value.trim(); } else y[t.dataset.y]=t.value; uppdAvd(); }
  else if (t.dataset.si && a){ a.siInd=a.siInd||{};
    if (t.dataset.si==='art' && ((a.siInd.art||'')==='bjork') !== (t.value==='bjork')){ a.siInd.alder=''; a.siInd.h=''; const e1=document.getElementById('si-alder'), e2=document.getElementById('si-h'); if(e1) e1.value=''; if(e2) e2.value=''; }
    a.siInd[t.dataset.si]=t.value.trim(); uppdSi(); }
  else if (t.dataset.sireg!==undefined){ S.siRegion=t.value; uppdSi(); }
  else if (t.dataset.m && a){ a.man=a.man||{andel:{},dgv:{}}; if(t.dataset.art){ a.man[t.dataset.m]=a.man[t.dataset.m]||{}; a.man[t.dataset.m][t.dataset.art]=t.value.trim(); } else a.man[t.dataset.m]=t.value.trim(); uppdAvd(); }
  else if (t.dataset.fk){ S.fk[t.dataset.fk]=+t.value; toast('Formklass ändrad – alla volymer räknas om.'); }
  else if (t.dataset.separat){ S.separat=S.separat||{}; S.separat[t.dataset.separat]=t.checked; }
  else if (t.dataset.aktiv){ const x=t.dataset.aktiv; S.aktiva = ARTER.filter(k=> k===x ? t.checked : S.aktiva.includes(k)); }
  else return;
  spara();
});
document.addEventListener('change', e=>{
  const t=e.target;
  if (t.dataset.actFile==='import' && t.files[0]){
    t.files[0].text().then(txt=>lasInKopia(JSON.parse(txt)))
      .catch(()=>toast('Filen kunde inte läsas som säkerhetskopia.'));
  }
});
document.addEventListener('click', e=>{
  const b=e.target.closest('button'); if(!b) return;
  if (b.dataset.hopp){ const m=document.getElementById(b.dataset.hopp); if(m){ const y=m.getBoundingClientRect().top+window.scrollY-60; window.scrollTo({top:y,behavior:'smooth'}); } return; }
  if (b.dataset.bekr){ vy.bekr=b.dataset.bekr; return rita(); }
  if (b.dataset.bild){ hamtaBilder().then(l=>{ const x=l.find(y=>String(y.id)===b.dataset.bild); if(!x) return; bild('Före återställning').then(()=>{ const dd=JSON.parse(x.data); dd.savedAt=Date.now(); if (dd.id && dd.id!==S.id) { if (ARKIV[dd.id]) delete ARKIV[dd.id]; return bytTillObjekt(dd,'Före återställning'); } S=normalisera(dd); sparaNu(); vy={sida:'start',avd:null,yta:0,bekr:null}; rita(); toast('Versionen från '+new Date(x.t).toLocaleString('sv-SE',{dateStyle:'short',timeStyle:'short'})+' är återställd.'); }); }); return; }
  if (b.dataset.go){ vy.sida=b.dataset.go; vy.bekr=null; return rita(); }
  if (b.dataset.avd){ vy={sida:'avd',avd:b.dataset.avd,yta:0,bekr:null}; return rita(); }
  if (b.dataset.yta!==undefined){ vy.yta=+b.dataset.yta; vy.bekr=null; return rita(); }
  const a=getAvd(), act=b.dataset.act; if(!act) return;
  const tidigare = vy.bekr; vy.bekr=null;
  switch(act){
    case 'tillbaka': vy.sida='start'; break;
    case 'nyAvd': { const nr = String(S.avd.reduce((m,x)=>Math.max(m,parseInt(x.nr)||0),0)+1);
      const n={id:ny(),nr,areal:'',agoslag:'1',hkl:'',siArt:'',siArtV:1,terrang:'3',hkJust:'',ungskog:'',tidpAvv:'',anmKoder:'',atgard:'',anm:'',man:{andel:{},dgv:{}},ytor:[tomYta()]};
      S.avd.push(n); vy={sida:'avd',avd:n.id,yta:0,bekr:null}; break; }
    case 'nyYta': a.ytor.push(tomYta()); vy.yta=a.ytor.length-1; break;
    case 'nastaYta': if(vy.yta===a.ytor.length-1) a.ytor.push(tomYta()); vy.yta++; break;
    case 'forraYta': vy.yta=Math.max(0,vy.yta-1); break;
    case 'taBortYta': if(tidigare==='taBortYta'){ bild('Före borttagning av yta'); a.ytor.splice(vy.yta,1); vy.yta=Math.max(0,vy.yta-1); toast('Ytan är borttagen.'); } break;
    case 'taBortAvd': if(tidigare==='taBortAvd'){ bild('Före borttagning av avd '+(a.nr||'')); S.avd=S.avd.filter(x=>x!==a); vy={sida:'start',avd:null,yta:0,bekr:null}; toast('Avdelningen är borttagen.'); } break;
    case 'rensa': if(tidigare==='rensa'){ bild('Före borttagning av objektet '+(S.objekt.fastighet||'')).then(()=>{ const ids=Object.keys(ARKIV); const nasta = ids.length ? klon(ARKIV[ids.sort((p,q)=>(ARKIV[q].savedAt||0)-(ARKIV[p].savedAt||0))[0]]) : null;
        if (nasta) { delete ARKIV[nasta.id]; sparaArkiv(); S=normalisera(nasta); } else { const fk=S.fk, ak=S.aktiva; S=standard(); S.fk=fk; S.aktiva=ak; }
        sparaNu(); vy={sida:'start',avd:null,yta:0,bekr:null}; if (typeof kartaObjektBytt==='function') kartaObjektBytt(); rita(); toast('Objektet är borttaget. Det kan återställas under Återställ tidigare version.'); }); return; } break;
    case 'nyttObjekt': return nyttObjekt();
    case 'oppnaObjekt': return oppnaObjekt(b.dataset.id);
    case 'taBortObjekt': if(tidigare==='taBortObjekt:'+b.dataset.id) return taBortObjekt(b.dataset.id).then(rita); vy.bekr='taBortObjekt:'+b.dataset.id; return rita();
    case 'bmA': return bmExport('A');
    case 'bmZip': return bmExport('zip');
    case 'pdf': return oppnaPdf();
    case 'bmE': return bmExport('E');
    case 'csvAvd': return csvAvd();
    case 'csvYtor': return csvYtor();
    case 'skrivut': return window.print();
    case 'backup': ladda(filnamn('sakerhetskopia','json'), kopiaText(), 'json').then(ok=>{ if(ok) kopiaKlar(); }); return;
    case 'dela': return delaKopia();
    case 'odLogin': return odToken(true);
    case 'odNu': return odLadda(true);
    case 'siAnvand': a.man=a.man||{andel:{},dgv:{}}; a.man.si=b.dataset.sival; a.siArt = b.dataset.siart===res(a).siArtAuto ? '' : b.dataset.siart; toast('SI satt till '+b.dataset.siart+b.dataset.sival+'.'); break;
    case 'installera': if(installPrompt){ installPrompt.prompt(); installPrompt.userChoice.finally(()=>{ installPrompt=null; rita(); }); } return;
  }
  spara(); rita();
  if (act==='nyYta'||act==='nastaYta') setTimeout(()=>{ const f=document.querySelector('[data-y="ga"]'); if(f) f.focus(); },50);
});
// Enter hoppar till nästa fält i ytformuläret
document.addEventListener('keydown', e=>{
  if (e.key!=='Enter' || !e.target.dataset.y) return;
  const f=[...document.querySelectorAll('[data-y]')], i=f.indexOf(e.target);
  if (i>=0 && f[i+1]){ e.preventDefault(); f[i+1].focus(); }
});
rita();
odInit();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(()=>{});
}
