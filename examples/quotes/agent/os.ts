/**
 * The app's agentic OS: every interaction exported from interactions.ts, the
 * app's API (its routes record people's changes into it), and the event log
 * next to the app data. The harness and the model come from the environment:
 * AGENTOS_HARNESS (default pi), and AGENTOS_MODEL or the first API key in this app's .env
 * (else the mocked model).
 */
import { agentos } from "@agentos/engine";
import { api } from "../server/api.js";
import { dataDir } from "./db.js";
import * as interactions from "./interactions.js";

export const os = agentos({ interactions: Object.values(interactions), api, data: dataDir });
