# Changelog

## 0.3.0

- Add an interface map: `createInterfaceMap` declares the screens, sections, tabs, dialogs, lists and controls of an app, including the ones that are not rendered, with what each holds, who can see it and how to open it. `auditInterfaceMap` lists the routes and capabilities the map leaves out, so a test can keep it complete.
- Add an agent: `createIntentAgent` lets a model search the catalog and the map, look up records by name, and propose one validated step at a time. It never receives ids and never skips a role check. `privateEntities` names the kinds of record whose labels stay out of what the model reads.
- Add `createGoalPursuit`, which wraps a session and its interpretation client so a goal continues step by step with the outcome of each one, and a refused step can be corrected.
- Add the `replied` interpretation and session state, for a question or an answer in words. Exhaustive switches over `SessionState` or `Interpretation` need a new case.
- A plan can carry `confirm: true` to ask for a confirmation its capability would skip. It cannot remove one.
- Add `InterpretationService.catalogFor`, `createPlaceResolver`, `createWordSearch` and `createScriptedAgentModel`.
- An ambiguous interpretation carries `noneMatches: true` when no record has the name that was given and the options are only the nearest ones.
- What the agent observes explains itself: which field a choice is for, why a move could not be read, and which actions exist for another role (`capabilities`). `ignoredWords` leaves filler words out of the action and place searches.
- `renderAgentRequest` writes what a model needs as short plain text: one line per action with its fields (`describeInput`), nothing shown twice, and every turn only adds to the previous one so a provider can reuse its cached prefix. `unsaidInputs` leaves out fields the app fills by itself.
- Every package moves to 0.3.0 in lockstep.

## 0.2.1

- Every package is now proprietary: the license changes from MIT to all rights reserved (`UNLICENSED`). Versions 0.1.0 and 0.2.0 were published under MIT.

## 0.2.0

- Add `@jcsoftdev/intent-dom`, `@jcsoftdev/intent-voice-web`, `@jcsoftdev/intent-react`, `@jcsoftdev/intent-next` and `@jcsoftdev/intent-ui`.
- Add `IntentSession.capture` so a client can enter the capturing state before a command is submitted.
- Patterns accept a number slot between two text slots (`mesa {table} {quantity?} {dish}`), treat `,` `;` `.` between slots as whitespace, and `@jcsoftdev/intent-server` exports `foldSpanishPlural`.
- Every package moves to 0.2.0 in lockstep.

## 0.1.0

- First release of `@jcsoftdev/intent-core`, `@jcsoftdev/intent-server`, `@jcsoftdev/intent-zod` and `@jcsoftdev/intent-testing`.
