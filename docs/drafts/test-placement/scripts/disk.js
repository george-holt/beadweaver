// bw-fgxs: %TEMP%\bw-* directories grouped by name prefix, with size (sampled for large groups) and mtime range.
const fs=require('fs'),path=require('path'),os=require('os');
const T=os.tmpdir();
const ents=fs.readdirSync(T,{withFileTypes:true}).filter(e=>e.isDirectory()&&e.name.startsWith('bw-'));
const grp={};
for(const e of ents){const p=e.name.replace(/[-_.]?([A-Za-z0-9]{6}|\d{6,}|[0-9a-f]{6,})$/,'').replace(/\d+$/,'');(grp[p]??=[]).push(e.name)}
function size(d,deadline){let s=0,st=[d];while(st.length){if(Date.now()>deadline)return -1;const x=st.pop();let es;try{es=fs.readdirSync(x,{withFileTypes:true})}catch{continue}for(const e of es){const f=path.join(x,e.name);if(e.isDirectory())st.push(f);else if(e.isFile()){try{s+=fs.statSync(f).size}catch{}}}}return s}
let total=0;
for(const [g,names] of Object.entries(grp).sort((a,b)=>b[1].length-a[1].length)){
 const mt=names.map(n=>fs.statSync(path.join(T,n)).mtimeMs);
 const sample=names.length>50?names.filter((_,i)=>i%Math.ceil(names.length/50)===0):names;
 let sum=0,ok=0;const dl=Date.now()+60000;
 for(const n of sample){const s=size(path.join(T,n),dl);if(s>=0){sum+=s;ok++}}
 const est=ok?sum/ok*names.length:0;total+=est;
 console.log(`| ${g} | ${names.length} | ${(est/1e9).toFixed(2)} GB${sample.length<names.length?' (est from '+ok+')':''} | ${new Date(Math.min(...mt)).toISOString().slice(0,16)} | ${new Date(Math.max(...mt)).toISOString().slice(0,16)} | ${names[0]} |`);
}
console.log('dirs',ents.length,'total est GB',(total/1e9).toFixed(1));
