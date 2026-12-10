// ==== BERÄKNING (motsvarar bladen Beräkning + Formhöjder i Excel) ====
// Trädslagskoder som i Beståndsmetoden. T/G/B/L finns i Excel-mallen; C/E/F är tillägg.
const ARTER = ['T','G','B','L','C','E','F'];
const ARTNAMN = {T:'Tall',G:'Gran',B:'Björk',L:'Övr. löv',C:'Contorta',E:'Ek',F:'Bok'};
const FORMKLASSER = [0.55,0.60,0.65,0.70];
// Formhöjder (m) per höjdklass (m) och formklass. Rad 0 = höjd 0–3,99 m.
const FH_HOJD = [0,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35];
const FH = {
 0.55:[0,2.79,3,3.26,3.57,3.88,4.21,4.57,4.92,5.26,5.61,5.97,6.31,6.67,7.02,7.38,7.73,8.08,8.43,8.8,9.15,9.51,9.87,10.23,10.59,10.96,11.31,11.68,12.03,12.41,12.77,13.13,13.51],
 0.60:[0,2.81,3.05,3.37,3.71,4.07,4.45,4.85,5.23,5.62,6.01,6.4,6.8,7.18,7.57,7.96,8.35,8.74,9.13,9.52,9.92,10.3,10.7,11.09,11.49,11.89,12.3,12.69,13.08,13.49,13.89,14.28,14.67],
 0.65:[0,2.83,3.12,3.5,3.9,4.3,4.72,5.16,5.6,6.02,6.46,6.89,7.31,7.73,8.17,8.6,9.03,9.46,9.89,10.32,10.74,11.17,11.6,12.03,12.46,12.9,13.34,13.76,14.2,14.62,15.05,15.49,15.93],
 0.70:[0,2.87,3.23,3.66,4.11,4.57,5.04,5.52,6,6.46,6.93,7.41,7.22,8.35,8.82,9.3,9.78,10.25,10.72,11.19,11.66,12.12,12.6,13.07,13.54,14.02,14.5,14.98,15.47,15.92,16.4,16.88,17.36]
};
const tilltal = v => (v===''||v==null) ? NaN : +String(v).trim().replace(',','.');
const num = v => { const x = tilltal(v); return isNaN(x) ? 0 : x; };
const har = v => num(v) !== 0;
// Som Excel: gran avrundas till heltal, övriga trädslag trunkeras av VLOOKUP.
function formhojd(h, fk, art){
  let x = num(h);
  if (art==='G') x = Math.round(x);
  let i = -1;
  for (let k=0;k<FH_HOJD.length;k++) if (FH_HOJD[k] <= x) i = k;
  return i<0 ? 0 : FH[fk][i];
}
function beraknaYta(y, fk){
  const vol = {}; let tot = 0;
  for (const a of ARTER){ vol[a] = num((y.ga||{})[a]) * formhojd((y.h||{})[a], fk[a]||0.65, a); tot += vol[a]; }
  const saknas = ARTER.some(a => num((y.ga||{})[a])>0 && (!har((y.h||{})[a]) || !har((y.d||{})[a])));
  return {vol, tot, saknas};
}
const medel = xs => xs.length ? xs.reduce((s,x)=>s+x,0)/xs.length : null;
function beraknaAvd(avd, fk){
  const ytor = avd.ytor.map(y => beraknaYta(y, fk));
  const sum = {}, andel = {}, diam = {}, hojd = {};
  for (const a of ARTER){
    sum[a] = ytor.reduce((s,r)=>s+r.vol[a],0);
    const vd = avd.ytor.reduce((s,y,i)=>s + ytor[i].vol[a]*num((y.d||{})[a]),0);
    diam[a] = sum[a]>0 ? vd/sum[a] : null;
    hojd[a] = medel(avd.ytor.filter(y=>har((y.h||{})[a])).map(y=>num(y.h[a])));
  }
  const alla = ARTER.reduce((s,a)=>s+sum[a],0);
  for (const a of ARTER) andel[a] = alla>0 && sum[a]>0 ? 100*sum[a]/alla : null;
  // Som Excel: ytor utan volym räknas inte med i medelvolymen.
  const volym = medel(ytor.filter(r=>r.tot!==0).map(r=>r.tot));
  const si = medel(avd.ytor.filter(y=>har(y.si)).map(y=>num(y.si)));
  const alder = medel(avd.ytor.filter(y=>har(y.alder)).map(y=>num(y.alder)));
  const saknas = ytor.some(r=>r.saknas);
  return {ytor, sum, andel, diam, hojd, volym, si, alder, saknas,
          ytorMedVolym: ytor.filter(r=>r.tot!==0).length};
}
if (typeof module!=='undefined') module.exports = {beraknaAvd, beraknaYta, formhojd, FH, FH_HOJD, ARTER, ARTNAMN};

// ==== EXPORT TILL BM-WIN (filformat tolkat från BM-win 4.3.3) ====
// D<nr>.00A: en rad per avdelning, 104 fält med fast bredd, semikolon, CRLF, Latin-1.
// Ägoslagskoder ur BM-win:s kodlista. Målklass ingår i koden (1 PG, 91 PF, 92 NS, 93 NO).
const BM_AGOSLAG = {'1':'Skog PG','91':'Skog PF','92':'Skog NS','93':'Skog NO','7':'Fjällbarrskog','2':'Myr','3':'Berg','6':'Vatten','8':'Fjäll','41':'Åker','42':'Bete','51':'Tomt','52':'Exploatering','53':'Täkt','54':'Fasta anläggn.','55':'Övrig mark'};
const SKOGSKODER = ['1','91','92','93','7'];
// Slår ihop lövslag som inte redovisas separat till L, och därefter de minsta tills högst 4 trädslag återstår.
// Dgv vägs med andel (andel = volymandel, så det blir volymvägt).
function bmArter(arter, separat){
  let ut = []; const L = {art:'L', andel:0, dv:0};
  for (const x of arter){
    if (x.art==='T'||x.art==='G'||(x.art!=='L' && separat[x.art])) ut.push({art:x.art, andel:x.andel, dgv:x.dgv});
    else { L.andel += x.andel; L.dv += x.andel*(x.dgv||0); }
  }
  const laggTillL = () => { if (L.andel>0) ut.push({art:'L', andel:L.andel, dgv: L.dv/L.andel}); };
  const sammanslagna = [];
  while (ut.length + (L.andel>0?1:0) > 4){
    const kand = ut.filter(x=>x.art!=='T'&&x.art!=='G').sort((p,q)=>p.andel-q.andel)[0];
    if (!kand) break;
    ut = ut.filter(x=>x!==kand); L.andel += kand.andel; L.dv += kand.andel*(kand.dgv||0); sammanslagna.push(kand.art);
  }
  laggTillL();
  ut.sort((p,q)=>BM_ORDNING.indexOf(p.art)-BM_ORDNING.indexOf(q.art));
  return {arter:ut, sammanslagna};
}
const BM_ORDNING = ['T','G','L','B','C','E','F'];
const BM_BREDD = [3,4,1,4,1,1,6,2,2,2,3,3,1,3,3,3,3,5,3,
  1,3,2,3,3,2,2,2,3,3,3,3,3, 1,3,2,3,3,2,2,2,3,3,3,3,3, 1,3,2,3,3,2,2,2,3,3,3,3,3, 1,3,2,3,3,2,2,2,3,3,3,3,3,
  2,2,3,2,2,3,2,2,3,2,2,3,2,2,3, 4,4,4,4,4, 5, 3,3,3,3,3,3,3,3,3,3,3,3];
const fyll = (v,w) => String(v??'').slice(0,w).padEnd(w,' ');
const heltal = v => (v==null||v===''||isNaN(v)) ? '' : String(Math.round(v));
// b = {nr, areal, agoslag (BM-kod), terrang (avstånd), terrKostn, si, ungskog, alder, hkl, volym, tidpAvv, hkJust, arter:[{art,andel,dgv}], anm:[koder], fig}
// hkJust = huggningskostnadsjustering i % (tolkning: avd 5 "Lodvägg" har 10 på varje trädslag).
function bmRad(b){
  const f = new Array(104).fill('');
  f[0]='000'; f[1]='0000'; f[2]='0'; f[3]=String(parseInt(b.nr)||0).padStart(4,'0'); f[4]='0'; f[5]='0';
  f[6] = (b.areal==null||b.areal==='') ? '' : Number(b.areal).toFixed(2).replace('.',',');
  f[8] = BM_AGOSLAG[b.agoslag] ? b.agoslag : '';
  if (SKOGSKODER.includes(f[8])){
    f[9]=b.terrang??''; f[10]=b.terrKostn??''; f[11]=b.si||''; f[13]=b.ungskog??''; f[14]=heltal(b.alder); f[15]=b.hkl||''; f[16]=heltal(b.volym); f[18]=b.tidpAvv??'';
    b.arter.slice(0,4).forEach((x,i)=>{ const p=19+13*i; f[p]=x.art; f[p+1]=heltal(x.andel); f[p+2]=heltal(x.dgv); f[p+3]=b.hkJust??''; });
  }
  (b.anm||[]).slice(0,5).forEach((k,i)=>f[86+i]=k);
  f[91]=String(b.fig);
  return f.map((v,i)=>fyll(v,BM_BREDD[i])).join(';');
}
const BM_MALL_E = 'O 30626;O 10825;O 10825;100 ;100 ;0   ;40  ;0   ;40  ;40  ;80  ;80  ;80  ;0000;200 ;40  ;50  ;20 ;0  ;15 ;180;33 ;50 ;80 ;5   ;0   ;0000;0000;0   ;0   ;0;2,03;2,10;2,60;100 ;1;100;100;98 ;100;100;98 ;100;100;98 ;100;100;98 ;100;100;100;100;100;100;100;100;100;100;100;98 ;100;100;98 ;100;100;98 ;110;110;110;100;100;100;100;110;110;110;001;110;115;115;115;1;0;0   ;O 10825;110;100;100;98 ;100;100;100;100;100;100;100;100;100;100;100;100;80  ;0   ;0   ;0   ;0   ;100;100;100;100;';
// D<nr>.00E: objektets huvud. Värderingsparametrarna (prislistor m.m.) tas från mallen.
function bmHuvud(o, totAreal){
  const h = [String(o.bmNr||'').padStart(7,'0')+'00', fyll(o.kartunderlag||'Ortofoto',30), fyll(o.lanKod||'',2), o.lansdel||'1',
    fyll(o.fastighet,30), fyll(o.forsamling,30), fyll(o.kommun,30), fyll(o.varderare,30), fyll(o.vardtidp||o.faltarbete,10),
    fyll(Number(totAreal||0).toFixed(2).replace('.',','),10), fyll(o.faltarbete,21)];
  return h.join(';')+';'+(o.bmMallE||BM_MALL_E);
}
if (typeof module!=='undefined') Object.assign(module.exports, {bmRad, bmHuvud, bmArter, BM_ORDNING, BM_AGOSLAG});
