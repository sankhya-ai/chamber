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
const fillL=new THREE.PointLight(0xfff0e0,0,14,1.4);scene.add(fillL);const fillL2=new THREE.PointLight(0xfff0e0,0,14,1.4);scene.add(fillL2);const glowL=new THREE.PointLight(0xff66aa,0,6,1.6);scene.add(glowL);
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
 const hr=0.125;
 const c=makeChar(Object.assign({r:0.19,leg:0.8,torso:0.3,hr,eye:0.19,eyeX:0.4,eyeY:0.06,browLen:0.3},o,{build(c){
  const hd=c.head;const skin=o.skin;
  // proportions: slimmer torso, thinner limbs
  c.torso.scale.set(1.08,1,0.64);
  c.legs.forEach(piv=>{piv.children[0].scale.set(0.78,1,0.78);const sh=piv.children[1];sh.scale.set(0.62,0.4,0.95);sh.position.set(0,-0.8+0.06,0.06);});
  c.arms.forEach(a=>{const arm=a.piv.children[0];arm.scale.set(0.55,1.35,0.55);arm.position.y=-0.27;
    a.hand.scale.set(0.5,0.62,0.4);a.hand.position.y=-0.62;
    const th=M(new THREE.CapsuleGeometry(0.016,0.04,4,8),skin,{th:0.006});th.position.set(-a.s*0.035,-0.6,0.02);th.rotation.z=a.s*0.9;a.piv.add(th);
    const sh=M(S(0.055,16,12),o.sleeve||o.shirt,{th:0.012});sh.position.set(0,-0.01,0);a.piv.add(sh);
    for(let f=0;f<3;f++){const fg=M(new THREE.CapsuleGeometry(0.011,0.04,4,6),skin,{th:0.005});fg.position.set((f-1)*0.022,-0.69,0.01);a.piv.add(fg);}});
  // neck + raise head
  hd.position.y+=0.075;
  const neck=M(new THREE.CylinderGeometry(0.052,0.06,0.16,14),skin,{th:0.008});neck.position.y=c.topY-0.02;c.body.add(neck);
  // jaw, nose, brow ridge
  const jaw=M(S(hr*0.62,20,14),skin,{th:0.008});jaw.scale.set(1.0,0.78,0.95);jaw.position.set(0,-hr*0.5,hr*0.32);hd.add(jaw);
  const chin=M(S(hr*0.24,14,10),skin,{th:0.006});chin.scale.set(1.1,0.8,0.9);chin.position.set(0,-hr*0.86,hr*0.62);hd.add(chin);
  const nose=M(S(hr*0.15,14,10),skin,{th:0.005});nose.scale.set(0.75,1.05,0.9);nose.position.set(0,-hr*0.12,hr*1.0);hd.add(nose);
  c.eyes.forEach(e=>e.lid.children.forEach(ch=>{if(ch.geometry&&ch.geometry.type==='TorusGeometry')ch.visible=false;}));
  c.phone=makePhone();c.phone.g.scale.setScalar(0.62);c.phone.g.position.set(0,0.98,0.5);c.phone.g.rotation.x=-0.75;c.root.add(c.phone.g);
  o.hair(c,hd,hr);
 }}));
 return c;
}
const wren=makeHuman({seed:2,skin:0xf0c09a,shirt:0x7a5cff,sleeve:0x7a5cff,pants:0x2f3a5a,shoe:0xfff4d6,iris:0x5a3a22,iris2:0x120c08,lid:0xe8b690,brow:0x2b1b1b,
 hair(c,hd,hr){const hair=0x4a2a30;
  const back=M(S(hr*1.16,26,18),hair,{th:0.01});back.scale.set(1.0,1.12,0.92);back.position.set(0,-hr*0.12,-hr*0.22);hd.add(back);
  const cap=M(new THREE.SphereGeometry(hr*1.1,28,16,0,Math.PI*2,0,Math.PI*0.45),hair,{th:0.01});cap.position.set(0,hr*0.02,-hr*0.04);cap.rotation.x=-0.42;hd.add(cap);
  for(const s of[-1,1]){const lock=M(new THREE.CapsuleGeometry(hr*0.2,hr*1.3,6,10),hair,{th:0.008});lock.position.set(s*hr*0.98,-hr*0.55,-hr*0.05);lock.rotation.z=s*0.08;hd.add(lock);
   const fr=M(S(hr*0.34,12,8),hair,{th:0.006});fr.scale.set(1.5,0.8,0.8);fr.position.set(s*hr*0.42,hr*0.72,hr*0.74);fr.rotation.z=s*-0.5;hd.add(fr);}
  const band=M(new THREE.TorusGeometry(hr*1.2,0.014,8,28,Math.PI),0x1a1530,{th:0.006});hd.add(band);
  for(const s of[-1,1]){const cup=M(new THREE.CylinderGeometry(hr*0.3,hr*0.3,hr*0.22,18),0xffd24a,{th:0.008});cup.rotation.z=Math.PI/2;cup.position.set(s*hr*1.12,-hr*0.05,0);hd.add(cup);}}});
const kai=makeHuman({seed:5,skin:0xb97c55,shirt:0xffb02e,sleeve:0xffb02e,pants:0x3b3b55,shoe:0x2b2038,iris:0x4a2c16,iris2:0x0e0806,lid:0xa96d49,brow:0x140c08,
 hair(c,hd,hr){const hair=0x2a1a1e;
  const cap=M(new THREE.SphereGeometry(hr*1.08,28,16,0,Math.PI*2,0,Math.PI*0.44),hair,{th:0.01});cap.position.set(0,hr*0.03,-hr*0.05);cap.rotation.x=-0.38;hd.add(cap);
  const qf=M(S(hr*0.78,24,16),hair,{th:0.01});qf.scale.set(1.12,0.55,1.0);qf.position.set(0,hr*0.86,hr*0.12);hd.add(qf);
  for(const s of[-1,1]){const sb=M(S(hr*0.2,10,8),hair,{th:0.006});sb.scale.set(0.5,1.3,0.7);sb.position.set(s*hr*0.96,-hr*0.12,hr*0.05);hd.add(sb);}
  const stub=M(S(hr*0.72,20,14),0x2a1a16,{th:0.004,mat:new THREE.MeshToonMaterial({color:0x2a1a16,transparent:true,opacity:0.35})});stub.scale.set(0.98,0.5,0.9);stub.position.set(0,-hr*0.62,hr*0.32);hd.add(stub);}});
scene.add(wren.root);scene.add(kai.root);
const ledger=makeLedger(),tilt=makeTilt(),web=makeWeb(),docs=makeDocs();
for(const b of[ledger,tilt,web,docs])scene.add(b.root);
posBot(ledger,-5.0,0,-1.2,0.3);posBot(tilt,5.0,0,-1.2,-0.3);posBot(web,-1.7,0,-1.9,0.15);posBot(docs,-0.4,0,-1.9,-0.1);
// ---------------- DOM
const capsEl=document.getElementById('caps');const el={};
function mk(id,cls,html,css){const d=document.createElement('div');d.className=cls;d.innerHTML=html;Object.assign(d.style,css||{});capsEl.appendChild(d);el[id]=d;return d;}
const big=(id,html,css)=>mk(id,'big',html,Object.assign({fontSize:'96px',lineHeight:'1.08'},css));
const SH='0 7px 0 #1a1530,0 0 40px rgba(0,0,0,.6)';
big('h1','POV: your agents are <span style="color:#7ef0ff">working</span>.<br>You are scrolling.',{top:'40px',fontSize:'84px',textShadow:SH});
big('c1','Agent asks you. You ask them.<br>They tell their agent.',{top:'36px',fontSize:'58px',textShadow:SH,color:'#ffe27a'});
big('t1','chamber',{fontSize:'230px',top:'20px',textShadow:'0 14px 0 #1a1530,0 0 60px rgba(126,240,255,.5)'});
big('t2','Slack for your coding agents.',{fontSize:'64px',top:'290px',textShadow:SH});
big('c2','Now they ask each other. Files attached.<br>You keep scrolling.',{top:'24px',fontSize:'56px',textShadow:SH});
big('c3','Change a contract.<br>Every consumer answers.',{top:'40px',fontSize:'70px',textShadow:'0 6px 0 #fff4d6',color:'#1a1530'});
big('c5','You can step in anytime.',{top:'900px',fontSize:'70px',textShadow:SH});
big('c4','See every talk.<br>Step in anytime.',{top:'160px',left:'1300px',width:'600px',fontSize:'68px',textShadow:SH,textAlign:'left'});
mk('k1','stk','End-to-end encrypted',{left:'1300px',top:'470px',fontSize:'44px',padding:'12px 26px 16px'});
mk('k2','stk','On your own server',{left:'1300px',top:'580px',fontSize:'44px',padding:'12px 26px 16px'});
big('e1','Free and open source',{fontSize:'96px',top:'110px',textShadow:SH});
big('e2','github.com/sankhya-ai/chamber',{fontSize:'66px',top:'250px',color:'#7ef0ff',textShadow:SH});
big('e3','Mac and Windows',{fontSize:'54px',top:'350px',textShadow:SH});
mk('cnt','stk','',{left:'50px',top:'960px',fontSize:'44px',padding:'10px 22px 14px'});
mk('lock','stk','<div style="font-family:InterM;font-size:24px;opacity:.6">LEDGER \u00b7 now</div><div style="font-family:InterB;font-size:40px;margin-top:6px">Seconds or ms for expires_at?</div>',{left:'1000px',top:'90px',width:'760px',background:'#f3f3f8',borderRadius:'34px',whiteSpace:'normal',padding:'26px 34px'});
mk('lapL','',' ',{position:'absolute',top:'700px'});mk('lapR','',' ',{position:'absolute',top:'700px'});mk('lapCap','stk','',{top:'30px',left:'960px',transform:'translateX(-50%)',fontSize:'60px',zIndex:9});mk('lapChipL','stk','',{left:'100px',top:'175px',fontSize:'38px',padding:'8px 22px 12px'});mk('lapChipR','stk','',{left:'1060px',top:'175px',fontSize:'38px',padding:'8px 22px 12px'});
mk('div','',' ',{position:'absolute',left:'954px',top:'0',width:'12px',height:'1080px',background:'#fff4d6',opacity:0});
mk('nameK','stk','Kai \u00b7 backend',{left:'60px',top:'900px',fontSize:'46px',opacity:0});mk('nameW','stk','Wren \u00b7 frontend',{left:'1010px',top:'900px',fontSize:'46px',opacity:0});
function setCap(id,t,t0,t1,o={}){const e=el[id];if(t<t0||t>t1){e.style.opacity=0;return;}
 const inn=o.inDur??0.28,out=o.outDur??0.2;const u=clamp((t-t0)/inn),v=clamp((t1-t)/out);
 const sc=lerp(o.from??1.3,1,easeOutBack(u));e.style.opacity=Math.min(clamp(u*3),sm(v));e.style.transform=`translateY(${(1-sm(v))*-50}px) scale(${sc}) rotate(${(1-u)*(o.rot??-2)}deg)`;}
const ui=document.getElementById('ui'),board=document.getElementById('board'),flash=document.getElementById('flash'),fade=document.getElementById('fade'),cv3=document.getElementById('c'),cv2=document.getElementById('c2'),g2=cv2.getContext('2d');
board.style.display='none';
const u01=(t,t0,d)=>clamp((t-t0)/d);
function rr(x,y,w,h,r,fill,stroke,lw){g2.beginPath();g2.roundRect(x,y,w,h,r);if(fill){g2.fillStyle=fill;g2.fill();}if(stroke){g2.lineWidth=lw||4;g2.strokeStyle=stroke;g2.stroke();}}
function txt(s,x,y,font,col,al='left'){g2.font=font;g2.fillStyle=col;g2.textAlign=al;g2.textBaseline='alphabetic';g2.fillText(s,x,y);}
function typed(s,t,t0,cps=28){const n=Math.max(0,Math.floor((t-t0)*cps));return s.slice(0,n);}
// ---------------- 2D scenes
function bgStripes(t,c1,c2){const g=g2.createLinearGradient(0,0,1920,1080);g.addColorStop(0,c1);g.addColorStop(1,c2);g2.fillStyle=g;g2.fillRect(0,0,1920,1080);g2.save();g2.globalAlpha=0.07;g2.fillStyle='#fff';for(let i=-4;i<14;i++){g2.save();g2.translate(((i*220+t*60)%2600)-300,0);g2.transform(1,0,-0.5,1,0,0);g2.fillRect(0,0,70,1080);g2.restore();}g2.restore();}
function reelScreen(x,y,w,h,t,seed){g2.save();g2.beginPath();g2.roundRect(x,y,w,h,36);g2.clip();
 const hh=(t*70+seed*110)%360;const g=g2.createLinearGradient(x,y,x+w,y+h);g.addColorStop(0,`hsl(${hh},90%,58%)`);g.addColorStop(1,`hsl(${(hh+80)%360},90%,45%)`);g2.fillStyle=g;g2.fillRect(x,y,w,h);
 g2.fillStyle='#ffffffdd';g2.beginPath();g2.arc(x+w/2+Math.sin(t*3+seed)*w*0.22,y+h*0.42+Math.cos(t*2.3+seed)*h*0.08,w*0.17,0,7);g2.fill();
 g2.fillStyle='#ffffff55';g2.beginPath();g2.arc(x+w*0.2+Math.cos(t*2)*20,y+h*0.7,w*0.1,0,7);g2.fill();
 g2.fillStyle='#fff';g2.fillRect(x+24,y+h-70,w*0.5,12);g2.fillRect(x+24,y+h-46,w*0.32,12);
 g2.fillStyle='#ff4d6d';g2.beginPath();g2.arc(x+w-50,y+h*0.62+Math.sin(t*6)*5,26,0,7);g2.fill();
 g2.restore();}
function phoneFrame(cx,cy,w,hgt,rot,t,seed,user,likes){g2.save();g2.translate(cx,cy);g2.rotate(rot);rr(-w/2-18,-hgt/2-18,w+36,hgt+36,58,'#0d0a1e','#7ef0ff',6);reelScreen(-w/2,-hgt/2,w,hgt,t,seed);
 g2.fillStyle='#0d0a1e';g2.beginPath();g2.roundRect(-60,-hgt/2+12,120,26,13);g2.fill();
 txt(user,-w/2+24,hgt/2-110,'700 30px InterB','#fff');txt(likes,-w/2+24,hgt/2-76,'500 24px InterM','#ffffffcc');g2.restore();}
function scene1(t){bgStripes(t,'#140a33','#3a1470');
 const bob=Math.sin(t*2)*8;
 phoneFrame(590,640+bob,380,700,-0.07,t,1,'@kai.builds','48.2K likes');phoneFrame(1330,650-bob,380,700,0.07,t+2,3,'@wren.ui','91K likes');
 for(let i=0;i<10;i++){const k=(t*0.8+i*0.17)%1;g2.globalAlpha=Math.min(1,(1-k)*2);g2.fillStyle=['#ff4d6d','#ffd24a','#7ef0ff'][i%3];const x=(i%2?1330:590)+Math.sin(k*8+i)*70,y=900-k*620;g2.beginPath();g2.arc(x,y,14+i%3*5,0,7);g2.fill();g2.globalAlpha=1;}
 rr(700,930,540,90,45,'#ffffff18','#ffffff44',3);txt("agents are working",730,990,'700 34px InterB','#9fb0ff');for(let i=0;i<3;i++){g2.fillStyle=(Math.floor(t*4)%3===i)?'#7ef0ff':'#7ef0ff55';g2.beginPath();g2.arc(1170+i*22,975,8,0,7);g2.fill();}
}
function avatar(x,y,r,col,ch){g2.fillStyle=col;g2.beginPath();g2.arc(x,y,r,0,7);g2.fill();txt(ch,x,y+r*0.35,`700 ${r*1.0}px InterB`,'#fff','center');}
function scene3(t){g2.fillStyle='#2a1030';g2.fillRect(0,0,1920,1080);
 const X=210,Y=170,Wd=1500,Hh=860;rr(X,Y,Wd,Hh,26,'#fff','#1a1530',6);
 g2.save();g2.beginPath();g2.roundRect(X,Y,Wd,Hh,26);g2.clip();
 g2.fillStyle='#3f0e40';g2.fillRect(X,Y,300,Hh);txt('acme eng',X+28,Y+60,'700 34px InterB','#fff');
 ['# general','# backend-mobile','# releases','# random'].forEach((c,i)=>{if(i===1){rr(X+14,Y+104+i*54-30,272,46,10,'#1164a3');}txt(c,X+30,Y+104+i*54,'700 28px InterB',i===1?'#fff':'#cfc3cf');});
 txt('Direct messages',X+28,Y+400,'700 24px InterB','#cfc3cf');txt('Kai',X+30,Y+446,'700 28px InterB','#fff');txt('Wren',X+30,Y+500,'700 28px InterB','#fff');
 txt('# backend-mobile',X+340,Y+62,'700 36px InterB','#1a1530');g2.fillStyle='#ddd';g2.fillRect(X+300,Y+88,Wd-300,3);
 const msgs=[[5.2,'Kai','#e8a21d','does mobile use seconds or ms for expires_at?'],[6.4,'Wren','#7a5cff','ms. why?'],[7.3,'Kai','#e8a21d','ledger asked. ok, telling it ms.'],[8.1,'Wren','#7a5cff','tilt also wants the auth schema file...'],[8.8,'Kai','#e8a21d','copy. paste. sending.']];
 let y=Y+150;msgs.forEach(([t0,n,col,s])=>{if(t<t0)return;const u=easeOutBack((t-t0)/0.25);g2.save();g2.globalAlpha=clamp((t-t0)/0.15);g2.translate(0,(1-u)*30);avatar(X+370,y+26,28,col,n[0]);txt(n,X+420,y+22,'700 28px InterB','#1a1530');txt(typed(s,t,t0+0.1),X+420,y+62,'500 30px InterM','#333');g2.restore();y+=100;});
 const typing=(t>=5.0&&t<5.2)||(t>=6.0&&t<6.4)||(t>=7.0&&t<7.3)||(t>=7.8&&t<8.1);if(typing){txt('typing\u2026',X+340,Y+Hh-30,'500 24px InterM','#888');}
 g2.restore();
 // vibrating phones bottom
}
function scene6(t){g2.fillStyle='#0a1022';g2.fillRect(0,0,1920,1080);g2.strokeStyle='#ffffff10';g2.lineWidth=2;for(let i=0;i<40;i++){g2.beginPath();g2.moveTo(i*60,0);g2.lineTo(i*60,1080);g2.moveTo(0,i*60);g2.lineTo(1920,i*60);g2.stroke();}
 const X=100,Y=190,Wd=1300,Hh=820;rr(X,Y,Wd,Hh,22,'#10192f','#7ef0ff',4);g2.fillStyle='#1a2547';g2.fillRect(X,Y,Wd,64);
 [['#ff6a6a'],['#ffd24a'],['#6af08a']].forEach((c,i)=>{g2.fillStyle=c[0];g2.beginPath();g2.arc(X+34+i*30,Y+32,9,0,7);g2.fill();});
 txt('chamber  \u00b7  talk  \u00b7  auth-token expiry',X+150,Y+42,'700 26px InterB','#9fb0ff');
 const items=[[13.8,ledger,'Ledger','#3fbfa8','tilt: does mobile read expires_at in seconds or ms?',null],[14.7,tilt,'Tilt','#ff7a5c','ms. attaching the schema.','auth-schema.json'],[15.8,ledger,'Ledger','#3fbfa8','got it. API updated to ms.',null],[16.6,tilt,'Tilt','#ff7a5c','seen \u2713  adapted \u2713',null]];
 let y=Y+90;items.forEach(([t0,b,n,col,s,file])=>{if(t<t0)return;const u=easeOutBack((t-t0)/0.28);g2.save();g2.globalAlpha=clamp((t-t0)/0.15);g2.translate(0,(1-u)*30);
  rr(X+30,y,90,90,18,col);g2.drawImage(b.fc.c,X+36,y+20,78,49);txt(n,X+140,y+26,'700 28px InterB',col);
  rr(X+140,y+36,Math.min(1000,40+s.length*17),56,16,'#1d2a52');txt(typed(s,t,t0+0.1,40),X+162,y+74,'500 28px InterM','#e8eeff');
  if(file&&t>t0+0.5){const fu=easeOutBack((t-t0-0.5)/0.3);rr(X+150,y+100,300*fu,50,12,'#ffe27a','#1a1530',3);if(fu>0.8)txt('\u25a4 '+file,X+170,y+135,'700 26px InterB','#1a1530');y+=60;}
  g2.restore();y+=130;});
 // right panel humans
 const PX=1450,PW=400;rr(PX,Y,PW,Hh,22,'#10192f','#ffffff33',3);txt('humans',PX+30,Y+54,'700 28px InterB','#9fb0ff');
 [['Kai','#e8a21d',0],['Wren','#7a5cff',1]].forEach(([n,col,i])=>{const yy=Y+90+i*350;avatar(PX+70,yy+50,34,col,n[0]);txt(n,PX+120,yy+44,'700 30px InterB','#fff');txt('scrolling',PX+120,yy+80,'500 24px InterM','#7ef0a8');
  reelScreen(PX+110,yy+110,170,200,t+i*3,i+2);txt('0 pings',PX+290,yy+230,'700 24px InterB','#7ef0a8');});
 }
function scene7(t){g2.fillStyle='#fff4d6';g2.fillRect(0,0,1920,1080);g2.fillStyle='#ffe27a';for(let i=0;i<16;i++)for(let j=0;j<10;j++){g2.beginPath();g2.arc(60+i*120+(j%2)*60,60+j*110,6,0,7);g2.fill();}
 const O='#1a1530';
 const sx=200,sy=500;const u0=easeOutBack(u01(t,17.7,0.4));g2.save();g2.translate(sx+210,sy+90);g2.scale(u0,u0);rr(-210,-90,420,180,28,'#3fbfa8',O,8);txt('backend',0,-10,'700 44px InterB',O,'center');txt('auth-token v2',0,48,'700 36px InterM',O,'center');g2.restore();
 const nodes=[['mobile',1180,200,'#ff7a5c','adapted \u2713','#8cf0b4','with evidence',18.6],['web',1180,500,'#5a8bff','seen','#ffe27a','',19.3],['docs',1180,800,'#ffc83a','object','#9fd8ff','needs a note',20.0]];
 nodes.forEach(([n,nx,ny,col,ack,ac,sub,ta])=>{
  const p=u01(t,18.1,0.6);const x0=sx+420,y0=sy+90,x1=nx,y1=ny+70;
  g2.strokeStyle=O;g2.lineWidth=8;g2.setLineDash([22,16]);g2.lineDashOffset=-t*60;g2.beginPath();g2.moveTo(x0,y0);g2.bezierCurveTo(x0+300,y0,x1-300,y1,x1,y1);g2.stroke();g2.setLineDash([]);
  if(p>0&&p<1){const k=p;const bx=(1-k)**3*x0+3*(1-k)**2*k*(x0+300)+3*(1-k)*k*k*(x1-300)+k**3*x1,by=(1-k)**3*y0+3*(1-k)**2*k*y0+3*(1-k)*k*k*y1+k**3*y1;rr(bx-24,by-18,48,36,8,'#fff',O,4);}
  const un=easeOutBack(u01(t,18.4,0.4));g2.save();g2.translate(nx+170,ny+70);g2.scale(un,un);rr(-170,-70,340,140,26,col,O,8);txt(n,0,14,'700 48px InterB',O,'center');g2.restore();
  if(t>=ta){const a=easeOutBack((t-ta)/0.3);g2.save();g2.translate(nx+560,ny+70);g2.scale(a,a);rr(-130,-40,260,80,40,ac,O,6);txt(ack,0,12,'700 36px InterB',O,'center');if(sub)txt(sub,0,70,'500 26px InterM',O,'center');g2.restore();}
 });
 // bell
 const b=t>=17.7&&t<18.6?Math.sin((t-17.7)*26)*0.4:0;g2.save();g2.translate(300,330);g2.rotate(b);g2.fillStyle='#ffd24a';g2.strokeStyle=O;g2.lineWidth=7;g2.beginPath();g2.moveTo(-50,40);g2.quadraticCurveTo(-50,-60,0,-60);g2.quadraticCurveTo(50,-60,50,40);g2.closePath();g2.fill();g2.stroke();g2.beginPath();g2.arc(0,52,12,0,7);g2.fill();g2.stroke();g2.restore();
}
function scene8bg(t){bgStripes(t,'#140a33','#2a1470');}
// ---------------- 3D helpers
const CAMS={wide:[[0,3.3,12.2],[0,3.6,-1],43],kaiC:[[-6.0,2.2,1.6],[-7.2,2.05,-0.4],28],wrenC:[[6.0,2.2,1.6],[7.2,2.05,-0.4],28],wrenM:[[4.8,2.2,4.8],[7.0,1.9,-0.4],38]};
function setCam(k,jx=0){const c=CAMS[k];cam.position.set(c[0][0]+jx,c[0][1],c[0][2]);cam.lookAt(...c[1]);cam.fov=c[2];cam.updateProjectionMatrix();cam.updateMatrixWorld();}
function sit(c,x,z,yaw,t,mode,seed){c.root.position.set(x,-0.09,z);c.root.rotation.set(0,yaw,0);c.root.scale.setScalar(1.3);
 c.legs[0].rotation.x=c.legs[1].rotation.x=-1.5;c.hips.position.y=c.legLen;c.arms.forEach(a=>{a.piv.rotation.x=-1.05;a.piv.rotation.z=a.s*0.12;});c.body.rotation.x=0.12;c.phone.g.visible=true;drawPhone(c.phone,t,mode,seed);}
function hf(c,mode,tt,ph){const f=c.face;
 if(mode==='reel'){const lau=Math.sin(tt*5+ph)>-0.2;f.smile=0.95;f.open=lau?0.5+0.2*Math.sin(tt*14+ph):0.2;f.lid=0;f.browY=1.2;f.tilt=0;f.blush=0.45;}
 else{f.smile=1.0;f.open=0.4;f.lid=0.0;f.browY=1.25;f.tilt=0.1;f.blush=0.3;}
 lookAt(c,new THREE.Vector3(c.root.position.x*0.9,0.9,0.9),0.9);c.head.rotation.x+=0.02;c.face.look=[c.face.look[0]*0.5,0.3];if(window.CLOSE){c.head.rotation.x=-0.02;c.head.rotation.y*=0.3;c.face.look=[0.05,0.05];}if(mode==='reel'){c.face.lid=-0.2;}applyFace(c,tt);idle(c,tt,1);}
const SC=[[0,2.8,'reel'],[2.8,5.0,'kai'],[5.0,9.4,'slack'],[9.4,10.8,'split'],[10.8,13.6,'reveal'],[13.6,17.6,'talk'],[17.6,21.6,'contract'],[21.6,23.6,'wren'],[23.6,26.4,'ui'],[26.4,31.1,'end'],[100,103.2,'lapA'],[103.2,106.4,'lapB']];
function sceneAt(t){for(const s of SC)if(t>=s[0]&&t<s[1])return s[2];return 'end';}
function frame(t){
 if(t===-2){closeSheet();return;}
 if(t===-2){closeSheet();return;}
 if(t<0){sheetMode();return;}
 const sc=sceneAt(t);
 // human + bot state (used in 3D scenes)
 const kMode=(t>=3.2&&t<10.8)?'slack':'reel',wMode=(t>=6.4&&t<10.8)?'slack':'reel';
 sit(kai,-7.2,-0.4,0.55,t,kMode,1);sit(wren,7.2,-0.4,-0.55,t,wMode,3);
 kai.root.position.y=-0.09+(kMode==='reel'?Math.sin(t*7)*0.02:0);wren.root.position.y=-0.09+(wMode==='reel'?Math.sin(t*6.3+1)*0.02:0);
 const slump=t>=9.4&&t<10.8;
 hf(kai,slump?'slack':kMode,t,0);hf(wren,slump?'slack':wMode,t,1.7);
 if(slump){kai.head.rotation.x=0.25;wren.head.rotation.x=0.25;kai.face.lid=0.25;wren.face.lid=0.25;applyFace(kai,t);applyFace(wren,t);}
 if(sc==='wren'){const raise=sm((t-22.3)/0.4);wren.arms[0].piv.rotation.x=lerp(-1.05,0,raise);wren.arms[0].piv.rotation.z=lerp(0.12,2.7+Math.sin(t*9)*0.25*raise,raise);wren.head.rotation.x=lerp(0.25,-0.05,sm((t-22.0)/0.4));wren.face.look=[0,0.4];}
 const isLap=(sc==='lapA'||sc==='lapB');const cl=(sc==='kai'||sc==='split'||sc==='wren'||isLap);window.CLOSE=cl;WD.lights.pl1.intensity=cl?9:30;WD.lights.pl2.intensity=cl?9:30;WD.lights.hemi.intensity=cl?0.7:1.1;WD.lights.key.intensity=cl?1.6:1.8;
 fillL.position.set(-5.4,2.7,2.2);fillL2.position.set(5.4,2.7,2.2);fillL.intensity=(sc==='kai'||sc==='split'||isLap)?8:0;fillL2.intensity=(sc==='wren'||sc==='split'||isLap)?8:0;glowL.intensity=cl?8:0;{const hh=(t*70)%360;glowL.color.setHSL(hh/360,0.9,0.6);const px=(sc==='wren')?7.2:-7.2;glowL.position.set(px*0.95,1.4,1.0);}
 const bob=(b,k)=>{b.body.position.y=0.28+Math.abs(Math.sin(t*2.3+k))*0.03;};for(const[b,k]of[[ledger,0],[tilt,1.5],[web,0.7],[docs,2.2]])bob(b,k);
 let lm='load',tm='load';if(t>=10.8&&t<12.4){lm='wow';tm='wow';}else if(t>=12.4&&t<13.6){lm='think';tm='think';}else if(t>=13.6){lm='happy';tm='happy';}
 if(sc==='talk'){lm=t<14.6?'think':t<15.8?'check':'happy';tm=t<14.2?'think':t<16.4?'happy':'check';}
 drawFace(ledger,t,lm,[Math.sin(t)*0.3,0]);drawFace(tilt,t,tm,[Math.cos(t)*0.3,0]);
 drawFace(web,t,t<17.6?'sleep':t<19.6?'wow':'happy');drawFace(docs,t,t<17.6?'sleep':t<19.8?'wow':'happy');
 const vis=(b,t0)=>{b.root.visible=t>=t0;b.root.scale.setScalar(Math.max(0.001,0.95*easeOutBack((t-t0)/0.5)));};vis(web,17.6);vis(docs,17.8);
 ledger.arms.forEach(a=>a.piv.rotation.z=a.s*(0.25+(lm==='load'?Math.abs(Math.sin(t*9+a.s))*0.5:0)));tilt.arms.forEach(a=>a.piv.rotation.z=a.s*(0.25+(tm==='load'?Math.abs(Math.sin(t*9+a.s*2))*0.5:0)));
 const tg=Math.max(0,Math.min(1,(t-10.8)/0.9));WD.tubeG.visible=t>=10.8;WD.tubeG.scale.x=Math.max(0.02,easeOutCubic(tg));
 WD.hatch.forEach(h=>{h.visible=t>=11.4;h.scale.setScalar(Math.max(.01,easeOutBack((t-11.4)/0.4)));});WD.rings.forEach((r,i)=>{r.visible=t>=11.2+i*0.06;r.scale.setScalar(Math.max(.01,easeOutBack((t-11.2-i*0.06)/0.3)));});
 WD.env.visible=false;if(t>=12.2&&t<=13.4){const u=sm((t-12.2)/1.2);WD.env.visible=true;WD.env.position.set(lerp(5.6,-5.6,u),4.55,-2.3);}
 WD.bell.visible=false;WD.racks.forEach((l,i)=>l.material.color.setHex(Math.sin(t*6+i*1.7)>0?0x66ff99:0x1d5a3a));ledger.leds.forEach((l,i)=>l.material.color.setHex(Math.sin(t*5+i*2)>0?0x66ff99:0x1d5a3a));
 WD.lights.pl3.intensity=20+sm((t-10.8)/1)*25;
 // reset overlay state
 ui.style.opacity=0;for(const k of['lock','div','nameK','nameW'])el[k].style.opacity=0;
 const use2D=(sc==='reel'||sc==='slack'||sc==='talk'||sc==='contract'||sc==='ui');
 cv3.style.display=use2D?'none':'block';cv2.style.display=use2D?'block':'none';
 renderer.setScissorTest(false);renderer.setViewport(0,0,W,H);cam.aspect=W/H;
 if(sc==='reel')scene1(t);
 else if(sc==='slack')scene3(t);
 else if(sc==='talk')scene6(t);
 else if(sc==='contract')scene7(t);
 else if(sc==='ui'){scene8bg(t);}
 else if(sc==='kai'){setCam('kaiC',Math.sin(t*1.5)*0.05);renderer.render(scene,cam);
   const lk=sm((t-3.1)/0.35)*(1-sm((t-4.9)/0.2));el.lock.style.opacity=lk;el.lock.style.top=(90-(1-sm((t-3.1)/0.35))*140)+'px';el.lock.style.left='1000px';}
 else if(sc==='split'||isLap){renderer.setScissorTest(true);
   cam.aspect=960/1080;
   for(const[k,x]of[['kaiC',0],['wrenC',960]]){renderer.setViewport(x,0,960,1080);renderer.setScissor(x,0,960,1080);const c=CAMS[k];cam.position.set(c[0][0],c[0][1]-0.05,c[0][2]-0.3);cam.lookAt(...c[1]);cam.fov=34;cam.updateProjectionMatrix();renderer.render(scene,cam);}
   renderer.setScissorTest(false);el.div.style.opacity=1;if(!isLap){el.nameK.style.opacity=1;el.nameW.style.opacity=1;}}
 else if(sc==='reveal'){const k=sm((t-10.8)/2.8);cam.position.set(0,lerp(3.4,3.3,k),lerp(13.2,11.4,k));cam.lookAt(0,3.6,-1);cam.fov=43;cam.updateProjectionMatrix();renderer.render(scene,cam);}
 else if(sc==='wren'){setCam('wrenM');renderer.render(scene,cam);}
 else {setCam('wide',Math.sin(t*0.5)*0.1);renderer.render(scene,cam);}

 // laptop scenes overlay
 for(const k of['lapL','lapR','lapCap','lapChipL','lapChipR'])el[k]&&(el[k].style.opacity=0);
 if(isLap){const B=sc==='lapB',tt=t-(B?103.2:100);const pg=B?62:Math.min(62,8+tt*20);
  const lines=B?['> read schema ok','> write auth/token.py ok','> expires_at: seconds or ms?','> waiting for answer\u2026']:['> read schema ok','> write auth/token.py','> run tests (12/48)','> patching login form\u2026'];
  const nl=B?4:Math.min(4,1+Math.floor(tt*1.6));
  const col=B?'#ff6b6b':'#66ff99';
  const mkLap=(id,left,who)=>{const body=`<div style="width:760px"><div style="background:#0c1020;border:6px solid #cfd6ea;border-bottom:0;border-radius:18px 18px 0 0;height:250px;padding:12px 26px;font-family:InterM;color:#cfe;box-sizing:border-box;position:relative;overflow:hidden"><div style="display:flex;justify-content:space-between;font-family:InterB;font-size:26px;color:#9fb0ff"><span>${who} agent</span><span style="color:${col}">${B?'STUCK':'working'}</span></div><div style="font-size:23px;line-height:1.3;margin-top:4px;color:#cfe">${lines.slice(0,nl).join('<br>')}${(!B&&Math.floor(tt*3)%2)?'_':''}</div><div style="position:absolute;left:26px;right:26px;bottom:22px;height:22px;background:#1b2340;border-radius:11px"><div style="width:${pg}%;height:100%;background:${col};border-radius:11px"></div></div>${B?'<div style="position:absolute;right:30px;top:90px;font-size:50px;color:#ffd24a;transform:scale('+(1+0.06*Math.sin(tt*6))+')">\u26a0</div>':''}</div><div style="height:26px;background:#cfd6ea;border-radius:0 0 30px 30px;width:860px;margin-left:-50px"></div></div>`;
   el[id].innerHTML=body;el[id].style.left=left+'px';el[id].style.top='815px';el[id].style.opacity=1;};
  mkLap('lapL',100,'Ledger');mkLap('lapR',1060,'Tilt');
  el.lapCap.innerHTML=B?'The agent gets stuck. Nobody notices.':'Agent working. Humans scrolling.';el.lapCap.style.opacity=1;
  el.lapChipL.innerHTML='\u25b6 scrolling reels';el.lapChipR.innerHTML='\u25b6 scrolling reels';el.lapChipL.style.opacity=1;el.lapChipR.style.opacity=1;}
 // UI scene overlay
 if(sc==='ui'){const a=sm((t-23.6)/0.4)*(1-sm((t-26.2)/0.3));ui.style.opacity=a;const k=u01(t,23.6,2.8);ui.style.left='60px';ui.style.top=(110+(1-sm((t-23.6)/0.45))*90)+'px';ui.style.transformOrigin='0 0';ui.style.transform=`scale(${1+0.025*k})`;}
 // counter
 const cn=el.cnt;const n=t<3.3?0:t<6.4?1:t<8.8?2:3;
 if(t>=3.3&&t<10.8){cn.innerHTML='Reels interrupted: '+n;cn.style.background='#ffb4b4';cn.style.opacity=(sc==='kai'||sc==='slack')?1:0;cn.style.top='960px';}
 else if(t>=13.6&&t<17.6){cn.innerHTML='Reels interrupted: 0';cn.style.background='#b8f5c8';cn.style.opacity=1;cn.style.top='24px';cn.style.left='1450px';cn.style.display='none';}
 else cn.style.opacity=0;
 // captions
 setCap('h1',t,0.2,2.7,{from:1.15});setCap('c1',t,5.2,9.3,{from:1.15});
 setCap('t1',t,11.0,13.6,{from:1.5});setCap('t2',t,11.6,13.6,{from:1.15});
 setCap('c2',t,13.8,17.5);setCap('c3',t,17.8,21.5);setCap('c5',t,22.2,23.5);
 setCap('c4',t,24.0,26.3,{from:1.15});setCap('k1',t,24.5,26.3,{from:1.1});setCap('k2',t,24.9,26.3,{from:1.1});
 setCap('e1',t,26.6,30.8,{from:1.2,outDur:0.1});setCap('e2',t,27.0,30.8,{from:1.15,outDur:0.1});setCap('e3',t,27.5,30.8,{from:1.1,outDur:0.1});
 let fl=0;for(const h of[[10.8,0.8],[2.8,0.25],[5.0,0.2],[13.6,0.3],[17.6,0.3],[21.6,0.3],[23.6,0.25]]){const d=t-h[0];if(d>=0&&d<0.25)fl=Math.max(fl,h[1]*(1-d/0.25));}flash.style.opacity=fl;
 const dim=sc==='end'?kf(t,[[26.4,0],[27.0,0.7]]):0;
 document.getElementById('vig').style.background=`radial-gradient(ellipse at center,rgba(0,0,0,${dim*0.4}) 0%,rgba(10,4,30,${(sc==='reel'||sc==='slack'||sc==='talk'||sc==='contract'||sc==='ui')?0.2:0.35+dim*0.4}) 100%)`;
 fade.style.opacity=Math.max(t<0.25?1-t/0.25:0,(t<50?kf(t,[[30.4,0],[31.0,1]]):0));
}
function closeSheet(){
 for(const k in el)el[k].style.opacity=0;cv3.style.display='block';cv2.style.display='none';
 for(const c of[wren,kai]){c.legs.forEach(l=>l.rotation.x=0);c.arms.forEach(a=>{a.piv.rotation.x=0;a.piv.rotation.z=a.s*0.18;});c.body.rotation.x=0;c.phone.g.visible=false;c.root.scale.setScalar(1.3);c.hips.position.y=c.legLen;}
 for(const b of[ledger,tilt,web,docs])b.root.visible=false;
 wren.root.position.set(-1.1,0,3.0);kai.root.position.set(1.1,0,3.0);wren.root.rotation.set(0,0.3,0);kai.root.rotation.set(0,-0.3,0);
 const mood=[[wren,0.8,0.45,0.9],[kai,0.55,0.25,0.5]];
 mood.forEach(([c,sm_,op,br])=>{c.face.smile=sm_;c.face.open=op;c.face.lid=0;c.face.blink=0;c.face.browY=br;c.face.tilt=0;c.face.blush=0.3;c.head.rotation.set(0,0,0);c.face.look=[0,0];applyFace(c,1.2);});
 fillL.position.set(-1,3.4,6);fillL.intensity=30;fillL2.position.set(1.5,3.0,6);fillL2.intensity=18;
 cam.position.set(0,2.15,6.6);cam.lookAt(0,2.05,3.0);cam.fov=26;cam.updateProjectionMatrix();
 ui.style.opacity=0;flash.style.opacity=0;fade.style.opacity=0;
 [[wren,'Wren','frontend dev',-1.1],[kai,'Kai','backend dev',1.1]].forEach(([o,n,r,x],i)=>{const id='M'+i;if(!el[id])mk(id,'big',`<div style="font-size:64px;color:#ffe27a;text-shadow:${SH}">${n}</div><div style="font-size:34px;font-family:InterB">${r}</div>`,{width:'500px',left:'0px',top:'900px',opacity:1});el[id].style.left=(960+x*430-250)+'px';el[id].style.opacity=1;});
 renderer.render(scene,cam);}
function sheetMode(){
 for(const k in el)el[k].style.opacity=0;cv3.style.display='block';cv2.style.display='none';
 const P=[[wren,-6.2,'Wren','frontend dev'],[kai,-3.8,'Kai','backend dev'],[ledger,-1.3,'Ledger','backend agent'],[tilt,1.1,'Tilt','mobile agent'],[web,3.4,'Web','web agent'],[docs,5.5,'Docs','docs agent']];
 for(const c of[wren,kai]){c.legs.forEach(l=>l.rotation.x=0);c.arms.forEach(a=>{a.piv.rotation.x=0;a.piv.rotation.z=a.s*0.18;});c.body.rotation.x=0;c.phone.g.visible=false;c.face.smile=0.6;c.face.open=0.2;c.face.lid=0;c.face.blink=0;c.face.browY=0.5;c.face.tilt=0;}
 [wren,kai].forEach((c,i)=>{c.root.position.set(P[i][1],0,3.2);c.root.rotation.set(0,i?-0.25:0.25,0);lookAt(c,new THREE.Vector3(0,1.6,12),0.6);applyFace(c,1.2);});
 [ledger,tilt,web,docs].forEach((b,i)=>{b.root.visible=true;posBot(b,P[i+2][1],0,2.8,i%2?-0.2:0.2);b.root.scale.setScalar(i>1?1.15:1);drawFace(b,0.3,'happy');});
 WD.env.visible=false;cam.position.set(0,1.9,16.5);cam.lookAt(0,1.2,2.5);cam.fov=36;cam.updateProjectionMatrix();
 ui.style.opacity=0;flash.style.opacity=0;fade.style.opacity=0;
 P.forEach(([o,x,n,r],i)=>{const id='L'+i;if(!el[id])mk(id,'big',`<div style="font-size:58px;color:#ffe27a;text-shadow:${SH}">${n}</div><div style="font-size:30px;font-family:InterB">${r}</div>`,{width:'300px',left:'0px',top:'820px',opacity:1});el[id].style.left=(960+x*118-150)+'px';el[id].style.opacity=1;});
 renderer.render(scene,cam);}
window.renderFrame=async(t)=>{await Promise.all([document.fonts.load('700 20px InterB'),document.fonts.load('500 20px InterM'),document.fonts.load('20px "Archivo Black"')]);try{frame(t);}catch(e){console.log("ERR",e.stack.split("\n").slice(0,3).join("|"));throw e;}return true;};
window.sceneReady=true;
