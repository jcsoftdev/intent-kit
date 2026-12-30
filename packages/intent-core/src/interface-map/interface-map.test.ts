import { describe, expect, test } from 'vitest';
import type { AnyDescriptor, AnyPlace, StandardSchemaV1 } from '../contracts/index.js';
import { auditInterfaceMap } from './audit-interface-map.js';
import { createInterfaceMap } from './create-interface-map.js';

const passthrough: StandardSchemaV1 = {
  '~standard': { version: 1, vendor: 'test', validate: (value) => ({ value }) },
};

const capability = (
  id: string,
  roles: readonly string[],
  destination?: AnyDescriptor['destination'],
): AnyDescriptor => ({
  id,
  version: 1,
  kind: 'navigate',
  agent: 'allowed',
  description: id,
  aliases: [],
  examples: [],
  patterns: [],
  scope: 'global',
  input: passthrough,
  entities: [],
  risk: 'read',
  confirmation: 'never',
  reversibility: { kind: 'none' },
  idempotency: { kind: 'none' },
  roles,
  ...(destination === undefined ? {} : { destination }),
});

const openTable = capability('tables.open', ['host', 'admin'], {
  default: { routeId: 'floor', params: { table: '{output.tableId}' } },
});
const setHours = capability('hours.set', ['admin'], {
  default: { routeId: 'settings', params: { section: 'hours' } },
});
const signOut = capability('session.end', ['host', 'admin']);
const capabilities = [openTable, setHours, signOut];

const BOTH = ['host', 'admin'];

const places: readonly AnyPlace[] = [
  {
    id: 'floor',
    kind: 'screen',
    title: 'Floor',
    purpose: 'See every table',
    address: { routeId: 'floor' },
    opening: { by: 'address' },
    roles: BOTH,
  },
  {
    id: 'floor.table',
    kind: 'dialog',
    title: 'Table panel',
    purpose: 'The order of one table',
    aliases: ['bill'],
    holds: ['dishes', 'guests'],
    within: 'floor',
    address: { routeId: 'floor', params: { table: '*' } },
    opening: { by: 'capability', capabilityId: 'tables.open' },
    roles: BOTH,
  },
  {
    id: 'floor.table.split',
    kind: 'tab',
    title: 'Split',
    purpose: 'Divide what guests pay',
    within: 'floor.table',
    opening: { by: 'hand', gesture: 'Press Split' },
    roles: BOTH,
  },
  {
    id: 'settings',
    kind: 'screen',
    title: 'Settings',
    purpose: 'Configure the business',
    address: { routeId: 'settings' },
    opening: { by: 'address' },
    roles: ['admin'],
  },
  {
    id: 'settings.hours',
    kind: 'section',
    title: 'Opening hours',
    purpose: 'When the business opens',
    within: 'settings',
    address: { routeId: 'settings', params: { section: 'hours' } },
    opening: { by: 'address' },
    roles: ['admin'],
  },
];

const map = createInterfaceMap({ places, capabilities });
const idsOf = (found: readonly AnyPlace[]): readonly string[] => found.map(({ id }) => id);

describe('createInterfaceMap', () => {
  test('locates the most specific place for an address', () => {
    expect(map.placeAt({ routeId: 'floor' })?.id).toBe('floor');
    expect(map.placeAt({ routeId: 'floor', params: { table: 't-1' } })?.id).toBe('floor.table');
    expect(map.placeAt({ routeId: 'settings', params: { section: 'team' } })?.id).toBe('settings');
    expect(map.placeAt({ routeId: 'elsewhere' })).toBeUndefined();
  });

  test('gives directions through parts that are not on screen', () => {
    expect(map.directionsTo('floor.table.split').map(({ placeId }) => placeId)).toEqual([
      'floor.table',
      'floor.table.split',
    ]);
    expect(
      map
        .directionsTo('floor.table.split', { routeId: 'floor', params: { table: 't-1' } })
        .map(({ placeId }) => placeId),
    ).toEqual(['floor.table.split']);
    expect(map.directionsTo('settings.hours').map(({ placeId }) => placeId)).toEqual([
      'settings.hours',
    ]);
    expect(map.directionsTo('nowhere')).toEqual([]);
  });

  test('knows what can be done in each place and where each capability lives', () => {
    expect(map.actionsAt('floor.table', 'host')).toEqual(['tables.open']);
    expect(map.actionsAt('settings.hours', 'host')).toEqual([]);
    expect(idsOf(map.placesOf('hours.set', 'admin'))).toEqual(['settings.hours']);
    expect(map.placesOf('session.end', 'admin')).toEqual([]);
  });

  test('searches only what the role can see', () => {
    expect(idsOf(map.search('the bill', { role: 'host' }))[0]).toBe('floor.table');
    expect(idsOf(map.search('opening hours', { role: 'admin' }))[0]).toBe('settings.hours');
    expect(map.search('opening hours', { role: 'host' })).toEqual([]);
  });

  test.each<[string, Partial<AnyPlace>, string]>([
    ['a repeated id', { id: 'floor' }, 'DUPLICATE_ID'],
    ['an unknown parent', { within: 'nowhere' }, 'INVALID_PLACE'],
    ['itself as parent', { within: 'extra' }, 'INVALID_PLACE'],
    ['no roles', { roles: [] }, 'INVALID_ROLES'],
    ['no title', { title: ' ' }, 'INVALID_PLACE'],
    ['an unknown opening', { opening: { by: 'capability', capabilityId: 'x.y' } }, 'INVALID_PLACE'],
    ['a wildcard it opens by', { address: { routeId: 'a', params: { b: '*' } } }, 'INVALID_PLACE'],
    ['a gesture with no parent', { opening: { by: 'hand', gesture: 'Press' } }, 'INVALID_PLACE'],
    ['an unknown action', { actions: ['x.y'] }, 'INVALID_PLACE'],
  ])('refuses a place with %s', (_case, change, reason) => {
    const extra: AnyPlace = {
      id: 'extra',
      kind: 'screen',
      title: 'Extra',
      purpose: 'Extra',
      address: { routeId: 'extra' },
      opening: { by: 'address' },
      roles: BOTH,
      ...change,
    };
    expect(() => createInterfaceMap({ places: [...places, extra], capabilities })).toThrowError(
      expect.objectContaining({ reason }),
    );
  });
});

describe('auditInterfaceMap', () => {
  const routeIds = ['floor', 'settings'];

  test('finds nothing to report in a complete map', () => {
    expect(auditInterfaceMap({ map, capabilities, routeIds })).toEqual([]);
  });

  test('reports routes, capabilities and roles the map leaves out', () => {
    const partial = createInterfaceMap({
      places: places
        .filter(({ id }) => !id.startsWith('settings'))
        .map((place) => ({ ...place, roles: [...BOTH, 'cook'] })),
      capabilities,
    });
    expect(auditInterfaceMap({ map: partial, capabilities, routeIds })).toEqual([
      { kind: 'route-without-place', routeId: 'settings' },
      { kind: 'capability-without-place', capabilityId: 'hours.set' },
      {
        kind: 'opening-beyond-reach',
        placeId: 'floor.table',
        capabilityId: 'tables.open',
        role: 'cook',
      },
    ]);
  });

  test('reports a capability that leads a role to a place it cannot see', () => {
    const narrow = createInterfaceMap({
      places: places.map((place) => ({ ...place, roles: ['admin'] })),
      capabilities,
    });
    expect(auditInterfaceMap({ map: narrow, capabilities, routeIds })).toEqual([
      {
        kind: 'capability-beyond-reach',
        capabilityId: 'tables.open',
        placeId: 'floor.table',
        role: 'host',
      },
    ]);
  });
});
