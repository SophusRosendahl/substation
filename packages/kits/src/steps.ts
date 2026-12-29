/**
 * A workflow in steps: the agent does one step, people sign it off, and only
 * then does the agent start the next. A flow holds a request (the customer's
 * text) and its steps in order; each step has fields the agent fills
 * and, for app-specific output (an offer's lines, a PDF), `data`.
 *
 * Parts: a trigger per step, the `step` resolver, the `set_field` and
 * `submit_step` tools, default instructions, helpers for the app's own step
 * tools (`own`, `saveData`), and the doors for people (`start`, `comment`,
 * `approve`), which store the change and record its event. Signing off is a
 * person's change, not a proposal: the app's `signOff` says who must approve a
 * step, and the step is approved when each of them has.
 *
 * A step's artifact is `step:<flowId>-<name>`. Statuses: waiting → agent →
 * review → approved; a comment to the agent on a step in review sends it back to
 * the agent and clears its sign-offs. A comment is to the agent when it tags
 * @agent, or always, in an app where people only talk to the agent (`toAgent`).
 */
import { defineTool, defineResolver, mentionsAgent, parseArtifact, type Actor, type ArtifactRef, type RunRef, type TriggerDefinition } from "@substation-ai/core";
import { z } from "zod";
import { nameOf, newId, plainId, RequestError, type Person } from "./shared.js";
import type { Recorder } from "./threads.js";

export const STEP_STATUSES = ["waiting", "agent", "review", "approved"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

/** A field the agent fills. `value: null` means the request does not say; `source` is where the agent found it. */
export interface StepField { value: string | null; source?: string }
export interface FlowStep {
  name: string;
  status: StepStatus;
  /** Set fields by name; a field not here is not set yet. */
  fields: Record<string, StepField>;
  /** The app's own output for the step, saved by its tools with `saveData`. */
  data?: unknown;
  /** Who has signed this step off, by person id. */
  signOffs: string[];
}
export interface FlowComment { id: string; step: string; authorId: string; body: string; createdAt: string }
export interface Flow {
  id: string;
  title: string;
  ownerId: string;
  /** The customer's request, as a person typed or pasted it. */
  request: string;
  steps: FlowStep[];
  comments: FlowComment[];
  createdAt: string;
}
export interface FlowStore {
  get(id: string): Flow | undefined;
  list(): Flow[];
  /** Inserts or replaces the flow. */
  save(flow: Flow): void;
}

/** A step as the app defines it: its fields (name → what goes in it, for the agent), and what must be true before it goes to review. */
export interface StepSpec {
  name: string;
  title: string;
  fields?: Record<string, string>;
  /** A reason the step cannot go to review yet (it reaches the agent, so state the fix), or undefined when it can. */
  ready?: (step: FlowStep, flow: Flow) => string | undefined;
}

export const flowInput = z.object({
  title: z.string().trim().min(1).max(120),
  request: z.string().trim().min(1, "Type or paste the customer's request.").max(50_000),
});
export const stepCommentInput = z.object({ body: z.string().trim().min(1) });

/** `step:<flowId>-<name>` for a step of a flow. */
export const stepRef = (flowId: string, name: string): ArtifactRef => `step:${flowId}-${name}`;
/** `flow:<flowId>` for a step id (`<flowId>-<name>`): the artifact a step tool's changes belong to (a tool's `within`). */
export const flowOf = ({ stepId }: { stepId: string }): ArtifactRef => `flow:${stepId.slice(0, stepId.lastIndexOf("-"))}`;

export function workflowSteps(
  store: FlowStore,
  { steps, people, signOff }: { steps: StepSpec[]; people: Person[]; signOff: (step: FlowStep, flow: Flow) => string[] },
) {
  if (!steps.length) throw new Error("workflowSteps needs at least one step.");
  const now = () => new Date().toISOString();
  const spec = (name: string) => steps.find((s) => s.name === name)!;
  /** The flow and step a step id (`<flowId>-<name>`) names, or undefined. */
  const find = (stepId: string) => {
    const at = stepId.lastIndexOf("-");
    const flow = at > 0 ? store.get(stepId.slice(0, at)) : undefined;
    const step = flow?.steps.find((s) => s.name === stepId.slice(at + 1));
    return flow && step ? { flow, step } : undefined;
  };
  const existing = (stepId: string) => {
    const found = find(stepId);
    if (!found) throw new RequestError(`No step ${stepId}. Step ids are <flowId>-<step name>, e.g. ${stepRef("q1", steps[0]!.name).slice(5)}.`, 404);
    return found;
  };
  /** The step a run works on, checked: the run's own step, and the agent's turn. Use it in the app's own step tools. */
  const own = (stepId: string, run: RunRef) => {
    const about = parseArtifact(run.about);
    if (about.type !== "step") throw new Error(`Step tools only work in runs about a step; this run is about ${run.about}.`);
    if (stepId !== about.id) throw new Error(`You can only work on the step you were given. Call it again with stepId "${about.id}" (step.stepId from the context).`);
    const found = existing(stepId);
    if (found.step.status !== "agent") {
      throw new Error(
        found.step.status === "review"
          ? "You already submitted this step: people are reviewing it. Finish the run; a comment to you hands it back."
          : `This step is ${found.step.status}, so it is not yours to change. Finish the run.`,
      );
    }
    return found;
  };
  const save = (flow: Flow, step: FlowStep, change: Partial<FlowStep>) => {
    const updated = { ...flow, steps: flow.steps.map((s) => (s.name === step.name ? { ...s, ...change } : s)) };
    store.save(updated);
    return updated;
  };
  const addComment = (flow: Flow, step: string, authorId: string, body: string) => {
    const comment = { id: newId("sc"), step, authorId, body, createdAt: now() };
    store.save({ ...flow, comments: [...flow.comments, comment] });
    return comment;
  };
  /** Who must still sign the step off, by id. */
  const pending = (step: FlowStep, flow: Flow) => signOff(step, flow).filter((id) => !step.signOffs.includes(id));
  /** Hands a step to the agent: records `step.updated` with `meta.turn = "agent"`, which starts (or joins) its run. */
  const handOver = async (engine: Recorder, flow: Flow, step: string, actor: Actor, comment?: string) => {
    await engine.record({ artifact: stepRef(flow.id, step), change: "updated", actor, meta: { turn: "agent", step, target: `flow:${flow.id}`, ...(comment ? { comment } : {}) } });
  };

  /** The step `name` starts when a person hands it to the agent; requests on it while the agent works go to the same run. */
  const trigger = (name: string): TriggerDefinition => {
    if (!steps.some((s) => s.name === name)) throw new Error(`No step "${name}". Steps: ${steps.map((s) => s.name).join(", ")}.`);
    return { on: "step.updated", when: (e) => e.meta?.turn === "agent" && e.meta?.step === name, group: (e) => e.artifact };
  };

  /** The step the agent works on: the request, its fields, the approved steps before it, and the comments on it. */
  const step = defineResolver({
    name: "step",
    resolve: ({ trigger, inputs }) => {
      const ref = parseArtifact(trigger.artifact);
      const found = ref.type === "step" ? find(ref.id) : undefined;
      if (!found) return null;
      const { flow, step: s } = found;
      const say = (c: FlowComment) => ({ author: nameOf(people, c.authorId), body: c.body });
      const asked = new Set(inputs.map((e) => e.meta?.comment));
      const comments = flow.comments.filter((c) => c.step === s.name);
      const index = flow.steps.indexOf(s);
      return {
        stepId: ref.id,
        step: s.name,
        title: spec(s.name).title,
        flow: { title: flow.title, owner: nameOf(people, flow.ownerId) },
        // What people asked for in this run: their comments, or the flow's request when the step was just handed over.
        request: comments.filter((c) => asked.has(c.id)).map((c) => c.body).join("\n\n") || `Work on the ${spec(s.name).title} step for "${flow.title}".`,
        customerRequest: flow.request,
        // Each field: "to fill" (not set yet), "missing" (the request does not say) or "filled", with where its value came from.
        fields: Object.entries(spec(s.name).fields ?? {}).map(([name, description]) => {
          const f = s.fields[name];
          return { name, description, status: !f ? "to fill" : f.value === null ? "missing" : "filled", ...(f?.value != null ? { value: f.value } : {}), ...(f?.source ? { source: f.source } : {}) };
        }),
        ...(s.data !== undefined ? { data: s.data } : {}),
        earlierSteps: flow.steps.slice(0, index).map((e) => ({ step: e.name, title: spec(e.name).title, signedOffBy: e.signOffs.map((id) => nameOf(people, id)), fields: Object.fromEntries(Object.entries(e.fields).map(([k, f]) => [k, f.value])), ...(e.data !== undefined ? { data: e.data } : {}) })),
        comments: comments.map(say),
      };
    },
  });

  const stepId = plainId("q1-intake").describe("step.stepId from the context.");
  const setField = defineTool({
    name: "set_field",
    description:
      "Fill one field of the step you work on, with where you found the value. One call per field. Use value null when the request does not say, and say what is missing when you submit. People see each field as you fill it.",
    input: z.object({
      stepId,
      field: z.string().min(1).describe("A name from step.fields."),
      value: z.string().nullable().describe("The value, or null when the request does not say."),
      source: z.string().max(200).describe('Where it comes from, e.g. "email, line 3" or "Sam\'s comment".'),
    }),
    target: ({ stepId }) => `step:${stepId}`,
    within: flowOf,
    label: ({ field, value }) => (value === null ? `${field}: missing` : `${field}: ${value}`),
    policy: "auto",
    check: ({ stepId }, { run }) => void own(stepId, run),
    execute: ({ stepId, field, value, source }, { run }) => {
      const { flow, step: s } = own(stepId, run);
      const names = Object.keys(spec(s.name).fields ?? {});
      if (!names.includes(field)) throw new Error(`No field "${field}" in this step. Fields: ${names.join(", ") || "none (this step has no fields)"}.`);
      save(flow, s, { fields: { ...s.fields, [field]: { value, source } } });
      return { field, status: value === null ? "missing" : "filled", value, source };
    },
  });

  const submitStep = defineTool({
    name: "submit_step",
    description:
      "Hand the step you work on to people for sign-off, with a short summary of what you did and what is missing. The summary is posted as your comment on the step. Call it once, when the step's work is done (every field set, if it has fields), then finish.",
    input: z.object({ stepId, summary: z.string().min(1).describe("What you did, what is missing or needs a decision, in two or three sentences.") }),
    target: ({ stepId }) => `step:${stepId}`,
    within: flowOf,
    label: () => "Sent for sign-off",
    policy: "auto",
    check: ({ stepId }, { run }) => {
      const { flow, step: s } = own(stepId, run);
      const unset = Object.keys(spec(s.name).fields ?? {}).filter((f) => !s.fields[f]);
      if (unset.length) throw new Error(`Set every field first: ${unset.join(", ")} not set. Use set_field with value null for what the request does not say.`);
      const notReady = spec(s.name).ready?.(s, flow);
      if (notReady) throw new Error(notReady);
    },
    execute: ({ stepId, summary }, { actor, run }) => {
      const { flow, step: s } = own(stepId, run);
      addComment(save(flow, s, { status: "review", signOffs: [] }), s.name, actor.id, summary);
      return { status: "review", summary: "posted as your comment on the step", signOffBy: signOff(s, flow).map((id) => nameOf(people, id)) };
    },
  });

  /** Default instructions for the step `name`; the app adds what is particular to the step. */
  const instructions = (name: string) => {
    const s = steps.find((x) => x.name === name);
    if (!s) throw new Error(`No step "${name}". Steps: ${steps.map((x) => x.name).join(", ")}.`);
    return [
      `You work on the ${s.title} step of a workflow (the flow is step.flow). People sign each step off before the next one starts.`,
      "What people asked in this run is step.request; the customer's request is step.customerRequest; the approved earlier steps are step.earlierSteps; earlier comments on this step are step.comments.",
      s.fields
        ? "Fill each field in step.fields with set_field, one call per field, giving its source; use value null for what the request does not say, and it shows as missing."
        : "This step has no fields: do its work with the tools you are given.",
      "When people ask you to change something, change only that and keep the rest.",
      "Then submit_step once, with a short summary that names anything missing or needing a decision, and finish. Do not ask in a comment: people answer by commenting, which hands the step back to you.",
    ].join("\n");
  };

  return {
    trigger,
    step,
    setField,
    submitStep,
    instructions,
    /** For the app's own step tools: the run's own step, checked (see `setField`), with its flow. */
    own,
    /** For the app's own step tools: saves the step's `data`. */
    saveData: (stepId: string, run: RunRef, data: unknown) => {
      const { flow, step: s } = own(stepId, run);
      save(flow, s, { data });
    },
    /** Who must still sign a step off, by id. */
    pending,
    /** A person starts a flow: stores it and hands its first step to the agent. */
    async start(engine: Recorder, input: z.infer<typeof flowInput>, actor: Actor): Promise<Flow> {
      const flow: Flow = {
        id: newId("f"),
        title: input.title,
        ownerId: actor.id,
        request: input.request,
        steps: steps.map((s, i) => ({ name: s.name, status: i === 0 ? "agent" : "waiting", fields: {}, signOffs: [] })),
        comments: [],
        createdAt: now(),
      };
      store.save(flow);
      await handOver(engine, flow, steps[0]!.name, actor);
      return flow;
    },
    /**
     * A person comments on a step. One to the agent (`toAgent`; by default, one that tags @agent) on the agent's step or
     * one in review hands it to the agent (`step.updated`, `meta.turn = "agent"`); any other is recorded as
     * `step.updated` with `meta.comment`.
     */
    async comment(engine: Recorder, stepId: string, body: string, actor: Actor, { toAgent = mentionsAgent(body) }: { toAgent?: boolean } = {}): Promise<FlowComment> {
      const { flow, step: s } = existing(stepId);
      if (toAgent && (s.status === "waiting" || s.status === "approved")) {
        throw new RequestError(`This step is ${s.status === "waiting" ? "not started yet" : "already approved"}, so the agent cannot work on it. Comment on the current step instead.`);
      }
      const comment = addComment(flow, s.name, actor.id, body);
      if (toAgent) {
        save(store.get(flow.id)!, s, { status: "agent", signOffs: [] });
        await handOver(engine, flow, s.name, actor, comment.id);
      } else {
        await engine.record({ artifact: stepRef(flow.id, s.name), change: "updated", actor, meta: { step: s.name, comment: comment.id, target: `flow:${flow.id}` } });
      }
      return comment;
    },
    /** A person signs a step off. When everyone `signOff` names has, the step is approved and the next goes to the agent. */
    async approve(engine: Recorder, stepId: string, actor: Actor): Promise<Flow> {
      const { flow, step: s } = existing(stepId);
      if (s.status !== "review") throw new RequestError(`This step is ${s.status === "agent" ? "with the agent" : s.status}; only a step in review can be signed off.`, 409);
      const needed = signOff(s, flow);
      if (!needed.includes(actor.id)) throw new RequestError(`${nameOf(people, actor.id)} does not sign off this step; ${needed.map((id) => nameOf(people, id)).join(" and ")} do.`, 403);
      const signOffs = [...new Set([...s.signOffs, actor.id])];
      const approved = needed.every((id) => signOffs.includes(id));
      let updated = save(flow, s, { signOffs, ...(approved ? { status: "approved" as const } : {}) });
      await engine.record({ artifact: stepRef(flow.id, s.name), change: "updated", actor, meta: { step: s.name, status: approved ? "approved" : "review", target: `flow:${flow.id}` } });
      const next = flow.steps[flow.steps.indexOf(s) + 1];
      if (approved && next) {
        updated = save(updated, next, { status: "agent" });
        await handOver(engine, updated, next.name, actor);
      }
      return updated;
    },
  };
}
