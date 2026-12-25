// The app's server, in development (`npm run dev`: Vite, reloading on changes) and production
// (`npm run build && npm start`: the build in dist): its pages, its API, Substation and the agent's worker.
import { os } from "./agent/os.js";

await os.serve({ app: import.meta.dirname, hint: "write in the chat: Maria is out Thursday, cover her shift" });
