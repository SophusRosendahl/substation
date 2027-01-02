# Common questions

## Is Substation right for my app?

Yes, if your app is a web app in React and TypeScript, and the agent should work on the same things as your users: comments, tickets, documents, orders.

Use an agent SDK directly if you only want a chat box, or an agent that runs on its own with no page. An SDK, such as the Claude Agent SDK, runs the agent. Substation runs on top of one, and adds what an app needs around it: what wakes the agent, what it may do, approvals, live updates on the page, a log and evals.

## Does it work with Next.js?

Not out of the box, and we have not tested it. `station.serve()` serves a page built with Vite. You can run Substation in a [server of your own](own-server.md), but you would have to connect the two yourself.

## Does it work without React?

The server side does. The ready-made components and `useAgentic` are React only. Without React there is a browser client, `@substation-ai/react/client`, and the [HTTP routes](harnesses.md#routes), and you draw the page yourself.

## Which database does it use? Can I use Postgres?

Your app keeps its own data in any database you like. Substation reads and changes it only through the functions you give it.

Substation's own log is a SQLite file, `data/substation.db`. There is no Postgres version yet. The log holds what happened, and also what the agent was told and what it suggested, so **text from your app is in there**. Look after the file as you do the rest of your data.

## Can I run several servers?

Substation is made for one server process with one log file. We have not tested several servers on the same log.

One worker does one run at a time. To do more at once, [start more workers](guide.md#beyond-localhost).

## What happens when a run fails?

The run is marked `failed`, with the reason. `AgentStatus` shows both on the page. Changes the agent made before it failed stay, and its suggestions still wait for you.

A failed run does not start again by itself: the person asks again, for example with a new comment. If the worker stops in the middle of a run, the run is marked as failed after about two minutes.

## What if the API key is wrong?

`substation setup` tries the model once before the app opens in development, and tells you if the key does not work. Later, for example in production, each run fails with the model's error. On the Claude Agent SDK that can take over a minute, because it tries again several times first.

## What if the data changed before someone accepts a suggestion?

Write a `check` in the tool. It runs when the agent makes the suggestion, and again when a person accepts it. If it throws, nothing is changed and the suggestion is marked as out of date. Without a `check`, the change is made as suggested.

## Can I be sure the agent never does something?

Yes, with a [policy](guide.md#policies-and-approvals). The agent can only use the tools you give it, and Substation checks the policy on every call, whatever the model decides. What you write in `instructions` or `agent/intent.yaml` is advice to the model; a policy is a rule.

## Who can see what the agent did?

Everyone who is signed in. There is no way yet to limit who may read a run. See [Beyond localhost](guide.md#beyond-localhost) before you open your app to others.
