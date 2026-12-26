/**
 * The app's Substation: every interaction exported from interactions.ts, the
 * app's API (its routes record people's changes into it), and the event log
 * next to the app data. The harness and the model come from the environment:
 * SUBSTATION_HARNESS (default pi), and SUBSTATION_MODEL or the first API key in this app's .env
 * (else the mocked model).
 */
import { Substation } from "@substation-ai/engine";
import { api } from "../server/api.js";
import { dataDir } from "../server/db.js";
import * as interactions from "./interactions.js";

export const station = new Substation({ interactions: Object.values(interactions), api, intent: new URL("./intent.yaml", import.meta.url), data: dataDir });
