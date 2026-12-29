# Tutorials

Four notebooks, each on a new example. The first two build a small app from scratch, in a folder of its own (`my-reviewer`, `my-chat`). The last two use the [example apps](../examples).

| | Notebook | Example | What you learn | Model | In your browser |
| --- | --- | --- | --- | --- | --- |
| 1 | [Build a document reviewer](1-build-a-document-reviewer.ipynb) | A contract with a comment pane | Build the page in React, connect it to Substation, add an agent, and review its suggestions | Mock, or your key | [![Open in Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?devcontainer_path=.devcontainer/1-build-a-document-reviewer/devcontainer.json) |
| 2 | [Switch the harness](2-switch-the-harness.ipynb) | A team chat | Run the same agent on two harnesses, and look under the hood at what each one does | Mock, or your key | [![Open in Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?devcontainer_path=.devcontainer/2-switch-the-harness/devcontainer.json) |
| 3 | [From intent to action](3-from-intent-to-action.ipynb) | A ticket board | Say what you want by example, and let a policy decide what is applied, waits for approval or is refused | Mock, or your key | [![Open in Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?devcontainer_path=.devcontainer/3-from-intent-to-action/devcontainer.json) |
| 4 | [Test the agent, then swap what runs it](4-evals-and-swaps.ipynb) | A food truck for a birthday | Turn those examples into evals, break something, then change the harness and the model | Mock to learn, your key for real results | [![Open in Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/SophusRosendahl/substation?devcontainer_path=.devcontainer/4-evals-and-swaps/devcontainer.json) |

## Run them

In your browser: each button above opens that notebook with everything installed (the first start takes a few minutes). Run the cells from the top; if it asks for a kernel, pick **Deno**.

On your own machine you need Node 22.13+, [Deno](https://deno.com) (then `deno jupyter --install`) and [uv](https://docs.astral.sh/uv/). From the root of the repo:

```bash
npm run tutorials        # opens this folder in JupyterLab
```

The mock is a scripted agent: it needs no API key, and only knows the requests in the notebooks. To use a real model in the first two, follow "Use a real model" at the end of the notebook. For the last two, put its key in a file called `.env` in this folder, for example `ANTHROPIC_API_KEY=...`. Git ignores that file.

Next: [bring it to your own app](../docs/your-own-app.md).
