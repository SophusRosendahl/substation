/**
 * The app's own HTTP API and production server, so an app writes routes, not
 * a router. agentos does not mediate this traffic: it is the app's API, next
 * to the engine's.
 *
 *   // server/api.ts
 *   export const api = appApi({
 *     "GET /quotes/:id": ({ params }) => flows.get(params.id),
 *     "POST /quotes": async ({ req, body }) => quotes.start(engine, await body(flowInput), userOf(req)),
 *   });
 *
 *   // server.ts
 *   serveApp({ engine, api, dist: path.join(import.meta.dirname, "dist") });
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import type { z } from "zod";
import { formatZodError, type EventInput, type LogEvent } from "@agentos/core";
import type { Engine } from "./engine.js";
import { createHandler, readJson, type HandlerOptions } from "./http.js";

/** Where an API records people's changes: the AgentOS serving it (or an engine). */
export interface EventLog {
  record(event: EventInput): Promise<LogEvent>;
}

export interface RouteContext {
  req: IncomingMessage;
  /** Write to it directly for a response that is not JSON (a PDF, a file); then return nothing. */
  res: ServerResponse;
  /** The `:name` segments of the route's path, decoded. */
  params: Record<string, string>;
  /** The JSON body, checked with `schema`. Failures answer 400 with the zod issues and the fields to send. */
  body<T>(schema: z.ZodType<T>): Promise<T>;
  /**
   * The agentic OS serving this API: `os.record(event)` records a person's
   * change after the route saved it, and the kits' doors take it
   * (`comments.post(os, input, user)`).
   */
  os: EventLog;
}
/** A route's handler. What it returns is sent as JSON; an error with a numeric `status` answers with that status. */
export type Route = (ctx: RouteContext) => unknown;
/** Routes by `"METHOD /path/:param"`, relative to the API's prefix. */
export type Routes = Record<`${"GET" | "POST" | "PUT" | "PATCH" | "DELETE"} /${string}`, Route>;

export interface AppApi {
  (req: IncomingMessage, res: ServerResponse, next?: () => void): Promise<void>;
  /** Where the API is mounted, e.g. `/api`. */
  readonly prefix: string;
  /** The routes, as written: `GET /tickets/:id`, relative to the prefix. */
  readonly routes: readonly string[];
  /**
   * Calls a route in process, without HTTP, and returns what it returns: e.g.
   * a resolver reading `request("GET", "/tickets/t_1")`. The path is relative
   * to the prefix. Throws the route's error, or an HttpError 404 naming the
   * routes. A route that writes its own response (a file) cannot be called so.
   */
  request(method: string, path: string, body?: unknown): Promise<unknown>;
  /** Connects the API to the event log its routes record into (`ctx.os`). AgentOS does this for the API it is given. */
  attach(log: EventLog): void;
}

/** An error the app throws for a bad request; any error with a numeric `status` works the same. */
export class HttpError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "HttpError";
  }
}

const statusOf = (err: unknown) => (typeof (err as { status?: unknown })?.status === "number" ? (err as { status: number }).status : 500);
/** `{ title, request }` for a zod object, so a validation error says what to send. */
const shapeOf = (schema: z.ZodType) => {
  const keys = Object.keys((schema as { shape?: object }).shape ?? {});
  return keys.length ? `{ ${keys.join(", ")} }` : "a JSON body";
};

export function appApi(routes: Routes, { prefix = "/api" }: { prefix?: string } = {}): AppApi {
  const table = Object.entries(routes).map(([key, handle]) => {
    const [method, pattern] = key.split(" ") as [string, string];
    const names: string[] = [];
    const source = pattern.replace(/\/$/, "").replace(/:(\w+)/g, (_, name: string) => (names.push(name), "([^/]+)"));
    return { method, re: new RegExp(`^${source}/?$`), names, handle: handle as Route, label: `${method} ${prefix}${pattern}` };
  });
  const listed = table.map((r) => r.label).join(", ");
  let attached: EventLog | undefined;
  const os: EventLog = {
    record: (event) => {
      if (!attached) throw new HttpError("This API is not served by agentos yet, so its routes cannot record changes: pass it to new AgentOS({ api }).", 500);
      return attached.record(event);
    },
  };
  const send = (res: ServerResponse, status: number, body: unknown) =>
    void res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body ?? null));

  const api = async (req: IncomingMessage, res: ServerResponse, next?: () => void) => {
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://local");
    } catch {
      // Not a URL this API could have a route for (e.g. "//").
      if (next) return next();
      return send(res, 400, { error: `${req.url} is not a valid path. Routes: ${listed}.` });
    }
    if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) {
      return next ? next() : send(res, 404, { error: `Not found. The app's API is under ${prefix}: ${listed}.` });
    }
    const method = req.method ?? "GET";
    const sub = url.pathname.slice(prefix.length);
    try {
      const route = table.find((r) => r.method === method && r.re.test(sub));
      if (!route) throw new HttpError(`No route ${method} ${url.pathname}. Routes: ${listed}.`, 404);
      const found = route.re.exec(sub)!;
      let params: Record<string, string>;
      try {
        params = Object.fromEntries(route.names.map((name, i) => [name, decodeURIComponent(found[i + 1]!)]));
      } catch {
        throw new HttpError("The path is not valid percent-encoding. Encode ids with encodeURIComponent.");
      }
      // A JSON content type keeps other sites from posting here with a plain form. Browsers let
      // another site send only GET and POST without asking first, so POST needs it even with no body.
      const json = /^application\/json\b/i.test(req.headers["content-type"] ?? "");
      const unsupported = () => new HttpError("Send the request with Content-Type: application/json (and a JSON body, {} if it needs none).", 415);
      if (method === "POST" && !json) throw unsupported();
      const body = async <T>(schema: z.ZodType<T>): Promise<T> => {
        if (!json) throw unsupported();
        const parsed = schema.safeParse(await readJson(req));
        if (!parsed.success) throw new HttpError(`${formatZodError(parsed.error)}. Send ${shapeOf(schema)}.`);
        return parsed.data;
      };
      const result = await route.handle({ req, res, params, body, os });
      if (!res.headersSent) send(res, 200, result);
    } catch (err) {
      if (res.headersSent) return void res.end();
      req.resume();
      send(res, statusOf(err), { error: (err as Error)?.message ?? String(err) });
    }
  };
  const request = async (method: string, path: string, input?: unknown) => {
    const sub = path.split("?")[0]!;
    const route = table.find((r) => r.method === method && r.re.test(sub));
    if (!route) throw new HttpError(`No route ${method} ${prefix}${sub}. Routes: ${listed}.`, 404);
    const found = route.re.exec(sub)!;
    const params = Object.fromEntries(route.names.map((name, i) => [name, decodeURIComponent(found[i + 1]!)]));
    const req = { method, url: `${prefix}${path}`, headers: {} } as IncomingMessage;
    const res = new Proxy({} as ServerResponse, {
      get: (_, key) => (key === "headersSent" ? false : () => {
        throw new HttpError(`${method} ${prefix}${sub} writes its own response, so it cannot be called in process. Call the app function it uses instead.`, 500);
      }),
    });
    const body = async <T>(schema: z.ZodType<T>): Promise<T> => {
      const parsed = schema.safeParse(input ?? {});
      if (!parsed.success) throw new HttpError(`${formatZodError(parsed.error)}. Send ${shapeOf(schema)}.`);
      return parsed.data;
    };
    return route.handle({ req, res, params, body, os });
  };
  return Object.assign(api, { prefix, routes: Object.keys(routes), request, attach: (log: EventLog) => void (attached = log) });
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

export interface ServeAppOptions {
  engine: Engine;
  /** The app's API (`appApi`), if it has one. */
  api?: AppApi;
  /** The web build (`vite build` output). Paths that are not files get its index.html, so client-side routes work. */
  dist: string;
  /** Default: PORT, else 3000. */
  port?: number;
  /** The address to listen on. Default: HOST, else "localhost", so only this machine reaches the server. */
  host?: string;
  /** Who is calling the engine (see `createHandler`). Set it before `host` lets anyone else reach the server. */
  identify?: HandlerOptions["identify"];
}

/**
 * The production server: the engine under `/agentos`, the app's API and the
 * web build, in one `node:http` server. Run the harness worker separately,
 * pointing AGENTOS_URL at `http://<host>:<port>/agentos`.
 */
export function serveApp({ engine, api, dist, port = Number(process.env.PORT ?? 3000), host = process.env.HOST || "localhost", identify }: ServeAppOptions): Server {
  const root = path.resolve(dist);
  const index = path.join(root, "index.html");
  if (!existsSync(index)) throw new Error(`No web build in ${root}. Run npm run build first (or npm run dev for development).`);
  const agentos = createHandler(engine, identify ? { identify } : {});
  warnIfOpen(host, identify);
  api?.attach(engine);
  const assets = staticFiles(root);
  const server = createServer((req, res) => {
    void agentos(req, res, () => (api ? void api(req, res, () => assets(req, res)) : assets(req, res))).catch(() => res.headersSent || res.writeHead(500).end());
  });
  return server.listen(port, host, () => {
    const { port: actual } = server.address() as { port: number };
    console.log(`On http://localhost:${actual}; start the worker with AGENTOS_URL=http://localhost:${actual}/agentos`);
  });
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1"]);

/** Says so when the engine is reachable from other machines with no `identify`: anyone could then approve, claim runs and call tools. */
export function warnIfOpen(host: string, identify: unknown): void {
  if (identify || LOOPBACK.has(host)) return;
  console.warn(`[agentos] Listening on ${host} with no identify: anyone who can reach this server can approve proposals, claim runs and call tools as the agent. Pass identify (who is calling, from your session cookie and AGENTOS_TOKEN), or listen on localhost.`);
}

/** Serves a web build: files from `root`, and its index.html for any other path, so client-side routes work. */
export function staticFiles(root: string) {
  const index = path.join(root, "index.html");
  return (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(405).end();
    let file = index;
    try {
      file = path.join(root, decodeURIComponent(new URL(req.url ?? "/", "http://local").pathname));
    } catch {
      // not a file path: the app's index.html
    }
    if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) file = index;
    const immutable = path.relative(root, file).startsWith(`assets${path.sep}`);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache" });
    if (req.method === "HEAD") return void res.end();
    // A file that cannot be read after all (removed, no permission) ends the response instead of the process.
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  };
}
