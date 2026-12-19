/**
 * The React connector for agentos: hooks over AgentosBrowserClient, and
 * components built on them for the agent's status, steps, proposals,
 * questions and effects, plus mentions and a text document with tracked
 * changes. Use the components for a ready UI (style them with
 * `@agentos/react/styles.css` or your own CSS), or the hooks to render your own.
 */
export { AgentosBrowserClient, type AgentosBrowserClientOptions, type PersonChange, type Loadable, type RunWithDetail, type ToolCallView } from "./client.js";
export { runEffects, type RunEffect } from "./effects.js";
export {
  AgentosProvider,
  useAgentos,
  useAgentic,
  useAgentosEvents,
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
export { AgentFields, type AgentField } from "./fields.js";
export { MentionText, MentionTextarea, submitOnModEnter } from "./mention.js";
export { EditProposals, editsOf, TextChange, TextDocument, useTextSuggestions, type TextBlock, type TextQuote, type TextSelection, type TextSuggestion } from "./text.js";
