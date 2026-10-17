// BeadWeaver logo generator. Node: `node generate.mjs` writes ./assets. Pure string output, no deps.
export function oklchHex(L,C,H){const h=H*Math.PI/180,a=C*Math.cos(h),b=C*Math.sin(h);
  const l=(L+0.3963377774*a+0.2158037573*b)**3,m=(L-0.1055613458*a-0.0638541728*b)**3,s=(L-0.0894841775*a-1.2914855480*b)**3;
  const rgb=[4.0767416621*l-3.3077115913*m+0.2309699292*s,-1.2684380046*l+2.6097574011*m-0.3413193965*s,-0.0041960863*l-0.7034186147*m+1.7076147010*s];
  return '#'+rgb.map(v=>{v=Math.max(0,Math.min(1,v));v=v<=0.0031308?12.92*v:1.055*v**(1/2.4)-0.055;return Math.round(v*255).toString(16).padStart(2,'0');}).join('');}
export const COLOR={ink:oklchHex(0.22,0.01,80),paper:oklchHex(0.99,0.003,80),dark:oklchHex(0.2,0.01,80),light:oklchHex(0.96,0.003,80),blue:oklchHex(0.55,0.15,255),blueOnDark:oklchHex(0.62,0.15,255)};
// 6d geometry on a 96 grid: two threads each way, 8 wide, 40 apart; one oblong bead across the middle of each thread.
const L6={S:96,n:2,a:24,p:40,t:8,g:4,m:12,rx:4,tb:1,bl:14,bt:18};
const scl=(c,S,tmin)=>{const f=S/96,o={...c,S};['a','p','t','g','m','rx','bl','bt'].forEach(k=>{if(c[k]!=null)o[k]=c[k]*f;});if(tmin&&o.t<tmin){o.a-=(tmin-o.t)/2;o.t=tmin;}return o;};
export const DRAWING={96:L6,32:scl(L6,32),24:scl(L6,24,2),16:{...scl(L6,16,1.5),tb:0,b:3.5}};
const r=n=>+n.toFixed(3);
const rect=(x,y,w,h,f,rx)=>`<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${r(h)}"${rx?` rx="${r(rx)}"`:''} fill="${f}"/>`;
function parts(c){const {S,n,a,p,t,g,m,rx}=c,mask=[],beads=[],st=Array.from({length:n},(_,i)=>a+i*p),cx=S/2;
  st.forEach(s=>mask.push(rect(m,s,S-2*m,t,'#fff',rx)));st.forEach(s=>mask.push(rect(s,m,t,S-2*m,'#fff',rx)));
  st.forEach((sx,i)=>st.forEach((sy,j)=>{if((i+j)%2===0){mask.push(rect(sx-1,sy-g,t+2,t+2*g,'#000'));mask.push(rect(sx-g,sy,t+2*g,t,'#fff'));}else{mask.push(rect(sx-g,sy-1,t+2*g,t+2,'#000'));mask.push(rect(sx,sy-g,t,t+2*g,'#fff'));}}));
  if(c.tb)st.forEach(s=>{const cc=s+t/2;beads.push([cx,cc,c.bl,c.bt],[cc,cx,c.bt,c.bl]);});
  return {mask,beads,cx,tr:`translate(${cx} ${cx}) rotate(45) scale(0.92) translate(${-cx} ${-cx})`};}
const order=b=>[b[0],b[3],b[2],b[1]]; // top, right, bottom, left = clockwise once rotated
const ANIM=(begin)=>`<animate attributeName="opacity" values="0;1;1;0;0" keyTimes="0;.1;.3;.5;1" dur="2s" begin="${begin}s" repeatCount="indefinite"/>`;
const ANIM16='<animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.4;.6;1" dur="2s" repeatCount="indefinite"/>';
const beadEl=([x,y,w,h],f,anim)=>`<rect x="${r(x-w/2)}" y="${r(y-h/2)}" width="${r(w)}" height="${r(h)}" rx="${r(Math.min(w,h)/2)}" fill="${f}"${anim?` opacity="0">${anim}</rect>`:'/>'}`;
// opts: {fg, bead, bg?, radius?, working?}
export function mark(size,opts){const c=DRAWING[size],{S}=c,{mask,beads,cx,tr}=parts(c),id='bw'+size;
  const fg=opts.fg,bead=opts.bead,out=[];
  if(opts.bg)out.push(`<rect width="${S}" height="${S}"${opts.radius?` rx="${r(opts.radius*S)}"`:''} fill="${opts.bg}"/>`);
  out.push(`<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${S}" height="${S}"><g transform="${tr}">${mask.join('')}</g></mask></defs>`);
  out.push(`<rect width="${S}" height="${S}" fill="${fg}" mask="url(#${id})"/>`);
  let style='';
  if(!opts.working){out.push(`<g transform="${tr}">${beads.map(b=>beadEl(b,bead)).join('')}${c.b?`<circle cx="${cx}" cy="${cx}" r="${r(c.b/2)}" fill="${bead}"/>`:''}</g>`);}
  else{
    // SMIL, not CSS, so it animates as <img> too. SMIL can't see prefers-reduced-motion: swap to the static mark in code.
    // 8d "bead by bead": threads still, beads rest at 28% of the thread colour, each lights for ~0.6s in clockwise order on a 2s loop.
    const rest=`<g opacity=".28">${c.b?`<circle cx="${cx}" cy="${cx}" r="${r(c.b/2)}" fill="${fg}"/>`:beads.map(b=>beadEl(b,fg)).join('')}</g>`;
    const lit=c.b?`<circle cx="${cx}" cy="${cx}" r="${r(c.b/2)}" fill="${bead}" opacity="0">${ANIM16}</circle>`:order(beads).map((b,i)=>beadEl(b,bead,ANIM(i*0.5))).join('');
    out.push(`<g transform="${tr}">${rest}${lit}</g>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${opts.px||size}" height="${opts.px||size}">${style}${out.join('')}</svg>`;}
export function lockup(kind,theme){const C=COLOR,fg=theme==='dark'?C.light:C.ink,bead=theme==='dark'?C.blueOnDark:C.blue;
  const inner=s=>mark(96,{fg,bead}).replace(/^<svg[^>]*>/,'').replace(/<\/svg>$/,'').replace('id="bw96"','id="bwl'+s+'"').replace('url(#bw96)','url(#bwl'+s+')');
  const font=`font-family="IBM Plex Sans, sans-serif" font-weight="600" fill="${fg}"`;
  if(kind==='horizontal')return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 336 64" width="336" height="64"><g transform="scale(${64/96})">${inner('h')}</g><text x="80" y="47" font-size="44" letter-spacing="-1.1" ${font}>BeadWeaver</text></svg>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 126" width="160" height="126"><g transform="translate(36 0) scale(${88/96})">${inner('s')}</g><text x="80" y="120" font-size="26" letter-spacing="-.52" text-anchor="middle" ${font}>BeadWeaver</text></svg>`;}
export function all(){const C=COLOR,files={},V={'color-light':{fg:C.ink,bead:C.blue},'color-dark':{fg:C.light,bead:C.blueOnDark},'mono':{fg:'currentColor',bead:'currentColor'}};
  for(const s of [96,32,24,16])for(const [k,v] of Object.entries(V)){files[`mark/beadweaver-${s}-${k}.svg`]=mark(s,v);files[`working/beadweaver-working-${s}-${k}.svg`]=mark(s,{...v,working:1});}
  for(const k of ['horizontal','stacked'])for(const th of ['light','dark'])files[`lockup/beadweaver-lockup-${k}-${th}.svg`]=lockup(k,th);
  files['icon/icon-blue.svg']=mark(96,{fg:C.paper,bead:C.paper,bg:C.blue,radius:0.1875});
  files['icon/icon-light.svg']=mark(96,{fg:C.ink,bead:C.blue,bg:C.paper,radius:0.1875});
  files['icon/icon-dark.svg']=mark(96,{fg:C.light,bead:C.blueOnDark,bg:C.dark,radius:0.1875});
  files['jetbrains/pluginIcon.svg']=mark(96,{fg:C.ink,bead:C.blue,px:40});
  files['jetbrains/pluginIcon_dark.svg']=mark(96,{fg:C.light,bead:C.blueOnDark,px:40});
  files['jetbrains/toolWindow.svg']=mark(16,{fg:'#6C707E',bead:'#6C707E'});
  files['jetbrains/toolWindow_dark.svg']=mark(16,{fg:'#CED0D6',bead:'#CED0D6'});
  return files;}
if(typeof process!=='undefined'&&process.argv?.[1]?.endsWith('generate.mjs')){const fs=await import('node:fs'),path=await import('node:path');
  for(const [f,s] of Object.entries(all())){const p=path.join('assets',f);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,s);}console.log('written');}
