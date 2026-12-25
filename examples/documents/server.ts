// The app's server, in development (`npm run dev`: Vite, reloading on changes) and production
// (`npm run build && npm start`: the build in dist): its pages, its API, Substation and the agent's worker.
import { station } from "./agent/station.js";

await station.serve({ app: import.meta.dirname, hint: "follow the guide on the page, or highlight \"two (2) times\" in §7, right-click and comment: @agent cap liability at one year's fees, here and in §12" });
