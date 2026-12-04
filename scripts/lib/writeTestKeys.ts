/** Local tooling: the test-only keys the harness gives `next start` (src/lib/auth/mfaKeys.ts localTestKeys), written to a 0600 env file, never printed. */
import { writeFileSync } from "node:fs";
import { localTestKeys } from "../../src/lib/auth/mfaKeys";
writeFileSync(process.argv[2], Object.entries(localTestKeys()).map(([k, v]) => `export ${k}='${v}'`).join("\n") + "\n", { mode: 0o600 });
