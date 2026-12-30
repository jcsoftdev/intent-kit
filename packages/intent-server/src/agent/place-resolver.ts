import type {
  AnyPlace,
  ClosedOption,
  EntityResolver,
  InterfaceMap,
  PrincipalRoles,
} from '@jcsoftdev/intent-core';
import { createMatchKey } from '../text/normalize.js';
import type { NormalizationRules } from '../text/normalize.js';
import { pathOf } from './views.js';

export const PLACE_ENTITY = 'place';

export interface PlaceResolverConfig<TPrincipal, TRole extends string> {
  readonly map: InterfaceMap;
  readonly rolesOf: (principal: TPrincipal) => PrincipalRoles<TRole>;
  readonly entity?: string;
  readonly normalization?: NormalizationRules;
}

const NEAREST_SHOWN = 4;

export const createPlaceResolver = <TPrincipal, TRole extends string>(
  config: PlaceResolverConfig<TPrincipal, TRole>,
): EntityResolver<TPrincipal> => {
  const { map } = config;
  const matchKey = createMatchKey(config.normalization);
  const optionOf = (place: AnyPlace): ClosedOption => ({
    id: place.id,
    label: place.title,
    detail: pathOf(map, place),
  });
  const namesOf = (place: AnyPlace): readonly string[] => [
    place.title,
    pathOf(map, place),
    ...(place.aliases ?? []),
  ];
  return {
    entity: config.entity ?? PLACE_ENTITY,
    async resolve(principal, { text }, { signal }) {
      signal.throwIfAborted();
      const role = config.rolesOf(principal).active;
      const key = matchKey(text);
      const named = map
        .visibleTo(role)
        .filter((place) => namesOf(place).some((name) => matchKey(name) === key));
      const [only, ...others] = named;
      if (only !== undefined) {
        return others.length === 0
          ? { status: 'found', id: only.id, label: only.title }
          : { status: 'choices', options: named.map(optionOf) };
      }
      return {
        status: 'notFound',
        nearest: map.search(text, { role, limit: NEAREST_SHOWN }).map(optionOf),
      };
    },
    async options(principal, _path, _draft, { signal }) {
      signal.throwIfAborted();
      return map.visibleTo(config.rolesOf(principal).active).map(optionOf);
    },
  };
};
