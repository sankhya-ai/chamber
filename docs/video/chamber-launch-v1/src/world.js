import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {M,toon,basic,rnd} from './rig.js';
function ctex(w,h,draw){const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');draw(x,w,h);const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return {t,c,x};}
const RB=(w,h,d,r=0.06)=>new RoundedBoxGeometry(w,h,d,3,r);
export function buildWorld(scene){
  const W={};const R=rnd(11);
  scene.background=new THREE.Color(0x120f2a);
  // backdrop with stars
  const bd=ctex(1024,512,(x,w,h)=>{const g=x.createLinearGradient(0,0,0,h);g.addColorStop(0,'#0c0a22');g.addColorStop(1,'#2b1d52');x.fillStyle=g;x.fillRect(0,0,w,h);for(let i=0;i<160;i++){x.fillStyle=`rgba(255,255,255,${0.2+R()*0.6})`;x.fillRect(R()*w,R()*h,2,2);}});
  const back=new THREE.Mesh(new THREE.PlaneGeometry(70,30),new THREE.MeshBasicMaterial({map:bd.t}));back.position.set(0,6,-14);scene.add(back);
  // base slab
  const slab=M(new THREE.BoxGeometry(19.4,0.6,5.6),0x2a2048,{th:0.03});slab.position.set(0,-0.3,-0.9);scene.add(slab);
  // floor planks
  const ft=ctex(1024,256,(x,w,h)=>{x.fillStyle='#b98a5e';x.fillRect(0,0,w,h);for(let i=0;i<8;i++){x.fillStyle=`hsl(${28+R()*8},${38+R()*10}%,${50+R()*10}%)`;const y=i*h/8;for(let j=0;j<5;j++){const off=((i%2)*100+j*210)%w;x.fillRect(off,y,200,h/8-3);}}});
  ft.t.wrapS=ft.t.wrapT=THREE.RepeatWrapping;ft.t.repeat.set(2,1);
  const floor=new THREE.Mesh(new THREE.PlaneGeometry(19,5),toon(0xffffff,{map:ft.t}));floor.rotation.x=-Math.PI/2;floor.position.set(0,0.002,-0.9);floor.receiveShadow=true;scene.add(floor);
  // walls
  const wp=(c1,c2,dot)=>ctex(512,512,(x,w,h)=>{x.fillStyle=c1;x.fillRect(0,0,w,h);x.fillStyle=c2;for(let i=0;i<8;i++)for(let j=0;j<8;j++){x.beginPath();x.arc(32+i*64+(j%2)*32,32+j*64,dot,0,7);x.fill();}});
  const mkWall=(x0,x1,tex,rep)=>{tex.t.wrapS=tex.t.wrapT=THREE.RepeatWrapping;tex.t.repeat.set(rep,1.4);const m=new THREE.Mesh(new THREE.PlaneGeometry(x1-x0,5.6),toon(0xffffff,{map:tex.t}));m.position.set((x0+x1)/2,2.8,-3.2);m.receiveShadow=true;scene.add(m);};
  mkWall(-9.4,-3.1,wp('#2f7f77','#3a948b',9),3);mkWall(-3.1,3.1,wp('#f2e6cf','#e6d6b8',6),2.2);mkWall(3.1,9.4,wp('#e4694f','#ee7d63',9),3);
  const part=(x)=>{const p=M(new THREE.BoxGeometry(0.3,5.6,2.4),0x2a2048,{th:0.02});p.position.set(x,2.8,-2.0);scene.add(p);};part(-3.1);part(3.1);part(-9.5);part(9.5);
  const top=M(new THREE.BoxGeometry(19.4,0.3,2.6),0x2a2048,{th:0.02});top.position.set(0,5.65,-2.0);scene.add(top);
  // rugs
  const rug=(x,c)=>{const r=new THREE.Mesh(new THREE.CylinderGeometry(2.0,2.0,0.03,40),toon(c));r.scale.set(1.2,1,0.5);r.position.set(x,0.03,-1.2);r.receiveShadow=true;scene.add(r);};rug(-6.2,0xffe27a);rug(6.2,0x7be0e8);
  // name plates
  const plate=(txt,x,col)=>{const t=ctex(512,160,(c,w,h)=>{c.fillStyle='#fff4d6';c.fillRect(0,0,w,h);c.strokeStyle='#1a1530';c.lineWidth=12;c.strokeRect(6,6,w-12,h-12);c.fillStyle=col;c.font='900 92px Archivo Black';c.textAlign='center';c.textBaseline='middle';c.fillText(txt,w/2,h/2+4);});const m=new THREE.Mesh(new THREE.PlaneGeometry(2.4,0.75),new THREE.MeshBasicMaterial({map:t.t}));m.position.set(x,5.27,-3.1);scene.add(m);return t;};
  W.pl1=plate('backend',-6.2,'#1f6e66');W.pl2=plate('mobile',6.2,'#c4452d');
  // backend props: racks
  W.racks=[];
  for(const x of[-8.3,-7.5]){const r=M(RB(0.7,3.2,0.9,0.05),0x1d2b3a,{th:0.02});r.position.set(x,1.6,-2.6);scene.add(r);for(let i=0;i<9;i++){const l=new THREE.Mesh(new THREE.SphereGeometry(0.04,8,6),basic(0x66ff99));l.position.set(x-0.2+(i%2)*0.2,0.5+Math.floor(i/2)*0.55,-2.14);scene.add(l);W.racks.push(l);}}
  const dk=(x,col)=>{const d=M(RB(2.2,0.14,1.0,0.05),col,{th:0.02});d.position.set(x,1.0,-2.75);scene.add(d);for(const s of[-1,1]){const l=M(new THREE.BoxGeometry(0.14,1.0,0.9),col,{th:0.02});l.position.set(x+s*0.95,0.5,-2.75);scene.add(l);}};
  dk(-4.9,0xe9c9a0);dk(4.9,0xf5e3c8);
  // mobile props: phone posters + beanbag
  for(let i=0;i<3;i++){const p=M(RB(0.6,1.1,0.06,0.08),[0xffe27a,0x7be0e8,0xffffff][i],{th:0.015});p.position.set(7.2+i*0.8,3.0+(i%2)*0.3,-3.1);scene.add(p);const sc=new THREE.Mesh(new THREE.PlaneGeometry(0.46,0.9),basic([0x1a1530,0x2d4a9a,0xff7a5c][i]));sc.position.set(7.2+i*0.8,3.0+(i%2)*0.3,-3.06);scene.add(sc);}
  const bag=M(new THREE.SphereGeometry(0.9,28,18),0xff9f5a,{th:0.03});bag.scale.set(1.2,0.55,0.9);bag.position.set(7.5,0.45,-0.9);scene.add(bag);
  // hall: big wall screen
  W.wall=ctex(16,16,()=>{});
  const tl=new THREE.TextureLoader();const uiTex=tl.load('talk.png');uiTex.colorSpace=THREE.SRGBColorSpace;
  const scr=new THREE.Mesh(new THREE.PlaneGeometry(3.6,2.64),new THREE.MeshBasicMaterial({map:uiTex}));scr.position.set(0,2.75,-3.07);scene.add(scr);W.hallScreen=scr;W.uiTex=uiTex;
  const sf=M(RB(3.85,2.9,0.12,0.08),0x1a1530,{th:0.02});sf.position.set(0,2.75,-3.14);scene.add(sf);
  const bag2=M(new THREE.SphereGeometry(0.9,28,18),0xf2c14e,{th:0.03});bag2.scale.set(1.2,0.55,0.9);bag2.position.set(-7.5,0.45,-0.9);scene.add(bag2);
  // hall beanbag
  const bb=M(new THREE.SphereGeometry(0.85,28,18),0x2fb7a8,{th:0.03});bb.scale.set(1.25,0.55,0.9);bb.position.set(0,-5,0);scene.add(bb);W.bean=bb;bb.visible=false;
  // plant
  const pot=M(new THREE.CylinderGeometry(0.35,0.26,0.5,16),0xd9694a,{th:0.02});pot.position.set(-2.1,0.25,-2.6);scene.add(pot);
  for(let i=0;i<8;i++){const a=i/8*6.28;const l=M(new THREE.SphereGeometry(0.22,10,8),0x4aa86a,{th:0.015});l.scale.set(0.5,2.0,0.2);l.position.set(-2.1+Math.cos(a)*0.2,1.0,-2.6+Math.sin(a)*0.2);l.rotation.z=Math.cos(a)*0.6;l.rotation.x=-Math.sin(a)*0.6;scene.add(l);}
  // tube
  const glass=new THREE.MeshBasicMaterial({color:0x7ef0ff,transparent:true,opacity:0.5,depthWrite:false,blending:THREE.AdditiveBlending});
  const tube=new THREE.Mesh(new THREE.CylinderGeometry(0.28,0.28,1,24,1,true),glass);tube.rotation.z=Math.PI/2;
  const tg=new THREE.Group();tg.add(tube);tg.position.set(0,4.55,-2.3);scene.add(tg);W.tube=tube;W.tubeG=tg;
  const inner=new THREE.Mesh(new THREE.CylinderGeometry(0.31,0.31,1,24,1,true),new THREE.MeshBasicMaterial({color:0x2c5a8a,side:THREE.BackSide}));inner.rotation.z=Math.PI/2;tg.add(inner);W.tubeIn=inner;tube.scale.y=12;inner.scale.y=12;
  W.rings=[];for(let i=0;i<9;i++){const r=new THREE.Mesh(new THREE.TorusGeometry(0.32,0.045,8,20),basic(0xffe27a));r.rotation.y=Math.PI/2;r.position.set(-6+i*1.5,4.55,-2.3);r.visible=false;scene.add(r);W.rings.push(r);}
  tg.visible=false;
  // hatches
  W.hatch=[];for(const x of[-6.2+0.0,6.2]){const h=new THREE.Mesh(new THREE.TorusGeometry(0.4,0.07,10,28),basic(0x7ef0ff));h.position.set(x<0?-6.05:6.05,4.55,-2.3);h.rotation.y=Math.PI/2;h.visible=false;scene.add(h);W.hatch.push(h);}
  // envelope
  const env=new THREE.Group();const eb=M(new THREE.BoxGeometry(0.42,0.3,0.06),0xfff4d6,{th:0.015});env.add(eb);const fl=new THREE.Mesh(new THREE.ConeGeometry(0.22,0.14,3),basic(0xffd24a));fl.rotation.z=Math.PI;fl.rotation.y=0;fl.position.set(0,0.1,0.04);fl.scale.set(1,1,0.1);env.add(fl);
  const clip=new THREE.Mesh(new THREE.TorusGeometry(0.07,0.015,6,12,Math.PI*1.6),basic(0x8a8fa8));clip.position.set(0.14,-0.04,0.045);env.add(clip);
  env.visible=false;scene.add(env);W.env=env;
  // glow tex
  const gt=ctex(128,128,(x)=>{const g=x.createRadialGradient(64,64,0,64,64,64);g.addColorStop(0,'rgba(255,240,200,.95)');g.addColorStop(0.35,'rgba(255,200,120,.3)');g.addColorStop(1,'rgba(255,190,100,0)');x.fillStyle=g;x.fillRect(0,0,128,128);});W.glowTex=gt.t;
  const eg=new THREE.Sprite(new THREE.SpriteMaterial({map:gt.t,color:0x9ff6ff,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending}));eg.scale.set(1.8,1.8,1);env.add(eg);
  // bell
  const bell=new THREE.Group();bell.position.set(0,5.2,-2.3);const bc=M(new THREE.ConeGeometry(0.28,0.4,20,1,true),0xffd24a,{th:0.02});bc.material.side=THREE.DoubleSide;bell.add(bc);const cl=new THREE.Mesh(new THREE.SphereGeometry(0.07),basic(0x7a5a10));cl.position.y=-0.22;bell.add(cl);bell.visible=false;scene.add(bell);W.bell=bell;
  // lights
  const hemi=new THREE.HemisphereLight(0xc9c0ff,0x6a4a3a,1.1);scene.add(hemi);
  const key=new THREE.DirectionalLight(0xfff0dc,1.8);key.position.set(4,9,9);key.castShadow=true;key.shadow.mapSize.set(2048,2048);Object.assign(key.shadow.camera,{left:-11,right:11,top:8,bottom:-4,near:1,far:30});key.shadow.bias=-0.0006;key.shadow.normalBias=0.03;scene.add(key);
  const pl1=new THREE.PointLight(0x7fffe0,30,12,1.6);pl1.position.set(-6,3.5,0);scene.add(pl1);
  const pl2=new THREE.PointLight(0xff9a70,30,12,1.6);pl2.position.set(6,3.5,0);scene.add(pl2);
  const pl3=new THREE.PointLight(0xffe0a0,20,12,1.6);pl3.position.set(0,3.5,1);scene.add(pl3);
  W.lights={hemi,key,pl1,pl2,pl3};
  return W;
}
