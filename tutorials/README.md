# Tutorials

Four notebooks, each on a new example. Together they go from one agent and one function to an app you can test and move to another harness.

| | Notebook | Example | What you learn | Model | In your browser |
| --- | --- | --- | --- | --- | --- |
| 1 | [Hello, agent](1-hello-agent.ipynb) | None, and no front end | Create a `Substation`, give the agent a tool, pick a harness, read the event log | Mock, or your key | [![Open in Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?devcontainer_path=.devcontainer/1-hello-agent/devcontainer.json) |
| 2 | [Connect the front end](2-connect-the-front-end.ipynb) | A contract people comment on | Build the page in React, step by step, and connect it to the event log | Mock | [![Open in Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?devcontainer_path=.devcontainer/2-connect-the-front-end/devcontainer.json) |
| 3 | [From intent to action](3-from-intent-to-action.ipynb) | A ticket board | Say what you want by example, and let a policy decide what is applied, waits for approval or is refused | Mock, or your key | [![Open in Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?devcontainer_path=.devcontainer/3-from-intent-to-action/devcontainer.json) |
| 4 | [Test the agent, then swap what runs it](4-evals-and-swaps.ipynb) | A food truck for a birthday | Turn those examples into evals, break something, then change the harness and the model | Mock to learn, your key for real results | [![Open in Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?devcontainer_path=.devcontainer/4-evals-and-swaps/devcontainer.json) |

## Run them

In your browser: each button above opens that notebook with everything installed (the first start takes a few minutes). Run the cells from the top; if it asks for a kernel, pick **Deno**.

On your own machine you need Node 22.13+, [Deno](https://deno.com) (then `deno jupyter --install`) and [uv](https://docs.astral.sh/uv/). From the root of the repo:

```bash
npm run tutorials        # opens this folder in JupyterLab
```

The mock is a scripted agent: it needs no API key, and only knows the requests in the notebooks. To use a real model, put its key in a file called `.env` in this folder, for example `ANTHROPIC_API_KEY=...`. Git ignores that file.

Next: [bring it to your own app](../docs/your-own-app.md).
