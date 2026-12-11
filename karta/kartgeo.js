// ==== KARTA: koordinater, filformat och geometri (ingen grafik) ====
// Allt lagras i SWEREF 99 TM (EPSG:3006) som [E, N] i meter.
// Gauss-Krüger enligt Lantmäteriets formler (GRS 80).
function tmProj(lon0, k0, FN, FE){
  const a=6378137, f=1/298.257222101, e2=f*(2-f), n=f/(2-f), ar=a/(1+n)*(1+n*n/4+n**4/64), r=Math.PI/180;
  const A=e2, B=(5*e2**2-e2**3)/6, C=(104*e2**3-45*e2**4)/120, D=1237*e2**4/1260;
  const b1=n/2-2*n*n/3+5*n**3/16+41*n**4/180, b2=13*n*n/48-3*n**3/5+557*n**4/1440, b3=61*n**3/240-103*n**4/140, b4=49561*n**4/161280;
  const d1=n/2-2*n*n/3+37*n**3/96-n**4/360, d2=n*n/48+n**3/15-437*n**4/1440, d3=17*n**3/480-37*n**4/840, d4=4397*n**4/161280;
  const As=e2+e2**2+e2**3+e2**4, Bs=-(7*e2**2+17*e2**3+30*e2**4)/6, Cs=(224*e2**3+889*e2**4)/120, Ds=-4279*e2**4/1260;
  return {
    fram(lat, lon){ const p=lat*r, s=Math.sin(p)**2;
      const ps=p-Math.sin(p)*Math.cos(p)*(A+B*s+C*s*s+D*s*s*s), dl=(lon-lon0)*r;
      const xi=Math.atan(Math.tan(ps)/Math.cos(dl)), et=Math.atanh(Math.cos(ps)*Math.sin(dl));
      const N=k0*ar*(xi+b1*Math.sin(2*xi)*Math.cosh(2*et)+b2*Math.sin(4*xi)*Math.cosh(4*et)+b3*Math.sin(6*xi)*Math.cosh(6*et)+b4*Math.sin(8*xi)*Math.cosh(8*et))+FN;
      const E=k0*ar*(et+b1*Math.cos(2*xi)*Math.sinh(2*et)+b2*Math.cos(4*xi)*Math.sinh(4*et)+b3*Math.cos(6*xi)*Math.sinh(6*et)+b4*Math.cos(8*xi)*Math.sinh(8*et))+FE;
      return [E, N]; },
    bak(E, N){ const xi=(N-FN)/(k0*ar), et=(E-FE)/(k0*ar);
      const x1=xi-d1*Math.sin(2*xi)*Math.cosh(2*et)-d2*Math.sin(4*xi)*Math.cosh(4*et)-d3*Math.sin(6*xi)*Math.cosh(6*et)-d4*Math.sin(8*xi)*Math.cosh(8*et);
      const e1=et-d1*Math.cos(2*xi)*Math.sinh(2*et)-d2*Math.cos(4*xi)*Math.sinh(4*et)-d3*Math.cos(6*xi)*Math.sinh(6*et)-d4*Math.cos(8*xi)*Math.sinh(8*et);
      const ps=Math.asin(Math.sin(x1)/Math.cosh(e1)), dl=Math.atan(Math.sinh(e1)/Math.cos(x1)), s=Math.sin(ps)**2;
      const p=ps+Math.sin(ps)*Math.cos(ps)*(As+Bs*s+Cs*s*s+Ds*s*s*s);
      return [p/r, lon0+dl/r]; }
  };
}
const SWEREF = tmProj(15, 0.9996, 0, 500000);
// RT 90 2,5 gon V direkt från SWEREF 99 (Lantmäteriets parametrar, ca 1 m noggrannhet).
const RT90 = tmProj(15+48/60+22.624306/3600, 1.00000561024, -667.711, 1500064.274);
// SWEREF 99 lokala zoner (EPSG 3007–3018): medelmeridian.
const SWEREF_LOKAL = {3007:12,3008:13.5,3009:15,3010:16.5,3011:18,3012:14.25,3013:15.75,3014:17.25,3015:18.75,3016:20.25,3017:21.75,3018:23.25};
const rund = v => Math.round(v*100)/100;
// Returnerar en funktion (x,y) -> [E,N] i SWEREF 99 TM, eller null om systemet är okänt.
function tillSweref(epsg){
  epsg=+epsg;
  if (epsg===3006) return (x,y)=>[x,y];
  if (epsg===4326 || epsg===4619) return (x,y)=>SWEREF.fram(y,x);
  if (epsg===3021) return (x,y)=>{ const [la,lo]=RT90.bak(x,y); return SWEREF.fram(la,lo); };
  if (SWEREF_LOKAL[epsg]){ const p=tmProj(SWEREF_LOKAL[epsg],1,0,150000); return (x,y)=>{ const [la,lo]=p.bak(x,y); return SWEREF.fram(la,lo); }; }
  return null;
}
// Tolkar en .prj (WKT). Ger {epsg, namn} eller {fel}.
function tolkaPrj(wkt){
  const t=String(wkt||''); if(!t.trim()) return {epsg:null, namn:'okänt (ingen .prj)'};
  const id=t.match(/AUTHORITY\["EPSG",\s*"?(\d+)"?\]\s*\]\s*$/i) || t.match(/ID\["EPSG",\s*(\d+)\]\s*\]\s*$/i);
  if (id && tillSweref(id[1])) return {epsg:+id[1], namn:'EPSG:'+id[1]};
  const u=t.toUpperCase().replace(/\s/g,'');
  const par=k=>{ const m=u.match(new RegExp('PARAMETER\\["'+k+'",(-?[\\d.]+)\\]')); return m?+m[1]:null; };
  if (!u.startsWith('PROJCS') && !u.startsWith('PROJCRS')) return u.includes('WGS') || u.includes('SWEREF') ? {epsg:4326, namn:'Lat/long (WGS 84/SWEREF 99)'} : {fel:'Okänt koordinatsystem'};
  if (u.includes('RT90') || u.includes('RT_90')) return u.includes('2.5_GON_V')||u.includes('2_5_GON_V')||u.includes('2.5GONV')||par('CENTRAL_MERIDIAN')&&Math.abs(par('CENTRAL_MERIDIAN')-15.8063)<0.01 ? {epsg:3021, namn:'RT 90 2,5 gon V'} : {fel:'RT 90 i annan zon än 2,5 gon V stöds inte'};
  const cm=par('CENTRAL_MERIDIAN'), k=par('SCALE_FACTOR'), fe=par('FALSE_EASTING');
  if (cm===15 && Math.abs(k-0.9996)<1e-6 && fe===500000) return {epsg:3006, namn:'SWEREF 99 TM'};
  if (k===1 && fe===150000){ const z=Object.entries(SWEREF_LOKAL).find(([,v])=>Math.abs(v-cm)<1e-6); if(z) return {epsg:+z[0], namn:'SWEREF 99 lokal zon (EPSG:'+z[0]+')'}; }
  return {fel:'Koordinatsystemet stöds inte. Spara om filen i SWEREF 99 TM.'};
}
// Gissar system från koordinaternas storlek när .prj saknas.
function gissaSystem(x,y){ if (Math.abs(x)<=180 && Math.abs(y)<=90) return 4326; if (y>6e6 && y<7.8e6 && x>1.1e6 && x<1.95e6) return 3021; if (y>6e6 && y<7.8e6 && x>2e5 && x<1e6) return 3006; return null; }

// ---- Geometri (GeoJSON-liknande, koordinater [E,N]) ----
function ringAreal(r){ let s=0; for(let i=0,j=r.length-1;i<r.length;j=i++) s+=(r[j][0]+r[i][0])*(r[j][1]-r[i][1]); return s/2; } // >0 = medurs
function geomAreal(g){ if(!g) return 0; const poly = g.type==='Polygon'?[g.coordinates]:g.type==='MultiPolygon'?g.coordinates:[];
  return poly.reduce((s,p)=>s+Math.abs(ringAreal(p[0]))-p.slice(1).reduce((h,r)=>h+Math.abs(ringAreal(r)),0),0); }
function iRing(pt,r){ let in_=false; for(let i=0,j=r.length-1;i<r.length;j=i++){ const [xi,yi]=r[i],[xj,yj]=r[j]; if(((yi>pt[1])!==(yj>pt[1])) && pt[0]<(xj-xi)*(pt[1]-yi)/(yj-yi)+xi) in_=!in_; } return in_; }
function iGeom(pt,g){ if(!g) return false; const poly = g.type==='Polygon'?[g.coordinates]:g.type==='MultiPolygon'?g.coordinates:[];
  return poly.some(p=>iRing(pt,p[0]) && !p.slice(1).some(h=>iRing(pt,h))); }
function geomPunkter(g, ut=[]){ const gå=(c)=>{ if(typeof c[0]==='number') ut.push(c); else c.forEach(gå); }; if(g&&g.coordinates) gå(g.coordinates); return ut; }
function geomBox(g){ let b=[Infinity,Infinity,-Infinity,-Infinity]; for(const p of geomPunkter(g)){ if(p[0]<b[0])b[0]=p[0]; if(p[1]<b[1])b[1]=p[1]; if(p[0]>b[2])b[2]=p[0]; if(p[1]>b[3])b[3]=p[1]; } return b; }
const boxSkar = (a,b) => a[0]<=b[2] && b[0]<=a[2] && a[1]<=b[3] && b[1]<=a[3];
function geomKonv(g, fn){ const gå=c=>typeof c[0]==='number'? fn(c[0],c[1]).map(rund) : c.map(gå); return {type:g.type, coordinates:gå(g.coordinates)}; }
// Tyngdpunkt för etikett: största ytans yttre ring.
function etikettPunkt(g){ const poly = g.type==='Polygon'?[g.coordinates]:g.type==='MultiPolygon'?g.coordinates:null; if(!poly) return geomPunkter(g)[0];
  const r = poly.map(p=>p[0]).sort((x,y)=>Math.abs(ringAreal(y))-Math.abs(ringAreal(x)))[0]; let A=0,cx=0,cy=0;
  for(let i=0,j=r.length-1;i<r.length;j=i++){ const f=r[j][0]*r[i][1]-r[i][0]*r[j][1]; A+=f; cx+=(r[j][0]+r[i][0])*f; cy+=(r[j][1]+r[i][1])*f; }
  const c = A ? [cx/(3*A), cy/(3*A)] : r[0]; if (iRing(c,r)) return c;
  const b=geomBox(g), y=(b[1]+b[3])/2, xs=[]; for(let i=0,j=r.length-1;i<r.length;j=i++){ const [xi,yi]=r[i],[xj,yj]=r[j]; if((yi>y)!==(yj>y)) xs.push(xi+(y-yi)*(xj-xi)/(yj-yi)); }
  xs.sort((p,q)=>p-q); return xs.length>=2 ? [(xs[0]+xs[1])/2, y] : c; }

// ---- Shapefile ----
function shpLas(shp, dbf, prjText, cpgText){
  const dv=new DataView(shp.buffer, shp.byteOffset, shp.byteLength), len=dv.getInt32(24,false)*2, feats=[];
  let p=100;
  while (p+8<=Math.min(len, shp.byteLength)){
    const clen=dv.getInt32(p+4,false)*2, s=p+8; p=s+clen; const typ=dv.getInt32(s,true);
    if (typ===0){ feats.push(null); continue; }
    const bas=typ%10;
    if (bas===1){ feats.push({type:'Point', coordinates:[dv.getFloat64(s+4,true), dv.getFloat64(s+12,true)]}); continue; }
    if (bas===8){ const n=dv.getInt32(s+36,true), pts=[]; for(let i=0;i<n;i++) pts.push([dv.getFloat64(s+40+16*i,true), dv.getFloat64(s+48+16*i,true)]); feats.push({type:'MultiPoint', coordinates:pts}); continue; }
    if (bas===3 || bas===5){ const np=dv.getInt32(s+36,true), n=dv.getInt32(s+40,true), delar=[]; for(let i=0;i<np;i++) delar.push(dv.getInt32(s+44+4*i,true));
      const o=s+44+4*np, ringar=[]; for(let i=0;i<np;i++){ const a=delar[i], b=i+1<np?delar[i+1]:n, r=[]; for(let k=a;k<b;k++) r.push([dv.getFloat64(o+16*k,true), dv.getFloat64(o+16*k+8,true)]); ringar.push(r); }
      if (bas===3){ feats.push(ringar.length===1?{type:'LineString',coordinates:ringar[0]}:{type:'MultiLineString',coordinates:ringar}); continue; }
      // Shapefile: yttre ringar medurs, hål moturs.
      const polys=[]; const hal=[];
      for (const r of ringar){ if (ringAreal(r)>=0) polys.push([r]); else hal.push(r); }
      for (const h of hal){ const q=polys.find(pp=>iRing(h[0],pp[0])); if(q) q.push(h); else polys.push([h.slice().reverse()]); }
      feats.push(polys.length===1?{type:'Polygon',coordinates:polys[0]}:{type:'MultiPolygon',coordinates:polys}); continue; }
    feats.push(null);
  }
  const attr = dbf ? dbfLas(dbf, cpgText) : {falt:[], rader:[]};
  const prj = tolkaPrj(prjText);
  return {geom:feats, falt:attr.falt, rader:attr.rader, prj};
}
function avkoda(bytes, cpg){
  const c=String(cpg||'').trim().toLowerCase();
  if (c && !/utf-?8/.test(c)) { try { return new TextDecoder(/1252|latin|8859/.test(c)?'windows-1252':c).decode(bytes); } catch(e){} }
  try { return new TextDecoder('utf-8',{fatal:true}).decode(bytes); } catch(e){ return new TextDecoder('windows-1252').decode(bytes); }
}
function dbfLas(b, cpg){
  const dv=new DataView(b.buffer,b.byteOffset,b.byteLength), n=dv.getUint32(4,true), hl=dv.getUint16(8,true), rl=dv.getUint16(10,true), falt=[];
  for (let o=32; o<hl-1 && b[o]!==0x0D; o+=32){ let namn=''; for(let i=0;i<11&&b[o+i];i++) namn+=String.fromCharCode(b[o+i]); falt.push({namn, typ:String.fromCharCode(b[o+11]), len:b[o+16]}); }
  const rader=[];
  for (let r=0;r<n;r++){ let o=hl+r*rl+1; const rad={};
    for (const f of falt){ const t=avkoda(b.subarray(o,o+f.len), cpg).trim(); o+=f.len; rad[f.namn] = (f.typ==='N'||f.typ==='F') ? (t===''?null:+t) : t; }
    rader.push(rad); }
  return {falt, rader};
}
// Skriver shapefil: typ 5 (yta), 3 (linje) eller 1 (punkt). poster = [{geom, props}], falt = [{namn, typ:'C'|'N', len, dec}]
function shpSkriv(poster, typ, falt){
  const delar=[], index=[]; let off=100; const box=[Infinity,Infinity,-Infinity,-Infinity];
  poster.forEach((p,i)=>{ let body;
    if (typ===1){ const [x,y]=p.geom.coordinates; body=new DataView(new ArrayBuffer(20)); body.setInt32(0,1,true); body.setFloat64(4,x,true); body.setFloat64(12,y,true); utvidga(box,[x,y],[x,y]); }
    else if (typ===3){ const delar2 = p.geom.type==='LineString'?[p.geom.coordinates]:p.geom.coordinates, n=delar2.reduce((s,r)=>s+r.length,0), b=geomBox(p.geom); utvidga(box,[b[0],b[1]],[b[2],b[3]]);
      body=new DataView(new ArrayBuffer(44+4*delar2.length+16*n)); body.setInt32(0,3,true); [b[0],b[1],b[2],b[3]].forEach((v,j)=>body.setFloat64(4+8*j,v,true)); body.setInt32(36,delar2.length,true); body.setInt32(40,n,true);
      let k=0; delar2.forEach((r,j)=>{ body.setInt32(44+4*j,k,true); k+=r.length; }); let o=44+4*delar2.length; delar2.flat().forEach(([x,y])=>{ body.setFloat64(o,x,true); body.setFloat64(o+8,y,true); o+=16; }); }
    else { const polys = p.geom.type==='Polygon'?[p.geom.coordinates]:p.geom.coordinates, ringar=[];
      polys.forEach(pp=>pp.forEach((r,k)=>{ let q=r.slice(); if(q.length&&(q[0][0]!==q[q.length-1][0]||q[0][1]!==q[q.length-1][1])) q.push(q[0]); const med=ringAreal(q)>0; if((k===0)!==med) q.reverse(); ringar.push(q); }));
      const n=ringar.reduce((s,r)=>s+r.length,0), b=geomBox(p.geom); utvidga(box,[b[0],b[1]],[b[2],b[3]]);
      body=new DataView(new ArrayBuffer(44+4*ringar.length+16*n)); body.setInt32(0,5,true); [b[0],b[1],b[2],b[3]].forEach((v,j)=>body.setFloat64(4+8*j,v,true)); body.setInt32(36,ringar.length,true); body.setInt32(40,n,true);
      let k=0; ringar.forEach((r,j)=>{ body.setInt32(44+4*j,k,true); k+=r.length; }); let o=44+4*ringar.length; ringar.flat().forEach(([x,y])=>{ body.setFloat64(o,x,true); body.setFloat64(o+8,y,true); o+=16; }); }
    const h=new DataView(new ArrayBuffer(8)); h.setInt32(0,i+1,false); h.setInt32(4,body.byteLength/2,false);
    index.push([off, body.byteLength]); delar.push(new Uint8Array(h.buffer), new Uint8Array(body.buffer)); off+=8+body.byteLength; });
  if (!poster.length) box.splice(0,4,0,0,0,0);
  const huvud=(langd)=>{ const h=new DataView(new ArrayBuffer(100)); h.setInt32(0,9994,false); h.setInt32(24,langd/2,false); h.setInt32(28,1000,true); h.setInt32(32,typ,true); box.forEach((v,j)=>h.setFloat64(36+8*j,v,true)); return new Uint8Array(h.buffer); };
  const shp=konkat([huvud(off), ...delar]);
  const shx=new DataView(new ArrayBuffer(8*index.length)); index.forEach(([o,l],i)=>{ shx.setInt32(8*i,o/2,false); shx.setInt32(8*i+4,l/2,false); });
  return {shp, shx:konkat([huvud(100+8*index.length), new Uint8Array(shx.buffer)]), dbf:dbfSkriv(poster.map(p=>p.props), falt)};
}
function utvidga(b,lo,hi){ b[0]=Math.min(b[0],lo[0]); b[1]=Math.min(b[1],lo[1]); b[2]=Math.max(b[2],hi[0]); b[3]=Math.max(b[3],hi[1]); }
function konkat(arr){ const n=arr.reduce((s,a)=>s+a.length,0), u=new Uint8Array(n); let o=0; for(const a of arr){ u.set(a,o); o+=a.length; } return u; }
function dbfSkriv(rader, falt){
  const enc=new TextEncoder(), rl=1+falt.reduce((s,f)=>s+f.len,0), hl=32+32*falt.length+1, d=new Date();
  const u=new Uint8Array(hl+rl*rader.length+1), dv=new DataView(u.buffer);
  u[0]=3; u[1]=d.getFullYear()-1900; u[2]=d.getMonth()+1; u[3]=d.getDate(); dv.setUint32(4,rader.length,true); dv.setUint16(8,hl,true); dv.setUint16(10,rl,true);
  falt.forEach((f,i)=>{ const o=32+32*i; for(let k=0;k<Math.min(10,f.namn.length);k++) u[o+k]=f.namn.charCodeAt(k); u[o+11]=f.typ.charCodeAt(0); u[o+16]=f.len; u[o+17]=f.dec||0; });
  u[hl-1]=0x0D;
  rader.forEach((r,j)=>{ let o=hl+rl*j; u[o++]=0x20;
    for (const f of falt){ const v=r[f.namn]; let b;
      if (f.typ==='N'){ const s = (v==null||v===''||isNaN(v)) ? '' : Number(v).toFixed(f.dec||0); b=enc.encode(s.padStart(f.len).slice(-f.len)); }
      else { b=enc.encode(String(v??'')); if(b.length>f.len){ let k=f.len; while(k>0 && (b[k]&0xC0)===0x80) k--; b=b.subarray(0,k); } const t=new Uint8Array(f.len).fill(0x20); t.set(b); b=t; }
      u.set(b,o); o+=f.len; } });
  u[u.length-1]=0x1A; return u;
}
const PRJ_3006 = 'PROJCS["SWEREF99_TM",GEOGCS["GCS_SWEREF99",DATUM["D_SWEREF99",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",15.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';

// ---- WKB (GeoPackage) ----
function wkbLas(u8){
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength); let o=0;
  const las=()=>{ const le=dv.getUint8(o)===1; o++; let t=dv.getUint32(o,le); o+=4; let dim=2;
    if (t&0x80000000){ dim+=1; } if (t&0x40000000){ dim+=1; } t&=0x0FFFFFFF; // EWKB-flaggor
    if (t>=1000 && t<4000){ dim = t>=3000?4:3; t%=1000; }
    const pt=()=>{ const x=dv.getFloat64(o,le), y=dv.getFloat64(o+8,le); o+=8*dim; return [x,y]; };
    const n=()=>{ const v=dv.getUint32(o,le); o+=4; return v; };
    const pts=()=>{ const k=n(), a=[]; for(let i=0;i<k;i++) a.push(pt()); return a; };
    if (t===1) return {type:'Point', coordinates:pt()};
    if (t===2) return {type:'LineString', coordinates:pts()};
    if (t===3){ const k=n(), r=[]; for(let i=0;i<k;i++) r.push(pts()); return {type:'Polygon', coordinates:r}; }
    if (t>=4 && t<=7){ const k=n(), g=[]; for(let i=0;i<k;i++) g.push(las()); const typ={4:'MultiPoint',5:'MultiLineString',6:'MultiPolygon'}[t];
      if (!typ) return g[0]||null; return {type:typ, coordinates:g.filter(Boolean).map(x=>x.coordinates)}; }
    if (t===10 || t===13 || t===15 || t===16) throw new Error('Kurvgeometri stöds inte');
    throw new Error('Okänd geometrityp '+t);
  };
  return las();
}
// GeoPackage-blob: "GP" + version + flaggor + srs_id + envelope, därefter WKB.
function gpkgGeom(u8){ if(!u8||u8.length<8||u8[0]!==0x47||u8[1]!==0x50) return null; const fl=u8[3], env=[0,32,48,48,64][(fl>>1)&7]||0; if(fl&0x10) return null; return wkbLas(u8.subarray(8+env)); }

// ---- Världsfil (.tfw/.jgw/.pgw/.wld) ----
function tolkaVarldsfil(t){ const v=String(t).trim().split(/\s+/).map(Number); if(v.length<6||v.some(isNaN)) return null;
  if (Math.abs(v[1])>1e-9 || Math.abs(v[2])>1e-9) return {fel:'Roterade bilder stöds inte'};
  return {px:v[0], py:v[3], x0:v[4]-v[0]/2, y0:v[5]-v[3]/2}; } // x0,y0 = övre vänstra hörnets kant

// ---- Zip-läsning (lagrade och deflate-komprimerade filer) ----
async function zipLista(blob){
  const slut = new DataView(await blob.slice(Math.max(0,blob.size-65557)).arrayBuffer());
  let e=-1; for(let i=slut.byteLength-22;i>=0;i--) if(slut.getUint32(i,true)===0x06054b50){ e=i; break; }
  if (e<0) throw new Error('Inte en zip-fil');
  let antal=slut.getUint16(e+10,true), cdStorlek=slut.getUint32(e+12,true), cdOff=slut.getUint32(e+16,true);
  const cd=new DataView(await blob.slice(cdOff, cdOff+cdStorlek).arrayBuffer()), lista=[]; let o=0;
  const dek=new TextDecoder();
  for (let i=0;i<antal && o+46<=cd.byteLength;i++){
    const metod=cd.getUint16(o+10,true), csize=cd.getUint32(o+20,true), size=cd.getUint32(o+24,true), nl=cd.getUint16(o+28,true), xl=cd.getUint16(o+30,true), kl=cd.getUint16(o+32,true), lo=cd.getUint32(o+42,true);
    const namn=dek.decode(new Uint8Array(cd.buffer, cd.byteOffset+o+46, nl)); o+=46+nl+xl+kl;
    if (namn.endsWith('/')) continue;
    lista.push({namn, size, async blob(){ const h=new DataView(await blob.slice(lo,lo+30).arrayBuffer()); const start=lo+30+h.getUint16(26,true)+h.getUint16(28,true);
      const data=blob.slice(start,start+csize); if(metod===0) return data;
      if(metod===8 && typeof DecompressionStream!=='undefined') return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      throw new Error('Packa upp zip-filen först (komprimeringen stöds inte här).'); }});
  }
  return lista;
}
// Rutnät för kartbilder (samma som Lantmäteriets SWEREF 99 TM-rutnät): nivå z har 4096/2^z m per pixel.
const KART = {RES0:4096, OX:-1200000, OY:8500000, TS:256};
const rutStorlek = z => KART.TS*KART.RES0/Math.pow(2,z);
if (typeof module!=='undefined') module.exports = Object.assign(module.exports||{}, {tmProj, SWEREF, RT90, tillSweref, tolkaPrj, gissaSystem, ringAreal, geomAreal, iGeom, geomBox, geomKonv, etikettPunkt, shpLas, dbfLas, shpSkriv, dbfSkriv, wkbLas, gpkgGeom, tolkaVarldsfil, zipLista, KART, rutStorlek, PRJ_3006});

// ---- KML (WGS 84, lon,lat) ----
function kmlLas(text){
  const doc=new DOMParser().parseFromString(text,'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('KML-filen kunde inte läsas');
  const T=(el,n)=>[...el.getElementsByTagNameNS('*',n)], barn=(el,n)=>[...el.children].filter(c=>c.localName===n);
  const koord=el=>{ const c=T(el,'coordinates')[0]; return c ? c.textContent.trim().split(/\s+/).map(t=>t.split(',').map(Number)).filter(p=>p.length>=2&&!isNaN(p[0])&&!isNaN(p[1])).map(p=>[p[0],p[1]]) : []; };
  const poly=el=>{ const yt=T(el,'outerBoundaryIs')[0], inre=T(el,'innerBoundaryIs'); return yt ? [koord(yt), ...inre.map(koord)].filter(r=>r.length>=3) : null; };
  const obj=[], falt=new Set(['name']);
  // KML-stilar: färg (aabbggrr) per stil-id, och mappnamn (Folder) för att dela upp i lager.
  const stilFarg={}; T(doc,'Style').forEach(st=>{ const id=st.getAttribute('id'); if(!id) return; const c=(T(st,'PolyStyle')[0]&&T(T(st,'PolyStyle')[0],'color')[0]) || (T(st,'LineStyle')[0]&&T(T(st,'LineStyle')[0],'color')[0]);
    const v=c&&c.textContent.trim(); if(v && /^[0-9a-f]{8}$/i.test(v)) stilFarg['#'+id]='#'+v.slice(6,8)+v.slice(4,6)+v.slice(2,4); });
  T(doc,'StyleMap').forEach(sm=>{ const id=sm.getAttribute('id'); const pr=T(sm,'Pair').find(x=>(T(x,'key')[0]||{}).textContent==='normal'); const u=pr&&T(pr,'styleUrl')[0]; if(id&&u&&stilFarg[u.textContent.trim()]) stilFarg['#'+id]=stilFarg[u.textContent.trim()]; });
  const mappAv=el=>{ for(let e=el.parentElement; e; e=e.parentElement) if(e.localName==='Folder'){ const n=[...e.children].find(c=>c.localName==='name'); return n?n.textContent.trim():''; } return ''; };
  // pcSKOG använder egna objekttyper (<Schema parent="Placemark" name="S_lines_I"/>).
  const typer=new Set(['Placemark']); T(doc,'Schema').forEach(sc=>{ if(sc.getAttribute('parent')==='Placemark' && sc.getAttribute('name')) typer.add(sc.getAttribute('name')); });
  const pms=[...typer].flatMap(t=>T(doc,t));
  for (const pm of pms){
    const polys=T(pm,'Polygon').map(poly).filter(Boolean), linjer=T(pm,'LineString').map(koord).filter(r=>r.length>1), pkt=T(pm,'Point').map(koord).filter(r=>r.length).map(r=>r[0]);
    let g=null;
    if (polys.length) g = polys.length===1 ? {type:'Polygon',coordinates:polys[0]} : {type:'MultiPolygon',coordinates:polys};
    else if (linjer.length) g = linjer.length===1 ? {type:'LineString',coordinates:linjer[0]} : {type:'MultiLineString',coordinates:linjer};
    else if (pkt.length) g = pkt.length===1 ? {type:'Point',coordinates:pkt[0]} : {type:'MultiPoint',coordinates:pkt};
    if (!g) continue;
    const p={}; const nm=barn(pm,'name')[0]; if(nm) p.name=nm.textContent.trim();
    const ds=barn(pm,'description')[0]; if(ds && ds.textContent.trim()){ p.description=ds.textContent.trim(); falt.add('description'); }
    if (pm.getAttribute('id')){ p.kml_id=pm.getAttribute('id'); falt.add('kml_id'); }
    T(pm,'Data').forEach(d=>{ const n=d.getAttribute('name'), v=T(d,'value')[0]; if(n){ p[n]=v?v.textContent.trim():''; falt.add(n); } });
    T(pm,'SimpleData').forEach(d=>{ const n=d.getAttribute('name'); if(n){ p[n]=d.textContent.trim(); falt.add(n); } });
    const su=barn(pm,'styleUrl')[0], farg=su?stilFarg[su.textContent.trim().replace(/^.*#/,'#')]:null;
    obj.push({g,p,mapp:mappAv(pm),farg});
  }
  return {obj, falt:[...falt]};
}
const xmlEsc = v => String(v??'').replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
// poster = [{geom (3006), namn, props}] per mapp: [{namn, poster, stil}]
function kmlSkriv(dokNamn, mappar){
  const ll=([e,n])=>{ const [la,lo]=SWEREF.bak(e,n); return lo.toFixed(8)+','+la.toFixed(8); };
  const ring=r=>`<LinearRing><coordinates>${r.map(ll).join(' ')}</coordinates></LinearRing>`;
  const poly=p=>`<Polygon><outerBoundaryIs>${ring(p[0])}</outerBoundaryIs>${p.slice(1).map(h=>`<innerBoundaryIs>${ring(h)}</innerBoundaryIs>`).join('')}</Polygon>`;
  const geom=g=> g.type==='Point' ? `<Point><coordinates>${ll(g.coordinates)}</coordinates></Point>` : g.type==='Polygon' ? poly(g.coordinates) : `<MultiGeometry>${g.coordinates.map(poly).join('')}</MultiGeometry>`;
  const data=p=>{ const e=Object.entries(p||{}).filter(([,v])=>v!=null&&v!==''); return e.length?`<ExtendedData>${e.map(([k,v])=>`<Data name="${xmlEsc(k)}"><value>${xmlEsc(v)}</value></Data>`).join('')}</ExtendedData>`:''; };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xmlEsc(dokNamn)}</name>
<Style id="avd"><LineStyle><color>ff1d6bf2</color><width>2.5</width></LineStyle><PolyStyle><color>201d6bf2</color></PolyStyle></Style>
<Style id="yta"><IconStyle><scale>0.7</scale></IconStyle><LabelStyle><scale>0.8</scale></LabelStyle></Style>
${mappar.map(m=>`<Folder><name>${xmlEsc(m.namn)}</name>\n${m.poster.map(p=>`<Placemark>${p.id?'':''}<name>${xmlEsc(p.namn)}</name><styleUrl>#${m.stil}</styleUrl>${data(p.props)}${geom(p.geom)}</Placemark>`).join('\n')}\n</Folder>`).join('\n')}
</Document></kml>\n`;
}
if (typeof module!=='undefined') Object.assign(module.exports, {kmlSkriv, xmlEsc});

// ---- Ytor av linjer (pcSKOG exporterar avdelningar som linjer) ----
// linjer: [[[E,N],...], ...] i meter. Returnerar polygoner [[yttre ring, hål...], ...].
function polygonisera(linjer, tol){
  tol = tol || 0.05;
  const segs=[]; for (const l of linjer) for (let i=1;i<l.length;i++){ const a=l[i-1], b=l[i]; if (Math.hypot(b[0]-a[0],b[1]-a[1])>tol) segs.push([a,b]); }
  const n=segs.length, delning=segs.map(()=>[0,1]);
  const box=segs.map(([a,b])=>[Math.min(a[0],b[0])-tol,Math.min(a[1],b[1])-tol,Math.max(a[0],b[0])+tol,Math.max(a[1],b[1])+tol]);
  const param=(p,a,b)=>{ const vx=b[0]-a[0], vy=b[1]-a[1], l=vx*vx+vy*vy; const t=((p[0]-a[0])*vx+(p[1]-a[1])*vy)/l; if(t<=0||t>=1) return null; const x=a[0]+t*vx-p[0], y=a[1]+t*vy-p[1]; return x*x+y*y<=tol*tol ? t : null; };
  for (let i=0;i<n;i++) for (let j=i+1;j<n;j++){
    const A=box[i], B=box[j]; if (A[0]>B[2]||B[0]>A[2]||A[1]>B[3]||B[1]>A[3]) continue;
    const [p,q]=segs[i], [r,s]=segs[j];
    // ändpunkter som ligger på den andra linjen (T-korsningar)
    for (const [x,k,o] of [[r,i,segs[i]],[s,i,segs[i]],[p,j,segs[j]],[q,j,segs[j]]]){ const t=param(x,o[0],o[1]); if(t!=null) delning[k].push(t); }
    // äkta korsningar
    const d=(q[0]-p[0])*(s[1]-r[1])-(q[1]-p[1])*(s[0]-r[0]); if (Math.abs(d)<1e-12) continue;
    const t=((r[0]-p[0])*(s[1]-r[1])-(r[1]-p[1])*(s[0]-r[0]))/d, u=((r[0]-p[0])*(q[1]-p[1])-(r[1]-p[1])*(q[0]-p[0]))/d;
    if (t>1e-9&&t<1-1e-9&&u>1e-9&&u<1-1e-9){ delning[i].push(t); delning[j].push(u); }
  }
  // Noder: punkter inom tol slås ihop.
  const noder=[], rutnat=new Map(), cell=Math.max(tol*2,0.01);
  const nod=p=>{ const cx=Math.floor(p[0]/cell), cy=Math.floor(p[1]/cell);
    for (let dx=-1;dx<=1;dx++) for (let dy=-1;dy<=1;dy++){ const l=rutnat.get((cx+dx)+','+(cy+dy)); if(l) for(const id of l){ const q=noder[id]; if(Math.hypot(q[0]-p[0],q[1]-p[1])<=tol) return id; } }
    const id=noder.length; noder.push([p[0],p[1]]); const k=cx+','+cy; (rutnat.get(k)||rutnat.set(k,[]).get(k)).push(id); return id; };
  const kanter=new Set();
  segs.forEach(([a,b],i)=>{ const ts=[...new Set(delning[i])].sort((x,y)=>x-y); let forra=nod(a);
    for (let k=1;k<ts.length;k++){ const t=ts[k], id = t===1 ? nod(b) : nod([a[0]+t*(b[0]-a[0]), a[1]+t*(b[1]-a[1])]); if(id!==forra) kanter.add(Math.min(id,forra)+'_'+Math.max(id,forra)); forra=id; } });
  const adj=new Map(); for (const k of kanter){ const [u,v]=k.split('_').map(Number); (adj.get(u)||adj.set(u,new Set()).get(u)).add(v); (adj.get(v)||adj.set(v,new Set()).get(v)).add(u); }
  // Ta bort lösa ändar (t.ex. diken som slutar i skogen).
  let andrat=true; while (andrat){ andrat=false; for (const [u,s] of adj) if (s.size<=1){ for(const v of s){ adj.get(v).delete(u); } adj.delete(u); andrat=true; } }
  const sorterad=new Map(); for (const [u,s] of adj){ const p=noder[u]; sorterad.set(u,[...s].sort((a,b)=>Math.atan2(noder[a][1]-p[1],noder[a][0]-p[0])-Math.atan2(noder[b][1]-p[1],noder[b][0]-p[0]))); }
  // Sammanhängande delar (för hål).
  const komp=new Map(); let kid=0; for (const u of adj.keys()){ if(komp.has(u)) continue; const st=[u]; komp.set(u,kid); while(st.length){ const x=st.pop(); for(const y of adj.get(x)) if(!komp.has(y)){ komp.set(y,kid); st.push(y); } } kid++; }
  // Följ ytorna: vid varje nod tas närmaste kant medurs från den kant man kom från.
  const besokt=new Set(), ytor=[], ytterkanter=[];
  for (const [u,l] of sorterad) for (const v of l){
    if (besokt.has(u+'_'+v)) continue; const ring=[]; let a=u, b=v, varv=0;
    while (!besokt.has(a+'_'+b) && varv++<1e6){ besokt.add(a+'_'+b); ring.push(noder[a]); const lb=sorterad.get(b), i=lb.indexOf(a); const c=lb[(i-1+lb.length)%lb.length]; a=b; b=c; }
    if (ring.length<3) continue; const ar=ringAreal(ring); // >0 = medurs
    if (ar<-1) ytor.push({ring, a:-ar, k:komp.get(u)}); else if (ar>1) ytterkanter.push({ring, a:ar, k:komp.get(u)});
  }
  // Ytterkant av en del som ligger inne i en yta i en annan del blir hål i den minsta sådana ytan.
  for (const yk of ytterkanter){ const p=yk.ring[0]; let bast=null;
    for (const y of ytor) if (y.k!==yk.k && y.a>yk.a && iRing(p,y.ring) && (!bast||y.a<bast.a)) bast=y;
    if (bast) (bast.hal=bast.hal||[]).push(yk.ring); }
  return ytor.map(y=>[y.ring, ...(y.hal||[])].map(r=>{ const q=r.map(p=>[rund(p[0]),rund(p[1])]); q.push(q[0].slice()); return q; }));
}
if (typeof module!=='undefined') Object.assign(module.exports, {polygonisera});

// ---- Linjer tillbaka till pcSKOG ----
// pcSKOG:s linjekoder (enligt pcSKOG:s KML-export).
const PCS_KOD = {16:'Fastighet', 23:'Traktorväg', 29:'Riket', 41:'Bäck/dike', 51:'Ägoslag', 53:'Avdelning'};
const PCS_PRIO = [29,16,51,53];
// ytor: [[ring,...],...] (avdelningsytor i 3006). kodLinjer: [{kod, c:[[E,N],...]}] (ursprungliga linjer med kod).
// Returnerar [{kod, c}] där varje gränssträcka finns en gång och får den ursprungliga linjens kod, annars 53 (Avdelning).
// Ursprungliga linjer som inte är gränser (bäck, väg) följer med oförändrade.
function avdLinjer(ytor, kodLinjer, tol){
  tol = tol || 0.3; const nk=p=>Math.round(p[0]*100)+','+Math.round(p[1]*100);
  const kanter=new Map(); // nyckel -> [a,b]
  ytor.forEach(poly=>poly.forEach(r=>{ for(let i=1;i<r.length;i++){ const a=r[i-1], b=r[i], ka=nk(a), kb=nk(b); if(ka===kb) continue; const k=ka<kb?ka+'|'+kb:kb+'|'+ka; if(!kanter.has(k)) kanter.set(k, ka<kb?[a,b]:[b,a]); } }));
  // Rutnät över segment för snabb sökning.
  const C=25, grid=new Map(), lagg=(seg,v)=>{ const [a,b]=seg; for(let x=Math.floor(Math.min(a[0],b[0])/C);x<=Math.floor(Math.max(a[0],b[0])/C);x++) for(let y=Math.floor(Math.min(a[1],b[1])/C);y<=Math.floor(Math.max(a[1],b[1])/C);y++){ const k=x+','+y; (grid.get(k)||grid.set(k,[]).get(k)).push(v); } };
  const avst=(p,a,b)=>{ const vx=b[0]-a[0], vy=b[1]-a[1], l=vx*vx+vy*vy; let t=l?((p[0]-a[0])*vx+(p[1]-a[1])*vy)/l:0; t=Math.max(0,Math.min(1,t)); return Math.hypot(a[0]+t*vx-p[0], a[1]+t*vy-p[1]); };
  const nara=(g,p)=>{ const k=Math.floor(p[0]/C)+','+Math.floor(p[1]/C); return g.get(k)||[]; };
  const ks=[]; kodLinjer.forEach(l=>{ for(let i=1;i<l.c.length;i++){ const s={a:l.c[i-1], b:l.c[i], kod:+l.kod}; ks.push(s); lagg([s.a,s.b],s); } });
  const ut=[]; const eg=new Map(), kseg=[];
  for (const [a,b] of kanter.values()){ const m=[(a[0]+b[0])/2,(a[1]+b[1])/2]; let kod=null, bast=99;
    for (const s of nara(grid,m)) if (avst(m,s.a,s.b)<=tol){ const pr=PCS_PRIO.indexOf(s.kod), r=pr<0?50:pr; if(r<bast){ bast=r; kod=s.kod; } }
    kseg.push({a,b,kod:kod||53}); }
  kseg.forEach(s=>{ const C2=C; for(let x=Math.floor(Math.min(s.a[0],s.b[0])/C2);x<=Math.floor(Math.max(s.a[0],s.b[0])/C2);x++) for(let y=Math.floor(Math.min(s.a[1],s.b[1])/C2);y<=Math.floor(Math.max(s.a[1],s.b[1])/C2);y++){ const k=x+','+y; (eg.get(k)||eg.set(k,[]).get(k)).push(s); } });
  // Ursprungliga segment som inte ligger på någon avdelningsgräns behålls.
  for (const s of ks){ const m=[(s.a[0]+s.b[0])/2,(s.a[1]+s.b[1])/2]; if (!nara(eg,m).some(e=>avst(m,e.a,e.b)<=tol)) kseg.push({a:s.a,b:s.b,kod:s.kod}); }
  // Sätt ihop segment med samma kod till sammanhängande linjer.
  const perKod=new Map(); kseg.forEach(s=>(perKod.get(s.kod)||perKod.set(s.kod,[]).get(s.kod)).push(s));
  for (const [kod, segs] of perKod){
    const adj=new Map(), pt=new Map(); segs.forEach((s,i)=>{ const ka=nk(s.a), kb=nk(s.b); pt.set(ka,s.a); pt.set(kb,s.b); (adj.get(ka)||adj.set(ka,[]).get(ka)).push([i,kb]); (adj.get(kb)||adj.set(kb,[]).get(kb)).push([i,ka]); });
    const anv=new Set();
    const folj=start=>{ const c=[pt.get(start)]; let u=start; for(;;){ const n=(adj.get(u)||[]).find(([i])=>!anv.has(i)); if(!n) break; anv.add(n[0]); u=n[1]; c.push(pt.get(u)); if((adj.get(u)||[]).length!==2) break; } return c; };
    for (const [k,l] of adj) if (l.length!==2) while (l.some(([i])=>!anv.has(i))) ut.push({kod, c:folj(k)});
    for (const [k,l] of adj) while (l.some(([i])=>!anv.has(i))) ut.push({kod, c:folj(k)});
  }
  return ut.filter(l=>l.c.length>1).map(l=>({kod:l.kod, c:l.c.map(p=>[rund(p[0]),rund(p[1])])}));
}
if (typeof module!=='undefined') Object.assign(module.exports, {avdLinjer, PCS_KOD, PCS_PRIO});
// Punkt som säkert ligger inne i ytan (inte i ett hål): för avdelningens ID-punkt.
function inrePunkt(g){
  const ringar=polysAvG(g).flat(), b=geomBox(g);
  const kant=p=>{ let m=Infinity; ringar.forEach(r=>{ for(let i=1;i<r.length;i++){ const a=r[i-1], q=r[i], vx=q[0]-a[0], vy=q[1]-a[1], l=vx*vx+vy*vy; let t=l?((p[0]-a[0])*vx+(p[1]-a[1])*vy)/l:0; t=Math.max(0,Math.min(1,t)); m=Math.min(m,Math.hypot(a[0]+t*vx-p[0],a[1]+t*vy-p[1])); } }); return m; };
  const c=etikettPunkt(g); if (iGeom(c,g) && kant(c)>Math.min(1,(b[2]-b[0])/10)) return c.map(rund); let bast=null, bb=0;
  for (const f of [0.5037,0.3511,0.6489,0.2063,0.7937,0.1171,0.8829,0.4243,0.5757,0.2771,0.7229]){ const y=b[1]+(b[3]-b[1])*f, xs=[];
    ringar.forEach(r=>{ for(let i=0,j=r.length-1;i<r.length;j=i++){ const [xi,yi]=r[i],[xj,yj]=r[j]; if((yi>y)!==(yj>y)) xs.push(xi+(y-yi)*(xj-xi)/(yj-yi)); } });
    xs.sort((p,q)=>p-q); for (let k=0;k+1<xs.length;k+=2){ const w=xs[k+1]-xs[k], p=[(xs[k]+xs[k+1])/2,y]; const sk=w>bb && iGeom(p,g) ? Math.min(w/2, kant(p)) : 0; if(sk>bb){ bb=sk; bast=p; } } }
  return (bast||c).map(rund);
}
const polysAvG = g => g.type==='Polygon'?[g.coordinates]:g.type==='MultiPolygon'?g.coordinates:[];
if (typeof module!=='undefined') Object.assign(module.exports, {inrePunkt});
// Slår ihop angränsande ytor (gemensamma kanter tas bort). polys: [[ring,...],...]. Returnerar polygoner.
function losUpp(polys){
  if (polys.length<2) return polys;
  const nk=p=>Math.round(p[0]*100)+','+Math.round(p[1]*100), kant=new Map();
  polys.forEach(p=>p.forEach(r=>{ for(let i=1;i<r.length;i++){ const a=r[i-1], b=r[i], ka=nk(a), kb=nk(b); if(ka===kb) continue; const k=ka<kb?ka+'|'+kb:kb+'|'+ka; const e=kant.get(k); if(e) e.n++; else kant.set(k,{a,b,n:1}); } }));
  const kvar=[...kant.values()].filter(e=>e.n===1).map(e=>[e.a,e.b]);
  const ut=polygonisera(kvar, 0.01); return ut.length ? ut : polys;
}
if (typeof module!=='undefined') Object.assign(module.exports, {losUpp});
// ---- Korsande linjer (som pcSKOG:s Avkorta) ----
// Korsningar mellan linjen c och linjerna i andra ([{id, c}]). Returnerar [{s (läge längs c: segment+andel), p, id, j (segment i den andra), u}].
function korsningar(c, andra){
  const ut=[];
  for (let i=1;i<c.length;i++){ const p=c[i-1], q=c[i], bx=[Math.min(p[0],q[0]),Math.min(p[1],q[1]),Math.max(p[0],q[0]),Math.max(p[1],q[1])];
    for (const o of andra) for (let j=1;j<o.c.length;j++){ const r=o.c[j-1], s=o.c[j];
      if (Math.max(r[0],s[0])<bx[0]||Math.min(r[0],s[0])>bx[2]||Math.max(r[1],s[1])<bx[1]||Math.min(r[1],s[1])>bx[3]) continue;
      const d=(q[0]-p[0])*(s[1]-r[1])-(q[1]-p[1])*(s[0]-r[0]); if (Math.abs(d)<1e-12) continue;
      const t=((r[0]-p[0])*(s[1]-r[1])-(r[1]-p[1])*(s[0]-r[0]))/d, u=((r[0]-p[0])*(q[1]-p[1])-(r[1]-p[1])*(q[0]-p[0]))/d;
      if (t<-1e-9||t>1+1e-9||u<-1e-9||u>1+1e-9) continue;
      ut.push({s:i-1+t, p:[rund(p[0]+t*(q[0]-p[0])), rund(p[1]+t*(q[1]-p[1]))], id:o.id, j:j-1, u}); } }
  return ut.sort((a,b)=>a.s-b.s);
}
// Del av linjen mellan lägena s0 och s1 (segment+andel).
function delAvLinje(c, s0, s1){
  const P=s=>{ const i=Math.min(Math.floor(s), c.length-2), t=s-i; return [rund(c[i][0]+t*(c[i+1][0]-c[i][0])), rund(c[i][1]+t*(c[i+1][1]-c[i][1]))]; };
  const ut=[P(s0)]; for (let k=Math.floor(s0)+1; k<=Math.ceil(s1)-1 && k<c.length; k++) if (k>s0+1e-9 && k<s1-1e-9) ut.push(c[k].slice()); ut.push(P(s1));
  return ut.filter((p,i)=>!i || Math.hypot(p[0]-ut[i-1][0],p[1]-ut[i-1][1])>0.005);
}
if (typeof module!=='undefined') Object.assign(module.exports, {korsningar, delAvLinje});
