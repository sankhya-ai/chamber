// Loaded before every test file (npm test: --import): a test that doesn't choose its own chamber
// folder gets an empty one, so none ever reads or writes the real ~/.chamber of whoever runs it.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.CHAMBER_HOME ||= mkdtempSync(join(tmpdir(), "chamber-test-home-"));
