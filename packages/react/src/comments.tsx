/**
 * A comment pane for any item: a form, and the comments under it. The app
 * keeps the comments and passes them in, with the function that posts one:
 * usually a save from `useAgentic`, so the comment reaches the event log too.
 *
 *   const { commented } = useAgentic(`ticket:${id}`, { commented: saveComment }, { onChange: refetch });
 *   <CommentPane comments={ticket.comments} onComment={commented} />
 */
import { useState, type ReactNode } from "react";
import { MentionText, MentionTextarea } from "./mention.js";

export interface PaneComment {
  author: ReactNode;
  text: string;
}

export function CommentPane({
  comments,
  onComment,
  placeholder = "Write a comment. Tag @agent to ask the agent.",
  className,
}: {
  /** In the order to show them. */
  comments: readonly PaneComment[];
  /** Saves a comment. If it fails, the pane shows the error and keeps the text. */
  onComment: (text: string) => unknown;
  placeholder?: string;
  className?: string;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<Error>();
  const post = async () => {
    setSending(true);
    try {
      await onComment(text.trim());
      setText("");
      setError(undefined);
    } catch (err) {
      setError(err as Error);
    } finally {
      setSending(false);
    }
  };
  return (
    <section data-substation="comment-pane" className={className}>
      <form
        data-substation="comment-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() && !sending) void post();
        }}
      >
        <MentionTextarea aria-label="Comment" placeholder={placeholder} rows={3} value={text} onChange={(e) => setText(e.target.value)} />
        <button data-substation="button" data-variant="primary" disabled={!text.trim() || sending}>Comment</button>
        {error && <p data-substation="error" role="alert">Not posted: {error.message}</p>}
      </form>
      {comments.map((c, i) => (
        <div key={i} data-substation="comment">
          <b>{c.author}</b>
          <MentionText text={c.text} />
        </div>
      ))}
    </section>
  );
}
