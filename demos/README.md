# Demos

Notebooks that walk through one idea, cell by cell. Read them on GitHub with their saved outputs, or run them.

| Demo | What it shows |
| --- | --- |
| [`build-an-agentic-app.ipynb`](build-an-agentic-app.ipynb) | A ticket tracker from an empty folder: a plain React app, then `new AgentOS()`, `useAgentic`, the first `@agent`, and tools with policies |

```bash
npm run demo        # opens the notebook in JupyterLab
```

Running a demo needs [Deno](https://deno.com) (`deno jupyter --install`) and [uv](https://docs.astral.sh/uv/). The notebooks are TypeScript in Deno's Jupyter kernel.

A demo is for following along. For a complete app to copy from, see [`examples/`](../examples).
