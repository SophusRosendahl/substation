# Learnings: from a scripted agent to a real one

Notes from moving the contract-review demos (doc comments and tasks) off the
scripted mock and onto a real model through a real harness. Each note says what
happened and what it suggests for agentos's abstractions. Newest at the bottom
of each section.

## What already worked without changes

- **The seam held.** The harness talks to the engine only over HTTP (`claim`,
  `callTool`, `requestApproval`), so the engine, the policy checks, the event
  log and the UI needed no change to swap the scripted model for a real one.
  The mock had already been driving the real `runWithPi` loop, so the real path
  differs only in the model object.
- **The engine never sees a model key.** Keys live with the harness process.
  That is the right split, and it should stay a rule: a credential is harness
  configuration, never engine or app data.

## Friction, and what it points to

1. **The harness's model catalogue lags.** Pi's built-in registry has no entry
   for the newest Claude models, nor for Alibaba Cloud (Qwen). The app had to
   describe the Qwen model itself (endpoint, API dialect, quirks such as
   `max_tokens` vs `max_completion_tokens` and no `developer` role).
   *Suggests:* a small **model spec** the app owns (provider, id, base URL, API
   dialect, key variable) that each harness adapter maps to its own model
   object, instead of depending on whatever catalogue a harness ships.

2. **Each harness finds its key its own way.** Pi reads a fixed variable per
   known provider and has no variable for a custom endpoint, so `runWithPi`
   needed a `getApiKey` option (added). Other harnesses read keys elsewhere
   (the Claude Agent SDK passes an environment to a child process).
   *Suggests:* key resolution is part of the model spec above, handed to the
   adapter, not discovered by it.

3. **Credentials in a sandbox.** In this cloud sandbox a key for a non-Anthropic
   host can be a network secret the proxy adds to requests, so the code holds
   only a placeholder. A Claude API key cannot: it can only be an environment
   variable everyone in the environment can read. Worth a line in the guide:
   prefer proxy-injected keys; any non-empty placeholder satisfies the client.

4. **The mock is tied to one harness.** `harness/mock.ts` is a Pi "faux"
   provider: it scripts Pi's model, so a second harness cannot reuse it, and
   the e2e and replay guarantees would not cover that harness.
   *Suggests:* mock at a level every harness shares. Two candidates: a fake
   model endpoint speaking the wire protocol (OpenAI- or Anthropic-compatible
   HTTP), which exercises each adapter for real; or a scripted `RunHandler` for
   `workLoop`, which skips the model and the adapter entirely. The first keeps
   the adapters under test.

5. **What an adapter owns.** Comparing Pi with a second harness, the shared
   parts are already in `@agentos/client` (`systemPrompt`, `describeResult`,
   `workLoop`, `endRun`). Each adapter still has to: convert `ToolSpec`s to the
   harness's tool format, map the harness's "ask the user" hook to
   `requestApproval` (or expose the `request_approval` tool), turn an unknown
   tool name into an engine call, cap turns, and decide how to end a run the
   model did not finish (`fallbackEnd` in `pi.ts`).
   *Suggests:* name this as a `HarnessAdapter` contract (inputs: context
   package, client, model spec, signal; output: `RunEnd | void`) and move
   `fallbackEnd` into the shared client, so a new adapter is mostly tool
   conversion.

## A second harness: the Claude Agent SDK

Built `runWithClaudeAgent` (`packages/client/src/claude-agent.ts`) next to
`runWithPi`, and ran every demo scenario on both. What two harnesses showed:

6. **"Ask the user" has two shapes, and the engine already handles both.** Pi
   has no way to wait, so it calls `request_approval`, the run ends
   `needs_input`, and the answer starts a continuation run. Claude Code's
   AskUserQuestion waits inside the run: the adapter long-polls
   `client.requestApproval()`, the run shows `awaiting_approval`, and the
   answer comes back as the tool's result. Same UI, same engine; only the run
   history differs (one run instead of two). The e2e ask-first scenario now
   checks the right shape per harness.
   *Suggests:* nothing new in the engine. But anything written against run
   history (tests, analytics, the timeline) must not assume a question splits
   a run in two.

7. **Instructions name tools, and tool names are harness-specific.** The app's
   instructions say "ask with request_approval" and "call update_task". On
   Claude Code the tools are `mcp__agentos__update_task`, and there is no
   `request_approval`. The adapter aliases bare names and adds one line to the
   prompt mapping request_approval to AskUserQuestion. That works, but it is a
   translation layer in each adapter.
   *Suggests:* write instructions in terms of intents the adapter can map
   ("ask the user", "end the run"), or let `systemPrompt()` take a small
   per-harness vocabulary, rather than hard-coding built-in tool names in
   app instructions.

8. **Stopping after `finish` is the adapter's job, and it differs.** Pi's tools
   can end the loop themselves (`terminate`). The Claude Agent SDK has no such
   signal: the first version kept calling the model after `finish`. The adapter
   now interrupts the query once `finish` (or a `run_ended` error) comes back.
   *Suggests:* part of the `HarnessAdapter` contract: "after finish or
   run_ended, make no further model call". One shared test can check it for
   every adapter.

9. **A harness that is a whole agent product brings its own world, which must
   be switched off.** Claude Code has files, a shell, web tools, settings
   files, a user config with credentials, telemetry and its own permission
   prompts. The adapter turns its tools off (only AskUserQuestion stays),
   loads no settings, approves agentos tools without a prompt (rule 11: engine
   policy governs them; pre-approving them by name also bypasses the
   callback, which the SDK warns about), and starts Claude Code with an
   environment built from scratch: only the given endpoint and key, PATH,
   proxy settings, and a throwaway home and config directory. A test proves it
   ignores the host's `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN`.
   *Suggests:* "the harness sees only what the adapter hands it" as a rule for
   every adapter, with that test in the shared suite.

10. **Schemas cross a format boundary.** The engine hands out JSON Schema; the
    SDK's in-process MCP server wants zod shapes. `z.fromJSONSchema` converts
    them (the engine validates the input again anyway). Pi takes JSON Schema
    as is.
    *Suggests:* keep JSON Schema as the contract; conversion is an adapter
    detail.

11. **Mocking at the model's HTTP interface works, and it found real bugs.**
    `harness/script.ts` now holds the scenarios with no harness in it; `mock.ts`
    serves them to Pi, and `mock-server.ts` serves them as an Anthropic Messages
    API, so the Claude Agent SDK runs for real (process, MCP, permission
    callback, streaming) with only the model scripted. It is fast (a run takes
    well under a second) and it caught learnings 6 and 8 before any key was
    involved. CI now runs every e2e scenario on both harnesses.
    *Suggests:* make the scripted model server a reusable piece of
    `@agentos/client` (or a test package), speaking the Anthropic and OpenAI
    wire formats, so any app can test any adapter without a key.

12. **One key, two harnesses.** Alibaba Cloud serves Qwen over an
    OpenAI-compatible API (used by Pi) and an Anthropic-compatible one (used by
    the Claude Agent SDK). A dry run against a local fake checked the request
    Pi will send to the OpenAI-compatible endpoint. *Not yet verified against
    the real endpoint:* the Anthropic-compatible URL
    (`https://dashscope-intl.aliyuncs.com/apps/anthropic`) and whether Qwen
    handles Claude Code's tool and prompt conventions well.

## The abstraction this points to

Two adapters is the first point where the shape is visible. A harness adapter
is a `RunHandler` that:

- takes a context package, a client, a **model spec** (endpoint, dialect, id,
  key) and a signal;
- converts `ToolSpec`s to the harness's format and sends every call to
  `client.callTool`;
- maps "ask the user" to `requestApproval` (native hook) or exposes
  `request_approval` (no hook);
- stops after `finish` / `run_ended`, caps turns, and ends an unfinished run
  with the shared rules (`needs_input` after a question, `failed` with the
  reason, else `done` with the last text);
- hands the harness nothing it was not given.

The last three bullets are identical in both adapters today and could move into
`@agentos/client`, with one conformance test suite that every adapter runs
against the scripted model server. What stays per adapter is tool conversion
and the ask mapping.
