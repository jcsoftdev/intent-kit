import type { AnyDescriptor, InterfaceMap } from '../contracts/index.js';
import { destinationsOf } from './destinations.js';

export type InterfaceMapGap =
  | { readonly kind: 'route-without-place'; readonly routeId: string }
  | { readonly kind: 'capability-without-place'; readonly capabilityId: string }
  | {
      readonly kind: 'capability-beyond-reach';
      readonly capabilityId: string;
      readonly placeId: string;
      readonly role: string;
    }
  | {
      readonly kind: 'opening-beyond-reach';
      readonly placeId: string;
      readonly capabilityId: string;
      readonly role: string;
    };

export interface InterfaceMapAudit {
  readonly map: InterfaceMap;
  readonly capabilities: readonly AnyDescriptor[];
  readonly routeIds: readonly string[];
}

const routeGaps = ({ map, routeIds }: InterfaceMapAudit): readonly InterfaceMapGap[] => {
  const mapped = new Set(map.places.map(({ address }) => address?.routeId));
  return routeIds
    .filter((routeId) => !mapped.has(routeId))
    .map((routeId) => ({ kind: 'route-without-place', routeId }));
};

const capabilityGaps = ({ map, capabilities }: InterfaceMapAudit): readonly InterfaceMapGap[] =>
  capabilities
    .filter((descriptor) => destinationsOf(descriptor).length > 0)
    .flatMap(({ id, roles }): readonly InterfaceMapGap[] => {
      const placed = roles.flatMap((role) =>
        map.placesOf(id, role).map((place) => ({ role, place })),
      );
      return placed.length === 0
        ? [{ kind: 'capability-without-place', capabilityId: id }]
        : placed
            .filter(({ role, place }) => !place.roles.includes(role))
            .map(({ role, place }) => ({
              kind: 'capability-beyond-reach',
              capabilityId: id,
              placeId: place.id,
              role,
            }));
    });

const openingGaps = ({ map, capabilities }: InterfaceMapAudit): readonly InterfaceMapGap[] => {
  const rolesOf = new Map(capabilities.map(({ id, roles }) => [id, roles]));
  return map.places.flatMap(({ id, opening, roles }) =>
    opening.by !== 'capability'
      ? []
      : roles
          .filter((role) => !rolesOf.get(opening.capabilityId)?.includes(role))
          .map((role) => ({
            kind: 'opening-beyond-reach' as const,
            placeId: id,
            capabilityId: opening.capabilityId,
            role,
          })),
  );
};

export const auditInterfaceMap = (audit: InterfaceMapAudit): readonly InterfaceMapGap[] => [
  ...routeGaps(audit),
  ...capabilityGaps(audit),
  ...openingGaps(audit),
];
