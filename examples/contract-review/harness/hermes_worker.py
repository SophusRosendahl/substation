"""Hermes harness worker (Python): claims runs and runs each on Hermes Agent.

Started by worker.ts when AGENTOS_HARNESS=hermes, which picks the model and
passes it in HERMES_MODEL, HERMES_BASE_URL and HERMES_API_KEY (an
OpenAI-compatible endpoint: the mocked model, DashScope, OpenAI, ...).
"""

import os
import signal
import sys
import threading

from agentos_client import Client, work_loop
from agentos_client.hermes import HERMES_ASK, run_with_hermes


def log(line: str) -> None:
    print(f"[harness] {line}", flush=True)


def main() -> None:
    missing = [k for k in ("HERMES_MODEL", "HERMES_BASE_URL", "HERMES_API_KEY") if not os.environ.get(k)]
    if missing:
        sys.exit(f"{', '.join(missing)} not set. Start this worker with AGENTOS_HARNESS=hermes npm run dev (worker.ts picks the model).")
    model, base_url, api_key = os.environ["HERMES_MODEL"], os.environ["HERMES_BASE_URL"], os.environ["HERMES_API_KEY"]

    # The harness names its own "ask the user" tool, so the engine leaves request_approval out.
    client = Client(harness="hermes", ask=HERMES_ASK)
    stop = threading.Event()

    # SIGTERM/SIGINT: stop the agent and end the run in progress; a second signal exits at once.
    def on_signal(_sig: int, _frame: object) -> None:
        if stop.is_set():
            os._exit(1)
        stop.set()

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)

    log(f"hermes harness waiting for runs at {client.url} (model {model})")
    work_loop(client, lambda pkg, s: run_with_hermes(pkg, client, model=model, base_url=base_url, api_key=api_key, stop=s, log=log), stop=stop, log=log)


if __name__ == "__main__":
    main()
