import { Substation } from "@substation-ai/engine";
import { onMessage } from "./agent";
import { api } from "./server/api";

// Creates a Substation for your app, with an agent.
const station = new Substation({
  api,
  harness: "pi",
  model: "mock",
  interactions: [onMessage],
});

// Starts your app.
await station.serve({ app: "." });
