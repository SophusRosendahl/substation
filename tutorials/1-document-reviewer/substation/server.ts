import { Substation } from "@substation-ai/engine";
import { api } from "./server/api";

// Creates a Substation for your app.
const station = new Substation({ api });

// Starts your app.
await station.serve({ app: "." });
