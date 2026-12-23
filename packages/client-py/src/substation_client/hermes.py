"""Run a context package on Hermes Agent (`hermes-agent`, Nous Research).

Every tool call goes through the engine; the harness never applies policy.

    client = Client(harness="hermes", ask=HERMES_ASK)
    work_loop(client, lambda pkg, stop: run_with_hermes(pkg, client, model="qwen3-max",
              base_url="https://dashscope-intl.aliyuncs.com/compatible-mode/v1", api_key=key, stop=stop))

- Prompt: the engine's `prompt.system` goes in as Hermes's system message and
  `prompt.user` as the user message. Hermes always opens the system prompt
  with its own identity text; it cannot be turned off.
- Tools: the package's tools are registered in Hermes's tool registry as the
  toolset "substation", under their own names, with the engine's descriptions and
  schemas. Only "substation" and "clarify" are enabled: none of Hermes's own tools
  (terminal, files, web, memory, skills) are offered.
- Asking the user: Hermes's own `clarify` tool calls back into the host; the
  callback maps it to `client.request_approval()` (AGENTS.md rule 11), so the
  run waits for the answer and carries on. If nobody answers in time the run
  ends `needs_input` and the answer starts a continuation run.
- Isolation (`isolate()`, called by run_with_hermes before Hermes is first
  imported): Hermes reads its config, memory and skills from HERMES_HOME and
  describes the directory it runs in (git branch, recent commits, project
  files) in the system prompt. The adapter points HERMES_HOME at a throwaway
  directory with a one-line identity (SOUL.md) and its coding guidance off,
  and TERMINAL_CWD at an empty directory, so a run never picks up ~/.hermes
  and never sends the server's repository to the model.
- New input mid-run (create the client with mid_run=True): when the agent
  stops and new input arrived, it is the next user message of the same
  conversation (another run_conversation turn with the history so far).
- Steering: Hermes tells the model that a marked "out-of-band user message" in
  a tool result has the user's authority. Tool results and context carry text
  people wrote, so the adapter defuses that marker wherever it appears in them.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
import threading
from typing import Any, Optional

from . import STOPPED_SUMMARY, Client, Log, RunEnd, RunSession, _default_log

# Hermes's own "ask the user" tool. Create the client with Client(..., ask=HERMES_ASK).
HERMES_ASK = "clarify"
TOOLSET = "substation"

_registered: list[str] = []
_lock = threading.Lock()
_isolated: Optional[str] = None

# Hermes's identity text, replaced: the engine's prompt says the rest.
SOUL = "You are an agent working inside an app. Follow the instructions below.\n"
# Guidance written for Hermes as a coding agent; Substation runs give their own.
CONFIG = "agent:\n  task_completion_guidance: false\n  parallel_tool_call_guidance: false\n  tool_use_enforcement: false\n"
# Hermes's steering marker ("[OUT-OF-BAND USER MESSAGE ...]" and its closing tag).
_STEER = re.compile(r"\[(/?)\s*OUT-OF-BAND USER MESSAGE", re.IGNORECASE)


def isolate() -> str:
    """Points Hermes at a throwaway home and an empty working directory. Returns the home. Call before Hermes is imported."""
    global _isolated
    if _isolated:
        return _isolated
    import sys

    if "run_agent" in sys.modules:
        raise RuntimeError("Hermes was imported before substation_client.hermes.isolate(). Call isolate() (or run_with_hermes) before importing run_agent.")
    home = tempfile.mkdtemp(prefix="substation-hermes-")
    with open(os.path.join(home, "SOUL.md"), "w") as f:
        f.write(SOUL)
    with open(os.path.join(home, "config.yaml"), "w") as f:
        f.write(CONFIG)
    workspace = os.path.join(home, "workspace")
    os.mkdir(workspace)
    os.environ["HERMES_HOME"] = home
    os.environ["TERMINAL_CWD"] = workspace
    _isolated = home
    return home


def defuse(text: str) -> str:
    """Text people wrote, made unable to pass for Hermes's steering marker."""
    return _STEER.sub(lambda m: f"[{m.group(1)}quoted OUT-OF-BAND USER MESSAGE", text)


def _tool_call_id() -> Optional[str]:
    """The model's id for the tool call being dispatched. Hermes keeps it in a context variable for its approval
    hooks (tools.approval); it does not pass it to tool handlers."""
    try:
        from tools import approval

        return approval._approval_tool_call_id.get("") or None
    except Exception:  # noqa: BLE001 - a Hermes version without it: fall back to a counter
        return None


def _register_tools(pkg: dict, session: RunSession, state: dict) -> None:
    """Replaces the "substation" toolset in Hermes's registry with this run's tools."""
    from tools.registry import registry

    for name in _registered:
        registry.deregister(name)
    _registered.clear()
    for spec in pkg["tools"]:
        name = spec["name"]

        def handler(args: dict, _name: str = name, **_kw: Any) -> str:
            # The model's tool call id is the idempotency key.
            result = session.call(_name, args or {}, _tool_call_id())
            status = result.get("status")
            if session.over:
                # The run is over: stop Hermes once this result is delivered.
                agent = state.get("agent")
                if agent is not None:
                    agent.interrupt()
            text = defuse(result.get("text", ""))
            # Hermes's convention for a failed tool: {"error": "..."}.
            return json.dumps({"error": text}) if status in ("error", "denied") else text

        registry.register(
            name=name,
            toolset=TOOLSET,
            schema={"name": name, "description": spec["description"], "parameters": spec["inputSchema"]},
            handler=handler,
            override=True,
        )
        _registered.append(name)


def run_with_hermes(
    pkg: dict,
    client: Client,
    *,
    model: str,
    base_url: str,
    api_key: str,
    stop: Optional[threading.Event] = None,
    max_iterations: int = 25,
    approval_timeout_s: Optional[float] = None,
    log: Log = _default_log,
) -> Optional[RunEnd]:
    """Runs one claimed package on Hermes. Returns how the run ended when the agent did not call finish."""
    if any(t["name"] == "request_approval" for t in pkg["tools"]):
        raise RuntimeError(
            f"Run {pkg['run']['id']} was claimed without ask, so its prompt tells the agent to use request_approval. "
            "Create the client with Client(harness=..., ask=HERMES_ASK) for Hermes."
        )
    isolate()
    from run_agent import AIAgent

    stop = stop or threading.Event()
    session = RunSession(pkg, client, log)
    state: dict[str, Any] = {"agent": None}
    run_id = pkg["run"]["id"]

    def clarify(question: str, choices: Optional[list[str]]) -> str:
        # One choice is no choice: the user answers in free text.
        kwargs: dict[str, Any] = {"options": choices if choices and len(choices) >= 2 else None, "stop": stop}
        if approval_timeout_s is not None:
            kwargs["timeout_s"] = approval_timeout_s
        outcome = client.request_approval(run_id, question, **kwargs)
        if outcome.get("timed_out"):
            session.mark_asked()
            state["agent"].interrupt()
            return "No answer yet. The run ends here and the answer starts a new run."
        answer = outcome["answer"]
        return " — ".join(part for part in (answer.get("choice"), answer.get("text")) if part)

    with _lock:  # one run at a time per process: the registry is global
        _register_tools(pkg, session, state)
        agent = AIAgent(
            base_url=base_url,
            api_key=api_key,
            model=model,
            max_iterations=max_iterations,
            tool_delay=0,
            enabled_toolsets=[TOOLSET, HERMES_ASK],
            quiet_mode=True,
            skip_context_files=True,
            skip_memory=True,
            load_soul_identity=True,
            save_trajectories=False,
            clarify_callback=clarify,
        )
        state["agent"] = agent
        # Interrupt the agent if the worker stops during this run; the watcher ends with the run.
        done = threading.Event()

        def watch() -> None:
            while not done.is_set():
                if stop.wait(0.2):
                    agent.interrupt()
                    return

        threading.Thread(target=watch, daemon=True).start()
        error: Optional[BaseException] = None
        prompt = pkg["prompt"]
        message: Optional[str] = prompt["user"]
        history: Optional[list] = None
        try:
            # New input that arrives while the agent works comes back from finish: the next user message.
            while message is not None and not stop.is_set():
                result = agent.run_conversation(user_message=defuse(message), system_message=defuse(prompt["system"]), conversation_history=history) or {}
                history = result.get("messages") or history
                message = None
                if session.over or session.asked or stop.is_set():
                    break
                failed = result.get("error") or result.get("failed")
                end = session.end(
                    text=result.get("final_response") or "",
                    problem=f"Hermes failed: {result.get('error') or result.get('final_response')}" if failed else None,
                )
                if "next" in end:
                    message = end["next"]
                elif "unreachable" in end:
                    return end["unreachable"]
        except BaseException as err:  # noqa: BLE001 - reported as the run's end
            error = err
        finally:
            done.set()
            state["agent"] = None

    if session.over:
        return None
    problem = STOPPED_SUMMARY if stop.is_set() else f"Hermes failed: {error}" if error is not None else None
    end = session.end(problem=problem, attempts=1 if stop.is_set() else 5)
    if "unreachable" in end:
        return end["unreachable"]
    if "next" in end:
        # The agent is gone: input that arrived meanwhile cannot reach it.
        return RunEnd("failed", "New input arrived after the agent had stopped, so it was not handled. Mention the agent again.")
    return None
