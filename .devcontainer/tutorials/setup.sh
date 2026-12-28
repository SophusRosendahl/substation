#!/usr/bin/env bash
# Runs once when the Codespace is created: what the examples and the notebooks in tutorials/ need.
set -euo pipefail

# uv: runs JupyterLab (npm run tutorials) and the Python harnesses (Hermes, the NeMo Agent Toolkit).
curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="$HOME/.local/bin:$HOME/.deno/bin:$PATH"

# Jupyter, in its own environment, so Deno can register its notebook kernel.
uv venv "$HOME/.jupyter"
uv pip install --python "$HOME/.jupyter/bin/python" jupyterlab
export PATH="$HOME/.jupyter/bin:$PATH"

# Deno: the notebooks are TypeScript in Deno's Jupyter kernel.
curl -fsSL https://deno.land/install.sh | sh -s -- -y --no-modify-path
deno jupyter --install

# The packages and the examples, exactly as the lockfile has them; this also builds packages/*.
npm ci
