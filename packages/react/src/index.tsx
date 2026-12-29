/**
 * The React connector for Substation: hooks over SubstationBrowserClient, and
 * components built on them for the agent's status, steps, proposals,
 * questions and effects, plus mentions and a text document with tracked
 * changes. Use the components for a ready UI (style them with
 * `@substation-ai/react/styles.css` or your own CSS), or the hooks to render your own.
 */
export { SubstationBrowserClient, type SubstationBrowserClientOptions, type PersonChange, type Loadable, type RunWithDetail, type ToolCallView } from "./client.js";
export { runEffects, type RunEffect } from "./effects.js";
export {
  SubstationProvider,
  useSubstation,
  useAgentic,
  useSubstationEvents,
  useApprovals,
  useNavigate,
  useProposals,
  useRun,
  useRunEffects,
  useRunStatus,
  useToolCall,
  useToolCalls,
  type Agentic,
  type Changes,
  type NavigateTo,
} from "./hooks.js";
export { AgentStatus, Proposals, Questions, RunEffects, RunSteps, summarizeInput } from "./components.js";
export { CommentPane, type PaneComment } from "./comments.js";
export { AgentFields, type AgentField } from "./fields.js";
export { MentionText, MentionTextarea, submitOnModEnter } from "./mention.js";
export { EditProposals, editsOf, TextChange, TextDocument, useTextSuggestions, type TextBlock, type TextQuote, type TextSelection, type TextSuggestion } from "./text.js";
// From @substation-ai/core, for a page: the @agent rule the server uses, and artifact refs.
export { mentionsAgent, parseArtifact, type ArtifactRef } from "@substation-ai/core";
