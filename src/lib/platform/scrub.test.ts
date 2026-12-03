import { describe, expect, it } from "vitest";
import { fingerprint, messageFingerprint, scrubMessage } from "./scrub";

/** Command centre §18.4 gates: no literal value survives a fingerprint; error messages keep no personal data. */
const CANARIES = ["Zephyrine Quillwort", "9876543210", "canary@verify.aarogya", "7f3c2a10-4b5e-4c6d-8e9f-0123456789ab", "CANARYDIAG", "411001", "2026-11-04", "123456789012"];

describe("fingerprint()", () => {
  it.each([
    [`SELECT * FROM "Person" WHERE "fullName" = 'Zephyrine Quillwort' AND phone = '9876543210'`, `SELECT * FROM "Person" WHERE "fullName" = ? AND phone = ?`],
    [`select id from "User" where email = 'canary@verify.aarogya' limit 10`, `select id from "User" where email = ? limit ?`],
    [`SELECT * FROM t WHERE id IN (1, 2, 3) AND pin = 411001`, `SELECT * FROM t WHERE id IN (?) AND pin = ?`],
    [`UPDATE "Problem" SET diagnosis = 'CANARYDIAG' WHERE id = $1`, `UPDATE "Problem" SET diagnosis = ? WHERE id = ?`],
    [`SELECT * FROM a WHERE x = 7f3c2a10-4b5e-4c6d-8e9f-0123456789ab AND at > '2026-11-04'`, `SELECT * FROM a WHERE x = ? AND at > ?`],
    [`SELECT col1, "Table2"."col3" FROM "Table2" WHERE flag = true`, `SELECT col1, "Table2"."col3" FROM "Table2" WHERE flag = ?`],
  ])("%s", (sql, want) => expect(fingerprint(sql)).toBe(want));
  it("never keeps a canary", () => {
    const sql = `INSERT INTO x VALUES ('Zephyrine Quillwort', 9876543210, 'canary@verify.aarogya', '7f3c2a10-4b5e-4c6d-8e9f-0123456789ab', 'CANARYDIAG', 411001, '2026-11-04', 123456789012)`;
    for (const c of CANARIES) expect(fingerprint(sql)).not.toContain(c);
  });
});

describe("scrubMessage()", () => {
  it("removes names, phones, emails, ids, tokens, quoted values and numbers", () => {
    const m = scrubMessage(`Patient Zephyrine Quillwort (phone +91 98765 43210, canary@verify.aarogya) id 7f3c2a10-4b5e-4c6d-8e9f-0123456789ab: diagnosis "CANARYDIAG" not found; token abcdefghijklmnopqrstuvwxyz012345; aadhaar 123456789012`);
    for (const c of [...CANARIES, "98765", "43210", "abcdefghijklmnopqrstuvwxyz012345"]) expect(m).not.toContain(c);
    expect(m).toContain("<name>");
  });
  it("hashes the scrubbed shape: the same shape with other values groups together", () => {
    expect(messageFingerprint("Timeout after 3000 ms for user 7f3c2a10-4b5e-4c6d-8e9f-0123456789ab")).toBe(messageFingerprint("Timeout after 5000 ms for user 11111111-2222-4333-8444-555555555555"));
  });
});
