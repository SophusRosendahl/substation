/**
 * Mocked model for the no-key demo and the tests, on Pi: serves the
 * scenarios in `script.ts` through Pi's faux provider. For harnesses that call
 * a model over HTTP, `mock-server.ts` serves the same scenarios.
 *
 * SUBSTATION_MOCK_DELAY_MS (default 600) pauses before each step, so the UI's
 * progress line is visible; the end-to-end tests shorten it.
 */
import { fauxAssistantMessage, fauxToolCall, registerFauxProvider, type FauxResponseFactory, type Model } from "@earendil-works/pi-ai";
import { scriptedStep, type ToolOutcome } from "./script.js";

let model: Model<any> | undefined;

/** The pause before each scripted step, in ms. */
export const mockDelayMs = () => Number(process.env.SUBSTATION_MOCK_DELAY_MS ?? 600) || 0;

export function mockModel(): Model<any> {
  if (model) return model;
  const delayMs = mockDelayMs();
  const registration = registerFauxProvider({ provider: "mock", models: [{ id: "scripted" }] });
  const step: FauxResponseFactory = async (context, options) => {
    registration.appendResponses([step]); // serve every run, forever
    if (delayMs > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delayMs);
        options?.signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
      });
    }
    let turns = 0;
    const results: ToolOutcome[] = context.messages.flatMap((m) => {
      if (m.role === "assistant") turns++;
      return m.role === "toolResult"
        ? [{
            name: m.toolName,
            text: m.content.map((c) => (c.type === "text" ? c.text : "")).join(""),
            isError: m.isError,
            turn: turns,
            ...((m.details as { status?: string } | undefined)?.status ? { status: (m.details as { status: string }).status } : {}),
          }]
        : [];
    });
    const calls = scriptedStep({
      systemPrompt: context.systemPrompt ?? "",
      tools: (context.tools ?? []).map((t) => t.name),
      schemas: Object.fromEntries((context.tools ?? []).map((t) => [t.name, t.parameters as unknown as Record<string, unknown>])),
      user: context.messages.filter((m) => m.role === "user").map((m) => (typeof m.content === "string" ? m.content : m.content.map((c) => (c.type === "text" ? c.text : "")).join(""))).join("\n"),
      turn: context.messages.filter((m) => m.role === "assistant").length,
      results,
    });
    return fauxAssistantMessage(calls.map((c) => fauxToolCall(c.name, c.args)), { stopReason: "toolUse" });
  };
  registration.setResponses([step]);
  model = registration.getModel();
  return model;
}
