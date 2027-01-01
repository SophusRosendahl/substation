---
name: substation
description: Add an AI agent to a React and TypeScript web app, working on the app's own items (comments, tickets, documents, orders) instead of in a chat box. Use when people should tag @agent or hand it work inside the app, when its changes need accept or reject (human in the loop), when the app must run on different harnesses or models (Pi, Claude Agent SDK, Hermes, NVIDIA NeMo Agent Toolkit), or when its evals should stay in step with the app. Also use in an app that already has @substation-ai packages. Not for a chat box alone, or an app without a React page.
---

# Substation

An open source TypeScript framework that connects an app's own items to an AI agent. A person's change wakes the agent, it works through functions the app already has, and a policy decides what is applied, what waits for a person and what is refused.

## Does it fit?

- The page is React, built with Vite. The server is Express, or there is none yet.
- Node 22.13 or newer.
- The agent works on the same items as the app's users. For a chat box alone, use an agent SDK directly.

If one of these is not true, say so before you install anything.

## Start

1. In the app's folder: `npm install @substation-ai/engine @substation-ai/react zod`
2. Run `npx substation guide` and follow it. It is the full guide, and matches the version you installed: do not write Substation code from memory.
3. Write two or three cases in `agent/intent.yaml`: what a person writes, and what the agent should do.
4. Run `npx substation check` and `npx substation eval --mock` until both pass. Neither needs an API key.
5. Tell the person how to start the app and what to write to try the agent.

Keep the app working as it did. Use policy `"propose"` for anything that changes what a person wrote.

Source, examples and tutorials: https://github.com/SophusRosendahl/substation
