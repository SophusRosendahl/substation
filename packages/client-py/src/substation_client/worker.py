"""Python harness worker: claims runs and runs each on Hermes Agent or the NVIDIA NeMo Agent Toolkit.

Started as `python -m substation_client.worker` by the TypeScript worker
(`@substation-ai/client/worker`) when SUBSTATION_HARNESS is "hermes" or "nat". That
worker picks the model and passes it in HARNESS_MODEL, HARNESS_BASE_URL and
HARNESS_API_KEY (an OpenAI-compatible endpoint: the mocked model, DashScope,
OpenAI, ...).
"""

import os
import signal
import sys
import threading

from substation_client import Client, work_loop


def log(line: str) -> None:
    print(f"[harness] {line}", flush=True)


def main() -> None:
    harness = os.environ.get("SUBSTATION_HARNESS", "")
    missing = [k for k in ("HARNESS_MODEL", "HARNESS_BASE_URL", "HARNESS_API_KEY") if not os.environ.get(k)]
    if harness not in ("hermes", "nat") or missing:
        sys.exit("Start this worker through Substation (harness: \"hermes\" or \"nat\") or the substation-worker command with SUBSTATION_HARNESS set: it picks the model and sets HARNESS_MODEL, HARNESS_BASE_URL and HARNESS_API_KEY.")
    model = dict(model=os.environ["HARNESS_MODEL"], base_url=os.environ["HARNESS_BASE_URL"], api_key=os.environ["HARNESS_API_KEY"])

    if harness == "hermes":
        from substation_client.hermes import HERMES_ASK, run_with_hermes

        # Hermes names its own "ask the user" tool, so the engine leaves request_approval out.
        client = Client(harness="hermes", ask=HERMES_ASK, mid_run=True)
        run = lambda pkg, s: run_with_hermes(pkg, client, stop=s, log=log, **model)
    else:
        from substation_client.nat import run_with_nat

        # The toolkit has no ask tool for the model: the engine adds request_approval.
        client = Client(harness="nat")
        run = lambda pkg, s: run_with_nat(pkg, client, stop=s, log=log, **model)

    stop = threading.Event()

    # SIGTERM/SIGINT: stop the agent and end the run in progress; a second signal exits at once.
    def on_signal(_sig: int, _frame: object) -> None:
        if stop.is_set():
            os._exit(1)
        stop.set()

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)

    log(f"{harness} harness waiting for runs at {client.url} (model {model['model']})")
    work_loop(client, run, stop=stop, log=log)


if __name__ == "__main__":
    main()
