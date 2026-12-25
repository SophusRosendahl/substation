/**
 * The app's own API (appApi), and Substation serving it in production with the
 * engine and the web build, on real servers. Every test closes its server.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import { Substation, appApi, HttpError } from "../src/index.js";

const notes = new Map([["n1", { id: "n1", title: "First" }]]);
const api = appApi({
  "GET /notes": () => [...notes.values()],
  "GET /notes/:id": ({ params }) => notes.get(params.id!) ?? fail(`No note ${params.id}.`, 404),
  "POST /notes": async ({ body }) => {
    const { title } = await body(z.object({ title: z.string().min(1) }));
    return { id: "n2", title };
  },
  "DELETE /notes/:id": ({ params }) => ({ deleted: params.id }),
  "PATCH /notes/:id": async ({ body }) => body(z.object({ title: z.string() })),
  "GET /notes/:id/file": ({ params, res }) => void res.writeHead(200, { "content-type": "text/plain" }).end(`file of ${params.id}`),
  "GET /boom": () => {
    throw new Error("broke");
  },
});
function fail(message: string, status: number): never {
  throw new HttpError(message, status);
}

async function listening(t: TestContext, server: Server, close?: () => void) {
  // `listening` is true before the event fires: wait for the event, or a turn after it.
  await new Promise((r) => (server.listening ? setImmediate(r) : server.once("listening", r)));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    close?.();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("appApi: routes with params, JSON in and out, errors that say what to send", async (t) => {
  const base = await listening(t, createServer((req, res) => api(req, res)).listen(0, "127.0.0.1"));
  const json = (res: Response) => res.json() as Promise<any>;

  assert.deepEqual(await json(await fetch(`${base}/api/notes`)), [{ id: "n1", title: "First" }]);
  assert.deepEqual(await json(await fetch(`${base}/api/notes/n1/`)), { id: "n1", title: "First" });
  assert.equal(await (await fetch(`${base}/api/notes/n1/file`)).text(), "file of n1");

  const missing = await fetch(`${base}/api/notes/n9`);
  assert.equal(missing.status, 404);
  assert.equal((await json(missing)).error, "No note n9.");

  const post = (body: string, type = "application/json") => fetch(`${base}/api/notes`, { method: "POST", headers: { "content-type": type }, body });
  assert.deepEqual(await json(await post(JSON.stringify({ title: "Second" }))), { id: "n2", title: "Second" });
  const invalid = await post(JSON.stringify({ title: "" }));
  assert.equal(invalid.status, 400);
  assert.match((await json(invalid)).error, /title.*Send \{ title \}/s);
  assert.equal((await post("title=x", "application/x-www-form-urlencoded")).status, 415);
  // DELETE, PATCH and PUT need no content type when they send no body: other sites cannot send them unasked.
  assert.deepEqual(await json(await fetch(`${base}/api/notes/n1`, { method: "DELETE" })), { deleted: "n1" });
  assert.equal((await fetch(`${base}/api/notes/n1`, { method: "PATCH", body: "{}" })).status, 415);

  const noRoute = await fetch(`${base}/api/nope`, { method: "DELETE" });
  assert.equal(noRoute.status, 404);
  assert.match((await json(noRoute)).error, /No route DELETE \/api\/nope\. Routes: GET \/api\/notes, GET \/api\/notes\/:id/);
  assert.equal((await fetch(`${base}/elsewhere`)).status, 404);

  const boom = await fetch(`${base}/api/boom`);
  assert.equal(boom.status, 500);
  assert.equal((await json(boom)).error, "broke");
});

test("appApi: calls next for paths outside its prefix", async (t) => {
  const base = await listening(t, createServer((req, res) => api(req, res, () => res.end("next"))).listen(0, "127.0.0.1"));
  assert.equal(await (await fetch(`${base}/apiary`)).text(), "next");
});

/** A port nothing listens on. */
const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

/** NODE_ENV=production and no worker, for this test only. */
function production(t: TestContext) {
  const saved = { NODE_ENV: process.env.NODE_ENV, SUBSTATION_WORKER: process.env.SUBSTATION_WORKER };
  process.env.NODE_ENV = "production";
  process.env.SUBSTATION_WORKER = "off";
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("Substation in production: the engine, the app's API and the web build on one server, on localhost", async (t) => {
  const app = mkdtempSync(path.join(tmpdir(), "substation-app-"));
  mkdirSync(path.join(app, "dist", "assets"), { recursive: true });
  writeFileSync(path.join(app, "dist", "index.html"), "<!doctype html><title>app</title>");
  writeFileSync(path.join(app, "dist", "assets", "app.js"), "console.log(1)");
  production(t);
  t.mock.method(console, "log", () => {});
  const system = new Substation({ api, data: path.join(app, "data") });
  const port = await freePort();
  t.after(async () => {
    await system.stop();
    rmSync(app, { recursive: true, force: true });
  });
  await system.serve({ app, port, host: "127.0.0.1" });
  const base = `http://127.0.0.1:${port}`;

  assert.equal((await fetch(`${base}/substation/runs?target=doc:d1`)).status, 200);
  assert.deepEqual(await (await fetch(`${base}/api/notes/n1`)).json(), { id: "n1", title: "First" });

  const asset = await fetch(`${base}/assets/app.js`);
  assert.equal(await asset.text(), "console.log(1)");
  assert.equal(asset.headers.get("content-type"), "text/javascript");
  assert.match(asset.headers.get("cache-control") ?? "", /immutable/);

  // Client-side routes and paths outside dist get the app's index.html.
  for (const route of ["/docs/d1", "/..%2f..%2fetc%2fpasswd", "/%zz"]) {
    const page = await fetch(`${base}${route}`);
    assert.equal(await page.text(), "<!doctype html><title>app</title>", route);
    assert.equal(page.headers.get("cache-control"), "no-cache");
  }
  assert.equal((await fetch(`${base}/docs`, { method: "POST" })).status, 405);

  // A request line that is not a URL ("//") gets the page, and the server keeps running.
  const status = await new Promise<number>((resolve, reject) => request({ host: "127.0.0.1", port, path: "//" }, (res) => (res.resume(), resolve(res.statusCode ?? 0))).on("error", reject).end());
  assert.equal(status, 200);
  assert.equal((await fetch(`${base}/api/notes/n1`)).status, 200);

  // In production an @agent on a change nothing handles starts nothing: only the app's own interactions run.
  const event = { artifact: "note:n1", change: "commented", actor: { kind: "human", id: "u_1" }, meta: { mentionsAgent: true } };
  assert.equal((await fetch(`${base}/substation/events`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(event) })).status, 200);
  assert.deepEqual(await (await fetch(`${base}/substation/runs?target=note:n1`)).json(), []);
});

test("Substation in production: says to build first when there is no web build", async (t) => {
  production(t);
  const app = mkdtempSync(path.join(tmpdir(), "substation-app-"));
  const system = new Substation({ data: path.join(app, "data") });
  t.after(async () => {
    await system.stop();
    rmSync(app, { recursive: true, force: true });
  });
  await assert.rejects(system.serve({ app, port: await freePort() }), /Run npm run build first/);
});

test("Substation without a front end: serve() runs the engine and the API, and events() reads the log", async (t) => {
  t.mock.method(console, "log", () => {});
  const saved = process.env.SUBSTATION_WORKER;
  process.env.SUBSTATION_WORKER = "off";
  const data = mkdtempSync(path.join(tmpdir(), "substation-headless-"));
  const station = new Substation({ api, data });
  t.after(async () => {
    await station.stop();
    rmSync(data, { recursive: true, force: true });
    if (saved === undefined) delete process.env.SUBSTATION_WORKER;
    else process.env.SUBSTATION_WORKER = saved;
  });
  const port = await freePort();
  await station.serve({ port, host: "127.0.0.1" });
  const base = `http://127.0.0.1:${port}`;
  assert.deepEqual(await (await fetch(`${base}/api/notes/n1`)).json(), { id: "n1", title: "First" });
  assert.equal((await fetch(`${base}/substation/runs?target=note:n1`)).status, 200);
  const page = await fetch(base);
  assert.equal(page.status, 404);
  assert.match(await page.text(), /station\.serve\(\{ app \}\)/);

  const actor = { kind: "human", id: "u_1", name: "Sam" } as const;
  await station.record({ artifact: "note:n1", change: "updated", actor });
  await station.record({ artifact: "note:n2", change: "updated", actor });
  assert.deepEqual((await station.events()).map((e) => e.artifact), ["note:n1", "note:n2"]);
  assert.deepEqual((await station.events("note:n2")).map((e) => e.artifact), ["note:n2"]);
});
