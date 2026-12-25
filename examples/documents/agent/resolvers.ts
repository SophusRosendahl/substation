/**
 * What the agent reads besides its own thread: the other comments on the
 * document. The agent sees them only when someone tags it, because only a
 * tagged comment starts a run; a comment without @agent wakes nothing.
 */
import { defineResolver, parseArtifact } from "@substation-ai/engine";
import { nameOf } from "@substation-ai/kits";
import { threads } from "../server/db.js";
import { people } from "../server/seed.js";

/** Every other comment on the document, oldest first, with the passage it is about. */
export const otherComments = defineResolver({
  name: "other_comments",
  resolve: ({ trigger }) => {
    const ref = parseArtifact(trigger.artifact);
    const own = ref.type === "comment" ? threads.get(ref.id) : undefined;
    if (!own) return null;
    const rest = threads.ofDoc(own.docId).filter((c) => c.threadId !== own.threadId);
    return rest.map((c) => ({
      author: c.authorId === "agent" ? "agent" : nameOf(people, c.authorId),
      ...(c.anchorText ? { section: c.anchorBlockId, quote: c.anchorText } : {}),
      comment: c.body,
    }));
  },
});
