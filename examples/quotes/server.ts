// The app's server, in development (`npm run dev`: Vite, reloading on changes) and production
// (`npm run build && npm start`: the build in dist): its pages, its API, Substation and the agent's worker.
import { station } from "./agent/station.js";

await station.serve({ app: import.meta.dirname, hint: "click \"Use the example email\", start the quote, then comment: @agent it's in our garden, Elm Road 4, and Mia's cousin can't have nuts" });
