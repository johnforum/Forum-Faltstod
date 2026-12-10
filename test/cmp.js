const c = require(process.argv[2]); const fs=require('fs');
const inp = JSON.parse(fs.readFileSync(process.argv[3])); const exp = JSON.parse(fs.readFileSync(process.argv[4]));
let bad=0, n=0;
const close=(a,b)=>{ if((a===null||a===''||a===undefined) && (b===null||b===''||b===undefined||(typeof b==='string'&&b.startsWith('#')))) return true; if(typeof b!=='number'||a===null) return false; return Math.abs(a-b)<1e-6*Math.max(1,Math.abs(b)); };
inp.avd.forEach((avd,k)=>{
  const r=c.beraknaAvd(avd, inp.fk), e=exp[k];
  const pairs=[['volym',r.volym,e.volym],['si',r.si,e.si],['alder',r.alder,e.alder]];
  'TGBL'.split('').forEach((a,i)=>{pairs.push(['sum'+a,r.sum[a],e.sum[i]],['andel'+a,r.andel[a],e.andel[i]],['diam'+a,r.diam[a],e.diam[i]]);});
  for(const [nm,a,b] of pairs){ n++; if(!close(a,b)){bad++; console.log('DIFF avd',k+1,nm,a,b);} }
});
console.log(process.argv[3], 'checked',n,'diffs',bad);
