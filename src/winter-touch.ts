import * as THREE from 'three/webgpu';


type Part={id:number;start:number;count:number;stem:boolean};
type Strip=Part & {mesh:THREE.Mesh;position:THREE.BufferAttribute;normal:THREE.BufferAttribute;rest:Float32Array;normals:Float32Array};
type Branch={base:THREE.Vector3;tip:THREE.Vector3;axis:THREE.Vector3;parts:Strip[];angle:number;speed:number};

function preparePine(tree:THREE.Group){
  const branches=new Map<number,Branch>();
  for(const mesh of tree.children){
    if(!(mesh instanceof THREE.Mesh))continue;
    const {position,normal}=mesh.geometry.attributes;
    for(const part of mesh.userData.parts as Part[]){
      let b=branches.get(part.id);
      if(!b){
        b={base:new THREE.Vector3(),tip:new THREE.Vector3(),axis:new THREE.Vector3(),parts:[],angle:0,speed:0};
        branches.set(part.id,b);
      }
      const first=part.start*3,end=first+part.count*3;
      b.parts.push({...part,mesh,position,normal,rest:position.array.slice(first,end),normals:normal.array.slice(first,end)});
      if(part.stem){
        // Average both rings of the non-indexed cylinder after the water lens distortion.
        const sides=part.count/12;
        const v=new THREE.Vector3();
        for(let j=0;j<sides;j++){
          b.tip.add(v.fromBufferAttribute(position,part.start+j*6));
          b.base.add(v.fromBufferAttribute(position,part.start+j*6+1));
        }
        b.tip.divideScalar(sides);b.base.divideScalar(sides);
        b.axis.subVectors(b.tip,b.base).cross(new THREE.Vector3(0,1,0)).normalize();
      }
    }
  }
  return [...branches.values()];
}

const rotation=new THREE.Quaternion(),vertex=new THREE.Vector3();
function poseBranch(b:Branch){
  rotation.setFromAxisAngle(b.axis,b.angle);
  for(const {position,normal,start,count,rest,normals} of b.parts){
    if(b.angle===0){
      position.array.set(rest,start*3);normal.array.set(normals,start*3);
    }else for(let j=0;j<count;j++){
      vertex.fromArray(rest,j*3).sub(b.base).applyQuaternion(rotation).add(b.base);
      position.setXYZ(start+j,vertex.x,vertex.y,vertex.z);
      vertex.fromArray(normals,j*3).applyQuaternion(rotation);
      normal.setXYZ(start+j,vertex.x,vertex.y,vertex.z);
    }
    position.needsUpdate=normal.needsUpdate=true;
  }
}

export function bindWinterTouch(
  camera: THREE.Camera, canvas: HTMLCanvasElement, mount: THREE.Group,
  terrain: THREE.Group, pines: THREE.Group[], snowman: THREE.Group,
  delivery: {door:THREE.Group; knock:()=>boolean}
) {
  // Chimney coordinates in city-mount space, including the existing glass lens.
  const outlet=new THREE.Vector3(.52,1.44,-.456);
  const chimney=new THREE.Box3(new THREE.Vector3(.38,1.13,-.61),new THREE.Vector3(.66,1.46,-.31));
  const veil=document.createElement('canvas');
  veil.width=veil.height=64;
  const ctx=veil.getContext('2d')!;
  const haze=ctx.createRadialGradient(32,32,0,32,32,32);
  haze.addColorStop(0,'#fff');haze.addColorStop(.45,'rgba(255,255,255,.55)');
  haze.addColorStop(1,'rgba(255,255,255,0)');
  ctx.fillStyle=haze;ctx.fillRect(0,0,64,64);
  const texture=new THREE.CanvasTexture(veil);
  let smokeTime=Infinity;
  const smoke=Array.from({length:8},()=>{
    const puff=new THREE.Sprite(new THREE.SpriteMaterial({
      map:texture,color:0xfff4e4,transparent:true,depthWrite:false
    }));
    puff.visible=false;mount.add(puff);return puff;
  });
  function updateSmoke(dt:number){
    if(smokeTime>=3.6)return;
    smokeTime+=dt;
    smoke.forEach((puff,i)=>{
      const t=(smokeTime-i*.16)/2.4;
      puff.visible=t>0&&t<1;
      if(!puff.visible)return;
      puff.position.copy(outlet);
      puff.position.y+=.53*t;
      puff.position.x+=.12*t*t+.046*Math.sin(8*t-smokeTime*1.7)*Math.min(1,t*5);
      puff.position.z+=.042*Math.sin(6*t)*t;
      puff.scale.set(.087+.21*t,.13+.19*t,1);
      puff.material.opacity=.27*Math.min(1,t*8)*(1-t)**1.4;
    });
  }
  const ray=new THREE.Raycaster();
  const point=new THREE.Vector2();
  const objects=[snowman,...pines];
  const targets=[...objects,delivery.door,terrain];
  const springs=objects.map((root,i)=>({root,angle:0,speed:0,branches:i?preparePine(root):[]}));
  const dust=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(.009,0),
    new THREE.MeshBasicMaterial({color:0xfffaff}),48);
  dust.frustumCulled=false;
  dust.count=0;
  mount.add(dust);
  const particle=new THREE.Object3D();
  const flakes=Array.from({length:48},()=>({p:new THREE.Vector3(),v:new THREE.Vector3(),life:0}));
  let cursor=0;
  function shake(index:number,hit:THREE.Intersection){
    const s=springs[index];
    const man=index===0;
    const tips:THREE.Vector3[]=[];
    if(man)s.speed=(s.angle>0?-1:1)*4.2;
    else{
      const local=s.root.worldToLocal(hit.point.clone());
      const face=(hit.faceIndex??-1)*3;
      const touched=s.branches.find(b=>b.parts.some(p=>p.mesh===hit.object&&face>=p.start&&face<p.start+p.count))
        ?? s.branches.reduce((a,b)=>a.tip.distanceToSquared(local)<b.tip.distanceToSquared(local)?a:b);
      const radius=.105+touched.tip.distanceTo(touched.base)*.68;
      for(const b of s.branches){
        const d=b.tip.distanceTo(touched.tip)/radius;
        if(d>1.25)continue;
        const power=b===touched?1:.67*Math.exp(-1.6*d*d);
        b.speed=THREE.MathUtils.clamp(b.speed*.3-7.6*power,-9,9);
        if(power>.26)tips.push(b.tip);
      }
    }
    for(let i=0;i<(man?7:18);i++){
      const f=flakes[cursor++%flakes.length];
      const a=Math.random()*Math.PI*2;
      f.p.copy(s.root.position);
      if(man)f.p.y+=.41*.94;
      else f.p.add(tips[i%tips.length]);
      const r=man?.06:.025;
      f.p.x+=r*Math.cos(a);f.p.z+=r*Math.sin(a);
      f.v.set(.16*Math.cos(a),.08+Math.random()*.24,.16*Math.sin(a));
      f.life=.55+Math.random()*.38;
    }
  }
  function tap(x:number,y:number){
    const rect=canvas.getBoundingClientRect();
    camera.updateMatrixWorld();
    mount.updateWorldMatrix(true,true);
    // Sample nearby pixels for narrow branches and small screens. The cabin blocks rear trees.
    for(const [dx,dy] of [[0,0],[6,0],[-6,0],[0,6],[0,-6]]){
      point.set(2*(x+dx-rect.left)/rect.width-1,1-2*(y+dy-rect.top)/rect.height);
      ray.setFromCamera(point,camera);
      const hit=ray.intersectObjects(targets,true)[0];
      if(!hit)continue;
      const root=hit.object.parent;
      if(root===terrain && chimney.containsPoint(mount.worldToLocal(hit.point.clone()))){
        if(smokeTime>=3.6)smokeTime=0;
        return true;
      }
      if(root===delivery.door){return delivery.knock()?'敲门啦，等圣诞老人让开台阶…':true;}
      const index=objects.findIndex(o=>o===root);
      if(index>=0){shake(index,hit);return true;}
    }
    return false;
  }
  function stepSpring(s:{angle:number;speed:number},w:number,damping:number,dt:number){
    const c=Math.cos(w*dt),sn=Math.sin(w*dt),decay=Math.exp(-damping*dt);
    const v=s.speed+damping*s.angle;
    const angle=decay*(s.angle*c+v*sn/w);
    s.speed=decay*(v*c-s.angle*w*sn)-damping*angle;
    s.angle=angle;
    if(Math.abs(angle)+Math.abs(s.speed)<.001)s.angle=s.speed=0;
  }
  function update(dt:number){
    updateSmoke(dt);
    for(const [i,s] of springs.entries()){
      if(i!==0){
        s.angle=0;
        for(const b of s.branches){
          if(!b.angle&&!b.speed)continue;
          stepSpring(b,23-12*b.tip.distanceTo(b.base),5.1,dt);
          poseBranch(b);
          if(Math.abs(b.angle)>Math.abs(s.angle))s.angle=b.angle;
        }
        continue;
      }
      if(!s.angle&&!s.speed)continue;
      stepSpring(s,15,4.8,dt);
      s.root.rotation.z=s.angle;
      s.root.rotation.x=s.angle*.26;
    }
    dust.count=0;
    for(const f of flakes){
      if(f.life<=0)continue;
      f.life-=dt;f.v.y-=1.55*dt;f.p.addScaledVector(f.v,dt);
      if(f.p.y<.09||f.life<=0){f.life=0;continue;}
      particle.position.copy(f.p);
      particle.scale.setScalar(Math.min(1,f.life*4));
      particle.updateMatrix();dust.setMatrixAt(dust.count++,particle.matrix);
    }
    if(dust.count)dust.instanceMatrix.needsUpdate=true;
  }
  return {tap,update,angles:()=>springs.map(s=>s.angle)};
}
