# agentos-client (Python)

The Python client for agentos harnesses, on the standard library only, with adapters for Hermes Agent and the NVIDIA NeMo Agent Toolkit.

An app does not call this directly: `agentos({ harness: "hermes" })` (or `"nat"`) starts its worker. Needs [uv](https://docs.astral.sh/uv/).

```bash
AGENTOS_URL=http://localhost:5173/agentos uv run --extra hermes python -m agentos_client.worker
uv run --extra hermes python -m unittest discover -s tests    # or --extra nat
```

Install one harness at a time (`--extra hermes` or `--extra nat`): their dependencies conflict.

## What is in it

| | File |
| --- | --- |
| `Client`, `work_loop`, `RunSession` | `src/agentos_client/__init__.py` |
| The worker | `src/agentos_client/worker.py` |
| `run_with_hermes` | `src/agentos_client/hermes.py` |
| `run_with_nat` | `src/agentos_client/nat.py` |

It speaks the same HTTP contract as the TypeScript client (`packages/client`).
