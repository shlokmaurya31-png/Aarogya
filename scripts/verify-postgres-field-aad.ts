/**
 * Security wave 2 — every field-encrypted value is bound to its row (AES-GCM associated data: table, column, id).
 *
 *   F1  new values are written bound: an insurance card's numbers, an authenticator secret (pending and live)
 *   F2  a ciphertext copied to another row fails to decrypt: a card's member id onto another card, an authenticator
 *       secret onto another account (its code is refused, not a crash), an AI question onto another interaction
 *   F3  old-format values still read; the tool's dry run only counts; a partial run then a second run (resumable)
 *       re-seal them all; reads still work; the check finds none of ours left (any left are values whose key isn't in
 *       this process, reported, not hidden)
 *   F4  with FIELD_AAD_REQUIRED=1, an old-format value is refused
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt, verifyTotp } from "../src/lib/auth/totp";
import { sealWith, mfaKeyFor } from "../src/lib/auth/mfaKeys";
import { sharer } from "./lib/shareFixture";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
const athrows = async (f: () => Promise<unknown>) => { try { await f(); return false; } catch { return true; } };

async function main() {
  process.env.INSURANCE_CARD_KEY_VERSION = "1";
  process.env.INSURANCE_CARD_KEY_1 ??= randomBytes(32).toString("base64");
  process.env.AI_TEXT_KEY_VERSION ??= "1";
  process.env[`AI_TEXT_KEY_${process.env.AI_TEXT_KEY_VERSION}`] ??= randomBytes(32).toString("base64");
  const field = await import("../src/lib/crypto/field").catch(() => null);
  const { addCard, cardForEdit } = await import("../src/lib/insurance/cards");
  const { encryptCardValue, currentCardKey } = await import("../src/lib/insurance/cardCrypto");
  const { encryptText, decryptText, currentTextKey } = await import("../src/lib/rag/textCrypto");
  const aad = (t: string, c: string, id: string) => field?.fieldAad(t, c, id);
  const P = await sharer();
  const owner = { userId: P.userId };
  const card = (n: string) => ({ payerType: "PRIVATE_INSURER", payerName: "Gate AAD Insurance", planName: "Plan", memberId: `MBR${tag}${n}`, policyNumber: `POL${tag}${n}`, validFrom: "2026-01-01", validTo: "2027-12-31" });

  // ── F1 ──
  const a = await addCard(owner, card("A")), b = await addCard(owner, card("B"));
  const rowA = await prisma.insuranceCard.findUniqueOrThrow({ where: { id: a.id } });
  const u1 = await prisma.user.create({ data: { email: `aad-1-${tag}@verify.aarogya`, passwordHash: await hashPassword("x x x x"), role: "NURSE", displayName: "AAD 1" } });
  const u2 = await prisma.user.create({ data: { email: `aad-2-${tag}@verify.aarogya`, passwordHash: await hashPassword("x x x x"), role: "NURSE", displayName: "AAD 2" } });
  const s1 = base32Decode((await beginTotpEnrolment(u1.id)).secret);
  const pending = (await prisma.user.findUniqueOrThrow({ where: { id: u1.id } })).mfaTotpPending ?? "";
  await confirmTotpEnrolment(u1.id, hotp(s1, stepAt(Date.now())));
  const s2 = base32Decode((await beginTotpEnrolment(u2.id)).secret);
  await confirmTotpEnrolment(u2.id, hotp(s2, stepAt(Date.now())));
  const live1 = (await prisma.user.findUniqueOrThrow({ where: { id: u1.id } })).mfaTotpSecret ?? "";
  report("F1: new card numbers and authenticator secrets (pending and live) are written bound to their row",
    rowA.memberIdCipher.startsWith("v2.") && (rowA.policyCipher ?? "").startsWith("v2.") && pending.startsWith("v2.") && live1.startsWith("v2."),
    `card ${rowA.memberIdCipher.slice(0, 3)}/${(rowA.policyCipher ?? "").slice(0, 3)}, totp ${pending.slice(0, 3)}/${live1.slice(0, 3)}`);

  // ── F2 ──
  const rowB = await prisma.insuranceCard.findUniqueOrThrow({ where: { id: b.id } });
  const live2 = (await prisma.user.findUniqueOrThrow({ where: { id: u2.id } })).mfaTotpSecret;
  await prisma.insuranceCard.update({ where: { id: b.id }, data: { memberIdCipher: rowA.memberIdCipher, keyVersion: rowA.keyVersion } });
  const cardCopy = await athrows(() => cardForEdit(owner, b.id));
  const cardStill = (await cardForEdit(owner, a.id)).memberId?.toUpperCase() === `MBR${tag}A`.toUpperCase();
  await prisma.user.update({ where: { id: u2.id }, data: { mfaTotpSecret: live1, mfaLastStep: null } });
  await prisma.user.update({ where: { id: u1.id }, data: { mfaLastStep: null } });
  const totpCopy = await verifyTotp(u2.id, hotp(s1, stepAt(Date.now())));
  const totpOwn = await verifyTotp(u1.id, hotp(s1, stepAt(Date.now())));
  const tk = currentTextKey()!;
  const i1 = `aad-i1-${tag}`, i2 = `aad-i2-${tag}`;
  const q = encryptText("Gate: a private question", tk.key, aad("AiInteraction", "questionCiphertext", i1));
  const textCopy = throws(() => decryptText(q, tk.version, process.env, aad("AiInteraction", "questionCiphertext", i2)));
  const textOwn = !throws(() => decryptText(q, tk.version, process.env, aad("AiInteraction", "questionCiphertext", i1)));
  report("F2: a ciphertext copied to another row fails to decrypt (card number, authenticator secret, AI question); in place, it opens",
    !!field && cardCopy && cardStill && totpCopy === false && totpOwn && textCopy && textOwn,
    `card copy refused ${cardCopy}, own card ${cardStill}, totp copy ${totpCopy}, own totp ${totpOwn}, text copy refused ${textCopy}, own text ${textOwn}`);
  // Put back what F2 broke on purpose, so later gates (and the re-binding below) meet only readable rows.
  await prisma.insuranceCard.update({ where: { id: b.id }, data: { memberIdCipher: rowB.memberIdCipher } });
  await prisma.user.update({ where: { id: u2.id }, data: { mfaTotpSecret: live2, mfaLastStep: null } });

  // ── F3 ──
  if (!field) { report("F3: old values migrate", false, "no field module"); report("F4: old values refused when required", false, "no field module"); }
  else {
    const { countUnbound, rebindFieldEncryption } = await import("../src/lib/crypto/rebind");
    const ck = currentCardKey()!;
    const legacyCard = await addCard(owner, card("L"));
    await prisma.insuranceCard.update({ where: { id: legacyCard.id }, data: { memberIdCipher: encryptCardValue(`MBR${tag}L`, ck.key), policyCipher: encryptCardValue(`POL${tag}L`, ck.key), keyVersion: ck.version } });
    const u3 = await prisma.user.create({ data: { email: `aad-3-${tag}@verify.aarogya`, passwordHash: "x", role: "NURSE", displayName: "AAD 3", mfaTotpSecret: sealWith(s1, mfaKeyFor(1)), mfaTotpKeyVersion: 1, mfaEnabledAt: new Date() } });
    const oldReads = (await cardForEdit(owner, legacyCard.id)).memberId?.toUpperCase() === `MBR${tag}L`.toUpperCase() && (await verifyTotp(u3.id, hotp(s1, stepAt(Date.now()))));
    const before = await countUnbound();
    const dry = await rebindFieldEncryption({ dryRun: true });
    const stillOld = !(await prisma.insuranceCard.findUniqueOrThrow({ where: { id: legacyCard.id } })).memberIdCipher.startsWith("v2.");
    const partial = await rebindFieldEncryption({ batch: 1, maxBatches: 1 });
    const full = await rebindFieldEncryption({ batch: 50 });
    const ours = [(await prisma.insuranceCard.findUniqueOrThrow({ where: { id: legacyCard.id } })).memberIdCipher, (await prisma.insuranceCard.findUniqueOrThrow({ where: { id: legacyCard.id } })).policyCipher ?? "", (await prisma.user.findUniqueOrThrow({ where: { id: u3.id } })).mfaTotpSecret ?? ""];
    await prisma.user.update({ where: { id: u3.id }, data: { mfaLastStep: null } });
    const newReads = (await cardForEdit(owner, legacyCard.id)).memberId?.toUpperCase() === `MBR${tag}L`.toUpperCase() && (await verifyTotp(u3.id, hotp(s1, stepAt(Date.now() + 30_000))));
    const left = Object.values(full.remaining).reduce((x, y) => x + y, 0);
    report("F3: old values still read; a dry run only counts; a partial run then another re-seal them all (resumable); reads still work; nothing left but values whose key isn't here",
      oldReads && JSON.stringify(dry.remaining) === JSON.stringify(before) && stillOld && partial.batches === 1 && ours.every((c) => c.startsWith("v2.")) && newReads && left === full.failed,
      `dry ${JSON.stringify(dry.remaining)}, partial ${partial.rebound}, full ${full.rebound} (+${partial.rebound}), left ${left}, unopenable here ${full.failed}`);
    // ── F4 ──
    const legacy2 = await addCard(owner, card("M"));
    await prisma.insuranceCard.update({ where: { id: legacy2.id }, data: { memberIdCipher: encryptCardValue(`MBR${tag}M`, ck.key) } });
    process.env.FIELD_AAD_REQUIRED = "1";
    const refusedOld = await athrows(() => cardForEdit(owner, legacy2.id));
    const boundOk = (await cardForEdit(owner, legacyCard.id)).memberId?.toUpperCase() === `MBR${tag}L`.toUpperCase();
    delete process.env.FIELD_AAD_REQUIRED;
    report("F4: with FIELD_AAD_REQUIRED=1 an old-format value is refused; bound values read", refusedOld && boundOk, `old refused ${refusedOld}, bound ${boundOk}`);
  }

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
