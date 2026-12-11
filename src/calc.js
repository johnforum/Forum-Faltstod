// ==== BERÄKNING (motsvarar bladen Beräkning + Formhöjder i Excel) ====
// Trädslagskoder som i Beståndsmetoden. T/G/B/L finns i Excel-mallen; C/E/F är tillägg.
const ARTER = ['T','G','B','A','L','C','E','F'];
const ARTNAMN = {T:'Tall',G:'Gran',B:'Björk',A:'Asp',L:'Övr. löv',C:'Contorta',E:'Ek',F:'Bok'};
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
  const h = [String(o.bmNr||'').padStart(7,'0')+(o.bmVer||'00'), fyll(o.kartunderlag||'Ortofoto',30), fyll(o.lanKod||'',2), o.lansdel||'1',
    fyll(o.fastighet,30), fyll(o.forsamling,30), fyll(o.kommun,30), fyll(o.varderare,30), fyll(o.vardtidp||o.faltarbete,10),
    fyll(Number(totAreal||0).toFixed(2).replace('.',','),10), fyll(o.faltarbete,21)];
  return h.join(';')+';'+(o.bmMallE||BM_MALL_E);
}
if (typeof module!=='undefined') Object.assign(module.exports, {bmRad, bmHuvud, bmArter, BM_ORDNING, BM_AGOSLAG});

// ==== STÅNDORTSINDEX (H100) ENLIGT HÄGGLUNDS HÖJDUTVECKLINGSKURVOR ====
// Tall: Hägglund 1974 (hela Sverige, okänt föryngringssätt). Gran: Hägglund 1973 (södra) / 1972 (norra, funktion 8.7).
// In: övre höjd (m) och total ålder (år). Ut: förslag på H100 (m). Ålder från brösthöjd beräknas via kurvans T13.
function hagParam(modell, Hd, t, lat){
  const kalk = AI3 => {
    let RK, A2, RM2;
    if (modell==='T'){ const RM=Math.min(0.95, 0.066074 + 4.4189e5/Math.pow(AI3,2.9134)); RM2=1/(1-RM); RK=Math.max(0.0001, 1.0002e-4 + 9.5953*Math.pow(AI3,1.3755)/1e6); A2=1.0075*AI3; }
    else if (modell==='Gs'){ RK=Math.max(0.0001, 0.042624 - 7.1145/Math.pow(AI3,1.0068)); A2=1.0017*Math.pow(AI3,0.99808); const RM=Math.min(0.95, 0.15933 + 3.7e6/Math.pow(AI3,3.156)); RM2=0.98822/(1-RM); }
    else { const L=lat||63; const [B,C,D,E] = (L>60 && L<67) ? [3.3816,0.77896,-1.24207+0.014629*L,1.25998] : [3.4501,0.77518,-0.42579,1.33935];
      RK=0.001936 + 0.000041*Math.pow(AI3,1.0105); A2=B*Math.pow(AI3,C); RM2=D + E/(0.56721 + 0.000008*Math.pow(AI3,1.8008)); }
    return {RK,A2,RM2};
  };
  let lo=10, hi=600, p=null;
  for (let i=0;i<60;i++){ const mid=(lo+hi)/2; p=kalk(mid); const dif = Hd - p.A2*Math.pow(1-Math.exp(-t*p.RK), p.RM2); if (dif<=0) hi=mid; else lo=mid; }
  const T26 = (-1/p.RK)*Math.log(1-Math.pow(13/p.A2, 1/p.RM2));
  let T13;
  if (modell==='T') T13 = Math.min(50, 6.8889 + 0.12405*T26*T26);
  else if (modell==='Gs') T13 = 4.9546 + 0.63934*T26 + 0.031992*T26*T26;
  else T13 = 7.0287 + 0.66118*T26;
  return Object.assign(p, {T13});
}
function siForslag(modell, hojd, totAlder, lat){
  const h=num(hojd), A=num(totAlder);
  if (!(h>=2 && A>=8)) return null;
  const Hd = 10*h - 13;
  // Hitta brösthöjdsålder x så att x + T13 = total ålder.
  let lo=0.5, hi=A, x=A/2;
  for (let i=0;i<60;i++){ x=(lo+hi)/2; const f = x + hagParam(modell,Hd,x,lat).T13 - A; if (f>0) hi=x; else lo=x; }
  const p = hagParam(modell, Hd, x, lat);
  const t2 = Math.max(1, 100 - p.T13);
  const h100 = (13 + p.A2*Math.pow(1-Math.exp(-t2*p.RK), p.RM2))/10;
  return {h100, brosthojdsalder:x, T13:p.T13};
}
if (typeof module!=='undefined') Object.assign(module.exports, {siForslag});

// ==== STÅNDORTSINDEX ENLIGT JOHANSSON M.FL. 2013 (Fakta Skog 14/2013, samma som Skogskunskaps kalkylator) ====
// kod: BM-bokstav för SI. ref: referensålder. alder: 'total' eller 'bh' (brösthöjdsålder).
const SI2013 = {
  tall:      {namn:'Tall',      kod:'T', ref:100, alder:'total', asi:25,    beta:7395.6, b2:-1.7829},
  gran:      {namn:'Gran',      kod:'G', ref:100, alder:'total', asi:10,    beta:1495.3, b2:-1.5978, minus:3},
  contorta:  {namn:'Contorta',  kod:'C', ref:100, alder:'total', asi:25,    beta:7395.6, b2:-1.7829},
  lark:      {namn:'Lärk',      kod:'L', ref:100, alder:'total', asi:17.97, beta:1529,   b2:-1.3451},
  bjork:     {namn:'Björk',     kod:'B', ref:50,  alder:'bh',    asi:7,     beta:394,    b2:-1.387},
  asp:       {namn:'Asp',       kod:'L', ref:50,  alder:'total', asi:7,     beta:693.2,  b2:-0.9771},
  klibbal:   {namn:'Klibbal',   kod:'L', ref:50,  alder:'total', asi:7,     beta:381.5,  b2:-1.3823},
  graal:     {namn:'Gråal',     kod:'L', ref:50,  alder:'total', asi:7,     beta:278.9,  b2:-1.3152},
  ek:        {namn:'Ek',        kod:'E', ref:100, alder:'total', asi:1000,  beta:8841.4, b2:-1.4317},
  bok:       {namn:'Bok',       kod:'F', ref:100, alder:'total', asi:15,    beta:4239.3, b2:-1.7753},
  hybridasp: {namn:'Hybridasp', kod:'L', ref:50,  alder:'total', hossfeld:[2.0381,4692.5,23.1758]},
  poppel:    {namn:'Poppel',    kod:'L', ref:50,  alder:'total', hossfeld:[2.1405,6460.5,18.2238]}
};
function si2013(art, hojd, alder){
  const p = SI2013[art], H1 = num(hojd); let A1 = num(alder), A2 = p ? p.ref : 0;
  if (!p || !(H1 >= 1.5 && A1 >= 3)) return null;
  let H2;
  if (p.hossfeld){ const [b0,b1,b2]=p.hossfeld, Z0=H1-b2, P=Z0+Math.sqrt(Z0*Z0 + 2*b1*H1/Math.pow(A1,b0));
    H2 = H1*((Math.pow(A2,b0)*(Math.pow(A1,b0)*P + b1)) / (Math.pow(A1,b0)*(Math.pow(A2,b0)*P + b1))); }
  else { if (p.minus){ A1 -= p.minus; A2 -= p.minus; if (A1<=0) return null; }
    const d = p.beta*Math.pow(p.asi,p.b2), r = Math.sqrt((H1-d)*(H1-d) + 4*p.beta*H1*Math.pow(A1,p.b2));
    H2 = (H1 + d + r) / (2 + 4*p.beta*Math.pow(A2,p.b2)/(H1 - d + r)); }
  return isFinite(H2) ? {si:H2, ref:p.ref, alder:p.alder, kod:p.kod} : null;
}
if (typeof module!=='undefined') Object.assign(module.exports, {si2013, SI2013});

// Sveriges 21 län (länsbokstav) och 290 kommuner, för val i objekthuvudet.
const LAN = [
 ['AB','Stockholms län',['Botkyrka','Danderyd','Ekerö','Haninge','Huddinge','Järfälla','Lidingö','Nacka','Norrtälje','Nykvarn','Nynäshamn','Salem','Sigtuna','Sollentuna','Solna','Stockholm','Sundbyberg','Södertälje','Tyresö','Täby','Upplands Väsby','Upplands-Bro','Vallentuna','Vaxholm','Värmdö','Österåker']],
 ['C','Uppsala län',['Enköping','Heby','Håbo','Knivsta','Tierp','Uppsala','Älvkarleby','Östhammar']],
 ['D','Södermanlands län',['Eskilstuna','Flen','Gnesta','Katrineholm','Nyköping','Oxelösund','Strängnäs','Trosa','Vingåker']],
 ['E','Östergötlands län',['Boxholm','Finspång','Kinda','Linköping','Mjölby','Motala','Norrköping','Söderköping','Vadstena','Valdemarsvik','Ydre','Åtvidaberg','Ödeshög']],
 ['F','Jönköpings län',['Aneby','Eksjö','Gislaved','Gnosjö','Habo','Jönköping','Mullsjö','Nässjö','Sävsjö','Tranås','Vaggeryd','Vetlanda','Värnamo']],
 ['G','Kronobergs län',['Alvesta','Lessebo','Ljungby','Markaryd','Tingsryd','Uppvidinge','Växjö','Älmhult']],
 ['H','Kalmar län',['Borgholm','Emmaboda','Hultsfred','Högsby','Kalmar','Mönsterås','Mörbylånga','Nybro','Oskarshamn','Torsås','Vimmerby','Västervik']],
 ['I','Gotlands län',['Gotland']],
 ['K','Blekinge län',['Karlshamn','Karlskrona','Olofström','Ronneby','Sölvesborg']],
 ['M','Skåne län',['Bjuv','Bromölla','Burlöv','Båstad','Eslöv','Helsingborg','Hässleholm','Höganäs','Hörby','Höör','Klippan','Kristianstad','Kävlinge','Landskrona','Lomma','Lund','Malmö','Osby','Perstorp','Simrishamn','Sjöbo','Skurup','Staffanstorp','Svalöv','Svedala','Tomelilla','Trelleborg','Vellinge','Ystad','Åstorp','Ängelholm','Örkelljunga','Östra Göinge']],
 ['N','Hallands län',['Falkenberg','Halmstad','Hylte','Kungsbacka','Laholm','Varberg']],
 ['O','Västra Götalands län',['Ale','Alingsås','Bengtsfors','Bollebygd','Borås','Dals-Ed','Essunga','Falköping','Färgelanda','Grästorp','Gullspång','Göteborg','Götene','Herrljunga','Hjo','Härryda','Karlsborg','Kungälv','Lerum','Lidköping','Lilla Edet','Lysekil','Mariestad','Mark','Mellerud','Munkedal','Mölndal','Orust','Partille','Skara','Skövde','Sotenäs','Stenungsund','Strömstad','Svenljunga','Tanum','Tibro','Tidaholm','Tjörn','Tranemo','Trollhättan','Töreboda','Uddevalla','Ulricehamn','Vara','Vårgårda','Vänersborg','Åmål','Öckerö']],
 ['S','Värmlands län',['Arvika','Eda','Filipstad','Forshaga','Grums','Hagfors','Hammarö','Karlstad','Kil','Kristinehamn','Munkfors','Storfors','Sunne','Säffle','Torsby','Årjäng']],
 ['T','Örebro län',['Askersund','Degerfors','Hallsberg','Hällefors','Karlskoga','Kumla','Laxå','Lekeberg','Lindesberg','Ljusnarsberg','Nora','Örebro']],
 ['U','Västmanlands län',['Arboga','Fagersta','Hallstahammar','Kungsör','Köping','Norberg','Sala','Skinnskatteberg','Surahammar','Västerås']],
 ['W','Dalarnas län',['Avesta','Borlänge','Falun','Gagnef','Hedemora','Leksand','Ludvika','Malung-Sälen','Mora','Orsa','Rättvik','Smedjebacken','Säter','Vansbro','Älvdalen']],
 ['X','Gävleborgs län',['Bollnäs','Gävle','Hofors','Hudiksvall','Ljusdal','Nordanstig','Ockelbo','Ovanåker','Sandviken','Söderhamn']],
 ['Y','Västernorrlands län',['Härnösand','Kramfors','Sollefteå','Sundsvall','Timrå','Ånge','Örnsköldsvik']],
 ['Z','Jämtlands län',['Berg','Bräcke','Härjedalen','Krokom','Ragunda','Strömsund','Åre','Östersund']],
 ['AC','Västerbottens län',['Bjurholm','Dorotea','Lycksele','Malå','Nordmaling','Norsjö','Robertsfors','Skellefteå','Sorsele','Storuman','Umeå','Vilhelmina','Vindeln','Vännäs','Åsele']],
 ['BD','Norrbottens län',['Arjeplog','Arvidsjaur','Boden','Gällivare','Haparanda','Jokkmokk','Kalix','Kiruna','Luleå','Pajala','Piteå','Älvsbyn','Överkalix','Övertorneå']]
];
if (typeof module!=='undefined') Object.assign(module.exports, {LAN});

// Körningsnummer som i BM-win: "14-6-0001/00" (län-länsdel-löpnr/version) eller "1460001".
function tolkaKorning(t){
  const s=String(t||''), [fore,efter]=s.split('/'), d=fore.replace(/\D/g,'');
  let nr, ver;
  if (efter!==undefined){ nr=d; ver=efter.replace(/\D/g,''); }
  else if (d.length===9){ nr=d.slice(0,7); ver=d.slice(7); }
  else { nr=d; ver='00'; }
  ver = ver.padStart(2,'0');
  if (nr.length!==7 || ver.length!==2) return null;
  return {nr, ver, visa:`${nr.slice(0,2)}-${nr[2]}-${nr.slice(3)}/${ver}`, fil:nr, ext:ver};
}
// Enkel zip (utan komprimering) så att alla BM-filer kan sparas som en fil.
function zipFiler(filer){
  const crcT=[]; for(let n=0;n<256;n++){ let c=n; for(let k=0;k<8;k++) c = c&1 ? 0xEDB88320^(c>>>1) : c>>>1; crcT[n]=c>>>0; }
  const crc=b=>{ let c=0xFFFFFFFF; for(const x of b) c=crcT[(c^x)&255]^(c>>>8); return (c^0xFFFFFFFF)>>>0; };
  const d=new Date(), tid=(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1), dat=((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate();
  const delar=[], central=[]; let off=0;
  const u16=(a,v)=>a.push(v&255,(v>>8)&255), u32=(a,v)=>a.push(v&255,(v>>8)&255,(v>>16)&255,(v>>>24)&255);
  for (const [namn,data] of filer){
    const nb=[...namn].map(c=>c.charCodeAt(0)&255), c=crc(data), h=[];
    u32(h,0x04034b50); u16(h,20); u16(h,0); u16(h,0); u16(h,tid); u16(h,dat); u32(h,c); u32(h,data.length); u32(h,data.length); u16(h,nb.length); u16(h,0); h.push(...nb);
    const ce=[]; u32(ce,0x02014b50); u16(ce,20); u16(ce,20); u16(ce,0); u16(ce,0); u16(ce,tid); u16(ce,dat); u32(ce,c); u32(ce,data.length); u32(ce,data.length); u16(ce,nb.length); u16(ce,0); u16(ce,0); u16(ce,0); u16(ce,0); u32(ce,0); u32(ce,off); ce.push(...nb);
    delar.push(new Uint8Array(h), data); central.push(...ce); off += h.length + data.length;
  }
  const e=[]; u32(e,0x06054b50); u16(e,0); u16(e,0); u16(e,filer.length); u16(e,filer.length); u32(e,central.length); u32(e,off); u16(e,0);
  return [...delar, new Uint8Array(central), new Uint8Array(e)];
}
if (typeof module!=='undefined') Object.assign(module.exports, {tolkaKorning, zipFiler});
