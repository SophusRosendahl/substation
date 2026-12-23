"""Python client for Substation harnesses.

Speaks only the HTTP contract (packages/core/src/contract.ts), like the
TypeScript client: claim work, call tools through the engine (which applies
policy), ask the user, and a work loop that always ends the run. Standard
library only.

    client = Client(harness="hermes", ask="clarify")
    work_loop(client, lambda pkg, stop: run_with_hermes(pkg, client, ...), stop=stop_event)

The context package carries the prompt the engine compiled (`pkg["prompt"]`):
use `system` as the system prompt and `user` as the first user message. Each
tool result carries `text`, what the model sees.
"""

from __future__ import annotations

import itertools
import json
import os
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable, Literal, Optional

__all__ = [
    "Client",
    "RunEnd",
    "work_loop",
    "end_run",
    "STOPPED_SUMMARY",
    "DEFAULT_APPROVAL_TIMEOUT_S",
]

ENGINE_HEADER = "x-substation"
#: The contract version this client speaks; the engine sends its own as the ENGINE_HEADER value.
CONTRACT_VERSION = "1"
# Default time a harness waits for a human's answer before ending the run `needs_input`.
DEFAULT_APPROVAL_TIMEOUT_S = 10 * 60
# How often work_loop renews the lease of the run it is handling; keep it well under the engine's runTimeoutMs.
HEARTBEAT_S = 30.0
# Summary of a run the harness had to stop, e.g. on SIGTERM.
STOPPED_SUMMARY = "Harness stopped before the run finished."

# Tries per tool call while the engine can't be reached (0.5, 1, 2 s apart).
TOOL_CALL_ATTEMPTS = 4


class EngineUnavailable(RuntimeError):
    """The engine answered 502, 503 or 504: closed for a moment, worth retrying."""


Outcome = Literal["done", "needs_input", "failed"]
Log = Callable[[str], None]


@dataclass
class RunEnd:
    """How a harness ends a run when the agent did not call finish."""

    outcome: Outcome
    summary: str


def _default_log(line: str) -> None:
    print(f"[harness] {line}", flush=True)


class Client:
    """Talks to one Substation engine.

    url: engine URL including the mount path, e.g. http://localhost:5173/substation.
    Default: $SUBSTATION_URL. harness: a name recorded on claimed runs.
    ask: the harness's own "ask the user" tool (Hermes: "clarify"), if it has
    one: the engine then leaves request_approval out and tells the agent to ask
    with it, and the adapter maps it to request_approval().
    mid_run: the adapter can give the agent a new user message in the same run
    (Hermes): new input of the run's group then reaches the running agent
    instead of waiting for the next run. Set it only for an adapter that handles
    RunSession.end() returning `next`.
    """

    def __init__(self, harness: str, url: Optional[str] = None, interactions: Optional[list[str]] = None, ask: Optional[str] = None, mid_run: bool = False, token: Optional[str] = None):
        url = (url or os.environ.get("SUBSTATION_URL") or "").rstrip("/")
        if not (url.startswith("http://") or url.startswith("https://")):
            raise ValueError(f'{url and f"{url!r} is not an engine URL" or "No engine URL"}. Pass url= or set SUBSTATION_URL, e.g. http://localhost:5173/substation.')
        self.url = url
        self.harness = harness
        self.interactions = interactions
        self.ask = ask
        self.mid_run = mid_run
        # Sent as Authorization: Bearer, for an engine whose identify checks it.
        self.token = token or os.environ.get("SUBSTATION_TOKEN")

    # --- HTTP -------------------------------------------------------------
    def _request(self, method: str, path: str, body: Any = None, timeout: float = 90) -> Any:
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(f"{self.url}{path}", data=data, method=method, headers={**({"content-type": "application/json"} if data else {}), **({"authorization": f"Bearer {self.token}"} if self.token else {})})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                status, headers, raw = res.status, res.headers, res.read()
        except urllib.error.HTTPError as err:
            status, headers, raw = err.code, err.headers, err.read()
        except urllib.error.URLError as err:
            raise ConnectionError(
                f"Cannot reach the Substation engine at {self.url} ({err.reason}). Is the app server running, and does SUBSTATION_URL include the mount path, e.g. http://localhost:5173/substation?"
            ) from err
        if ENGINE_HEADER not in headers:
            raise RuntimeError(f"{self.url}{path} answered HTTP {status} but is not a Substation engine. SUBSTATION_URL must include the mount path (e.g. /substation).")
        if headers[ENGINE_HEADER] != CONTRACT_VERSION:
            raise RuntimeError(f"The engine at {self.url} speaks contract version {headers[ENGINE_HEADER]}; this client speaks {CONTRACT_VERSION}. Use the same Substation version for the engine and substation-client.")
        try:
            parsed = json.loads(raw or b"null")
        except json.JSONDecodeError as err:
            raise RuntimeError(f"substation {method} {path} answered HTTP {status} with a body that is not JSON. Check that nothing between the harness and the engine rewrites responses.") from err
        if status >= 400:
            message = parsed.get("error") if isinstance(parsed, dict) else None
            # 503: the engine is closed for a moment (a dev reload); 502/504: a proxy lost it.
            error = EngineUnavailable if status in (502, 503, 504) else RuntimeError
            raise error(f"substation {method} {path} -> HTTP {status}: {message or 'error'}")
        return parsed

    # --- the harness routes ----------------------------------------------
    def claim(self) -> Optional[dict]:
        """Long-polls for a run (about 20 s). Returns the context package, or None: call again."""
        body: dict[str, Any] = {"harness": self.harness}
        if self.interactions:
            body["interactions"] = self.interactions
        if self.ask:
            body["ask"] = self.ask
        if self.mid_run:
            body["midRun"] = True
        return self._request("POST", "/runs/claim", body)

    def call_tool(self, run_id: str, tool: str, input: Any, idempotency_key: str) -> dict:
        """Calls a tool through the engine, which applies policy. Returns the ToolResult; its `text` is what the model sees.

        `idempotency_key` is unique to this call within the run (the model's tool call id). While the engine can't be
        reached, retries with the same key (about 3.5 s): the engine replays a call it already ran, so a retry never
        applies a change twice.
        """
        body = {"input": input, "idempotencyKey": idempotency_key}
        for attempt in range(1, TOOL_CALL_ATTEMPTS + 1):
            try:
                return self._request("POST", f"/runs/{_q(run_id)}/tools/{_q(tool)}", body)
            except (ConnectionError, EngineUnavailable):
                if attempt == TOOL_CALL_ATTEMPTS:
                    raise
                time.sleep(0.5 * 2 ** (attempt - 1))
        raise AssertionError("unreachable")

    def heartbeat(self, run_id: str) -> dict:
        """Renews the run's lease while the model works; work_loop sends it every 30 s. Returns {"status", "active"}."""
        return self._request("POST", f"/runs/{_q(run_id)}/heartbeat", {})

    def request_approval(
        self,
        run_id: str,
        question: str,
        options: Optional[list[str]] = None,
        timeout_s: float = DEFAULT_APPROVAL_TIMEOUT_S,
        stop: Optional[threading.Event] = None,
        target: Optional[str] = None,
    ) -> dict:
        """For the harness's own "ask the user" tool: asks, then waits for the answer.

        `options` (at least 2) become buttons; without them the user answers in free
        text. `target` is where the UI shows the question; the run's artifact if omitted.
        Returns {"answer": {...}} or {"timed_out": True}. After a timeout, end the
        run needs_input: a later answer starts a continuation run.
        """
        body: dict[str, Any] = {"question": question}
        if options is not None:
            body["options"] = options
        if target is not None:
            body["target"] = target
        approval = self._request("POST", f"/runs/{_q(run_id)}/approvals", body)
        deadline = time.monotonic() + timeout_s
        while True:
            if approval.get("status") == "answered" and approval.get("answer"):
                return {"answer": approval["answer"], "approval": approval}
            remaining = deadline - time.monotonic()
            if approval.get("status") == "expired" or remaining <= 0 or (stop is not None and stop.is_set()):
                return {"timed_out": True, "approval": approval}
            wait_ms = int(min(remaining, 30) * 1000)
            approval = self._request("GET", f"/approvals/{_q(approval['id'])}?wait={wait_ms}")


def _q(part: str) -> str:
    return urllib.request.quote(part, safe="")


def end_run(client: Client, run_id: str, end: RunEnd, log: Log = _default_log, attempts: int = 5, key: Optional[str] = None) -> dict:
    """Calls finish with a fixed key, so retries are safe, and returns its result: executed,
    run_ended (the run already ended; left as it is) or new_input. Raises after `attempts` tries."""
    for attempt in range(1, attempts + 1):
        try:
            result = client.call_tool(run_id, "finish", {"outcome": end.outcome, "summary": end.summary}, key or f"{run_id}:harness-finish")
            if result.get("status") == "executed" or (result.get("status") == "error" and result.get("code") in ("run_ended", "new_input")):
                return result
            problem = result.get("text") or result.get("status")
        except Exception as err:  # noqa: BLE001 - retried, then reported
            problem = str(err)
        if attempt == attempts:
            raise RuntimeError(f"Could not end run {run_id}: {problem}")
        delay = 0.5 * 2 ** (attempt - 1)
        log(f"could not end run {run_id} ({problem}); retrying in {delay} s")
        time.sleep(delay)
    raise AssertionError("unreachable")


class RunSession:
    """One run, from the adapter's side: tool calls through the engine, what they
    showed (finished, ended, asked), and how to end a run the agent left without
    finish. The same for every adapter; only talking to the harness differs."""

    def __init__(self, pkg: dict, client: Client, log: Log = _default_log):
        self.run_id: str = pkg["run"]["id"]
        self.client = client
        self.log = log
        self.finished = False
        self.ended = False
        self.asked = False
        self._unnamed = itertools.count(1)
        self._rounds = itertools.count(1)

    @property
    def over(self) -> bool:
        """finished or ended: stop the agent."""
        return self.finished or self.ended

    def call(self, tool: str, input: Any, call_id: Optional[str] = None) -> dict:
        """Calls a tool through the engine. `call_id` is the model's tool call id (the
        idempotency key); without one, a per-tool counter stands in (thread-safe)."""
        result = self.client.call_tool(self.run_id, tool, input, call_id or f"{tool}#{next(self._unnamed)}")
        status = result.get("status")
        if status == "error" and result.get("code") == "run_ended":
            self.ended = True
        if status == "executed" and tool == "finish":
            self.finished = True
        if status == "executed" and tool == "request_approval":
            self.asked = True
        return result

    def mark_asked(self) -> None:
        """A native ask hook timed out: the run ends needs_input; the answer starts a continuation run."""
        self.asked = True

    def end(self, text: str = "", problem: Optional[str] = None, attempts: int = 5) -> dict:
        """Ends a run the agent stopped without finishing: needs_input if it asked, failed with
        `problem`, else done with its last `text`. Returns {"next": text} when new input arrived
        (give it to the agent as the next user message, then call end again), {"ended": True}, or
        {"unreachable": RunEnd} when the engine could not be reached (return it from the handler)."""
        if self.over:
            return {"ended": True}
        text = (text or "").strip()
        if self.asked:
            end = RunEnd("needs_input", "Waiting for an answer to the approval request." + (f" (Then: {problem})" if problem else ""))
        elif problem:
            end = RunEnd("failed", problem)
        else:
            end = RunEnd("done", _truncate(text, 200) if text else "Ended without calling finish.")
        try:
            result = end_run(self.client, self.run_id, end, self.log, attempts, f"{self.run_id}:harness-finish:{next(self._rounds)}")
        except Exception as err:  # noqa: BLE001 - handed back to the work loop
            self.log(str(err))
            return {"unreachable": end}
        if result.get("code") == "new_input":
            return {"next": result.get("text", "")}
        if result.get("code") == "run_ended":
            self.ended = True
        else:
            self.finished = True
        return {"ended": True}


def _truncate(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[: limit - 1] + "…"


Handler = Callable[[dict, threading.Event], Optional[RunEnd]]


def work_loop(
    client: Client,
    handler: Handler,
    stop: Optional[threading.Event] = None,
    log: Log = _default_log,
    heartbeat_s: float = HEARTBEAT_S,
) -> None:
    """Claims runs and hands each to `handler` until `stop` is set.

    Always ends the run: with the RunEnd the handler returned, `failed` when it
    raised or the loop was stopped, and not at all when the run already ended
    (the agent called finish, or the run was cancelled).
    """
    stop = stop or threading.Event()
    failures = 0
    while not stop.is_set():
        try:
            pkg = client.claim()
            failures = 0
        except Exception as err:  # noqa: BLE001 - the engine may be restarting
            if stop.is_set():
                break
            delay = min(30, 2**failures)
            failures += 1
            log(f"error: {err} Retrying in {delay} s.")
            stop.wait(delay)
            continue
        if not pkg:
            continue
        run_id = pkg["run"]["id"]
        log(f"claimed {run_id} ({pkg['run']['interaction']})")
        # Renew the lease while the model thinks between tool calls.
        handled = threading.Event()

        def beat(run_id: str = run_id, handled: threading.Event = handled) -> None:
            while not handled.wait(heartbeat_s):
                try:
                    client.heartbeat(run_id)
                except Exception as err:  # noqa: BLE001 - the next beat or tool call tries again
                    log(f"heartbeat for {run_id} failed: {err}")

        threading.Thread(target=beat, daemon=True).start()
        try:
            end = handler(pkg, stop) or RunEnd(
                "failed",
                "The harness returned without ending the run. Return a RunEnd from the work loop handler, or have the agent call finish.",
            )
        except Exception as err:  # noqa: BLE001 - any harness error ends the run failed
            log(f"error in {run_id}: {err}")
            end = RunEnd("failed", STOPPED_SUMMARY if stop.is_set() else f"Harness error: {err}")
        finally:
            handled.set()
        try:
            result = end_run(client, run_id, end, log, 1 if stop.is_set() else 5)
            if result.get("code") == "new_input":
                # The agent is gone, so nobody can handle it: say so where people see the run.
                log(f"new input for {run_id} arrived after its agent stopped")
                summary = f"New input arrived after the agent had stopped, so it was not handled. Mention the agent again. ({end.summary})"
                end_run(client, run_id, RunEnd("failed", summary[:500]), log, 1 if stop.is_set() else 5, f"{run_id}:harness-finish:late")
            log(f"finished {run_id}")
        except Exception as err:  # noqa: BLE001
            log(f"error: {err}")
