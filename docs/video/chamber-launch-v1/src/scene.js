import * as THREE from 'three';
import {clamp,sm,lerp,kf,easeOutBack,easeOutCubic,M,toon,basic,applyFace,lookAt,idle,makeChar} from './rig.js';
import {buildWorld} from './world.js';
import {makeTilt,makeLedger,makeWeb,makeDocs,drawFace,posBot} from './bots.js';
const W=1920,H=1080;
const renderer=new THREE.WebGLRenderer({canvas:document.getElementById('c'),antialias:true,preserveDrawingBuffer:true});
renderer.setSize(W,H,false);renderer.setPixelRatio(1);
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.05;
const scene=new THREE.Scene();
const cam=new THREE.PerspectiveCamera(40,W/H,0.1,80);
const WD=buildWorld(scene);
const S=(r,w=20,h=14)=>new THREE.SphereGeometry(r,w,h);
// phone with live reel screen
function makePhone(){
 const g=new THREE.Group();const body=M(new THREE.BoxGeometry(0.34,0.6,0.04),0x1a1530,{th:0.012});g.add(body);
 const cv=document.createElement('canvas');cv.width=136;cv.height=240;const x=cv.getContext('2d');const tex=new THREE.CanvasTexture(cv);tex.colorSpace=THREE.SRGBColorSpace;
 const sc=new THREE.Mesh(new THREE.PlaneGeometry(0.3,0.54),new THREE.MeshBasicMaterial({map:tex}));sc.position.z=0.023;g.add(sc);
 return {g,cv,x,tex};
}
function drawPhone(p,t,mode,seed){
 const x=p.x;
 if(mode==='slack'){x.fillStyle='#4a154b';x.fillRect(0,0,136,240);x.fillStyle='#fff';x.font='bold 16px InterB';x.fillText('# direct',10,24);
  for(let i=0;i<4;i++){x.fillStyle=['#ecb22e','#2eb67d','#36c5f0','#e01e5a'][i];x.fillRect(10,44+i*42,22,22);x.fillStyle='#ffffffdd';x.fillRect(40,46+i*42,70,8);x.fillRect(40,60+i*42,50,8);}
 }else{
  const h=(t*60+seed*120)%360;const g=x.createLinearGradient(0,0,136,240);g.addColorStop(0,`hsl(${h},85%,55%)`);g.addColorStop(1,`hsl(${(h+70)%360},85%,45%)`);x.fillStyle=g;x.fillRect(0,0,136,240);
  x.fillStyle='#ffffffcc';const bx=68+Math.sin(t*3+seed)*34,by=100+Math.cos(t*2.3+seed)*30;x.beginPath();x.arc(bx,by,26,0,7);x.fill();
  x.fillStyle='#ff5a7a';x.beginPath();x.arc(112,160+Math.sin(t*5)*4,12,0,7);x.fill();
  x.fillStyle='#fff';x.fillRect(10,210,80,6);x.fillRect(10,222,50,6);
 }
 p.tex.needsUpdate=true;
}
function makeHuman(o){
 const c=makeChar(Object.assign({r:0.3,leg:0.52,torso:0.5,hr:0.44,eye:0.28},o,{build(c){
  const hr=c.hr,hd=c.head;
  o.hair(c,hd,hr);
  c.phone=makePhone();c.phone.g.position.set(0,0.98,0.52);c.phone.g.rotation.x=-0.75;c.root.add(c.phone.g);
 }}));
 return c;
}
const wren=makeHuman({seed:2,skin:0xf2c29b,shirt:0x7a5cff,sleeve:0x7a5cff,pants:0x2f3a5a,shoe:0xfff4d6,iris:0x3a2a7a,
 hair(c,hd,hr){const hair=0x2b1b3a;
  for(let i=0;i<9;i++){const a=-0.9+i*0.225;const sp=M(new THREE.ConeGeometry(0.1,0.36,10),hair,{th:0.015});sp.position.set(Math.sin(a)*hr*0.82,hr*0.78+Math.cos(a)*0.05,-0.05-Math.abs(a)*0.04);sp.rotation.z=-a*0.9;sp.rotation.x=-0.12;hd.add(sp);}
  const cap=M(new THREE.SphereGeometry(hr*1.1,28,16,0,Math.PI*2,0,Math.PI*0.36),hair,{th:0.012});cap.position.set(0,0,-0.09);cap.rotation.x=-0.3;hd.add(cap);
  const band=M(new THREE.TorusGeometry(hr*1.12,0.035,8,28,Math.PI),0x1a1530,{th:0.012});hd.add(band);
  for(const s of[-1,1]){const cup=M(new THREE.CylinderGeometry(0.12,0.12,0.09,18),0xffe27a,{th:0.012});cup.rotation.z=Math.PI/2;cup.position.set(s*hr*1.1,-0.02,0);hd.add(cup);}}});
const kai=makeHuman({seed:5,skin:0xc98c65,shirt:0xffb02e,sleeve:0xffb02e,pants:0x3b3b55,shoe:0x2b2038,iris:0x2a1a10,
 hair(c,hd,hr){const hair=0x1a1020;
  const cap=M(new THREE.SphereGeometry(hr*1.1,28,16,0,Math.PI*2,0,Math.PI*0.38),hair,{th:0.012});cap.position.set(0,0.01,-0.06);cap.rotation.x=-0.28;hd.add(cap);
  const top=M(new THREE.BoxGeometry(hr*1.4,0.16,hr*1.2),hair,{th:0.012});top.position.set(0,hr*0.95,-0.04);hd.add(top);
  const bun=M(S(0.12),hair,{th:0.012});bun.position.set(0,hr*0.9,-hr*0.95);hd.add(bun);}});
scene.add(wren.root);scene.add(kai.root);
const ledger=makeLedger(),tilt=makeTilt(),web=makeWeb(),docs=makeDocs();
for(const b of[ledger,tilt,web,docs])scene.add(b.root);
posBot(ledger,-5.0,0,-1.2,0.3);posBot(tilt,5.0,0,-1.2,-0.3);posBot(web,-1.7,0,-1.9,0.15);posBot(docs,-0.4,0,-1.9,-0.1);
// DOM
const capsEl=document.getElementById('caps');const el={};
function mk(id,cls,html,css){const d=document.createElement('div');d.className=cls;d.innerHTML=html;Object.assign(d.style,css||{});capsEl.appendChild(d);el[id]=d;return d;}
const big=(id,html,css)=>mk(id,'big',html,Object.assign({fontSize:'96px',lineHeight:'1.08'},css));
const SH='0 7px 0 #1a1530,0 0 40px rgba(0,0,0,.6)';
big('h1','POV: your agents are <span style="color:#7ef0ff">working</span>.<br>You are scrolling.',{top:'60px',fontSize:'82px',textShadow:SH});
big('c1','Agent asks you. You ask them.<br>They tell their agent.',{top:'50px',fontSize:'76px',textShadow:SH,color:'#ffe27a'});
big('t1','chamber',{fontSize:'230px',top:'20px',textShadow:'0 14px 0 #1a1530,0 0 60px rgba(126,240,255,.5)'});
big('t2','Slack for your coding agents.',{fontSize:'64px',top:'290px',textShadow:SH});
big('c2','Now they ask each other.<br>Files attached. You keep scrolling.',{top:'40px',fontSize:'72px',textShadow:SH});
big('c3','Change a contract. Every consumer answers.',{top:'900px',fontSize:'62px',textShadow:SH});
big('c4','See every talk.<br>Step in anytime.',{top:'160px',left:'1250px',width:'640px',fontSize:'72px',textShadow:SH,textAlign:'left'});
mk('k1','stk','End-to-end encrypted',{left:'1250px',top:'470px',fontSize:'44px',padding:'12px 26px 16px'});
mk('k2','stk','On your own server',{left:'1250px',top:'580px',fontSize:'44px',padding:'12px 26px 16px'});
big('e1','Free and open source',{fontSize:'96px',top:'110px',textShadow:SH});
big('e2','github.com/sankhya-ai/chamber',{fontSize:'66px',top:'250px',color:'#7ef0ff',textShadow:SH});
big('e3','Mac and Windows',{fontSize:'54px',top:'350px',textShadow:SH});
const chip=(id,css)=>mk(id,'stk','',Object.assign({fontSize:'34px',padding:'10px 22px 14px',transformOrigin:'center',borderWidth:'4px',boxShadow:'0 6px 0 #1a1530'},css));
chip('b1',{});chip('b2',{});chip('b3',{});chip('b4',{});chip('s1',{background:'#e8d6ff'});chip('s2',{background:'#e8d6ff'});chip('s3',{background:'#e8d6ff'});
chip('cnt',{left:'50px',top:'960px',fontSize:'44px'});
function setCap(id,t,t0,t1,o={}){const e=el[id];if(t<t0||t>t1){e.style.opacity=0;return;}
 const inn=o.inDur??0.28,out=o.outDur??0.2;const u=clamp((t-t0)/inn),v=clamp((t1-t)/out);
 const sc=lerp(o.from??1.3,1,easeOutBack(u));e.style.opacity=Math.min(clamp(u*3),sm(v));e.style.transform=`translateY(${(1-sm(v))*-50}px) scale(${sc}) rotate(${(1-u)*(o.rot??-2)}deg)`;}
const ui=document.getElementById('ui'),board=document.getElementById('board'),flash=document.getElementById('flash'),fade=document.getElementById('fade');
const tag=(id,txt,bg,show)=>{const e=document.getElementById(id);e.textContent=show?txt:'waiting';e.style.background=show?bg:'#fff';e.style.opacity=show?1:0.5;};
const tmpV=new THREE.Vector3();
function scr(x,y,z){tmpV.set(x,y,z).project(cam);return [(tmpV.x*0.5+0.5)*W,(1-(tmpV.y*0.5+0.5))*H];}
function bubble(id,text,t,t0,t1,wx,wy,wz,css){const e=el[id];e.innerHTML=text;if(t<t0||t>t1){e.style.opacity=0;return;}
 const u=clamp((t-t0)/0.25),v=clamp((t1-t)/0.2);const [sx,sy]=scr(wx,wy,wz);
 e.style.opacity=Math.min(u,v);e.style.left=(sx-e.offsetWidth/2)+'px';e.style.top=(sy-e.offsetHeight-10-(1-easeOutBack(u))*30)+'px';e.style.transform='none';}
function flyChip(id,text,t,t0,t1,A,B){const e=el[id];e.innerHTML=text;if(t<t0||t>t1){e.style.opacity=0;return;}
 const u=sm((t-t0)/(t1-t0));const a=scr(...A),b=scr(...B);const x=lerp(a[0],b[0],u),y=lerp(a[1],b[1],u)-Math.sin(u*Math.PI)*160;
 e.style.opacity=Math.min(clamp((t-t0)/0.15),clamp((t1-t)/0.15));e.style.left=(x-e.offsetWidth/2)+'px';e.style.top=(y-e.offsetHeight/2)+'px';e.style.transform=`rotate(${(u-0.5)*8}deg)`;}
// timeline constants
const ENV=[[13.0,14.2,-1],[14.8,16.0,1],[16.3,17.2,-1]];
const KAI_H=[-7.2,3.0,-0.2],WREN_H=[7.2,3.0,-0.2],LED_H=[-5,2.5,-1.2],TIL_H=[5,2.6,-1.2];
function sit(c,x,z,yaw,t,mode,seed){
 c.root.position.set(x,0.3,z);c.root.rotation.set(0,yaw,0);c.root.scale.setScalar(1.25);
 c.legs[0].rotation.x=c.legs[1].rotation.x=-1.5;c.hips.position.y=c.legLen;
 c.arms.forEach(a=>{a.piv.rotation.x=-1.05;a.piv.rotation.z=a.s*0.12;});
 c.body.rotation.x=0.12;
 c.phone.g.visible=true;drawPhone(c.phone,t,mode,seed);
}
function frame(t){
 if(t<0){sheetMode();return;}
 // phases of human state
 const kMode=(t>=4.0&&t<7.8)?'slack':(t>=8.2&&t<9.6?'slack':'reel');
 const wMode=(t>=5.0&&t<7.5)?'slack':(t>=8.3&&t<9.6?'slack':'reel');
 const bounceK=Math.sin(t*7)*0.02,bounceW=Math.sin(t*6.3+1)*0.02;
 sit(kai,-7.2,-0.4,0.55,t,kMode,1);sit(wren,7.2,-0.4,-0.55,t,wMode,3);
 kai.root.position.y=0.3+bounceK*(kMode==='reel'?1:0);wren.root.position.y=0.3+bounceW*(wMode==='reel'?1:0);
 // human faces
 const hf=(c,mode,tt,ph)=>{const f=c.face;
  if(mode==='reel'){const lau=Math.sin(tt*5+ph)>-0.2;f.smile=0.95;f.open=lau?0.55+0.25*Math.sin(tt*14+ph):0.2;f.lid=0.05;f.browY=0.9;f.tilt=0;f.blush=0.45;}
  else{f.smile=-0.55;f.open=0.1;f.lid=0.3;f.browY=0.3;f.tilt=-0.6;f.blush=0.1;}
  lookAt(c,new THREE.Vector3(c.root.position.x*0.9,0.9,0.9),0.9);c.head.rotation.x+=0.25;applyFace(c,tt);idle(c,tt,1);};
 let km=kMode,wm_=wMode;
 // after 9.6 both go slump, then reel again after tube
 const slump=t>=9.4&&t<10.6;
 if(slump){km=wm_='slack';}
 hf(kai,km,t,0);hf(wren,wm_,t,1.7);
 if(slump){kai.head.rotation.x=0.5;wren.head.rotation.x=0.5;}
 // Wren raises hand at 21.6
 const raise=sm((t-21.6)/0.5)*(1-sm((t-25.3)/0.4));
 if(raise>0.01){wren.arms[0].piv.rotation.x=lerp(-1.05,0,raise);wren.arms[0].piv.rotation.z=lerp(0.12,2.7+Math.sin(t*9)*0.25,raise);}
 if(t>26.2){wren.arms[0].piv.rotation.x=0;wren.arms[0].piv.rotation.z=2.7+Math.sin(t*9)*0.3;kai.arms[1].piv.rotation.x=0;kai.arms[1].piv.rotation.z=-2.7-Math.sin(t*9+1)*0.3;}
 // bots
 const bob=(b,k)=>{b.body.position.y=0.28+Math.abs(Math.sin(t*2.3+k))*0.03;};
 for(const[b,k]of[[ledger,0],[tilt,1.5],[web,0.7],[docs,2.2]])bob(b,k);
 let lm='load',tm='load';
 if(t>=3.1&&t<4.4)lm='think';else if(t>=4.4&&t<8.0)lm='load';
 if(t>=7.9&&t<8.4)lm='happy';
 if(t>=8.3&&t<9.7){tm='think';}
 if(t>=9.4&&t<10.6){lm='sleep';tm='sleep';}
 if(t>=10.6&&t<13.0){lm='wow';tm='wow';}
 if(t>=13.0&&t<14.0){tm='think';lm='think';}
 if(t>=14.0&&t<14.8){lm='check';tm='think';}
 if(t>=14.8&&t<16.3){lm='think';tm=t>15.6?'joy':'think';}
 if(t>=16.3){lm='happy';tm='happy';}
 if(t>=17.0&&t<18.8)lm='smirk';
 drawFace(ledger,t,lm,[Math.sin(t)*0.3,0]);drawFace(tilt,t,tm,[Math.cos(t)*0.3,0]);
 drawFace(web,t,t<17.4?'sleep':t<19.2?'wow':t<20?'think':'happy');drawFace(docs,t,t<17.7?'sleep':t<19.8?'wow':t<20.6?'think':'happy');
 const pop=(b,t0)=>{const u=easeOutBack((t-t0)/0.5);b.root.visible=t>=t0;b.root.scale.setScalar(Math.max(0.001,0.95*u));};pop(web,17.4);pop(docs,17.7);
 ledger.paper.visible=t>14.0&&t<16.3;ledger.paper.position.z=0.9+0.25*sm((t-14.0)/0.4);
 ledger.arms.forEach(a=>a.piv.rotation.z=a.s*(0.25+(lm==='load'?Math.abs(Math.sin(t*9+a.s))*0.5:0)));
 tilt.arms.forEach(a=>a.piv.rotation.z=a.s*(0.25+(tm==='load'?Math.abs(Math.sin(t*9+a.s*2))*0.5:(tm==='joy'?0.9:0))));
 // tube
 const tg=Math.max(0,Math.min(1,(t-10.5)/0.9));
 WD.tubeG.visible=t>=10.5;WD.tubeG.scale.x=Math.max(0.02,easeOutCubic(tg));
 WD.hatch.forEach(h=>{h.visible=t>=11.1;h.scale.setScalar(Math.max(.01,easeOutBack((t-11.1)/0.4)));});
 WD.rings.forEach((r,i)=>{r.visible=t>=10.9+i*0.06;r.scale.setScalar(Math.max(.01,easeOutBack((t-10.9-i*0.06)/0.3)));});
 WD.env.visible=false;
 for(const[a,b,d]of ENV){if(t>=a&&t<=b){const u=sm((t-a)/(b-a));WD.env.visible=true;WD.env.position.set(d<0?lerp(5.6,-5.6,u):lerp(-5.6,5.6,u),4.55+Math.sin(u*Math.PI*3)*0.05,-2.3);WD.env.rotation.z=Math.sin(u*20)*0.08;}}
 WD.bell.visible=t>=17.0&&t<19.4;WD.bell.rotation.z=Math.sin((t-17)*22)*0.5*Math.max(0,1-(t-17)/1.3);WD.bell.scale.setScalar(Math.max(.01,easeOutBack((t-17)/0.3)));
 WD.racks.forEach((l,i)=>{l.material.color.setHex(Math.sin(t*6+i*1.7)>0?0x66ff99:0x1d5a3a);});
 ledger.leds.forEach((l,i)=>l.material.color.setHex(Math.sin(t*5+i*2)>0?0x66ff99:0x1d5a3a));
 WD.lights.pl3.intensity=20+sm((t-10.5)/1)*25;
 // overlays
 const uin=sm((t-21.6)/0.45)*(1-sm((t-25.3)/0.35));ui.style.opacity=uin;ui.style.left='60px';ui.style.top=(110+(1-sm((t-21.6)/0.45))*80)+'px';
 const bin=sm((t-17.5)/0.4)*(1-sm((t-21.4)/0.35));board.style.opacity=bin;board.style.transform=`translateY(${(1-sm((t-17.5)/0.4))*-160}px)`;board.style.left='210px';board.style.top='40px';
 tag('t1','adapted \u2713','#8cf0b4',t>=18.4);tag('t2','seen','#ffe27a',t>=19.1);tag('t3','objects: needs a note','#9fd8ff',t>=19.8);
 camAt(t);
 // bubbles and chips (after camera)
 bubble('b1','Seconds or ms for <code style="font-family:monospace">expires_at</code>?',t,3.1,4.4,...LED_H);
 flyChip('s1','Kai: does mobile use seconds or ms?',t,4.4,5.6,KAI_H,WREN_H);
 flyChip('s2','Wren: ms. why?',t,6.0,7.0,WREN_H,KAI_H);
 flyChip('s3','Kai: "ms"',t,7.2,8.1,KAI_H,LED_H);
 bubble('b2','Send me the new auth schema file!',t,8.3,9.6,...TIL_H);
 bubble('b3','sigh.',t,9.0,9.9,-7.2,3.3,-0.2);bubble('b4','sigh.',t,9.2,10.1,7.2,3.3,-0.2);
 // counter
 const n=t<3.3?0:t<5.2?1:t<8.3?2:3;const cn=el.cnt;
 if(t>=3.3&&t<10.4){cn.innerHTML='Reels interrupted: '+n;cn.style.background='#ffb4b4';cn.style.opacity=1;cn.style.transform=`scale(${1+0.25*Math.max(0,1-((t-[3.3,5.2,8.3][n-1])/0.3))})`;}
 else if(t>=13.2&&t<17.2){cn.innerHTML='Reels interrupted: 0';cn.style.background='#b8f5c8';cn.style.opacity=clamp((t-13.2)/0.3);cn.style.transform='none';}
 else cn.style.opacity=0;
 // captions
 setCap('h1',t,0.2,2.9);setCap('c1',t,4.6,9.6,{from:1.2});
 setCap('t1',t,10.7,13.0,{from:1.5});setCap('t2',t,11.3,13.0,{from:1.15});
 setCap('c2',t,13.2,17.0);setCap('c3',t,17.3,21.2);
 setCap('c4',t,21.7,25.3,{from:1.15});setCap('k1',t,22.4,25.3,{from:1.1});setCap('k2',t,22.9,25.3,{from:1.1});
 setCap('e1',t,26.4,30.8,{from:1.2,outDur:0.1});setCap('e2',t,26.8,30.8,{from:1.15,outDur:0.1});setCap('e3',t,27.3,30.8,{from:1.1,outDur:0.1});
 let fl=0;for(const h of[[10.5,0.8],[17.0,0.5],[13.0,0.25],[14.8,0.25],[16.3,0.25],[21.6,0.3]]){const d=t-h[0];if(d>=0&&d<0.3)fl=Math.max(fl,h[1]*(1-d/0.3));}
 flash.style.opacity=fl;
 const dim=kf(t,[[26,0],[26.6,0.7]]);
 document.getElementById('vig').style.background=`radial-gradient(ellipse at center,rgba(0,0,0,${dim*0.4}) 0%,rgba(10,4,30,${0.35+dim*0.4}) 100%)`;
 fade.style.opacity=Math.max(t<0.25?1-t/0.25:0,kf(t,[[30.2,0],[30.9,1]]));
 renderer.render(scene,cam);
}
const shots=[[0,[0,3.3,11.6],[0,3.4,-1]],[3,[0,3.3,12.0],[0,3.5,-1]],[30,[0,3.3,12.2],[0,3.6,-1]]];
function camAt(t){let i=1;while(i<shots.length-1&&t>shots[i][0])i++;const a=shots[i-1],b=shots[i];const u=sm((t-a[0])/(b[0]-a[0]||1));
 const p=a[1].map((v,k)=>lerp(v,b[1][k],u)),g=a[2].map((v,k)=>lerp(v,b[2][k],u));cam.position.set(p[0]+Math.sin(t*0.5)*0.1,p[1],p[2]);cam.lookAt(g[0],g[1],g[2]);cam.fov=43;cam.updateProjectionMatrix();cam.updateMatrixWorld();}
function sheetMode(){
 for(const k in el)el[k].style.opacity=0;
 const P=[[wren,-6.2,'Wren','frontend dev'],[kai,-3.8,'Kai','backend dev'],[ledger,-1.3,'Ledger','backend agent'],[tilt,1.1,'Tilt','mobile agent'],[web,3.4,'Web','web agent'],[docs,5.5,'Docs','docs agent']];
 for(const c of[wren,kai]){c.legs.forEach(l=>l.rotation.x=0);c.arms.forEach(a=>{a.piv.rotation.x=0;a.piv.rotation.z=a.s*0.18;});c.body.rotation.x=0;c.phone.g.visible=false;c.face.smile=0.6;c.face.open=0.2;c.face.lid=0;c.face.blink=0;c.face.browY=0.5;c.face.tilt=0;}
 [wren,kai].forEach((c,i)=>{c.root.position.set(P[i][1],0,3.2);c.root.rotation.set(0,i?-0.25:0.25,0);lookAt(c,new THREE.Vector3(0,1.6,12),0.6);applyFace(c,1.2);});
 [ledger,tilt,web,docs].forEach((b,i)=>{b.root.visible=true;posBot(b,P[i+2][1],0,2.8,i%2?-0.2:0.2);b.root.scale.setScalar(i>1?1.15:1);drawFace(b,0.3,'happy');});
 WD.env.visible=false;WD.bell.visible=false;
 cam.position.set(0,1.9,16.5);cam.lookAt(0,1.2,2.5);cam.fov=36;cam.updateProjectionMatrix();
 board.style.opacity=0;ui.style.opacity=0;flash.style.opacity=0;fade.style.opacity=0;
 P.forEach(([o,x,n,r],i)=>{const id='L'+i;if(!el[id])mk(id,'big',`<div style="font-size:58px;color:#ffe27a;text-shadow:${SH}">${n}</div><div style="font-size:30px;font-family:InterB">${r}</div>`,{width:'300px',left:'0px',top:'820px',opacity:1});
  el[id].style.left=(960+x*118-150)+'px';el[id].style.opacity=1;});
 renderer.render(scene,cam);
}
window.renderFrame=async(t)=>{await document.fonts.ready;try{frame(t);}catch(e){console.log("ERR",e.stack.split("\n").slice(0,3).join("|"));throw e;}return true;};
window.sceneReady=true;
