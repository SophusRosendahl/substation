/**
 * The app's agentic OS: every interaction exported from interactions.ts, the
 * app's API, and the event log in data/. The harness and the model come from
 * the environment: SUBSTATION_HARNESS (default pi), and SUBSTATION_MODEL or the
 * first API key in this app's .env (else the mocked model).
 */
import { AgentOS } from "@substation-ai/engine";
import { api } from "../server/api.js";
import * as interactions from "./interactions.js";

export const os = new AgentOS({ interactions: Object.values(interactions), api, intent: new URL("./intent.yaml", import.meta.url) });
