"""Run a context package on the NVIDIA NeMo Agent Toolkit (`nvidia-nat`).

Every tool call goes through the engine; the harness never applies policy.

    client = Client(harness="nat")
    work_loop(client, lambda pkg, stop: run_with_nat(pkg, client, model="qwen3-max",
              base_url="https://dashscope-intl.aliyuncs.com/compatible-mode/v1", api_key=key, stop=stop))

The toolkit wraps other frameworks' agents behind one config. This adapter
builds a workflow in code for each run, on the toolkit's `tool_calling_agent`
(LangChain/LangGraph) with an OpenAI-compatible model:

- Prompt: the engine's `prompt.system` is the agent's `system_prompt`, sent as
  is (the toolkit adds no text of its own), and `prompt.user` is the input.
- Tools: each tool in the package is a toolkit function (`agentos_tool`) with
  the engine's name and description; its input model is built from the
  engine's JSON Schema. `finish` is a `return_direct` tool, so the agent stops
  as soon as it is called.
- Asking the user: the toolkit has no tool the model can call to ask (its
  human-in-the-loop hooks are for the app's front end, and its HITL middleware
  approves calls in the harness, which policy forbids). So it runs like Pi:
  the claim sends no `ask`, the engine adds `request_approval`, the run ends
  `needs_input` and the answer starts a continuation run.
- Stopping: after `finish`, a `run_ended` error or a stop signal, the agent's
  task is cancelled.
"""

from __future__ import annotations

import asyncio
import itertools
import os
import threading
from typing import Any, Literal, Optional, Union

from . import STOPPED_SUMMARY, Client, Log, RunEnd, _default_log

_lock = threading.Lock()
# The run the registered `agentos_tool` functions call into (one run at a time per process).
_current: dict[str, Any] = {}
_registered = False

# Constraints shown to the model as they are in the engine's schema, but not checked here: the engine validates
# every call and words the error (AGENTS.md rule 6).
_SHOWN = ("pattern", "minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "format", "default")
# The hidden field that carries the model's tool call id into each tool.
CALL_ID = "agentos_tool_call_id"
_JSON_TYPES: dict[str, Any] = {"string": str, "number": float, "integer": int, "boolean": bool, "null": type(None)}


class _Shown:
    """Adds JSON Schema keywords to a type's schema without validating them. Type metadata, not Field info:
    LangChain rebuilds each top-level field from its description, default and metadata only."""

    def __init__(self, keywords: dict) -> None:
        self.keywords = keywords

    def __get_pydantic_json_schema__(self, core_schema: Any, handler: Any) -> dict:
        schema = handler(core_schema)
        schema.update(self.keywords)
        return schema


def model_from_schema(name: str, schema: dict) -> Any:
    """A pydantic model for a JSON Schema object, keeping descriptions, enums, required fields and constraints."""
    from typing import Annotated

    from pydantic import ConfigDict, Field, create_model

    def shown(s: dict) -> dict:
        return {k: s[k] for k in _SHOWN if k in s}

    def type_of(s: dict, path: str) -> Any:
        base = bare_type(s, path)
        return Annotated[base, _Shown(shown(s))] if shown(s) else base

    def bare_type(s: dict, path: str) -> Any:
        if "enum" in s:
            return Literal[tuple(s["enum"])]  # type: ignore[misc]
        if "anyOf" in s or "oneOf" in s:
            options = [type_of(o, f"{path}_{i}") for i, o in enumerate(s.get("anyOf") or s.get("oneOf"))]
            return Union[tuple(options)]  # type: ignore[valid-type]
        t = s.get("type")
        if isinstance(t, list):
            return Union[tuple(type_of({**s, "type": x}, path) for x in t)]  # type: ignore[valid-type]
        if t == "object":
            return model_from_schema(path, s) if s.get("properties") else dict[str, Any]
        if t == "array":
            return list[type_of(s.get("items", {}), f"{path}_item")] if s.get("items") else list[Any]
        return _JSON_TYPES.get(t, Any)

    required = set(schema.get("required", []))
    fields: dict[str, Any] = {}
    for key, prop in (schema.get("properties") or {}).items():
        typ = type_of(prop, f"{name}_{key}")
        desc = prop.get("description")
        if key in required:
            fields[key] = (typ, Field(..., description=desc))
        else:
            fields[key] = (Optional[typ], Field(None, description=desc))
    extra = "forbid" if schema.get("additionalProperties") is False else "ignore"
    return create_model(name, __config__=ConfigDict(extra=extra), **fields)


def _register() -> None:
    """Registers the `agentos_tool` function type with the toolkit, once."""
    global _registered
    if _registered:
        return
    from nat.builder.builder import Builder
    from nat.builder.function_info import FunctionInfo
    from nat.cli.register_workflow import register_function
    from nat.data_models.function import FunctionBaseConfig

    class AgentosToolConfig(FunctionBaseConfig, name="agentos_tool"):  # type: ignore[call-arg]
        tool: str
        description: str
        input_schema: dict

    @register_function(config_type=AgentosToolConfig)
    async def agentos_tool(config: AgentosToolConfig, _builder: Builder):  # type: ignore[no-untyped-def]
        from typing import Annotated

        from langchain_core.tools import InjectedToolCallId
        from pydantic import create_model

        # LangChain fills this field with the model's tool call id (the idempotency key) and hides it from the model.
        model = create_model(
            f"{config.tool}_call",
            __base__=model_from_schema(f"{config.tool}_input", config.input_schema),
            **{CALL_ID: (Annotated[Optional[str], InjectedToolCallId], None)},
        )

        async def call(args):  # type: ignore[no-untyped-def]
            values = args.model_dump(exclude_none=True)
            call_id = values.pop(CALL_ID, None)
            return await asyncio.to_thread(_current["call"], config.tool, values, call_id)

        # The toolkit reads the input type from the signature (this module's annotations are strings).
        call.__annotations__ = {"args": model, "return": str}

        yield FunctionInfo.from_fn(call, input_schema=model, description=config.description)

    globals()["AgentosToolConfig"] = AgentosToolConfig
    _registered = True


def run_with_nat(
    pkg: dict,
    client: Client,
    *,
    model: str,
    base_url: str,
    api_key: str,
    stop: Optional[threading.Event] = None,
    max_iterations: int = 25,
    log: Log = _default_log,
) -> Optional[RunEnd]:
    """Runs one claimed package on the NeMo Agent Toolkit. Returns how the run ended when the agent did not call finish."""
    stop = stop or threading.Event()
    run_id = pkg["run"]["id"]
    state: dict[str, Any] = {"finished": False, "ended": False, "asked": False}

    counter = itertools.count(1)

    def call(name: str, args: dict, call_id: Optional[str] = None) -> str:
        # The model's tool call id; a counter (atomic: tools run in parallel threads) only if there is none.
        result = client.call_tool(run_id, name, args, call_id or f"{name}#{next(counter)}")
        status = result.get("status")
        if status == "error" and result.get("code") == "run_ended":
            state["ended"] = True
        if status == "executed" and name == "finish":
            state["finished"] = True
        if status == "executed" and name == "request_approval":
            state["asked"] = True
        if state["ended"]:
            state["cancel"]()
        # Denied and error results go back as the engine's text alone: the toolkit's functions return strings and
        # the OpenAI Chat API has no error flag on a tool message, so there is nowhere to flag them.
        return result.get("text", "")

    _keep_proxy()
    with _lock:
        _register()
        _current["call"] = call
        try:
            return asyncio.run(_run(pkg, state, stop, model=model, base_url=base_url, api_key=api_key, max_iterations=max_iterations))
        finally:
            _current.clear()


def _keep_proxy() -> None:
    """langchain-openai sets its own socket options by default, which turns off httpx's proxy detection: behind
    an HTTPS proxy every model call would fail. Turning them off keeps HTTPS_PROXY working."""
    if any(os.environ.get(k) for k in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy")):
        os.environ.setdefault("LANGCHAIN_OPENAI_TCP_KEEPALIVE", "0")


async def _run(pkg: dict, state: dict, stop: threading.Event, *, model: str, base_url: str, api_key: str, max_iterations: int) -> Optional[RunEnd]:
    from nat.builder.workflow_builder import WorkflowBuilder
    from nat.llm.openai_llm import OpenAIModelConfig
    from nat.plugins.langchain.agent.tool_calling_agent.register import ToolCallAgentWorkflowConfig

    tool_config = globals()["AgentosToolConfig"]
    loop = asyncio.get_running_loop()
    error: Optional[BaseException] = None
    final = ""

    async with WorkflowBuilder() as builder:
        await builder.add_llm("llm", OpenAIModelConfig(model_name=model, base_url=base_url, api_key=api_key, max_retries=2))
        names = []
        for spec in pkg["tools"]:
            await builder.add_function(spec["name"], tool_config(tool=spec["name"], description=spec["description"], input_schema=spec["inputSchema"]))
            names.append(spec["name"])
        await builder.set_workflow(
            ToolCallAgentWorkflowConfig(
                llm_name="llm",
                description="agentos run",
                tool_names=names,
                return_direct=["finish"],
                system_prompt=pkg["prompt"]["system"],
                max_iterations=max_iterations,
                max_history=1000,
            )
        )
        workflow = await builder.build()

        async def invoke() -> str:
            async with workflow.run(pkg["prompt"]["user"]) as runner:
                return await runner.result(to_type=str)

        task = asyncio.ensure_future(invoke())
        state["cancel"] = lambda: loop.call_soon_threadsafe(task.cancel)
        done = threading.Event()

        def watch() -> None:
            while not done.is_set():
                if stop.wait(0.2):
                    state["cancel"]()
                    return

        threading.Thread(target=watch, daemon=True).start()
        try:
            final = await task
        except asyncio.CancelledError:
            pass
        except Exception as err:  # noqa: BLE001 - reported as the run's end
            error = err
        finally:
            done.set()
            state["cancel"] = lambda: None

    if state["finished"] or state["ended"]:
        return None
    if state["asked"]:
        return RunEnd("needs_input", "Asked the user; the answer starts a new run.")
    if stop.is_set():
        return RunEnd("failed", STOPPED_SUMMARY)
    if error is not None:
        return RunEnd("failed", f"The NeMo Agent Toolkit failed: {error}")
    return RunEnd("done", (final or "").strip()[:500] or "The agent stopped without calling finish.")
