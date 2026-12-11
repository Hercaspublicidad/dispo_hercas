import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import JSZip from 'jszip';
import {readFile} from 'node:fs/promises';
import { buildProposal, buildIndividualFiche, fichePhotoData } from '../lib/proposal-cloud.mjs';
import {mapRemoteCatalog} from '../lib/catalog-supabase.mjs';
import {validateTransferInput} from '../lib/valla-transfer.mjs';

test('el encuadre conserva extremos de panorámicas y la altura completa de fotos verticales',async()=>{
  const image=await sharp({create:{width:2400,height:992,channels:3,background:'white'}}).composite([
    {input:await sharp({create:{width:300,height:992,channels:3,background:'red'}}).png().toBuffer(),left:0,top:0},
    {input:await sharp({create:{width:300,height:992,channels:3,background:'blue'}}).png().toBuffer(),left:2100,top:0},
  ]).png().toBuffer();
  const pixels=async(data,x,y)=>[...await sharp(Buffer.from(data.split(',')[1],'base64')).extract({left:x,top:y,width:1,height:1}).removeAlpha().raw().toBuffer()];
  const left=await fichePhotoData(image,{fotoPresentacionLado:'izquierda',fotoPresentacionEncuadre:'lado'});
  const right=await fichePhotoData(image,{fotoPresentacionLado:'derecha',fotoPresentacionEncuadre:'lado'});
  assert.ok((await pixels(left,20,496))[0]>220,'se conserva el extremo izquierdo');
  assert.ok((await pixels(right,1340,496))[2]>220,'se conserva el extremo derecho sin reflejar la foto');
  const tall=await sharp(image).resize(400,1000,{fit:'fill'}).png().toBuffer();
  const complete=await fichePhotoData(tall,{fotoPresentacionEncuadre:'completa'});
  const meta=await sharp(Buffer.from(complete.split(',')[1],'base64')).metadata();
  assert.equal(meta.width,1360);assert.equal(meta.height,992);
  assert.ok((await pixels(complete,490,20))[0]>220,'el borde superior izquierdo sigue presente');
  assert.ok((await pixels(complete,870,970))[2]>220,'el borde inferior derecho sigue presente');
  const imported=validateTransferInput({codigo:'TEST-BOG-001'},{codigo:'TEST-BOG-001',proveedor:'Aliado',ciudad:'Bogotá',estado:'completo',datos_fuente:{foto_presentacion_lado:'derecha',foto_presentacion_encuadre:'completa'}});
  assert.equal(imported.datos_fuente.foto_presentacion_lado,'derecha');
  assert.equal(imported.datos_fuente.foto_presentacion_encuadre,'completa');
});

test('PowerPoint masivo incluye portada, separadores y precio editable', async () => {
  const photo = await sharp({create:{width:160,height:90,channels:3,background:'#abcde0'}}).png().toBuffer();
  const records = [
    {codigo:'MV-BAQ-001',ciudad:'Barranquilla',proveedor:'METRO VIAS',ubicacion:'Calle 45',formato:'Valla',medidas:'12 x 4',tarifa:9700000,foto:true,ficha:true},
    {codigo:'ICO-BOG-001',ciudad:'Bogotá',proveedor:'ICO MEDIOS',ubicacion:'Carrera 7',formato:'Valla',medidas:'10 x 4',tarifa:8000000,foto:true,ficha:true},
  ];
  const output = await buildProposal(records, async () => photo, {includePrices:true});
  const zip = await JSZip.loadAsync(output);
  const slides = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort();
  assert.equal(slides.length, 6);
  const xml = (await Promise.all(slides.map(name => zip.file(name).async('string')))).join('\n');
  for (const text of ['BARRANQUILLA', 'BOGOTÁ', 'MV-BAQ-001']) assert.ok(xml.includes(text), text);
  const cover=await zip.file('ppt/slides/slide1.xml').async('string');
  assert.equal((cover.match(/<p:pic>/g)||[]).length,1);
  assert.ok(!cover.includes('<a:t>'),'la portada oficial no lleva textos superpuestos');
  assert.ok(cover.includes('<a:off x="0" y="0"/>')&&cover.includes('<a:ext cx="12192000" cy="6858000"/>'),'la imagen ocupa toda la diapositiva 16:9');
  const relation=await zip.file('ppt/slides/_rels/slide1.xml.rels').async('string');
  const imageTarget=relation.match(/Target="\.\.\/media\/([^"]+)"[^>]*Type="[^"]*\/image"/)?.[1]
    || relation.match(/Type="[^"]*\/image"[^>]*Target="\.\.\/media\/([^"]+)"/)?.[1];
  assert.ok(imageTarget,'la portada tiene una imagen incrustada');
  assert.deepEqual(await zip.file(`ppt/media/${imageTarget}`).async('nodebuffer'),await readFile(new URL('../public/presentations/portada-hercas.png',import.meta.url)),'se conserva exactamente la imagen entregada');
  const closing=await zip.file('ppt/slides/slide6.xml').async('string');
  assert.equal((closing.match(/<p:pic>/g)||[]).length,1);
  assert.ok(!closing.includes('<a:t>'),'el cierre oficial no lleva textos superpuestos');
  assert.ok(closing.includes('<a:off x="0" y="0"/>')&&closing.includes('<a:ext cx="12192000" cy="6858000"/>'));
  const closingRelation=await zip.file('ppt/slides/_rels/slide6.xml.rels').async('string');
  const closingTarget=closingRelation.match(/Target="\.\.\/media\/([^"]+)"[^>]*Type="[^"]*\/image"/)?.[1]
    || closingRelation.match(/Type="[^"]*\/image"[^>]*Target="\.\.\/media\/([^"]+)"/)?.[1];
  assert.ok(closingTarget);
  assert.deepEqual(await zip.file(`ppt/media/${closingTarget}`).async('nodebuffer'),await readFile(new URL('../public/presentations/cierre-hercas.png',import.meta.url)),'el cierre conserva exactamente la imagen entregada');
  const zone=await zip.file('ppt/slides/slide2.xml').async('string');
  assert.ok(zone.includes('<a:t>ZONA</a:t>')&&zone.includes('<a:t>BARRANQUILLA</a:t>'));
  assert.ok(zone.includes('typeface="Montserrat"'));
  assert.ok(zone.includes('<a:alpha val="0"/>'),'ZONA tiene relleno transparente y contorno blanco');
  assert.ok(zone.includes('<a:ln w="21590">'),'ZONA conserva su contorno');
  assert.equal((zone.match(/<p:pic>/g)||[]).length,2,'foto y velo azul con símbolo, compatibles sin SVG');
  assert.ok(!xml.includes('SIMULACIÓN DE PAUTA HERCAS'));
  assert.ok(!xml.includes('Sentido:')&&!xml.includes('Estructura:'),'los campos vacíos no generan etiquetas sin datos');
  assert.ok(xml.includes('vehículos aprox. / día')&&xml.includes('Desde $'),'usa los textos comerciales solicitados');
  assert.ok(!xml.includes('Arrendamiento / mes · COP'));
  assert.ok(xml.includes('<a:t>9.700.000</a:t>'), 'el precio debe ser texto editable');
});

test('fichas y propuestas omiten precios y condiciones comerciales salvo selección explícita', async () => {
  const photo = await sharp({create:{width:160,height:90,channels:3,background:'#abcde0'}}).webp().toBuffer();
  const record = {codigo:'TEST-CAL-001',ciudad:'Cali',proveedor:'Aliado',tarifa:9876543,condicionesComerciales:'Costo adicional 12345 COP',foto:true,ficha:true};
  for (const includePrices of [undefined, false, true, 'true']) {
    const options = includePrices === undefined ? undefined : {includePrices};
    for (const bytes of [await buildIndividualFiche(record, photo, options), await buildProposal([record], async()=>photo, options)]) {
      const zip = await JSZip.loadAsync(bytes);
      const slides = Object.keys(zip.files).filter(name=>/^ppt\/slides\/slide\d+\.xml$/.test(name));
      const xml = (await Promise.all(slides.map(name=>zip.file(name).async('string')))).join('');
      assert.equal(xml.includes('9.876.543'), includePrices === true);
      assert.equal(xml.includes('Arrendamiento / mes'), includePrices === true);
      assert.equal(xml.includes('Desde $'), includePrices === true);
      assert.equal(xml.includes('+ IVA / mes'), includePrices === true);
      assert.equal(xml.includes('<a:ln w="38100">'), includePrices !== true,'sin precio se dibuja una línea amarilla en lugar del bloque comercial');
      assert.ok(!xml.includes('Confirmar disponibilidad y condiciones.'));
      assert.equal(xml.includes('Costo adicional 12345 COP'), includePrices === true);
      assert.ok(xml.includes('TEST-CAL-001'));
    }
  }
});

test('el lado guardado coloca foto y datos en lados opuestos sin voltear la foto ni cambiar la franja inferior',async()=>{
  const photo=await sharp({create:{width:320,height:240,channels:3,background:'#468baa'}}).jpeg().toBuffer();
  const base={codigo:'TEST-BOG-001',ciudad:'Bogotá',proveedor:'Aliado',ubicacion:'Calle 1',estado:'completo',datos_fuente:{foto_presentacion_lado:'derecha'}};
  const saved=validateTransferInput({codigo:base.codigo},base);
  const mapped=mapRemoteCatalog([saved],[{codigo:base.codigo,tipo:'foto'}],[],[]).records[0];
  assert.equal(mapped.fotoPresentacionLado,'derecha');
  const left={...mapped,fotoPresentacionLado:'izquierda'};
  for(const [record,right] of [[left,false],[mapped,true]]) {
    const zip=await JSZip.loadAsync(await buildIndividualFiche(record,photo));
    const xml=await zip.file('ppt/slides/slide1.xml').async('string');
    const pictures=[...xml.matchAll(/<p:pic>[\s\S]*?<\/p:pic>/g)].map(match=>match[0]);
    assert.ok(pictures[1].includes(`<a:off x="${Math.round((right?5.777777:0)*914400)}"`));
    assert.ok(!pictures[1].includes('flipH='),'la señalización y el sentido vial de la foto se conservan');
    assert.equal(pictures[2].includes('flipH="1"'),right,'solo se invierte el degradado');
    const flow=[...xml.matchAll(/<p:sp>[\s\S]*?<\/p:sp>/g)].map(match=>match[0]).find(shape=>shape.includes('vehículos aprox. / día'));
    assert.ok(flow.includes(`<a:off x="${Math.round((right ? .62 : 7.82)*914400)}"`));
    assert.ok(xml.includes('<a:ln w="38100">'),'se conserva la línea amarilla sin precios');
  }
});
