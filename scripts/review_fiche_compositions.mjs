import {createClient} from '@supabase/supabase-js';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';

// Contact sheets are inspection aids only; source photos are never changed.
const root=new URL('../_trabajo_fondos/limpieza_fichas/revision-composicion/',import.meta.url);
const cache=new URL('fotos/',root),sheets=new URL('hojas/',root);
const client=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false},global:{fetch:(input,init={})=>fetch(input,{...init,signal:init.signal||AbortSignal.timeout(45000)})}});
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=async name=>JSON.parse(await readFile(new URL(name,root),'utf8'));
const save=async(name,value)=>writeFile(new URL(name,root),JSON.stringify(value,null,2));
async function all(table,order){const rows=[];for(let start=0;;start+=500){const r=await client.from(table).select('*').order(order).range(start,start+499);if(r.error)throw r.error;rows.push(...r.data);if(r.data.length<500)return rows;}}
function latestPhotos(rows,files){const active=new Set(rows.filter(row=>!row.datos_fuente?.archivado_en).map(row=>row.codigo)),latest=new Map();for(const file of files)if(active.has(file.codigo)&&file.tipo==='foto'&&file.bucket==='aliados-vallas'&&(!latest.has(file.codigo)||String(file.subido_en)>String(latest.get(file.codigo).subido_en)))latest.set(file.codigo,file);return [...latest.values()].sort((a,b)=>a.codigo.localeCompare(b.codigo,'es'));}
async function inventory(){const [records,files]=await Promise.all([all('aliados_vallas','codigo'),all('aliados_valla_archivos','ruta')]);return {records,photos:latestPhotos(records,files)};}
await mkdir(root,{recursive:true});
if(process.argv.includes('--prepare')) {
  await mkdir(cache,{recursive:true});await mkdir(sheets,{recursive:true});
  const data=await inventory();
  let next=0,ready=0;const errors=[];
  await Promise.all(Array.from({length:4},async()=>{
    while(next<data.photos.length){const photo=data.photos[next++];try{
      if(!/^[a-f0-9]{64}$/.test(photo.sha256))throw new Error('SHA inválido');
      let bytes;
      for(const url of [new URL(`${photo.sha256}.webp`,cache),new URL(`../webp-fotos/${encodeURIComponent(photo.codigo)}/${photo.sha256}.webp`,root)]){
        try{const candidate=await readFile(url);if(digest(candidate)===photo.sha256){bytes=candidate;break;}}catch{}
      }
      if(!bytes){const result=await client.storage.from('aliados-vallas').download(photo.ruta);if(result.error)throw result.error;bytes=Buffer.from(await result.data.arrayBuffer());if(digest(bytes)!==photo.sha256)throw new Error('Foto cambió de contenido');}
      await writeFile(new URL(`${photo.sha256}.webp`,cache),bytes);
      const meta=await sharp(bytes).metadata();photo.width=meta.width;photo.height=meta.height;
      ready++;if(ready%50===0)console.log(JSON.stringify({prepared:ready,total:data.photos.length}));
    }catch(error){errors.push({codigo:photo.codigo,error:error.message});}}
  }));
  if(errors.length){await save('errores-preparacion.json',errors);throw new Error(`${errors.length} fotos pendientes; no se completó el inventario.`);}
  data.preparedAt=new Date().toISOString();data.withoutPhoto=data.records.filter(row=>!row.datos_fuente?.archivado_en&&!data.photos.some(photo=>photo.codigo===row.codigo)).map(row=>row.codigo);
  const contacts=[];
  const perSheet=24,cellW=400,imageH=300,labelH=28,cellH=imageH+labelH;
  for(let start=0;start<data.photos.length;start+=perSheet){
    const group=data.photos.slice(start,start+perSheet),composites=[];
    for(const [index,photo] of group.entries()){
      const x=(index%4)*cellW,y=Math.floor(index/4)*cellH;
      const image=await sharp(await readFile(new URL(`${photo.sha256}.webp`,cache))).rotate().resize(cellW,imageH,{fit:'contain',background:'#edf1f4'}).png().toBuffer();
      const label=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="28"><rect width="400" height="28" fill="white"/><text x="8" y="20" font-family="Arial" font-size="16" fill="#071534">${start+index+1}. ${photo.codigo} (${photo.width}x${photo.height})</text></svg>`);
      composites.push({input:image,left:x,top:y},{input:await sharp(label).png().toBuffer(),left:x,top:y+imageH});
    }
    const number=Math.floor(start/perSheet)+1,name=`hoja-${String(number).padStart(2,'0')}.jpg`;
    await sharp({create:{width:cellW*4,height:Math.ceil(group.length/4)*cellH,channels:3,background:'#edf1f4'}}).composite(composites).jpeg({quality:88}).toFile(fileURLToPath(new URL(name,sheets)));
    contacts.push({number,name,codes:group.map(photo=>photo.codigo)});
  }
  await save('inventario.json',data);await save('hojas.json',contacts);
  console.log(JSON.stringify({photos:data.photos.length,records:data.records.length,withoutPhoto:data.withoutPhoto.length,sheets:contacts.length}));
} else {
  const prepared=await json('inventario.json'),review=await json('decisiones.json'),frames=await json('encuadres.json');
  const missing=prepared.photos.filter(photo=>!['izquierda','derecha'].includes(review[photo.codigo])||!['centro','lado','completa'].includes(frames[photo.codigo]));
  if(missing.length){console.log(JSON.stringify({reviewed:prepared.photos.length-missing.length,total:prepared.photos.length,missing:missing.map(photo=>photo.codigo)}));process.exit(1);}
  const current=await inventory(),byCode=new Map(current.records.map(row=>[row.codigo,row])),photoByCode=new Map(current.photos.map(photo=>[photo.codigo,photo]));
  const reviewedCodes=new Set(prepared.photos.map(photo=>photo.codigo));
  if(current.photos.some(photo=>!reviewedCodes.has(photo.codigo)))throw new Error('Se añadieron fotos al catálogo durante la revisión. Prepara y revisa las nuevas antes de aplicar.');
  const changed=prepared.photos.filter(photo=>photoByCode.get(photo.codigo)?.sha256!==photo.sha256);
  if(changed.length)throw new Error(`Hay ${changed.length} fotos cambiadas o archivadas: ${changed.map(photo=>photo.codigo).join(', ')}. Revisa antes de aplicar.`);
  const counts={izquierda:0,derecha:0};for(const photo of prepared.photos)counts[review[photo.codigo]]++;
  console.log(JSON.stringify({reviewed:prepared.photos.length,withoutPhoto:prepared.withoutPhoto.length,...counts,apply:process.argv.includes('--apply')}));
  if(!process.argv.includes('--apply'))process.exit(0);
  await save(`respaldo-${Date.now()}.json`,{records:current.records,photos:current.photos});
  let next=0,saved=0,skipped=0;const errors=[];
  await Promise.all(Array.from({length:4},async()=>{
    while(next<prepared.photos.length){const photo=prepared.photos[next++],row=byCode.get(photo.codigo);try{
      if(row.datos_fuente?.foto_presentacion_lado===review[photo.codigo]&&row.datos_fuente?.foto_presentacion_encuadre===frames[photo.codigo]&&row.datos_fuente?.foto_presentacion_revision_sha256===photo.sha256){skipped++;continue;}
      const data={...row.datos_fuente,foto_presentacion_lado:review[photo.codigo],foto_presentacion_encuadre:frames[photo.codigo],foto_presentacion_revision_sha256:photo.sha256,foto_presentacion_revisada_en:new Date().toISOString()};
      const result=await client.from('aliados_vallas').update({datos_fuente:data,actualizado_en:new Date().toISOString()}).eq('codigo',row.codigo).eq('actualizado_en',row.actualizado_en).select('codigo').maybeSingle();
      if(result.error)throw result.error;if(!result.data)throw new Error('Edición concurrente; no se sobrescribió');
      saved++;if(saved%50===0)console.log(JSON.stringify({saved,total:prepared.photos.length}));
    }catch(error){errors.push({codigo:photo.codigo,error:error.message});}}
  }));
  await save('resultado.json',{saved,skipped,errors,...counts,finishedAt:new Date().toISOString()});
  const verified=await inventory(),verifiedRows=new Map(verified.records.map(row=>[row.codigo,row])),verifiedPhotos=new Map(verified.photos.map(photo=>[photo.codigo,photo]));
  const mismatches=prepared.photos.filter(photo=>{const source=verifiedRows.get(photo.codigo)?.datos_fuente;return source?.foto_presentacion_lado!==review[photo.codigo]||source?.foto_presentacion_encuadre!==frames[photo.codigo]||source?.foto_presentacion_revision_sha256!==photo.sha256||verifiedPhotos.get(photo.codigo)?.sha256!==photo.sha256;});
  if(verified.photos.some(photo=>!reviewedCodes.has(photo.codigo)))errors.push({error:'Se añadieron fotos durante el guardado; requieren revisión.'});
  await save('resultado.json',{saved,skipped,errors,mismatches:mismatches.map(photo=>photo.codigo),...counts,verifiedAt:new Date().toISOString()});
  console.log(JSON.stringify({saved,skipped,errors,mismatches:mismatches.map(photo=>photo.codigo),...counts}));
  if(errors.length||mismatches.length)process.exitCode=1;
}
