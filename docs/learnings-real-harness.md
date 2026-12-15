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
