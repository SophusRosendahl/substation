# substation-client (Python)

The Python client for Substation harnesses, on the standard library only, with adapters for Hermes Agent and the NVIDIA NeMo Agent Toolkit.

An app does not call this directly: `new Substation({ harness: "hermes" })` (or `"nat"`) starts its worker. Needs [uv](https://docs.astral.sh/uv/).

```bash
SUBSTATION_URL=http://localhost:5173/substation uv run --extra hermes python -m substation_client.worker
uv run --extra hermes python -m unittest discover -s tests    # or --extra nat
```

Install one harness at a time (`--extra hermes` or `--extra nat`): their dependencies conflict.

## What is in it

| | File |
| --- | --- |
| `Client`, `work_loop`, `RunSession` | `src/substation_client/__init__.py` |
| The worker | `src/substation_client/worker.py` |
| `run_with_hermes` | `src/substation_client/hermes.py` |
| `run_with_nat` | `src/substation_client/nat.py` |

It speaks the same HTTP contract as the TypeScript client (`packages/client`).
