import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { resolveEffectiveInternal } from "@/lib/config/resolver";
import { emitDomainEvent } from "@/lib/events/emit";

/**
 * RAG Phase 6a, decision 3b — a daily token budget per person for
 * patient-facing AI requests (explain my report, the health timeline,
 * pre-visit questions, the portal assistant), beside the facility budget
 * staff requests have (tokenBudget.ts).
 *
 *   the budget   `ai.person_daily_token_budget`, default 200,000 model tokens
 *                (input and output) over a rolling 24 hours. Platform-only:
 *                only a platform administrator may set it, per organisation,
 *                through the configuration API, which drafts, publishes,
 *                audits and keeps the ledger. A person linked to several
 *                organisations gets the lowest of their budgets.
 *   whose        the Person the request is about: a household proxy's
 *                requests count against the member they act for, never
 *                against the proxy (AiInteraction.personId is the subject;
 *                the proxy is the userId).
 *   at 100%      every model call for that person is refused (429
 *                PERSON_TOKEN_BUDGET) with a message in the reader's language,
 *                and one `AiPersonTokenBudgetReached` event per person per 24
 *                hours records it (counts only). Answers that use no model
 *                (Tier 0 from the records, "no record" before the model, the
 *                safety refusals) are never blocked.
 *
 * Staff requests are not counted here, even when they are about the same
 * person: they have the facility's budget.
 */
export const PERSON_TOKEN_BUDGET_KEY = "ai.person_daily_token_budget";
export const DEFAULT_PERSON_DAILY_TOKEN_BUDGET = 200_000;
const WINDOW_MS = 86_400_000;

/** The message at 100%, in the app's eleven languages (no facts; pending native-speaker review). Neutral, so it reads right for a proxy too. */
export const PERSON_TOKEN_BUDGET_MESSAGES: Record<string, string> = {
  en: "The AI allowance for this person's last 24 hours has been used. Answers that need the AI are paused and will return within 24 hours. Records, reports and the care team are still available.",
  hi: "इस व्यक्ति के पिछले 24 घंटों की एआई सीमा पूरी हो गई है। एआई वाले उत्तर अभी रुके हैं और 24 घंटे के भीतर फिर मिलेंगे। रिकॉर्ड, रिपोर्ट और देखभाल टीम अब भी उपलब्ध हैं।",
  mr: "या व्यक्तीची मागील 24 तासांची एआय मर्यादा पूर्ण झाली आहे. एआयची उत्तरे सध्या थांबली आहेत आणि 24 तासांत पुन्हा मिळतील. नोंदी, अहवाल आणि उपचार टीम अजूनही उपलब्ध आहेत.",
  bn: "এই ব্যক্তির গত 24 ঘণ্টার এআই সীমা শেষ হয়েছে। এআই-এর উত্তর এখন বন্ধ আছে এবং 24 ঘণ্টার মধ্যে আবার পাওয়া যাবে। রেকর্ড, রিপোর্ট ও চিকিৎসা দল এখনও উপলব্ধ।",
  ta: "இந்த நபரின் கடந்த 24 மணி நேர AI வரம்பு முடிந்துவிட்டது. AI பதில்கள் இப்போது நிறுத்தப்பட்டுள்ளன, 24 மணி நேரத்திற்குள் மீண்டும் கிடைக்கும். பதிவுகள், அறிக்கைகள் மற்றும் சிகிச்சைக் குழு இன்னும் கிடைக்கின்றன.",
  te: "ఈ వ్యక్తి గత 24 గంటల AI పరిమితి పూర్తయింది. AI సమాధానాలు ప్రస్తుతం ఆగిపోయాయి, 24 గంటల్లో మళ్లీ అందుబాటులోకి వస్తాయి. రికార్డులు, నివేదికలు మరియు చికిత్స బృందం ఇంకా అందుబాటులో ఉన్నాయి.",
  kn: "ಈ ವ್ಯಕ್ತಿಯ ಕಳೆದ 24 ಗಂಟೆಗಳ AI ಮಿತಿ ಮುಗಿದಿದೆ. AI ಉತ್ತರಗಳು ಈಗ ನಿಂತಿವೆ, 24 ಗಂಟೆಗಳೊಳಗೆ ಮತ್ತೆ ಲಭ್ಯವಾಗುತ್ತವೆ. ದಾಖಲೆಗಳು, ವರದಿಗಳು ಮತ್ತು ಚಿಕಿತ್ಸಾ ತಂಡ ಇನ್ನೂ ಲಭ್ಯವಿದೆ.",
  ml: "ഈ വ്യക്തിയുടെ കഴിഞ്ഞ 24 മണിക്കൂറിലെ AI പരിധി കഴിഞ്ഞു. AI ഉത്തരങ്ങൾ ഇപ്പോൾ നിർത്തിവച്ചിരിക്കുന്നു, 24 മണിക്കൂറിനുള്ളിൽ വീണ്ടും ലഭ്യമാകും. രേഖകളും റിപ്പോർട്ടുകളും ചികിത്സാ സംഘവും ഇപ്പോഴും ലഭ്യമാണ്.",
  gu: "આ વ્યક્તિની છેલ્લા 24 કલાકની AI મર્યાદા પૂરી થઈ ગઈ છે. AI જવાબો હાલ બંધ છે અને 24 કલાકમાં ફરી મળશે. રેકોર્ડ, રિપોર્ટ અને સારવાર ટીમ હજુ ઉપલબ્ધ છે.",
  or: "ଏହି ବ୍ୟକ୍ତିଙ୍କ ଗତ 24 ଘଣ୍ଟାର AI ସୀମା ସରିଯାଇଛି। AI ଉତ୍ତର ବର୍ତ୍ତମାନ ବନ୍ଦ ଅଛି ଏବଂ 24 ଘଣ୍ଟା ମଧ୍ୟରେ ପୁଣି ମିଳିବ। ରେକର୍ଡ, ରିପୋର୍ଟ ଏବଂ ଚିକିତ୍ସା ଦଳ ଏବେ ବି ଉପଲବ୍ଧ।",
  ur: "اس شخص کی پچھلے 24 گھنٹوں کی اے آئی حد پوری ہو چکی ہے۔ اے آئی والے جواب ابھی رکے ہوئے ہیں اور 24 گھنٹوں کے اندر دوبارہ دستیاب ہوں گے۔ ریکارڈ، رپورٹس اور نگہداشت ٹیم اب بھی دستیاب ہیں۔",
};
export const personTokenBudgetMessage = (language: string) => PERSON_TOKEN_BUDGET_MESSAGES[language] ?? PERSON_TOKEN_BUDGET_MESSAGES.en;

/** The person's budget: the lowest over the organisations their records are in (the platform default without any). */
export async function personTokenBudget(personId: string): Promise<number> {
  const orgs = await prisma.$queryRaw<{ organizationId: string }[]>(Prisma.sql`
    SELECT DISTINCT f."organizationId" FROM "PersonPatientLink" l JOIN "Facility" f ON f."id" = l."facilityId"
    WHERE l."personId" = ${personId} AND l."status" = 'ACTIVE'`);
  const values = await Promise.all(orgs.map(async ({ organizationId }) => {
    const eff = await resolveEffectiveInternal({ key: PERSON_TOKEN_BUDGET_KEY, organizationId, fallbackRaw: String(DEFAULT_PERSON_DAILY_TOKEN_BUDGET) });
    return typeof eff.value === "number" ? eff.value : DEFAULT_PERSON_DAILY_TOKEN_BUDGET;
  }));
  return values.length ? Math.min(...values) : DEFAULT_PERSON_DAILY_TOKEN_BUDGET;
}

/** Model tokens (input + output) of patient-facing requests about the person over the last 24 hours: their own and their proxies'. */
export async function personTokensUsed(personId: string, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<number> {
  const [r] = await db.$queryRaw<{ used: bigint | null }[]>(Prisma.sql`
    SELECT coalesce(sum(i."inputTokens" + i."outputTokens"), 0)::bigint AS used FROM "AiInteraction" i
    WHERE i."personId" = ${personId} AND i."role" = 'PATIENT' AND i."createdAt" >= ${new Date(Date.now() - WINDOW_MS)}`);
  return Number(r?.used ?? 0);
}

export class PersonTokenBudgetExceededError extends Error {
  constructor(readonly language: string) {
    super(personTokenBudgetMessage(language));
    this.name = "PersonTokenBudgetExceededError";
  }
}

/**
 * Before a model call for a patient-facing request: refused when the person has used their whole budget. At
 * the refusal, the 100% event (once per person per 24 hours; a transaction-scoped advisory lock keeps two
 * requests crossing together to one).
 */
export async function assertPersonTokenBudget(personId: string | null | undefined, language: string, actorUserId: string): Promise<void> {
  if (!personId) return;
  const budget = await personTokenBudget(personId);
  const used = await personTokensUsed(personId);
  if (used < budget) return;
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-person-token-budget:${personId}`}))`;
    const raised = await tx.domainEventOutbox.findFirst({ where: { eventType: "AiPersonTokenBudgetReached", aggregateId: personId, occurredAt: { gte: new Date(Date.now() - WINDOW_MS) } }, select: { id: true } });
    if (raised) return;
    await emitDomainEvent(tx, { type: "AiPersonTokenBudgetReached", aggregateId: personId, personId, actorUserId, payload: { personId, level: 100, budget, used, windowHours: 24 } });
  });
  throw new PersonTokenBudgetExceededError(language);
}
