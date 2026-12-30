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

test('ignores the words it is told to, however often they match', () => {
  const documents = [
    { item: 'noise', fields: [{ text: 'the of the table', weight: 1 }] },
    { item: 'hours', fields: [{ text: 'opening hours', weight: 1 }] },
  ];
  const query = 'the hours of the shop';
  expect(createWordSearch(documents).search(query)).toEqual(['noise', 'hours']);
  expect(createWordSearch(documents, { ignoredWords: ['The', 'of'] }).search(query)).toEqual([
    'hours',
  ]);
});

test('ranks the match on the heavier field first and honours limit and accepts', () => {
  expect(search.search('lista de carta')).toEqual(['menu', 'orders']);
  expect(search.search('lista de carta', { limit: 1 })).toEqual(['menu']);
  expect(search.search('lista', { accepts: (item) => item !== 'orders' })).toEqual(['menu']);
});
