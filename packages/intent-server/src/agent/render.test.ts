import { describe, expect, test } from 'vitest';
import type { ActionView, AgentExchange, AgentModelRequest, PlaceView } from './moves.js';
import { renderAgentRequest } from './render.js';

const action = (id: string): ActionView => ({
  id,
  description: `Does ${id}`,
  examples: ['a phrase'],
  inputJsonSchema: { type: 'object' },
  takes: 'tableId: table',
  records: [{ path: 'tableId', entity: 'table' }],
  changesData: true,
  asksFirst: false,
  foundAt: ['Floor'],
});
const place: PlaceView = {
  title: 'Table panel',
  kind: 'dialog',
  path: 'Floor › Table panel',
  purpose: 'The order of one table',
  holds: ['dishes', 'total'],
  directions: [
    { title: 'Floor', by: 'address' },
    { title: 'Table panel', by: 'hand', gesture: 'Tap the table' },
  ],
  actions: ['tables.open'],
};
const firstSearch: AgentExchange = {
  move: { tool: 'findAction', query: 'open table four' },
  observation: { result: 'actions', actions: [action('tables.open')] },
};
const request = (over: Partial<AgentModelRequest> = {}): AgentModelRequest => ({
  goal: 'open table four',
  locale: 'en',
  source: 'voice',
  steps: [],
  entities: ['table'],
  exchanges: [firstSearch],
  movesLeft: 8,
  ...over,
});

describe('renderAgentRequest', () => {
  test('writes each action in one line, without its examples or its schema', () => {
    expect(renderAgentRequest(request({ here: place }), { facts: { today: 'Monday' } })).toBe(
      [
        'goal: "open table four"',
        'today: Monday',
        'actions:',
        '- tables.open(tableId: table) Does tables.open',
        'here: Floor › Table panel',
        'moves left: 8',
      ].join('\n'),
    );
  });

  test('only adds to what it already wrote, so a provider can reuse it', () => {
    const lookUp: AgentExchange = {
      move: { tool: 'lookUp', entity: 'table', text: 'four' },
      observation: { result: 'found', option: { label: 'Table 4', detail: 'Inside' } },
    };
    const before = renderAgentRequest(request());
    const after = renderAgentRequest(request({ exchanges: [firstSearch, lookUp], movesLeft: 7 }));
    expect(after).toBe(
      before.replace(
        'moves left: 8',
        '> lookUp "table" "four"\nfound: Table 4 (Inside)\nmoves left: 7',
      ),
    );
  });

  test('does not write twice an action or a place it already showed', () => {
    const again: AgentExchange = {
      move: { tool: 'findAction', query: 'table' },
      observation: {
        result: 'actions',
        actions: [action('tables.open'), action('tables.close')],
        notForThisRole: ['Change the opening hours'],
      },
    };
    const places: AgentExchange = {
      move: { tool: 'findPlace', query: 'table' },
      observation: { result: 'places', places: [place] },
    };
    const text = renderAgentRequest(request({ exchanges: [firstSearch, again, places, places] }));
    expect(text.match(/Does tables\.open/g)).toHaveLength(1);
    expect(text).toContain('- shown above: tables.open');
    expect(text).toContain('not for this role: Change the opening hours');
    expect(text).toContain(
      '- "Floor › Table panel" The order of one table. has dishes, total. by hand: Tap the table. actions tables.open',
    );
    expect(text.match(/The order of one table/g)).toHaveLength(1);
  });

  test.each([
    [
      { result: 'choices', path: 'tableId', options: [{ label: 'A' }, { label: 'B' }] },
      'choices for tableId: A | B',
    ],
    [
      { result: 'choices', noneMatches: true, options: [{ label: 'A' }] },
      'none matches, the nearest: A',
    ],
    [{ result: 'notFound', nearest: [] }, 'not found, the nearest: nothing'],
    [
      { result: 'missing', fields: [{ path: 'reason', prompt: 'Why?', options: [] }] },
      'missing: reason "Why?"',
    ],
    [{ result: 'refused', reason: 'nobody said it' }, 'refused: nobody said it'],
    [{ result: 'rejected', code: 'INVALID_INPUT' }, 'rejected: INVALID_INPUT'],
    [{ result: 'unreadableMove', reason: 'no input' }, 'unreadable move: no input'],
    [{ result: 'alreadyDone' }, 'already done'],
    [{ result: 'repeated' }, 'the same move again'],
    [{ result: 'nothingToChoose' }, 'nothing to choose yet'],
    [{ result: 'places', places: [] }, 'places:\n- nothing'],
  ] satisfies readonly (readonly [AgentExchange['observation'], string])[])(
    'explains %j',
    (observation, expected) => {
      const exchange: AgentExchange = { move: { tool: 'letThemChoose' }, observation };
      expect(renderAgentRequest(request({ exchanges: [firstSearch, exchange] }))).toContain(
        `> letThemChoose\n${expected}\nmoves left`,
      );
    },
  );

  test('tells what was done and answered, and cleans everything but what they asked apart', () => {
    const text = renderAgentRequest(
      request({
        goal: 'call 555',
        steps: [
          {
            kind: 'action',
            capabilityId: 'tables.open',
            outcome: 'done',
            summary: 'Open',
            result: '555',
          },
          { kind: 'action', capabilityId: 'x', outcome: 'failed', code: 'CONFLICT' },
          { kind: 'question', question: 'Which?', answer: 'four' },
        ],
      }),
      { clean: (line) => line.replaceAll('555', '***'), cleanGoal: (goal) => goal },
    );
    expect(text).toContain('goal: "call 555"');
    expect(text).toContain('step: done tables.open "Open" result "***"');
    expect(text).toContain('step: failed x CONFLICT');
    expect(text).toContain('step: asked "Which?", they answered "four"');
  });
});
