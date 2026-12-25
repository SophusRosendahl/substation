/**
 * The mocked model's scenarios, independent of any harness: given what the
 * model would see (system prompt, tool names, earlier tool results), the tool
 * calls it makes next. `mock.ts` serves them through Pi's faux provider;
 * `mock-server.ts` serves them over the Anthropic Messages API, for harnesses
 * that call a model over HTTP (the Claude Agent SDK). It knows only the demo's
 * scenarios:
 * - hero: "@agent cap liability at one year's fees, here and in §12" (or any
 *   comment on the contract about the liability cap): read the contract,
 *   propose edits to §7 and §12, reply, finish;
 * - the same with "ask first": ask (Rewrite / Just flag). With a harness that
 *   ends the run to wait (Pi), finish needs_input and the continuation run
 *   follows the answer; with one that waits in the run (the Claude Agent SDK's
 *   AskUserQuestion), follow the answer in the tool result.
 * - a follow-up in a document thread ("@agent also …"): acknowledge it.
 * - "@agent implement the first comment" on the contract: take the earliest
 *   comment in other_comments that asks for a number of days on a passage
 *   like "thirty (30) days", and propose that change.
 * - hello (tutorials/1-hello-agent.ipynb): greet the guest who arrived with say_hello.
 * - quotes (examples/quotes), for the example email from Nordlys Design: fill
 *   the intake (no delivery address), offer desks at 18% off (so the sales
 *   manager signs off too), make the PDF; on a step's "@agent the delivery
 *   address is …" or "@agent make the desk discount N%", change only that.
 * - any other interaction that says "A person tagged you on this <item>.": read
 *   the item and say what a real model would do, with the app's tools.
 * New input that comes back from finish ("Not finished: …", a harness that
 * takes it mid-run) is handled like a run of its own, in the same run.
 * Anything else gets an honest reply saying so. To demo new agent behaviour
 * without an API key, add a scenario here (and a case in tests/ to guard it).
 */

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

/** A tool result the model saw, oldest first. `status` is the engine's, where the harness passes it on. */
export interface ToolOutcome {
  name: string;
  text: string;
  isError: boolean;
  status?: string;
  /** Model turns taken when the call was made (assistant messages up to and including it). */
  turn?: number;
}

export interface ScriptInput {
  systemPrompt: string;
  /** Tool names as Substation defines them (no harness prefix). */
  tools: string[];
  /** Model turns already taken in this run. */
  turn: number;
  results: ToolOutcome[];
}

const call = (name: string, args: Record<string, unknown>): ToolCall => ({ name, args });

const S7_OLD = "two (2) times the fees paid by Customer in the twenty-four (24) months preceding the claim";
const S7_NEW = "the fees paid by Customer in the twelve (12) months preceding the claim";
const S12_OLD = "are subject to a cap of three (3) times the fees paid in the twelve (12) months preceding the claim, notwithstanding Section 7";
const S12_NEW = "are subject to the limitation of liability in Section 7";

const REWRITE = "Rewrite both clauses";
const FLAG = "Just flag it";
/** A follow-up comment in a thread the agent is already working on. */
const FOLLOW_UP = /^\s*@agent\s+also\b/i;
/** A question asks for an answer, not edits: the scripted scenarios only edit, so these get the honest reply. */
const isQuestion = (request: string) => /\?\s*$/.test(request.trim()) || /^(@agent\s+)?(is|are|does|do|what|why|how|can|could|should)\b/i.test(request.trim());

const SCRIPTED = "\"@agent cap liability at one year's fees, here and in §12\" on the contract (I propose edits to §7 and §12), optionally with \"ask first\", and \"@agent implement the first comment\" after a comment like \"make this 45 days\" on \"thirty (30) days\"";
const REAL_MODEL = "set a model API key (ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY or DASHSCOPE_API_KEY) in the app's .env (or pass apiKey to Substation) and restart it";

/** A string field of the context JSON in the system prompt, e.g. thread.request (JSON escapes, quotes included, are decoded). */
function field(prompt: string, name: string): string | undefined {
  const context = prompt.slice(Math.max(0, prompt.indexOf("## Context")));
  const m = new RegExp(`"${name}":\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(context);
  return m ? (JSON.parse(m[1]!) as string) : undefined;
}

/** What happened to the last propose_edit call: proposed, executed (applied directly), denied or error. */
function editOutcome(results: ToolOutcome[]): { status: string; text: string } {
  const result = [...results].reverse().find((r) => r.name === "propose_edit");
  if (!result) return { status: "none", text: "" };
  const status =
    result.status && result.status !== "error"
      ? result.status
      : result.isError
        ? /not allowed|denied/i.test(result.text) ? "denied" : "error"
        : /^Denied:/.test(result.text) ? "denied" : /proposal/i.test(result.text) ? "proposed" : "executed";
  return { status, text: result.text };
}

const replies: Record<string, (text: string) => string> = {
  proposed: () => "I've made a new suggestion: §7 now caps liability at one year's fees (the last 12 months), and §12 puts indemnities under the same cap. Please review it.",
  executed: (text) =>
    /You asked for a direct edit/.test(text)
      ? "Done: I edited §7 and §12 directly. Liability is now capped at 12 months' fees, and indemnities sit under the same cap."
      : "Your approval rules let me apply this directly: §7 now caps liability at 12 months' fees, and §12 puts indemnities under the same cap.",
  denied: (text) =>
    `I could not change the contract: ${text.match(/Rule for .*?: edits are not allowed\./g)?.join(" ") ?? text} §7 and §12 still set different caps; please update them or change the rule.`,
  error: () => "I could not edit §7 and §12: the text I quoted is no longer in the contract, so the caps may already match.",
};
const summaries: Record<string, [outcome: "done" | "failed", summary: string]> = {
  proposed: ["done", "Proposed edits to §7 and §12: one cap of one year's fees."],
  executed: ["done", "Applied edits to §7 and §12 directly."],
  denied: ["done", "An approval rule refused the edits; told the user why."],
  error: ["failed", "The edits could not be applied: the quoted text is no longer in the contract."],
};

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** 45 -> "forty-five", as contracts write numbers before the digits. */
const inWords = (n: number) => (n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ""}`);

/**
 * "@agent implement the first comment": the earliest person's comment in other_comments that quotes a passage
 * like "thirty (30) days" and names a number ("make this 45 days") becomes a proposed edit to that passage.
 */
function implementStep(prompt: string, threadId: string, results: ToolOutcome[]): ToolCall[][] {
  const context = prompt.slice(Math.max(0, prompt.indexOf("## Context")));
  const str = '("(?:[^"\\\\]|\\\\.)*")';
  const items = [...context.matchAll(new RegExp(`\\{\\s*"author":\\s*${str},\\s*"section":\\s*${str},\\s*"quote":\\s*${str},\\s*"comment":\\s*${str}\\s*\\}`, "g"))]
    .map((m) => ({ author: JSON.parse(m[1]!) as string, section: JSON.parse(m[2]!) as string, quote: JSON.parse(m[3]!) as string, comment: JSON.parse(m[4]!) as string }));
  const first = items.find((c) => c.author !== "agent" && !/@agent\b/i.test(c.comment));
  const unit = first && /^(.*?)\b[a-z]+(?:-[a-z]+)? \((\d+)\) (days|months|years)$/i.exec(first.quote);
  const wanted = first && /\b(\d{1,2})\b/.exec(first.comment);
  if (!first || !unit || !wanted) {
    return [
      [call("reply_to_thread", { threadId, body: first
        ? `I'm the mocked model, so I can only implement a comment like "make this 45 days" on a passage like "thirty (30) days"; the first comment ("${first.comment}") is not one. To ask me anything else, ${REAL_MODEL}.`
        : "I found no earlier comment on a passage to implement. Comment on a passage first (highlight it and right-click), then ask me again." })],
      [call("finish", { outcome: "failed", summary: "The mocked model found no comment it can implement." })],
    ];
  }
  const n = Number(wanted[1]);
  const replacement = `${unit[1]}${inWords(n)} (${n}) ${unit[3]}`;
  // A short quote can occur in other sections too: quote it with the rest of its sentence in the section, as a model would.
  const block = new RegExp(`"id":\\s*"${first.section}",\\s*"text":\\s*${str}`).exec(context);
  const text = block ? (JSON.parse(block[1]!) as string) : "";
  const rest = text.includes(first.quote) ? /^[^.]*/.exec(text.slice(text.indexOf(first.quote) + first.quote.length))![0] : "";
  const outcome = editOutcome(results);
  const said =
    outcome.status === "proposed" ? `I've suggested the change from ${first.author}'s comment: "${first.quote}" becomes "${replacement}". Please review it.`
    : outcome.status === "executed" ? `Done: "${first.quote}" is now "${replacement}", as ${first.author}'s comment asked.`
    : `I could not make the change from ${first.author}'s comment: ${outcome.text || "the edit was refused"}.`;
  return [
    [call("report_progress", { message: "Reading the other comments…" }), call("propose_edit", { docId: "contract", edits: [{ find: first.quote + rest, replace: replacement + rest, rationale: `${first.author}: ${first.comment}` }] })],
    [call("reply_to_thread", { threadId, body: said })],
    [call("finish", { outcome: outcome.status === "proposed" || outcome.status === "executed" ? "done" : "failed", summary: `Implemented the first comment: ${first.quote} -> ${replacement}.` })],
  ];
}

/** The tickets board's agent (examples/tickets): it does the ticket, writes its work into a Markdown file, comments and moves the ticket to done. */
const TONES = ["Friendly", "Formal"];
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "notes";
/** The work for a ticket, from its title and description, and the file it read (if any). */
function draft(title: string, description: string, read: { name: string; content: string } | undefined, tone: string | undefined): string {
  const footer = "\n\n_Drafted by the scripted agent. With a real model, the agent writes the real thing._\n";
  const toneLine = tone ? `_Tone: ${tone.toLowerCase()}._\n\n` : "";
  if (read) {
    // Themes: the words the quotes share most, each with its first quote.
    const quotes = read.content.split("\n").filter((l) => l.trim().startsWith("-")).map((l) => l.replace(/^\s*-\s*/, ""));
    const words = new Map<string, string[]>();
    // Count the words of what people said, not of who said it ("(Finance, Nordlys)").
    for (const q of quotes) for (const w of new Set(q.replace(/\([^)]*\)\s*$/, "").toLowerCase().match(/\b[a-z]{4,}\b/g) ?? [])) words.set(w, [...(words.get(w) ?? []), q]);
    const common = new Set(["that", "this", "with", "when", "have", "great", "after", "every", "please", "fine", "thing", "most", "make", "come"]);
    const themes = [...words.entries()].filter(([w, qs]) => qs.length > 1 && !common.has(w)).sort((a, b) => b[1].length - a[1].length);
    const used = new Set<string>();
    const top = themes.filter(([, qs]) => !used.has(qs[0]!) && (used.add(qs[0]!), true)).slice(0, 3);
    return `# ${title}\n\nFrom ${read.name}, ${quotes.length} quotes.\n\n${toneLine}${top.map(([w, qs], i) => `${i + 1}. **${w[0]!.toUpperCase()}${w.slice(1)}** (${qs.length} mentions): ${qs[0]}`).join("\n")}${footer}`;
  }
  // "What shipped: a, b, and c." becomes a list.
  const list = /:\s*([^.]+)\./.exec(description)?.[1]?.split(/,\s*(?:and\s+)?|\s+and\s+/).filter(Boolean);
  const body = list?.length ? list.map((item) => `- ${item[0]!.toUpperCase()}${item.slice(1)}`).join("\n") : description;
  return `# ${title}\n\n${toneLine}${body}${footer}`;
}

function ticketWorkStep(prompt: string, turn: number, results: ToolOutcome[]): ToolCall[] {
  const context = prompt.slice(Math.max(0, prompt.indexOf("## Context")));
  const ticketId = field(prompt, "id")!;
  const title = field(prompt, "title") ?? "";
  const description = field(prompt, "description") ?? "";
  const owner = field(prompt, "owner");
  const files = [...context.matchAll(/"name":\s*"([^"]+\.md)"/g)].map((m) => m[1]!);
  const assigned = /A person assigned this ticket to you\./.test(prompt);
  // What a comment asked: the newest one that tags the agent.
  const asked = assigned ? "" : ([...prompt.matchAll(/"body":\s*"((?:[^"\\]|\\.)*@agent(?:[^"\\]|\\.)*)"/g)].at(-1)?.[1] ?? "");
  const step = (steps: ToolCall[][], from = 0) => steps[Math.min(Math.max(0, turn - from), steps.length - 1)]!;

  // "@agent delete feedback.md": delete the file and say so.
  const doomed = /\bdelete\s+([\w.-]+\.md)\b/i.exec(asked)?.[1];
  if (doomed) {
    const result = results.find((r) => r.name === "delete_file");
    const said = !result ? "" : result.isError || result.status === "denied" ? `I could not delete ${doomed}: ${result.text}` : /proposal/i.test(result.text) ? `Deleting ${doomed} is yours to approve: accept it on the ticket.` : `Deleted ${doomed}.`;
    return step([
      [call("delete_file", { name: doomed })],
      [call("comment_on_ticket", { ticketId, body: said })],
      [call("finish", { outcome: "done", summary: said })],
    ]);
  }
  // "@agent close this": move it to done. On a ticket that is not the agent's, the engine refuses, and the agent says why.
  if (/\bclose\b/i.test(asked)) {
    const result = results.find((r) => r.name === "update_ticket");
    const refused = result && (result.isError || result.status === "denied" || /^Denied/.test(result.text));
    const said = !result ? "" : refused ? `I can't close it: ${result.text.replace(/^Denied:\s*/, "")}` : "Closed.";
    return step([
      [call("update_ticket", { ticketId, status: "done" })],
      [call("comment_on_ticket", { ticketId, body: said })],
      [call("finish", { outcome: refused ? "failed" : "done", summary: refused ? "Could not close the ticket: it is not mine." : "Closed the ticket." })],
    ]);
  }
  // A tag that does not hand the agent the ticket: say what it can do.
  const handsOver = assigned || /\b(take|do|write|handle|draft|summari[sz]e|finish)\b/i.test(asked);
  if (!handsOver) {
    const body = `I'm the scripted agent, so I only do whole tickets: assign this one to Agent, or write "@agent take this". For anything else, ${REAL_MODEL}.`;
    return step([[call("comment_on_ticket", { ticketId, body })], [call("finish", { outcome: "done", summary: "Explained what the scripted agent can do." })]]);
  }

  // "…and ask me which tone": ask first, then write in that tone.
  let tone: string | undefined;
  let offset = 0;
  if (/\bask\b/i.test(asked)) {
    const continuation = prompt.split("## Continuation")[1];
    const askedAt = results.findIndex((r) => r.name === "request_approval" && !r.isError && TONES.some((t) => r.text.includes(t)));
    // The answer follows the word "answered"; the options before it are not the answer.
    const from = (text: string) => text.slice(Math.max(0, text.search(/answered/i)));
    const answer = askedAt >= 0 ? from(results[askedAt]!.text) : continuation === undefined ? undefined : from(continuation);
    if (answer === undefined) {
      return step([
        [call("request_approval", { question: "Which tone should I write it in?", options: TONES })],
        [call("finish", { outcome: "needs_input", summary: "Asked which tone to write it in." })],
      ]);
    }
    tone = TONES.find((t) => answer.includes(t)) ?? TONES[0];
    // In the same run the question took a turn; a continuation run starts at 0.
    offset = askedAt >= 0 ? 1 : 0;
  }

  // The files the ticket names: an existing one is read, a new one is where the work goes.
  const named = [...`${title} ${description}`.matchAll(/\b[\w-]+\.md\b/g)].map((m) => m[0]);
  const source = named.find((n) => files.includes(n));
  const target = named.find((n) => !files.includes(n)) ?? (files.includes(`${slug(title)}.md`) ? `${slug(title)}-2.md` : `${slug(title)}.md`);
  const readResult = results.find((r) => r.name === "read_file" && !r.isError);
  // A tool's string result may come back JSON-encoded.
  const text = readResult && (/^"/.test(readResult.text.trim()) ? (JSON.parse(readResult.text) as string) : readResult.text);
  const read = source && text ? { name: source, content: text } : undefined;
  const take = owner !== "Agent" ? [call("update_ticket", { ticketId, owner: "Agent" })] : [];
  const steps: ToolCall[][] = [
    [call("report_progress", { message: source ? `Reading ${source}…` : "Writing…" }), ...take, ...(source ? [call("read_file", { name: source })] : [])],
    [call("create_file", { name: target, content: draft(title, description, read, tone) })],
    [call("comment_on_ticket", { ticketId, body: `Done: it's in ${target}.` })],
    [call("update_ticket", { ticketId, status: "done" })],
    [call("finish", { outcome: "done", summary: `Wrote ${target} and moved the ticket to done.` })],
  ];
  return step(steps, offset);
}

/**
 * The shifts demo's script. In the chat: "Maria is out Thursday, cover her shift" (time off, then cover: applied at
 * once). In a shift's note: "@agent find someone to swap" (taking a shift from someone who can work it: a proposal)
 * and "@agent give this one to Lena anyway" (over her hours: refused, so it says who could take it instead).
 */
const WEEKDAYS: Record<string, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };

/**
 * The shifts chat. It reads the request loosely: a name, a day, morning or evening, and what is wanted.
 * "Maria is out (Thursday)": time off, then cover; with no day, her next shift from today. "Find someone to swap Jonas's Tuesday evening": the best cover.
 * "Give Saturday evening to Lena": that person. Replies are one line.
 */
function shiftsStep(prompt: string, turn: number, results: ToolOutcome[]): ToolCall[] {
  const text = field(prompt, "text") ?? "";
  const context = prompt.slice(Math.max(0, prompt.indexOf("## Context")));
  const say = (body: string) => call("reply_in_chat", { body });
  const finish = (summary: string, outcome = "done") => [call("finish", { outcome, summary })];
  const at = (steps: ToolCall[][]) => steps[Math.min(turn, steps.length - 1)]!;

  // The week, from the context: every shift with who works it, and the people.
  const shifts = [...context.matchAll(/"id":\s*"(\w+?)_(\w+?)_(\w+?)"[^}]*?"person":\s*(null|"(\w+)")/g)].map((m) => ({ id: `${m[1]}_${m[2]}_${m[3]}`, day: m[1]!, slot: m[2]!, role: m[3]!, person: m[5] ?? null }));
  const people = [...new Set([...context.matchAll(/"name":\s*"(\w+)",\s*"roles"/g)].map((m) => m[1]!))];
  // What the request names.
  const words = text.toLowerCase();
  const named = people.filter((p) => new RegExp(`\\b${p}\\b`, "i").test(text)).sort((a, b) => words.indexOf(a.toLowerCase()) - words.indexOf(b.toLowerCase()));
  const day = Object.keys(WEEKDAYS).find((d) => new RegExp(`\\b${d}(${WEEKDAYS[d]!.slice(3).toLowerCase()})?\\b`).test(words));
  const slot = /\bmorning\b/.test(words) ? "morning" : /\b(evening|night)\b/.test(words) ? "evening" : undefined;
  const role = /\bkitchen\b/.test(words) ? "kitchen" : /\bcounter\b/.test(words) ? "counter" : undefined;
  const shiftFor = (holder?: string) =>
    shifts
      .filter((s) => (!day || s.day === day) && (!slot || s.slot === slot) && (!role || s.role === role) && (!holder || s.person === holder) && (!/\bopen\b/.test(words) || s.person === null))
      .sort((a, b) => Number(a.person !== null) - Number(b.person !== null))
      .find(() => day || holder || /\bopen\b/.test(words));
  const label = (s: { day: string; slot: string }) => `${WEEKDAYS[s.day]} ${s.slot}`;

  // What the tools said: who is free (fewest hours first), and what the engine decided about the change.
  const free = [...(results.find((r) => r.name === "find_available")?.text ?? "").matchAll(/"name":"(\w+)"/g)].map((m) => m[1]!);
  const change = results.find((r) => r.name === "assign_shift");
  const decided = !change ? undefined : change.text.startsWith("Proposal") ? "proposed" : change.text.startsWith("Denied") || change.isError ? "denied" : "executed";
  const reason = (change?.text ?? "").replace(/^Denied:\s*/, "").replace(/\s*Leave the shift.*$/s, "");
  const outcome = (s: { day: string; slot: string; person: string | null }, to: string) =>
    decided === "executed" ? `Done: ${to} takes ${label(s)}.`
    : decided === "proposed" ? `${to} could take ${label(s)}. ${s.person} can still work it, so it's yours to accept on the grid.`
    : `I can't: ${reason}`;

  // "Give Saturday evening to Lena": that person, if the rules allow it.
  const to = /\b(?:give|assign|put|move)\b/i.test(text) ? named.find((p) => new RegExp(`\\b(?:to|give|assign|put)\\s+${p}\\b`, "i").test(text)) : undefined;
  if (to) {
    const shift = shiftFor(named.find((p) => p !== to));
    if (!shift) return at([[say(`Which shift should ${to} take? Say the day, e.g. "Saturday evening".`)], finish("Asked which shift.")]);
    return at([
      [call("assign_shift", { shiftId: shift.id, person: to })],
      decided === "denied" ? [call("find_available", { shiftId: shift.id })] : [say(outcome(shift, to))],
      decided === "denied" ? [say(`${outcome(shift, to)} ${free.length ? `${free.slice(0, 2).join(" or ")} could take it.` : "Nobody else can either."}`)] : finish(`Handled ${label(shift)}.`),
      finish(`Could not give ${label(shift)} to ${to}.`),
    ]);
  }

  // "Maria is out (on Thursday), cover her shift": time off, then cover.
  const person = /\b(out|off|sick|ill|away|can'?t|cannot|won'?t)\b/i.test(text) ? named[0] : undefined;
  if (person) {
    // With no day: today, or their next shift from today.
    const order = Object.keys(WEEKDAYS);
    const from = order.indexOf(field(prompt, "today") ?? "mon");
    const theirs = shifts.filter((s) => s.person === person).sort((a, b) => ((order.indexOf(a.day) - from + 7) % 7) - ((order.indexOf(b.day) - from + 7) % 7));
    const shift = theirs.find((s) => !day || s.day === day);
    const off = day ?? shift?.day;
    if (!off) return at([[say(`${person} has no shifts this week, so there's nothing to cover.`)], finish("Nothing to cover.")]);
    const dayName = WEEKDAYS[off]!;
    if (!shift) {
      return at([
        [call("set_time_off", { person, day: off })],
        [say(`Noted: ${person} is off ${dayName}. No shift to cover.`)],
        finish(`Recorded ${person}'s day off.`),
      ]);
    }
    return at([
      [call("report_progress", { message: `Marking ${person} off ${dayName}…` }), call("set_time_off", { person, day: off })],
      [call("report_progress", { message: `Finding cover for ${label(shift)}…` }), call("find_available", { shiftId: shift.id })],
      free[0] ? [call("assign_shift", { shiftId: shift.id, person: free[0] })] : [say(`${person} is off ${dayName}, but nobody is free for the ${shift.slot} shift.`)],
      free[0] ? [say(decided === "executed" ? `Done: ${person} is off ${dayName}, and ${free[0]} takes the ${shift.slot} shift.` : `${person} is off ${dayName}. ${outcome(shift, free[0])}`)] : finish(`Found nobody to cover ${label(shift)}.`),
      finish(`Recorded ${person}'s day off and covered ${label(shift)}.`),
    ]);
  }

  // "Find someone to swap Jonas's Tuesday evening": the best cover, which the engine may hold for the manager.
  if (/\b(swap|cover|someone|somebody|replace|fill|find)\b/i.test(text)) {
    const shift = shiftFor(named[0]);
    if (!shift) return at([[say(`Which shift? Say the day and morning or evening, e.g. "Jonas's Tuesday evening".`)], finish("Asked which shift.")]);
    return at([
      [call("report_progress", { message: `Finding someone for ${label(shift)}…` }), call("find_available", { shiftId: shift.id })],
      free[0] ? [call("assign_shift", { shiftId: shift.id, person: free[0] })] : [say(`Nobody is free for ${label(shift)}.`)],
      free[0] ? [say(outcome(shift, free[0]))] : finish(`Found nobody for ${label(shift)}.`),
      finish(decided === "proposed" ? `Proposed ${free[0]} for ${label(shift)}.` : `Handled ${label(shift)}.`),
    ]);
  }

  return at([
    [say(`I'm the scripted agent: try "Maria is out" or "Give Saturday evening to Lena". A real model takes anything.`)],
    finish("The scripted agent has no scenario for this request.", "failed"),
  ]);
}

/** The tool calls for the next model turn. */
export function scriptedStep({ systemPrompt: prompt, tools, turn, results }: ScriptInput): ToolCall[] {
  // New input came back from finish: handle its newest request as a run of its own, from the step reached since.
  const newAt = results.map((r) => r.name === "finish" && r.text.startsWith("Not finished:")).lastIndexOf(true);
  if (newAt >= 0) {
    const update = results[newAt]!;
    const latest = (field(update.text, "request") ?? "").split("\n\n").at(-1) ?? "";
    return scriptedStep({
      // The newest request first, then the run's own context, then the updated sections.
      systemPrompt: `## Context\n"request": ${JSON.stringify(latest)}\n${prompt}\n${update.text}`,
      tools,
      turn: turn - (update.turn ?? turn),
      results: results.slice(newAt + 1),
    });
  }
  // The shifts demo (examples/shifts): a café's week. Three requests, each following what the engine's policy decides.
  if (tools.includes("assign_shift") && tools.includes("find_available")) return shiftsStep(prompt, turn, results);
  if (tools.includes("create_file") && tools.includes("update_ticket")) return ticketWorkStep(prompt, turn, results);
  // The first tutorial (tutorials/1-hello-agent.ipynb): greet the guest by name, with what the app knows about them.
  if (tools.includes("say_hello")) {
    const [guestId, name, city] = ["id", "name", "from"].map((key) => field(prompt, key));
    const hello = [
      [call("say_hello", { guestId, message: `Hello ${name}, welcome! I hope the trip from ${city} was easy.` })],
      [call("finish", { outcome: "done", summary: `Said hello to ${name}.` })],
    ];
    return hello[Math.min(turn, hello.length - 1)]!;
  }
  // An interaction that says "A person tagged you on this <item>.": the tickets scenarios, else an honest answer.
  const tagged = /A person tagged you on this (\w+)\./.exec(prompt);
  if (tagged) {
    const item = tagged[1]!.replace(/_/g, " ");
    const own = tools.filter((t) => !["report_progress", "finish", "request_approval"].includes(t));
    // The tickets demo (examples/tickets, and the notebook): take the ticket, then hand it back;
    // or, by what the comment asks, propose closing it, or ask who reviews it first.
    if (tagged[1] === "ticket" && own.includes("update_ticket") && own.includes("comment_on_ticket")) {
      const ticketId = field(prompt, "id");
      // Back to whoever tagged the agent: the author of the last comment that tags it.
      const person = [...prompt.matchAll(/"author":\s*"([^"]+)",\s*"body":\s*"@agent/g)].at(-1)?.[1] ?? field(prompt, "assignee");
      // What the person asked: the last comment that tags the agent.
      const asked = [...prompt.matchAll(/"body":\s*"((?:[^"\\]|\\.)*@agent(?:[^"\\]|\\.)*)"/g)].at(-1)?.[1] ?? "";
      // "@agent close this": closing is the person's call, so the engine holds it as a proposal.
      if (/\bclose\b/i.test(asked)) {
        // What the engine's policy decided about the change: proposed (the demo's), executed or denied.
        // Read from the result text, which every harness passes on unchanged.
        const result = results.find((r) => r.name === "update_ticket")?.text ?? "Proposal";
        const decided = result.startsWith("Proposal") ? "proposed" : result.startsWith("Denied") || results.some((r) => r.name === "update_ticket" && r.isError) ? "denied" : "executed";
        const [said, summary] =
          decided === "executed" ? ["Closed, as you asked.", "Closed the ticket."]
          : decided === "proposed" ? [`Closing a ticket is yours to approve, ${person}: I've proposed it. Accept it on the ticket and it is done.`, "Proposed closing the ticket; it waits for your approval."]
          : [`I may not close tickets, ${person}, so I've left it as it is.`, "Could not close the ticket: the policy does not allow it."];
        const closing = [
          [call("report_progress", { message: "Asking to close the ticket…" }), call("update_ticket", { ticketId, status: "done" })],
          [call("comment_on_ticket", { ticketId, body: said })],
          [call("finish", { outcome: "done", summary })],
        ];
        return closing[Math.min(turn, closing.length - 1)]!;
      }
      // "@agent take this one, and ask me who should review it": ask first, then follow the answer.
      if (/\bask\b/i.test(asked)) {
        const REVIEWERS = ["Sam", "Alex"];
        const continuation = prompt.split("## Continuation")[1];
        // A harness that waits in the run gets the answer as the ask's result; one that ends the run gets it in a continuation run.
        const askedAt = results.findIndex((r) => r.name === "request_approval" && !r.isError && REVIEWERS.some((n) => r.text.includes(n)));
        const answer = askedAt >= 0 ? results[askedAt]!.text : continuation === undefined ? undefined : continuation.slice(Math.max(0, continuation.search(/answered/i)));
        if (answer === undefined) {
          const ask = [
            [call("update_ticket", { ticketId, status: "in_progress", assignee: "Agent" })],
            [call("request_approval", { question: "Who should review this when I'm done?", options: REVIEWERS })],
            [call("finish", { outcome: "needs_input", summary: "Took the ticket and asked who should review it." })],
          ];
          return ask[Math.min(turn, ask.length - 1)]!;
        }
        const reviewer = REVIEWERS.find((n) => answer.includes(n)) ?? person;
        const after = [
          [call("comment_on_ticket", { ticketId, body: `I'm the mocked model, so this is scripted: a real model would do the work here. Handing it to ${reviewer} for review, as you said.` })],
          [call("update_ticket", { ticketId, status: "in_review", assignee: reviewer })],
          [call("finish", { outcome: "done", summary: `Did the work and moved the ticket to in review for ${reviewer}.` })],
        ];
        // In the same run the ask took two turns (take the ticket, ask); a continuation run starts at 0.
        return after[Math.min(Math.max(0, askedAt >= 0 ? turn - 2 : turn), after.length - 1)]!;
      }
      const steps = [
        [call("update_ticket", { ticketId, status: "in_progress", assignee: "Agent" })],
        [call("report_progress", { message: "Reading the ticket…" })],
        [call("comment_on_ticket", { ticketId, body: `I'm the mocked model, so this is scripted: a real model would work on the ticket here, then hand it back to ${person}.` })],
        [call("update_ticket", { ticketId, status: "in_review", assignee: person })],
        [call("finish", { outcome: "done", summary: `Took the ticket, commented, and moved it to in review for ${person}.` })],
      ];
      return steps[Math.min(turn, steps.length - 1)]!;
    }
    // Show what was read: the item's title and description, when it has them.
    const title = field(prompt, "title");
    const description = field(prompt, "description")?.replace(/[.\s]+$/, "");
    const read = title ? ` "${title}"${description ? `: ${description}` : ""}` : "";
    const reply = [
      [call("report_progress", { message: `Reading the ${item}…` })],
      [call("finish", {
        outcome: "done",
        summary:
          `I read the ${item}${read}. I'm the mocked model, so I can't work out more than that` +
          `${own.length ? `; with a real model I would use ${own.join(", ")} for the changes you ask for` : ", and I have no tools to change it yet"}. For real answers, ${REAL_MODEL}.`,
      })],
    ];
    return reply[Math.min(turn, reply.length - 1)]!;
  }
  const threadId = field(prompt, "threadId");
  const request = field(prompt, "request") ?? "";
  const continuation = prompt.split("## Continuation")[1];
  // A harness that waits in the run returns the answer as the ask's tool result:
  // follow it, counting turns from the answer on.
  const askedAt = results.findIndex((r) => r.name === "request_approval" && (r.text.includes(REWRITE) || r.text.includes(FLAG)));
  const answeredInRun = askedAt >= 0;
  // The answer follows the word "answered"; the question before it is not the answer.
  const answer = answeredInRun
    ? results[askedAt]!.text
    : continuation === undefined ? "" : continuation.slice(Math.max(0, continuation.search(/answered/i)));
  // The ask took the first turn; the work after the answer starts at turn 0.
  const at = answeredInRun ? turn - 1 : turn;

  const unknownInteraction = [[call("finish", { outcome: "failed", summary: `Mocked model: no scenario for an interaction with the tools ${tools.join(", ")}. Add one in packages/client/src/worker/script.ts, or ${REAL_MODEL}.` })]];
  const unknownRequest = [
    [call("reply_to_thread", { threadId, body: `I'm the mocked model, so I only know the scripted demo: ${SCRIPTED}. To ask me anything else, ${REAL_MODEL}.` })],
    [call("finish", { outcome: "failed", summary: "The mocked model has no scenario for this request." })],
  ];
  const ask = [
    [
      call("report_progress", { message: "Checking how you want this handled…" }),
      call("request_approval", {
        question: "§7 and §12 set different liability caps. Should I rewrite both clauses to one year's fees, or just flag the inconsistency?",
        options: [REWRITE, FLAG],
      }),
    ],
    [call("finish", { outcome: "needs_input", summary: "Asked whether to rewrite §7 and §12 or only flag them." })],
  ];
  const flag = [
    [call("reply_to_thread", { threadId, body: "Flagged: §7 caps liability at 2x fees over 24 months, and §12 sets a separate 3x indemnity cap. I left the text as is." })],
    [call("finish", { outcome: "done", summary: "Flagged the inconsistency between §7 and §12." })],
  ];
  const outcome = editOutcome(results);
  const [finishedAs, summary] = summaries[outcome.status] ?? summaries.error!;
  const rewrite = [
    [call("report_progress", { message: "Reading §7 and §12…" }), call("read_document", { docId: "contract" })],
    [
      call("report_progress", { message: "Drafting edits to §7 and §12…" }),
      call("propose_edit", {
        docId: "contract",
        edits: [
          { find: S7_OLD, replace: S7_NEW, rationale: "Cap at one year's fees (the last 12 months), no multiples." },
          { find: S12_OLD, replace: S12_NEW, rationale: "Indemnities sit under the same cap as §7." },
        ],
      }),
    ],
    [call("reply_to_thread", { threadId, body: (replies[outcome.status] ?? replies.error!)(outcome.text) })],
    [call("finish", { outcome: finishedAs, summary })],
  ];

  const stepId = field(prompt, "stepId");
  if (tools.includes("submit_step") && stepId) return quoteStep(stepId, prompt, request, turn);


  // A follow-up comment in a thread: acknowledge it.
  if (threadId && tools.includes("reply_to_thread") && FOLLOW_UP.test(request)) {
    const acknowledge = [
      [call("reply_to_thread", { threadId, body: `Got your follow-up: "${request.replace(/^\s*@agent\s+/i, "")}". I'm the mocked model, so I can only acknowledge it.` })],
      [call("finish", { outcome: "done", summary: "Acknowledged the follow-up comment." })],
    ];
    return acknowledge[Math.min(turn, acknowledge.length - 1)]!;
  }

  // "@agent implement the first comment": act on the earliest comment that asks for a change to a passage.
  if (threadId && tools.includes("propose_edit") && /\b(implement|apply)\b/i.test(request) && /\bcomment\b/i.test(request) && !isQuestion(request)) {
    const script = implementStep(prompt, threadId, results);
    return script[Math.min(turn, script.length - 1)]!;
  }

  const script = !["read_document", "propose_edit", "reply_to_thread"].every((t) => tools.includes(t)) || !threadId
    ? unknownInteraction
    : field(prompt, "id") !== "contract" || !/\balign|liabilit|\bcap\b|playbook|indemn/i.test(request) || isQuestion(request)
      ? unknownRequest
      : /ask first/i.test(request) && continuation === undefined && !answeredInRun
        ? ask
        : answer.includes(FLAG)
          ? flag
          : rewrite;
  return script[Math.min(at, script.length - 1)]!;
}

const DESKS = { sku: "DSK-160", qty: 24, why: "Best price asked for: they compare two suppliers" };
const OFFER = [{ sku: "CHR-ERG", qty: 24, discount: 0 }, { sku: "SCR-ACU", qty: 6, discount: 0 }];
/** Net of the scripted offer with the desks at `discount` %: desks 24 × 1,190, chairs 24 × 640, screens 6 × 310. */
const offerNet = (discount: number) => (28_560 * (100 - discount)) / 100 + 15_360 + 1_860;
const euro = (n: number) => `€${n.toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;

/** A step of a quote (examples/quotes): the scripted Nordlys request, or an honest failure. */
function quoteStep(stepId: string, prompt: string, request: string, turn: number): ToolCall[] {
  const step = field(prompt, "step");
  const set = (name: string, value: string | null, source: string) => call("set_field", { stepId, field: name, value, source });
  const submit = (summary: string) => call("submit_step", { stepId, summary });
  const done = (summary: string) => call("finish", { outcome: "done", summary });
  const address = /delivery address is\s+(.+?)\.?$/i.exec(request.trim())?.[1];
  const discount = Number(/discount (?:to |at )?(\d+)\s*%/i.exec(request)?.[1] ?? NaN);
  const lines = (pct: number) => call("set_offer_lines", { stepId, lines: [{ ...DESKS, discount: pct }, ...OFFER] });
  const scripts: Record<string, ToolCall[][]> = {
    intake: address
      ? [[set("deliveryAddress", address, "Sam's comment")], [submit(`Added the delivery address from your comment: ${address}.`)], [done("Added the delivery address.")]]
      : [
          [
            call("report_progress", { message: "Reading the email…" }),
            set("company", "Nordlys Design AS", "email signature"),
            set("contact", "Maja Lindqvist, Office manager", "email signature"),
            set("email", "maja.lindqvist@nordlys.example", "email, From line"),
            set("phone", "+47 912 34 567", "email signature"),
          ],
          [
            set("deliveryAddress", null, "not in the email: they are moving to a new office in Oslo"),
            set("neededBy", "2027-03-01", "email: \"delivered by 1 March 2027\""),
            set("items", "24 sit-stand desks (160 cm)\n24 ergonomic chairs\n6 acoustic screens", "email, the list"),
          ],
          [submit("Filled the intake from Maja's email. The delivery address is missing: they are moving to a new office in Oslo, so please ask for it or add it in a comment.")],
          [done("Filled the intake; the delivery address is missing.")],
        ],
    offer: Number.isFinite(discount)
      ? [[lines(discount)], [submit(`Set the desk discount to ${discount}% as asked. Total ${euro(offerNet(discount))} excl. VAT.${discount > 15 ? " Over 15%, so Lena signs off too." : ""}`)], [done(`Desk discount set to ${discount}%.`)]]
      : [
          [call("report_progress", { message: "Matching the request to the catalogue…" }), lines(18)],
          [submit(`Offer: 24 sit-stand desks at 18% off (they asked for our best price on desks and compare two suppliers), 24 chairs and 6 acoustic screens at list price. Total ${euro(offerNet(18))} excl. VAT. The desk discount is over 15%, so Lena signs off too.`)],
          [done("Offer set; the desk discount needs Lena's sign-off.")],
        ],
    pdf: [
      [
        call("report_progress", { message: "Making the PDF…" }),
        call("make_pdf", {
          stepId,
          paymentTerms: "30 days net",
          validDays: 30,
          note: "Delivery to your new office in Oslo by 1 March 2027. We will confirm a delivery slot two weeks ahead.",
          email: {
            subject: "Your quote for office furniture - Fjord Office Supply",
            body: "Hi Maja,\n\nThank you for your request. Please find our quote attached: 24 sit-stand desks, 24 ergonomic chairs and 6 acoustic screens, delivered by 1 March 2027.\n\nThe quote is valid for 30 days. Let me know if you have any questions.\n\nBest regards,\nSam\nFjord Office Supply",
          },
        }),
      ],
      [submit("Made the quote PDF (30 days net, valid 30 days) and drafted the email to Maja.")],
      [done("Made the quote PDF and the email.")],
    ],
  };
  const known = /Nordlys/.test(prompt) && step && scripts[step] && !isQuestion(request);
  const script = known
    ? scripts[step!]!
    : [[call("finish", { outcome: "failed", summary: `I'm the mocked model, so I only know the scripted quote for the example email from Nordlys Design. To do anything else, ${REAL_MODEL}.` })]];
  return script[Math.min(turn, script.length - 1)]!;
}
