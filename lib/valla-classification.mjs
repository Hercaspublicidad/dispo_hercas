export const CLASSIFICATIONS = [
  {value:'valla_estatica',label:'Valla estática'},
  {value:'btl',label:'BTL'},
  {value:'cc',label:'CC'},
  {value:'dooh',label:'DOOH'},
  {value:'produccion',label:'Producción'},
  {value:'impresion',label:'Impresión'},
  {value:'espacio_urbano',label:'Espacio urbano'},
];

export function validateClassification(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || !CLASSIFICATIONS.some(option=>option.value===value)) {
    throw new Error('Clasificación inválida. Selecciona una opción de la lista.');
  }
  return value;
}

export const classificationLabel = value => CLASSIFICATIONS.find(option=>option.value===value)?.label || 'Sin clasificar';
export const matchesClassification = (record,filter) => !filter || (filter==='sin_clasificar' ? !record.clasificacion : record.clasificacion===filter);
