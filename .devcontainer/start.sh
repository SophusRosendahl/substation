#!/usr/bin/env bash
# Runs each time you open the Codespace: says what is here, then starts the document review app.
cat <<'MSG'

  Substation is installed. A mocked model plays the agent, so nothing needs an API key.

  Starting the document review app. It opens in a preview tab beside this terminal,
  and the last lines below say what to try in it.

  Other things to try, in a new terminal (the + above):
    npm run dev:tickets                     the shortest app; its code is in examples/tickets
    npm run check                           is every agent wired correctly?
    npm run eval -w shifts -- --mock        play the cases in examples/shifts/agent/intent.yaml
    tutorials/1-hello-agent.ipynb           the first of four notebooks: open it and pick the Deno kernel

MSG
exec npm run dev:documents
