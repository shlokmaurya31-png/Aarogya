import { describe, expect, it } from "vitest";
import { secretKinds } from "../scan-secrets";

/** RAG Phase 7: the secret scan finds real-looking secrets (built at runtime, so the repository holds none) and passes placeholders. */
const fake = (...parts: string[]) => parts.join("");
describe("the secret scan", () => {
  it("finds provider keys, tokens, private keys and remote database passwords", () => {
    expect(secretKinds(`key = "${fake("AKIA", "ABCDEFGHIJKLMNOP")}"`)).toContain("AWS access key");
    expect(secretKinds(fake("ANTHROPIC_API_KEY=sk-", "ant-api03-", "a".repeat(40)))).toContain("Anthropic key");
    expect(secretKinds(fake("token: gh", "p_", "B".repeat(36)))).toContain("GitHub token");
    expect(secretKinds(fake("-----BEGIN ", "PRIVATE KEY-----"))).toContain("private key");
    expect(secretKinds(fake("DATABASE_URL=postgresql://admin:", "S3cretPassw0rd", "@db.prod.example-host.net:5432/app"))).toContain("database URL with a password (non-local host)");
  });
  it("passes placeholders, local test credentials and test PEM inputs", () => {
    expect(secretKinds("DATABASE_URL=postgresql://postgres.<project-ref>:<db-password>@aws-0.pooler.supabase.com:6543/postgres")).toEqual([]);
    expect(secretKinds("postgresql://aarogya:aarogya@localhost:5432/aarogya_verify")).toEqual([]);
    expect(secretKinds(fake('"-----BEGIN PRIVATE KEY-----\\nX\\n-----END ', 'PRIVATE KEY-----"'))).toEqual([]);
  });
});
