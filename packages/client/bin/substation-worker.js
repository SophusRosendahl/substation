#!/usr/bin/env node
// The `substation-worker` command: a committed file, so npm links it before the build creates dist/.
import "../dist/worker/index.js";
