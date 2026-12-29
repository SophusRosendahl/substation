/**
 * The terminal menu of `substation setup`: ↑ and ↓ move, Enter chooses, Ctrl+C stops. It has the look of the example
 * apps (examples/theme): dotted paper, and a white window with ink borders, a lined title bar and a hard shadow.
 */
export interface MenuOption {
  name: string;
  /** Shown in grey after the name. */
  note?: string;
}
type Input = Pick<NodeJS.ReadStream, "on" | "off" | "pause" | "resume" | "setRawMode">;
type Output = Pick<NodeJS.WriteStream, "write" | "columns"> & { getColorDepth?: () => number };

/** The theme's colours, each with the nearest of the 256 that older terminals have. */
const COLORS = {
  ink: ["28;26;23", 234],
  paper: ["253;252;248", 255],
  white: ["255;255;255", 231],
  light: ["214;205;186", 187],
  mid: ["111;102;86", 241],
  yellow: ["226;184;58", 178],
  green: ["31;122;63", 29],
} as const;
type Color = keyof typeof COLORS;
interface Span { text: string; color?: Color; on?: Color; bold?: boolean }

const LOGO = ["█▀ █ █ █▄▄ █▀ ▀█▀ ▄▀█ ▀█▀ █ █▀█ █▄ █", "▄█ █▄█ █▄█ ▄█  █  █▀█  █  █ █▄█ █ ▀█"];
const MARGIN = 2;

/** Paints lines for this terminal: on a sheet of paper, or plain where there are no colours (NO_COLOR too). */
function painter(output: Output) {
  const depth = output.getColorDepth?.() ?? 1;
  // One column short of the terminal, so no line wraps: the redraw counts lines.
  const width = Math.min((output.columns || 80) - 1, 76);
  const code = (color: Color, layer: 38 | 48) => (depth >= 24 ? `${layer};2;${COLORS[color][0]}` : `${layer};5;${COLORS[color][1]}`);
  const paint = ({ text, color = "ink", on = "paper", bold }: Span) => {
    if (depth >= 8) return `\x1b[${bold ? "1;" : ""}${code(color, 38)};${code(on, 48)}m${text}\x1b[0m`;
    return depth > 1 && on === "ink" && color !== "ink" ? `\x1b[7m${text}\x1b[0m` : text;
  };
  /** One line of the sheet: the spans, cut to fit, then paper with its dots. */
  const line = (...spans: Span[]) => {
    let used = 0;
    const cut = spans.map((s) => {
      const text = s.text.slice(0, Math.max(0, width - used));
      used += text.length;
      return { ...s, text };
    });
    const rest = Array.from({ length: width - used }, (_, i) => (depth >= 8 && (used + i) % 4 === 0 ? "·" : " ")).join("");
    return [...cut, { text: rest, color: "light" as const }].filter((s) => s.text).map(paint).join("");
  };
  return { width, line };
}

/** What setup opens with. The lines come one by one, as on a slow screen. */
export async function banner(output: Output = process.stdout): Promise<void> {
  const { line } = painter(output);
  const margin = { text: " ".repeat(MARGIN) };
  output.write("\n");
  for (const text of [line(), ...LOGO.map((l) => line(margin, { text: l })), line(margin, { text: "Your Agent OS in a Box", color: "mid" }), line()]) {
    output.write(`${text}\n`);
    await new Promise((done) => setTimeout(done, 60));
  }
}

/** Asks for one of `options`, the first one marked. Once chosen, the menu shrinks to the question and its answer. */
export function choose<T extends MenuOption>(question: string, options: T[], input: Input = process.stdin, output: Output = process.stdout): Promise<T> {
  const { width, line } = painter(output);
  const margin = { text: " ".repeat(MARGIN) };
  // Inside the window: without the margins, the two borders and the shadow.
  const inside = Math.max(8, width - 2 * MARGIN - 3);
  const names = Math.max(...options.map((o) => o.name.length));
  const edge: Span = { text: "┃", on: "white" };
  const shadow: Span = { text: "█", on: "ink" }; // ink on ink: no gaps between the lines
  /** A line of the window: the spans cut and padded to its width. */
  const row = (...spans: Span[]) => {
    let used = 0;
    const cut = spans.map((s) => {
      const text = s.text.slice(0, inside - used);
      used += text.length;
      return { on: "white" as const, ...s, text };
    });
    return line(margin, edge, ...cut, { text: " ".repeat(inside - used), on: "white" }, edge, shadow);
  };
  const rule = (from: string, to: string, ...after: Span[]) => line(margin, { text: `${from}${"━".repeat(inside)}${to}`, on: "white" }, ...after);
  const [left, right] = [" SETUP ", " Ctrl+C quits "];
  const option = (o: T, chosen: boolean) => {
    const on = chosen ? "ink" : "white";
    const name = `${o.name.padEnd(o.note ? names : 0)}  `;
    const note = (o.note ?? "").slice(0, Math.max(0, inside - 5 - name.length));
    return row(
      { text: " " },
      { text: chosen ? " ▶ " : "   ", color: "yellow", on },
      { text: name.slice(0, inside - 5), color: chosen ? "paper" : "ink", on, bold: true },
      { text: note.padEnd(Math.max(0, inside - 5 - name.length)), color: chosen ? "light" : "mid", on },
      { text: " " },
    );
  };
  let at = 0;
  let drawn = 0;
  const draw = (lines: string[]) => {
    // Back to the menu's first line, and clear from there.
    output.write(`${drawn ? `\x1b[${drawn}A` : ""}\x1b[J${lines.join("\n")}\n`);
    drawn = lines.length;
  };
  const menu = () => [
    rule("┏", "┓", { text: "▄" }),
    row({ text: "═", color: "light" }, { text: left, bold: true }, { text: "═".repeat(Math.max(0, inside - 2 - left.length - right.length)), color: "light" }, { text: right, color: "mid" }, { text: "═", color: "light" }),
    rule("┣", "┫", shadow),
    row(),
    row({ text: `  ${question}`, bold: true }),
    row(),
    ...options.map((o, i) => option(o, i === at)),
    row(),
    row({ text: "  ↑↓ move   Enter chooses", color: "mid" }),
    rule("┗", "┛", shadow),
    line({ text: " ".repeat(MARGIN + 1) }, { text: "▀".repeat(inside + 2) }),
    line(),
  ];
  return new Promise((resolve, reject) => {
    const close = () => {
      input.setRawMode(false);
      input.pause();
      input.off("data", onData);
      output.write("\x1b[?25h"); // the cursor again
    };
    const onData = (chunk: Buffer) => {
      for (const key of chunk.toString("utf8").match(/\x1b[[O][A-D]|[^]/g) ?? []) {
        if (/^\x1b[[O]A$/.test(key) || key === "k") at = (at + options.length - 1) % options.length;
        else if (/^\x1b[[O]B$/.test(key) || key === "j") at = (at + 1) % options.length;
        else if (key === "\r" || key === "\n") {
          draw([line(margin, { text: "■ ", color: "green" }, { text: `${question} `, color: "mid" }, { text: options[at]!.name, bold: true }), line()]);
          close();
          return resolve(options[at]!);
        } else if (key === "\x03") {
          close();
          return reject(new Error("cancelled"));
        }
      }
      draw(menu());
    };
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
    output.write("\x1b[?25l"); // no cursor while choosing
    draw(menu());
  });
}
