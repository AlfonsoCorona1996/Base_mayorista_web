import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

test('la configuración local incluye el índice de pedidos por negocio y estado', () => {
  const config = JSON.parse(readFileSync(new URL('../firebase.json', import.meta.url), 'utf8'));
  const path = new URL('../' + config.firestore.indexes, import.meta.url);
  const { indexes } = JSON.parse(readFileSync(path, 'utf8'));
  const found = indexes.some(({ collectionGroup, queryScope, fields }) =>
    collectionGroup === 'orders' && queryScope === 'COLLECTION' &&
    fields.length === 2 && fields[0].fieldPath === 'business_id' &&
    fields[1].fieldPath === 'status' && fields.every(f => f.order === 'ASCENDING')
  );
  assert.ok(found, 'Falta el índice compuesto local de Inicio. Verificar READY por separado en el proyecto destino.');
});
