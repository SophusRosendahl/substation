/**
 * One tiny request to the model the app is set to use, so a wrong key or model shows before the app opens
 * (`substation setup`). It goes the way Pi's worker calls the model: same endpoint, same key.
 */
import { completeSimple } from "@earendil-works/pi-ai";
import { pickModel } from "./model.js";

/** Undefined when the model answers; otherwise what went wrong, in the provider's words. */
export async function tryModel(): Promise<string | undefined> {
  try {
    const { model, getApiKey } = pickModel(() => {});
    const apiKey = getApiKey?.(model.provider);
    const answer = await completeSimple(
      model,
      { messages: [{ role: "user", content: "Reply with OK.", timestamp: Date.now() }] },
      { maxTokens: 64, signal: AbortSignal.timeout(30_000), ...(apiKey ? { apiKey } : {}) },
    );
    if (answer.stopReason === "aborted") return "No answer within 30 seconds.";
    return answer.stopReason === "error" ? (answer.errorMessage ?? "The provider refused the request.").slice(0, 300) : undefined;
  } catch (err) {
    return (err as Error).message.slice(0, 300);
  }
}
