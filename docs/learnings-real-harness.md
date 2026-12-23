# Learnings: from a scripted agent to a real one

Notes from moving the contract-review demos (doc comments and tasks) off the
scripted mock and onto a real model through a real harness. Each note says what
happened and what it suggests for Substation's abstractions. Newest at the bottom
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
   parts are already in `@substation/client` (then `systemPrompt` and
   `describeResult`, since moved into the engine, see 13; `workLoop`, `endRun`). Each adapter still has to: convert `ToolSpec`s to the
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
   Claude Code the tools are `mcp__substation__update_task`, and there is no
   `request_approval`. The adapter aliases bare names and adds one line to the
   prompt mapping request_approval to AskUserQuestion. That works, but it is a
   translation layer in each adapter.
   *Suggests:* write instructions in terms of intents the adapter can map
   ("ask the user", "end the run"), or let the prompt take a small
   per-harness vocabulary (done: the `ask` slot, see 14), rather than hard-coding built-in tool names in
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
   loads no settings, approves Substation tools without a prompt (rule 11: engine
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
    `@substation/client` (or a test package), speaking the Anthropic and OpenAI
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
`@substation/client`, with one conformance test suite that every adapter runs
against the scripted model server. What stays per adapter is tool conversion
and the ask mapping.

## The contract, and a third harness: Hermes (Python)

The owner asked for Hermes from the start, to get used to Python, and for a
clear contract on tools, prompt and input queueing. The contract is
`docs/BRIEF-agent-interface.md`. What building it, and Hermes on it, showed:

13. **The adapters had each been wording the prompt.** Pi and Claude each
    carried their own copy of the policy note, the result wording and the
    system prompt. They had already drifted. Now the engine compiles the
    prompt (`ContextPackage.prompt`), the tool descriptions with policy notes,
    and `ToolResult.text`; adapters pass them on. A side effect: the prompt is
    stored in the run's detail, so the timeline and replay show exactly what
    the model read.

14. **"Ask the user" is a slot, not a tool name.** The harness names its own
    ask tool at claim (`ask: "AskUserQuestion"`, `ask: "clarify"`); the engine
    then leaves out `request_approval` and words the prompt for that tool. This
    replaced the per-adapter aliasing from 7.

15. **The Python port was small because of 13.** With the prompt and result
    text in the engine, the Python client is HTTP plus `work_loop`, and the
    Hermes adapter is tool registration, the clarify mapping and the end rules.
    The end rules (`needs_input` after a question, `failed` on stop or error,
    `done` with the last text) are now copied in three adapters: the shared
    `HarnessAdapter` contract is overdue.

16. **Hermes adds its own system prompt, and some of it can't be turned off.**
    Run as is, Hermes put about 7,000 characters before ours: an identity, coding
    guidance, and a snapshot of its working directory, including the git
    branch and recent commits of whatever repo the worker ran in. That is a
    leak of the host's data into every prompt. `isolate()` gives Hermes an
    empty home (its own SOUL.md and config) and an empty working directory;
    that brings it to about 1,800 characters. What stays: a pointer to its
    skills, host details (OS, home and working directory, the Python
    toolchain) and a note on "mid-turn user steering".
    *Suggests:* the contract says a harness may prepend text it can't drop;
    adapters must say what that text is, and isolate the harness from the
    host's files.

17. **Hermes trusts a marker in tool results.** That steering note tells the
    model to treat "[OUT-OF-BAND USER MESSAGE …]" in a tool result as a message
    from the user. Tool results carry user content (a comment, a contract
    clause), so anyone who can write a comment could speak as the user. The
    adapter defuses the marker in every result and in the prompt.
    *Suggests:* adapters check what their harness treats as privileged text,
    and the engine's result text never contains it.

18. **Each harness has its own answer shape.** Hermes returns the clarify
    answer as JSON with the question, the choices and `user_response`; the
    mocked model must read `user_response`, not the first choice it finds.
    The shared mock server now speaks OpenAI Chat Completions as well as the
    Anthropic Messages API, so the same scenarios run on all three harnesses.

19. **Queueing changed what tests may assume.** Runs about the same thing now
    go one at a time, so a test that leaves a run open blocks the next one on
    the same ticket or thread. The tests now finish each run before starting
    another, which is also what a real worker does.

The abstraction above is partly built: the prompt, the tool descriptions and
the result text are in the engine, and the mock server is the shared
conformance harness in two wire formats. Still to do: one `HarnessAdapter`
contract with the end rules shared, and a conformance suite every adapter
runs, in TypeScript and Python.

## A fourth harness: the NVIDIA NeMo Agent Toolkit (Python)

`run_with_nat` (`packages/client-py/src/substation_client/nat.py`) builds a
toolkit workflow in code for each run: the toolkit's `tool_calling_agent`
(LangChain/LangGraph underneath) with an OpenAI-compatible model. All demo
scenarios passed on it on the first try. What it showed:

20. **The cleanest prompt so far.** The toolkit sends the engine's system
    prompt as is, as a plain system message (not a template, so braces in the
    context are safe), and adds nothing: no identity, no host details, no
    workspace snapshot. Compare Hermes (16). Its defaults still need care:
    `max_history` (15 messages) trims the conversation and `max_iterations` is
    15; the adapter sets both.

21. **It has human-in-the-loop, but not for the model.** The toolkit's ways to
    ask a person are a callback for the app's front end and a middleware that
    approves tool calls before they run. The model has no tool to ask with,
    and the middleware is policy in the harness, which AGENTS.md rule 5
    forbids (and rule 11 warns of: the harness's own approval prompt). So it
    runs like Pi: no `ask` at claim, the engine adds `request_approval`, and
    the answer starts a continuation run. The engine's fallback covered it
    with no new code.

22. **Config first, so tools need one generic type.** The toolkit builds tools
    from registered function types. Substation tools differ per run, so the
    adapter registers one type, `substation_tool` (name, description, schema),
    and builds a workflow per run. `finish` is a `return_direct` tool, the
    toolkit's own way to stop after a tool: no interrupt needed (compare 8).

23. **Tool schemas go through pydantic, and constraints got lost.** The
    toolkit wants a pydantic model per tool, so the engine's JSON Schema is
    converted. The first version dropped `pattern`, `minLength`, `minItems`;
    after a fix, LangChain still dropped them on top-level fields, because it
    rebuilds each field from its description and metadata only. The adapter
    now attaches them as schema-only metadata: the model sees the engine's
    constraints, and nothing validates them in the harness, so the engine
    stays the one validator and its errors state the fix.
    *Suggests:* the contract should name the JSON Schema subset tools may use
    (types, properties, required, items, enum, anyOf, description and the
    constraints above), and a conformance test should compare the schema the
    model receives with the engine's.

24. **A hidden network setting.** `langchain-openai` sets its own socket
    options by default, which turns off proxy detection: behind an HTTPS proxy
    (like this sandbox) every model call would fail. It only says so in a log
    line. The adapter turns those options off when a proxy is set.

25. **Heavy and conflicting dependencies.** `nvidia-nat[langchain]` installs
    about 200 packages, and its pins conflict with Hermes's. The Python client
    has one extra per harness (`--extra hermes`, `--extra nat`, declared as
    conflicting for uv), and one worker (`harness/py_worker.py`) that runs
    whichever is installed. A deployment runs one harness per environment.

26. **No queue to steer into.** Unlike Pi, the Claude Agent SDK and Hermes,
    the toolkit's agent takes no new input mid-run (its front ends queue whole
    requests). If Substation hands new input to running runs, this harness gets
    the engine's fallback: the input starts the next run in its group.

## Hardening after a review

27. **Every harness has the model's tool call id; use it as the key.** A
    counter per run collides when a run is retried or two calls run in
    parallel. The id is there in each harness, if not where you look first:
    the Claude Agent SDK passes it to SDK MCP tools in
    `extra._meta["claudecode/toolUseId"]`, Hermes keeps it in a context
    variable, and LangChain (under the NeMo Agent Toolkit) fills a field
    annotated `InjectedToolCallId` and hides it from the model. The engine now
    also fingerprints the input under a key, so a reused key for a different
    call is an error, not a silent replay of the old result.
28. **A lease needs a heartbeat.** A model call can outlast any lease that is
    short enough to free a crashed worker's runs quickly. The clients now send
    `POST /runs/:runId/heartbeat` every 30 s while the handler works, and the
    lease came down from 10 to 2 minutes.
29. **Let the engine validate, not the harness.** The Claude Agent SDK's MCP
    server validated tool input against a zod schema made from the engine's
    JSON Schema, so a bad call got the SDK's wording, and keys the conversion
    did not know were dropped. A loose object that carries the JSON Schema as
    metadata shows the model the same schema and lets every input through to
    the engine, whose error states the fix. The toolkit got the same treatment
    earlier (constraints shown, not checked).
30. **Pass a child process only what it needs.** The Python worker inherited
    the whole environment, keys included. It now gets an allowlist: path,
    locale, proxy and CA settings, uv's settings and `SUBSTATION_URL`, and the
    harness's own four variables.

## Mid-run input

31. **Deliver at finish, not in the middle.** Each harness has a way to take a
    message mid-run (Pi's follow-up queue, the Claude Agent SDK's streaming
    input, Hermes's out-of-band messages in tool results), and they differ in
    when the message lands.
    The one moment every harness shares is the agent trying to stop. So the
    engine refuses a `done` finish once, with the new input as the result's
    text, and the agent carries on with everything it already knows. A model
    that calls finish sees it as that call's result; a harness that ends the
    run for its model passes the same text as the next user message, which
    each of the three can do in the same conversation. Nothing interrupts
    the agent, so no harness-specific steering is needed.
32. **The context, not just the event.** An event line ("Sam created
    comment:c_9") says nothing about what Sam wrote. The engine runs the
    resolvers again with every input and sends the sections that changed,
    which carries the new comment's text the same way the first prompt did.
33. **One session object, four adapters.** Every adapter tracked the same three
    facts (finished, ended, asked), numbered keys the same way and ended runs
    with the same three-way rule. `runSession` / `RunSession` hold that once;
    the adapters keep only what is specific to their harness, which is where
    the mid-run loop went.
34. **The NeMo Agent Toolkit stays on next-run.** Its `finish` is a
    `return_direct` tool, so the loop ends on the call even when the engine
    refuses it. It does not claim with `midRun`, and the follow-up starts the
    next run, which the e2e checks.
