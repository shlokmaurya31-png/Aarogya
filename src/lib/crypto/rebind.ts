import { prisma } from "@/lib/db";
import { decryptText, encryptText, textKeyFor } from "@/lib/rag/textCrypto";
import { cardKeyFor, decryptCardValue, encryptCardValue } from "@/lib/insurance/cardCrypto";
import { mfaKeyFor, openMfaSecret, sealWith } from "@/lib/auth/mfaKeys";
import { BOUND_PREFIX, fieldAad } from "./field";

/**
 * Security wave 2: re-seal every stored field-encrypted value in the bound format (npm run crypto:rebind). Same key
 * version, same plaintext, now with its table, column and row id as associated data. Resumable: each pass takes the
 * next rows still in the old format (in id order, `batch` at a time) and changes each with compare-and-set, so a run
 * can stop anywhere and start again. `dryRun` only counts. `countUnbound` is the check (crypto:rebind:check).
 */
/** Rows whose value is set and not yet bound (a required column can't be null: no null test there). */
const REQUIRED = new Set(["memberIdCipher"]);
const unbound = (col: string) => (REQUIRED.has(col) ? { NOT: { [col]: { startsWith: BOUND_PREFIX } } } : { [col]: { not: null }, NOT: { [col]: { startsWith: BOUND_PREFIX } } });

export async function countUnbound(): Promise<Record<string, number>> {
  return {
    "AiInteraction.questionCiphertext": await prisma.aiInteraction.count({ where: unbound("questionCiphertext") }),
    "AiInteraction.answerCiphertext": await prisma.aiInteraction.count({ where: unbound("answerCiphertext") }),
    "InsuranceCard.memberIdCipher": await prisma.insuranceCard.count({ where: unbound("memberIdCipher") }),
    "InsuranceCard.policyCipher": await prisma.insuranceCard.count({ where: unbound("policyCipher") }),
    "User.mfaTotpSecret": await prisma.user.count({ where: unbound("mfaTotpSecret") }),
    "User.mfaTotpPending": await prisma.user.count({ where: unbound("mfaTotpPending") }),
  };
}

type Field = {
  name: string;
  load: (where: object, take: number) => Promise<{ id: string; value: string; version: number | null }[]>;
  reseal: (r: { id: string; value: string; version: number | null }, env: Record<string, string | undefined>) => string | null;
  save: (id: string, old: string, sealed: string) => Promise<number>;
};
const FIELDS: Field[] = [
  ...(["questionCiphertext", "answerCiphertext"] as const).map((col): Field => ({
    name: `AiInteraction.${col}`,
    load: async (where, take) => ((await prisma.aiInteraction.findMany({ where: { ...unbound(col), ...where }, orderBy: { id: "asc" }, take, select: { id: true, keyVersion: true, [col]: true } as never })) as unknown as Record<string, unknown>[]).map((r) => ({ id: r.id as string, value: r[col] as string, version: r.keyVersion as number | null })),
    reseal: (r, env) => { const key = r.version === null ? null : textKeyFor(r.version, env); return key ? encryptText(decryptText(r.value, r.version!, env), key, fieldAad("AiInteraction", col, r.id)) : null; },
    save: async (id, old, sealed) => (await prisma.aiInteraction.updateMany({ where: { id, [col]: old }, data: { [col]: sealed } })).count,
  })),
  ...(["memberIdCipher", "policyCipher"] as const).map((col): Field => ({
    name: `InsuranceCard.${col}`,
    load: async (where, take) => ((await prisma.insuranceCard.findMany({ where: { ...unbound(col), ...where }, orderBy: { id: "asc" }, take, select: { id: true, keyVersion: true, [col]: true } as never })) as unknown as Record<string, unknown>[]).map((r) => ({ id: r.id as string, value: r[col] as string, version: r.keyVersion as number })),
    reseal: (r, env) => { const key = cardKeyFor(r.version!, env); return key ? encryptCardValue(decryptCardValue(r.value, r.version!, env), key, fieldAad("InsuranceCard", col, r.id)) : null; },
    save: async (id, old, sealed) => (await prisma.insuranceCard.updateMany({ where: { id, [col]: old }, data: { [col]: sealed } })).count,
  })),
  ...([["mfaTotpSecret", "mfaTotpKeyVersion"], ["mfaTotpPending", "mfaTotpPendingKeyVersion"]] as const).map(([col, ver]): Field => ({
    name: `User.${col}`,
    load: async (where, take) => ((await prisma.user.findMany({ where: { ...unbound(col), ...where }, orderBy: { id: "asc" }, take, select: { id: true, [col]: true, [ver]: true } as never })) as unknown as Record<string, unknown>[]).map((r) => ({ id: r.id as string, value: r[col] as string, version: r[ver] as number | null })),
    reseal: (r, env) => sealWith(openMfaSecret(r.value, r.version, env), mfaKeyFor(r.version, env), fieldAad("User", "mfaTotp", r.id)),
    save: async (id, old, sealed) => (await prisma.user.updateMany({ where: { id, [col]: old }, data: { [col]: sealed } })).count,
  })),
];

/** `failed`: values this process can't open (their key isn't configured here); they stay as they are, and are reported. */
export async function rebindFieldEncryption(opts: { dryRun?: boolean; batch?: number; maxBatches?: number; env?: Record<string, string | undefined> } = {}): Promise<{ rebound: number; failed: number; batches: number; remaining: Record<string, number> }> {
  const env = { ...(opts.env ?? process.env), FIELD_AAD_REQUIRED: "0" }; // the old format is what this reads
  const batch = Math.max(1, Math.min(1000, opts.batch ?? 200));
  let rebound = 0, failed = 0, batches = 0;
  if (opts.dryRun) return { rebound, failed, batches, remaining: await countUnbound() };
  for (const f of FIELDS) {
    let cursor = "";
    while (opts.maxBatches === undefined || batches < opts.maxBatches) {
      const rows = await f.load(cursor ? { id: { gt: cursor } } : {}, batch);
      if (!rows.length) break;
      batches += 1;
      for (const r of rows) {
        cursor = r.id;
        let sealed: string | null = null;
        try { sealed = f.reseal(r, env); } catch { sealed = null; }
        if (!sealed) { failed += 1; continue; }
        rebound += await f.save(r.id, r.value, sealed);
      }
    }
  }
  return { rebound, failed, batches, remaining: await countUnbound() };
}
