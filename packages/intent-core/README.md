# @jcsoftdev/intent-core

The client half of the [intent kit](../../README.md): capability descriptors, the ports your app implements, the action pipeline that executes a plan, and the intent session that drives a command from text to a revealed result. It has no runtime dependencies.

## Install

```sh
pnpm add @jcsoftdev/intent-core
```

## Usage

```ts
import {
  createCapabilityDefiner,
  createCapabilityRegistry,
  createIntentKit,
  createRoleAuthorizer,
} from '@jcsoftdev/intent-core';

const define = createCapabilityDefiner<Role, RouteId>();

export const ordersCreate = define({
  id: 'orders.create',
  version: 1,
  kind: 'write',
  agent: 'allowed',
  description: 'Create an order for a table',
  aliases: ['pedido'],
  examples: ['pedido de arroz con pollo para la mesa 3'],
  patterns: ['pedido de {dish} para la mesa {table}'],
  scope: 'global',
  input: ordersCreateInput,
  entities: [
    { path: 'tableId', entity: 'table' },
    { path: 'lines[].offeringId', entity: 'dish' },
  ],
  risk: 'write',
  confirmation: 'whenIrreversible',
  reversibility: { kind: 'compensate', via: 'orders.cancel', windowMs: 10_000 },
  idempotency: { kind: 'key', carrier: 'body', field: 'idempotencyKey' },
  roles: ['waiter'],
});

const registry = createCapabilityRegistry();
registry.register(ordersCreate, () => import('./effects/orders-create.js'));

const kit = createIntentKit({ registry, authorizer: createRoleAuthorizer(rolesOf), ...ports });
const session = kit.createSession();
await session.submit({ text: 'pedido de arroz con pollo para la mesa 3', source: 'text' });
```

## Interface map

Declare where everything is, whether or not it is on screen:

```ts
const map = createInterfaceMap({
  capabilities,
  places: [
    {
      id: 'floor.table',
      kind: 'dialog',
      title: 'Table panel',
      purpose: 'The open order of one table',
      holds: ['dishes', 'guests', 'bill'],
      within: 'floor',
      address: { routeId: 'floor', params: { table: '*' } },
      opening: { by: 'capability', capabilityId: 'tables.open' },
      roles: ['waiter'],
    },
  ],
});

map.search('where is the bill', { role: 'waiter' });
map.directionsTo('floor.table', { routeId: 'floor' });
map.actionsAt('floor.table', 'waiter');
```

A capability belongs to the most specific place its `destination` leads to, or to the places that list it in `actions`. Call `auditInterfaceMap({ map, capabilities, routeIds })` in a test and expect `[]`: it reports routes without a place, capabilities that lead nowhere on the map, and roles that would be sent to a place they cannot see.

## Pursuing a goal

```ts
const pursuit = createGoalPursuit({ maxSteps: 6 });
const kit = createIntentKit({ ...ports, interpretation: pursuit.client(interpretation) });
const session = pursuit.session(kit.createSession());
```

When an interpretation is marked `pursues: 'nextStep'`, the session submits the same goal again with a trail of what was done. A step the app refused without doing anything goes back to be corrected. Declining a confirmation, cancelling, a retryable failure or a write that may have happened ends the goal. After a `replied` state that expects an answer, the next command is sent as that answer.

## Ports to implement

| Port                   | Responsibility                                                                |
| ---------------------- | ----------------------------------------------------------------------------- |
| `InterpretationClient` | Sends the command to your server's interpretation service.                    |
| `Effect`               | Performs the write or read. Receives `planId` and, for keyed writes, the key. |
| `RouterAdapter`        | Navigates to the destination route and reports when it is ready.              |
| `TargetRegistry`       | Finds the element that shows the result.                                      |
| `Revealer`             | Scrolls to and focuses that element.                                          |
| `Announcer`            | Speaks the outcome to assistive technology.                                   |
| `ConfirmationPort`     | Asks the person to confirm an irreversible action.                            |
| `Compensator`          | Undoes a compensable write. Honors the request's `idempotencyKey`.            |
| `Authorizer`           | Decides whether the principal may run a capability (`createRoleAuthorizer`).  |
| `SchemaAdapter`        | Validates input against your schemas (see `@jcsoftdev/intent-zod`).           |

`@jcsoftdev/intent-testing` has a fake and a contract suite for most of them.

## Security contract

- Ids reach a plan only through entity and requirement paths resolved on the server. Never let the client or an LLM fill an id directly.
- Effects run on the client, so your API must authorize every write again and honor the idempotency key.
- After a retryable failure, such as a timed-out write, call `session.retry()`. It re-sends the same plan with the same key. Saying the command again is a new command with a new key, and therefore a new write. `retry()` is refused with a polite `NOT_AVAILABLE` notice when the last outcome is not a retryable failure of a dispatched plan, while busy, or after a reset or a role change.
- Create one kit per signed-in principal. A role change is handled by the session; a user, tenant or venue change is not.
- Continuations carry every answer given so far for the command; the session does this for you.

## License

Proprietary. Copyright © 2026 jcsoftdev. All rights reserved. See [LICENSE](./LICENSE).
