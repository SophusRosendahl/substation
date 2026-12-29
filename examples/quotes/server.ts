// The app's server, in development (`npm run dev`: Vite, reloading on changes) and production
// (`npm run build && npm start`: the build in dist): its pages, its API, Substation and the agent's worker.
import { station } from "./agent/station.js";

await station.serve({ app: import.meta.dirname, hint: "follow the guide, or write as a customer: birthday for 20 kids on 12 June, with tacos" });
