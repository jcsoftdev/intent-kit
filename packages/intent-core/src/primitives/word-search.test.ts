import { expect, test } from 'vitest';
import { createWordSearch } from './word-search.js';

const search = createWordSearch([
  {
    item: 'orders',
    fields: [
      { text: 'Pedidos', weight: 3 },
      { text: 'lista de cuentas', weight: 1 },
    ],
  },
  {
    item: 'stock',
    fields: [
      { text: 'Insumos', weight: 3 },
      { text: 'compras y mermas', weight: 2 },
    ],
  },
  {
    item: 'menu',
    fields: [
      { text: 'Carta', weight: 3 },
      { text: 'lista de platos', weight: 1 },
    ],
  },
]);

test.each([
  ['un pedido', ['orders']],
  ['registrar una compra', ['stock']],
  ['LA CÁRTA', ['menu']],
  ['impresora', []],
  ['', []],
])('finds %j', (query, expected) => {
  expect(search.search(query)).toEqual(expected);
});

test('ranks the match on the heavier field first and honours limit and accepts', () => {
  expect(search.search('lista de carta')).toEqual(['menu', 'orders']);
  expect(search.search('lista de carta', { limit: 1 })).toEqual(['menu']);
  expect(search.search('lista', { accepts: (item) => item !== 'orders' })).toEqual(['menu']);
});
