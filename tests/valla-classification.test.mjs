import test from 'node:test';
import assert from 'node:assert/strict';
import {CLASSIFICATIONS,matchesClassification,classificationLabel} from '../lib/valla-classification.mjs';
import {validateValla} from '../lib/valla-admin.mjs';
import {mapRemoteCatalog} from '../lib/catalog-supabase.mjs';
import {encodeTransferCsv,decodeTransferCsv,transferInput,validateTransferInput} from '../lib/valla-transfer.mjs';

const input={codigo:'TEST-BOG-001',proveedor:'Aliado',ciudad:'Bogotá',ubicacion:'Calle 1',estado:'completo'};

test('clasificación manual admite las siete opciones, conserva ediciones y permite limpiar',()=>{
  assert.equal(CLASSIFICATIONS.length,7);
  for(const option of CLASSIFICATIONS){
    const saved=validateValla({...input,clasificacion:option.value});
    const edited=validateValla(input,saved);
    assert.equal(edited.datos_fuente.clasificacion,option.value);
    const record=mapRemoteCatalog([edited],[],[],[]).records[0];
    assert.equal(record.clasificacion,option.value);
    assert.equal(classificationLabel(record.clasificacion),option.label);
    assert.ok(matchesClassification(record,option.value));
    assert.ok(!matchesClassification(record,'sin_clasificar'));
    assert.equal(validateValla({...input,clasificacion:''},saved).datos_fuente.clasificacion,'');
  }
  for(const value of [true,{},['cc'],'desconocida'])assert.throws(()=>validateValla({...input,clasificacion:value}));
});

test('sin clasificar no infiere valores de entorno, categoría ni formato',()=>{
  const record=mapRemoteCatalog([{...input,categoria:'Centro comercial',formato:'Pantalla LED',datos_fuente:{entorno:'centro_comercial'}}],[],[],[]).records[0];
  assert.equal(record.clasificacion,'');
  assert.ok(matchesClassification(record,''));
  assert.ok(matchesClassification(record,'sin_clasificar'));
  assert.ok(!matchesClassification(record,'cc'));
});

test('CSV conserva clasificación y archivos anteriores no borran la selección manual',()=>{
  const saved=validateValla({...input,clasificacion:'dooh'});
  const csv=encodeTransferCsv([transferInput(saved)]);
  assert.equal(validateTransferInput(decodeTransferCsv(csv)[0]).datos_fuente.clasificacion,'dooh');
  assert.equal(validateTransferInput({codigo:input.codigo,ciudad:'Cali'},saved).datos_fuente.clasificacion,'dooh');
  assert.equal(validateTransferInput({codigo:input.codigo,clasificacion:''},saved).datos_fuente.clasificacion,'');
});
