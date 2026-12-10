import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {M,toon,basic,clamp,lerp} from './rig.js';
const RB=(w,h,d,r=0.08)=>new RoundedBoxGeometry(w,h,d,4,r);
const S=(r,w=20,h=14)=>new THREE.SphereGeometry(r,w,h);

function faceCanvas(){const c=document.createElement('canvas');c.width=256;c.height=160;const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return {c,x:c.getContext('2d'),t};}
export function drawFace(bot,t,mood,look=[0,0],blinkOverride=null){
  const {x,t:tex}=bot.fc;const col=bot.eyeCol;
  x.fillStyle=bot.bg||'#0e1626';x.fillRect(0,0,256,160);
  x.strokeStyle=col;x.fillStyle=col;x.lineWidth=11;x.lineCap='round';x.lineJoin='round';
  const per=3.0+bot.seed*0.4,ph=(t+bot.seed*1.3)%per;let bl=ph<0.14?Math.sin(ph/0.14*Math.PI):0;if(blinkOverride!==null)bl=blinkOverride;
  const ex=[84,172],ey=70,lx=look[0]*9,ly=look[1]*7;
  const eyes=(w=34,h=46,sq=0)=>{for(const px of ex){const hh=Math.max(4,h*(1-bl)*(1-sq));x.beginPath();x.roundRect(px-w/2+lx,ey-hh/2+ly,w,hh,14);x.fill();x.fillStyle='#fff';x.beginPath();x.arc(px+lx+6,ey+ly-hh/2+14,5,0,7);x.fill();x.fillStyle=col;}};
  const arc=(px,py,r,a0,a1)=>{x.beginPath();x.arc(px,py,r,a0,a1);x.stroke();};
  switch(mood){
    case 'happy':for(const px of ex)arc(px+lx,ey+12,24,Math.PI*1.1,Math.PI*1.9);x.beginPath();x.arc(128,112,26,0.1,Math.PI-0.1);x.stroke();break;
    case 'joy':for(const px of ex)arc(px+lx,ey+12,24,Math.PI*1.1,Math.PI*1.9);x.beginPath();x.moveTo(98,104);x.quadraticCurveTo(128,160,158,104);x.closePath();x.fill();break;
    case 'worry':eyes(34,50);x.lineWidth=9;x.beginPath();x.moveTo(56,36);x.lineTo(100,26);x.moveTo(200,36);x.lineTo(156,26);x.stroke();x.beginPath();x.moveTo(100,124);x.bezierCurveTo(114,108,142,140,156,124);x.stroke();x.fillStyle='#9fe0ff';x.beginPath();x.moveTo(214,50);x.quadraticCurveTo(228,78,214,86);x.quadraticCurveTo(200,78,214,50);x.fill();break;
    case 'think':eyes(30,40);x.lineWidth=10;x.beginPath();x.moveTo(104,122);x.lineTo(152,122);x.stroke();x.font='bold 64px InterB';x.textAlign='center';x.fillText('?',212,48);break;
    case 'wow':eyes(40,62);x.beginPath();x.ellipse(128,124,14,17,0,0,7);x.fill();x.font='bold 64px InterB';x.textAlign='center';x.fillText('!',218,50);break;
    case 'load':eyes(30,10);for(let i=0;i<3;i++){x.globalAlpha=0.35+0.65*((Math.floor(t*6)%3)===i?1:0);x.beginPath();x.arc(100+i*28,122,9,0,7);x.fill();}x.globalAlpha=1;break;
    case 'mad':x.lineWidth=11;eyes(34,34);x.fillStyle='#ff6a6a';x.strokeStyle='#ff6a6a';x.beginPath();x.moveTo(52,30);x.lineTo(112,52);x.moveTo(204,30);x.lineTo(144,52);x.stroke();x.beginPath();x.moveTo(104,122);x.lineTo(152,122);x.stroke();break;
    case 'sleep':x.lineWidth=10;x.beginPath();x.moveTo(60,76);x.lineTo(108,76);x.moveTo(148,76);x.lineTo(196,76);x.stroke();x.beginPath();x.arc(128,118,8,0,7);x.stroke();break;
    case 'smirk':eyes(34,42,0.25);x.beginPath();x.moveTo(104,118);x.quadraticCurveTo(140,128,160,104);x.stroke();break;
    case 'check':x.lineWidth=16;x.strokeStyle='#8cf0b4';x.beginPath();x.moveTo(78,84);x.lineTo(114,118);x.lineTo(180,38);x.stroke();break;
    default:eyes();x.beginPath();x.arc(128,112,14,0.2,Math.PI-0.2);x.lineWidth=8;x.stroke();
  }
  tex.needsUpdate=true;
}
function stick(r,len,col){const g=new THREE.Group();const a=M(new THREE.CapsuleGeometry(r,len,6,12),col,{th:0.02});a.position.y=-len/2;g.add(a);const h=M(S(r*1.7),col,{th:0.02});h.position.y=-len-r*0.4;g.add(h);return g;}
function arms(b,y,x,col,len=0.5,r=0.06){b.arms=[];for(const s of[1,-1]){const piv=new THREE.Group();piv.position.set(s*x,y,0);b.body.add(piv);const a=stick(r,len,col);piv.add(a);piv.rotation.z=s*0.25;b.arms.push({piv,s});}}
function screen(b,w,h,z,y,col,bg){b.fc=faceCanvas();b.eyeCol=col;b.bg=bg;const bez=M(RB(w+0.1,h+0.1,0.06,0.05),0x10101c,{th:0.015});bez.position.set(0,y,z);b.body.add(bez);const sc=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({map:b.fc.t}));sc.position.set(0,y,z+0.035);b.body.add(sc);}
function feet(b,x,col,w=0.3){b.legs=[];for(const s of[1,-1]){const f=M(RB(w,0.14,0.42,0.06),col,{th:0.02});f.position.set(s*x,0.1,0.05);b.root.add(f);b.legs.push(f);}}

export function makeTilt(){ // mobile agent: tall phone
  const b={root:new THREE.Group(),seed:1.1};b.body=new THREE.Group();b.body.position.y=0.28;b.root.add(b.body);
  const shell=M(RB(1.05,1.95,0.4,0.18),0xff7a5c);shell.position.y=1.0;b.body.add(shell);
  screen(b,0.85,1.35,0.205,1.12,'#7ef0ff','#0e1626');
  const btn=M(new THREE.CylinderGeometry(0.09,0.09,0.04,16),0xffe0cc,{th:0.01});btn.rotation.x=Math.PI/2;btn.position.set(0,0.2,0.2);b.body.add(btn);
  const stem=M(new THREE.CylinderGeometry(0.02,0.02,0.35,8),0x2a2038,{th:0.01});stem.position.y=2.15;b.body.add(stem);
  b.ball=M(S(0.09),0xffe27a,{th:0.012});b.ball.position.y=2.36;b.body.add(b.ball);
  arms(b,1.1,0.62,0xff7a5c,0.55,0.07);feet(b,0.28,0x2a2038);b.height=2.4;return b;}
export function makeLedger(){ // backend agent: server cube
  const b={root:new THREE.Group(),seed:2.3};b.body=new THREE.Group();b.body.position.y=0.3;b.root.add(b.body);
  const shell=M(RB(1.7,1.6,1.1,0.14),0x3fbfa8);shell.position.y=0.85;b.body.add(shell);
  screen(b,1.3,0.7,0.56,1.15,'#ffe27a','#13261f');
  for(let i=0;i<3;i++){const sl=M(new THREE.BoxGeometry(1.4,0.06,0.04),0x1c6a5e,{th:0.01});sl.position.set(0,0.62-i*0.17,0.56);b.body.add(sl);}
  b.leds=[];for(let i=0;i<5;i++){const l=new THREE.Mesh(S(0.05),basic(0x66ff99));l.position.set(-0.6+i*0.17,0.18,0.57);b.body.add(l);b.leds.push(l);}
  const slot=M(new THREE.BoxGeometry(0.9,0.06,0.2),0x10201c,{th:0.01});slot.position.set(0.15,0.25,0.56);b.body.add(slot);
  b.paper=new THREE.Mesh(new THREE.BoxGeometry(0.7,0.01,0.8),basic(0xfffbe8));b.paper.position.set(0.15,0.22,0.9);b.paper.visible=false;b.body.add(b.paper);
  arms(b,0.8,0.98,0x3fbfa8,0.4,0.1);
  for(const s of[1,-1]){const tr=M(new THREE.CapsuleGeometry(0.17,1.0,6,12),0x23423c,{th:0.02});tr.rotation.z=Math.PI/2;tr.rotation.y=0;tr.position.set(0,0.17,s*0.45);b.root.add(tr);}
  b.height=2.2;return b;}
export function makeWeb(){ // web agent: browser window
  const b={root:new THREE.Group(),seed:3.7};b.body=new THREE.Group();b.body.position.y=0.28;b.root.add(b.body);
  const shell=M(RB(1.5,1.2,0.3,0.12),0x5a8bff);shell.position.y=0.85;b.body.add(shell);
  const bar=M(new THREE.BoxGeometry(1.5,0.2,0.34),0x3a62d0,{th:0.012});bar.position.y=1.35;b.body.add(bar);
  [0xff6a6a,0xffd24a,0x6af08a].forEach((c,i)=>{const d=new THREE.Mesh(S(0.045),basic(c));d.position.set(-0.6+i*0.14,1.35,0.18);b.body.add(d);});
  screen(b,1.2,0.75,0.16,0.78,'#ffffff','#162a58');
  arms(b,0.8,0.84,0x5a8bff,0.4,0.07);feet(b,0.25,0x1b2a52);b.height=1.8;return b;}
export function makeDocs(){ // docs agent: book
  const b={root:new THREE.Group(),seed:4.9};b.body=new THREE.Group();b.body.position.y=0.28;b.root.add(b.body);
  const cover=M(RB(0.95,1.3,0.38,0.08),0xffc83a);cover.position.y=0.9;b.body.add(cover);
  const pages=M(new THREE.BoxGeometry(0.06,1.2,0.3),0xfff6e0,{th:0.01});pages.position.set(0.5,0.9,0);b.body.add(pages);
  const spine=M(new THREE.BoxGeometry(0.1,1.34,0.42),0xe0a020,{th:0.012});spine.position.set(-0.5,0.9,0);b.body.add(spine);
  screen(b,0.75,0.6,0.2,0.98,'#2a1b4a','#fff3c4');
  const mk=M(new THREE.BoxGeometry(0.1,0.3,0.03),0xff4a6a,{th:0.01});mk.position.set(0.15,1.65,0.0);b.body.add(mk);
  arms(b,0.85,0.58,0xffc83a,0.35,0.065);feet(b,0.22,0x4a3a1a);b.height=1.7;return b;}
export function posBot(b,x,y,z,yaw=0){b.root.position.set(x,y,z);b.root.rotation.y=yaw;}
