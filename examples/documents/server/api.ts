/**
 * The app's own API: ordinary app traffic, not mediated by Substation. People's
 * comments go through the comment kit's door (`comments.post`), which stores
 * them and records their events.
 */
import { HttpError, appApi, type Principal } from "@substation-ai/engine";
import { commentInput } from "@substation-ai/kits";
import { comments } from "../agent/tools.js";
import { documents, threads } from "./db.js";
import { people, seed } from "./seed.js";

/** v0 has no auth: one demo user. */
export const user: Principal = { kind: "human", id: "u_demo", name: "Sam (Legal)" };

function fail(message: string, status = 400): never {
  throw new HttpError(message, status);
}
const docOr404 = (id: string) => documents.get(id) ?? fail(`No document ${id}. List documents with GET /api/docs.`, 404);

export const api = appApi({
  "GET /me": () => user,
  "GET /people": () => people,
  "GET /docs": () => documents.list(),
  "GET /docs/:id": ({ params }) => docOr404(params.id!),
  "GET /docs/:id/comments": ({ params }) => threads.ofDoc(params.id!),
  // Puts a document back to its seed text: for replaying the demo (and the e2e scenarios) on the same data.
  "POST /docs/:id/reset": async ({ params, station }) => {
    const id = params.id!;
    const seeded = seed.find((d) => d.id === id) ?? fail(`No seeded document ${id}. List documents with GET /api/docs.`, 404);
    documents.saveBlocks(id, seeded.blocks);
    await station.record({ artifact: `doc:${id}`, change: "updated", actor: user });
    return documents.get(id);
  },
  "POST /comments": async ({ body, station }) => comments.post(station, await body(commentInput), user),
});
