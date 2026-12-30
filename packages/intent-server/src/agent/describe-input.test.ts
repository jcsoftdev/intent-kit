import { describe, expect, test } from 'vitest';
import { describeInput } from './describe-input.js';

const nothing = { entities: [] };

describe('describeInput', () => {
  test('writes the fields, their kinds and which are optional in one line', () => {
    const schema = {
      type: 'object',
      properties: {
        tableId: { type: 'string' },
        lines: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              dishId: { type: 'string' },
              quantity: { type: 'integer', minimum: 1, maximum: 50 },
              note: { type: 'string', maxLength: 300 },
            },
            required: ['dishId'],
          },
        },
      },
      required: ['tableId', 'lines'],
    };
    const entities = [
      { path: 'tableId', entity: 'table' },
      { path: 'lines[].dishId', entity: 'dish' },
    ];
    expect(describeInput(schema, { entities })).toBe(
      'tableId: table, lines: [{dishId: dish, quantity?: int 1..50, note?: text}]',
    );
  });

  test('lists closed values and keeps what a field says about itself', () => {
    const schema = {
      type: 'object',
      properties: {
        range: { type: 'string', enum: ['today', 'week'] },
        role: { type: 'string', description: 'One of: cook, host' },
        loud: { type: 'boolean' },
        amount: { type: 'number', minimum: 0 },
      },
      required: ['range'],
    };
    expect(describeInput(schema, nothing)).toBe(
      'range: today|week, role?: text (One of: cook, host), loud?: true|false, amount?: number 0..',
    );
  });

  test('leaves out what the app fills by itself, and unsafe bounds', () => {
    const schema = {
      type: 'object',
      properties: {
        total: { type: 'integer', maximum: Number.MAX_SAFE_INTEGER },
        confirmed: { type: 'string' },
      },
      required: ['total'],
    };
    expect(describeInput(schema, nothing, ['confirmed'])).toBe('total: int');
  });

  test('writes alternatives, and nothing for an empty input', () => {
    const one = { type: 'object', properties: { a: { const: 'x' } }, required: ['a'] };
    const other = {
      type: 'object',
      properties: { b: { anyOf: [{ type: 'string' }, { type: 'integer' }] } },
      required: ['b'],
    };
    expect(describeInput({ anyOf: [one, other] }, nothing)).toBe('a: x | b: text|int');
    expect(describeInput({ type: 'object', properties: {} }, nothing)).toBe('');
  });
});
