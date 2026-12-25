/**
 * Messaging (docs/MESSAGING_DESIGN.md) — WhatsApp (mock) and SMS (outbox), by opt-in only, and the token link:
 *   - a person opts in in the app (a verified phone needed; one confirmation message); a signed clinic prescription
 *     then reaches them in the app (PRESCRIPTION_READY) and on WhatsApp (RX_READY) with a link to that one
 *     prescription; a reprint tells no one again;
 *   - the message carries no clinical detail (no medicine, no diagnosis, no patient name) and no phone in the logs;
 *   - the link opens 3 times, then it's expired; a bad or expired token reveals nothing; each open is in the
 *     person's access log (MESSAGE_LINK) and emits MessageLinkOpened; 20 opens per address per 15 minutes;
 *   - with no opt-in nothing is sent; a patient with no account is reached only after the desk's code-confirmed
 *     opt-in (SMS), and not after the desk records their "stop";
 *   - an opt-out between queueing and sending skips the message and revokes its link;
 *   - the medicine's strength, for a new and a repeated prescription, is on the printed PDF, in the app, and in the PDF
 *     that the WhatsApp and SMS link opens; the text itself never carries it (no clinical detail in a message);
 *   - an earlier prescription with no strength saved can't be repeated without one; "Repeat last" is offered only
 *     when this clinic has an earlier prescription;
 *   - the person's own preferences: opting in without a verified phone is refused.
 *
 * Usage: DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-postgres-message-links.ts
 */
import "./lib/gateBootstrap";
import { existsSync, readFileSync } from "node:fs";
process.env.SMS_PROVIDER = "outbox";
process.env.WHATSAPP_PROVIDER = "mock";
import { prisma } from "../src/lib/db";
import { WHATSAPP_OUTBOX_FILE } from "../src/lib/messaging/whatsapp";
import { SMS_OUTBOX_FILE } from "../src/lib/messaging/sms";
import { setOwnMessagingPreference, deskOptOut } from "../src/lib/messaging/preferences";
import { openMessageLink } from "../src/lib/messaging/links";
import { hashLinkToken, queueForPersonTx, sendQueuedMessage } from "../src/lib/messaging/queue";
import { moveToken, registerWalkIn } from "../src/lib/clinic/queue";
import { startVisit, saveVisit, visitView } from "../src/lib/clinic/visit";
import { checkPrescription, lastPrescription, listFavourites, saveFavourite, signPrescription, printPrescription } from "../src/lib/clinic/prescriptions";
import { startMessagingOptIn, confirmMessagingOptIn } from "../src/lib/clinic/consent";
import { personPrescriptions, prescriptionPdf } from "../src/lib/patient/personHome";
import { getStorageAdapter } from "../src/lib/storage";
import { pdfText } from "./lib/pdfText";
import { drain, refused, reporter, sharer, tag } from "./lib/shareFixture";
import { lastSmsCode } from "./lib/householdFixture";
import { clinicCtx, clinicStaff, clinicWithDoctor, linkedPatient, platformVerifier } from "./lib/clinicFixture";

const { report, done } = reporter();
const AMLO = { inn: "Amlodipine", strength: "5 mg", form: "TAB", dose: "1", frequency: "OD", days: 30, timing: "ANY" };
const outbox = (file: string, to: string) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { to: string; template?: string; text: string }).filter((m) => m.to.replace(/\D/g, "").endsWith(to.replace(/\D/g, "").slice(-10))) : []);
const tokenIn = (text: string) => /\/m\/([A-Za-z0-9_-]{40,60})/.exec(text)?.[1] ?? null;

async function main() {
  const v = await platformVerifier();
  const c = await clinicWithDoctor(v);
  const doc = await clinicCtx(c.userId, c.facilityId);
  const desk = await clinicStaff(c.facilityId);
  const deskCtx = await clinicCtx(desk.userId, c.facilityId);
  const visit = async (patientId: string, dx = "Essential hypertension") => {
    const t = await registerWalkIn(deskCtx, { patientId });
    const vis = await startVisit(doc, { tokenId: t.tokenId });
    await saveVisit(doc, vis.encounterId, { diagnoses: [dx] });
    await signPrescription(doc, vis.encounterId, { lines: [AMLO] });
    await drain();
    return vis.encounterId;
  };

  // 1. A person with no verified phone can't opt in.
  const noPhone = await sharer();
  report("Opting in without a verified phone is refused", await refused(setOwnMessagingPreference(noPhone.userId, { channel: "WHATSAPP", optedIn: true })));

  // 2. Opted in on WhatsApp.
  const P = await linkedPatient(c.facilityId);
  await setOwnMessagingPreference(P.userId, { channel: "WHATSAPP", optedIn: true });
  await drain();
  report("Opting in sends one confirmation on WhatsApp", outbox(WHATSAPP_OUTBOX_FILE, P.phone).filter((m) => m.template === "OPT_IN_CONFIRMED").length === 1);
  const enc = await visit(P.patientId);
  const rx = outbox(WHATSAPP_OUTBOX_FILE, P.phone).filter((m) => m.template === "RX_READY");
  report("The signed prescription reaches the person on WhatsApp, once", rx.length === 1);
  report("…and in the app (PRESCRIPTION_READY)", (await prisma.personNotification.count({ where: { personId: P.personId, kind: "PRESCRIPTION_READY" } })) === 1);
  const patient = await prisma.patient.findUniqueOrThrow({ where: { id: P.patientId } });
  report("The message carries no medicine, diagnosis or patient name", !!rx[0] && !/amlodipine|hypertension/i.test(rx[0].text) && !rx[0].text.includes(patient.fullName));
  const msgRow = await prisma.outboundMessage.findFirstOrThrow({ where: { personId: P.personId, template: "RX_READY" } });
  report("The message row keeps only references and a masked number", msgRow.status === "SENT" && !JSON.stringify(msgRow).includes(P.phone) && !/amlodipine/i.test(JSON.stringify(msgRow.refs)));
  await printPrescription(doc, enc);
  await drain();
  report("A reprint tells no one again", outbox(WHATSAPP_OUTBOX_FILE, P.phone).filter((m) => m.template === "RX_READY").length === 1);

  // 3. The link.
  const raw = tokenIn(rx[0]?.text ?? "");
  report("The message has a token link", !!raw);
  const ip = `10.77.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  const o1 = await openMessageLink(raw!, ip), o2 = await openMessageLink(raw!, ip), o3 = await openMessageLink(raw!, ip), o4 = await openMessageLink(raw!, ip);
  report("The link opens the prescription three times (3, 2, 1 left → 0)", o1.ok && o2.ok && o3.ok && o1.opensLeft === 2 && o3.opensLeft === 0);
  report("…then it's expired", !o4.ok && o4.reason === "EXPIRED");
  report("Each open emits MessageLinkOpened", (await prisma.domainEventOutbox.count({ where: { facilityId: c.facilityId, eventType: "MessageLinkOpened" } })) === 3);
  report("The opens are in the person's own access log (MESSAGE_LINK)", (await prisma.personAccessLogEntry.count({ where: { personId: P.personId, detail: { path: ["via"], equals: "MESSAGE_LINK" } } })) >= 1);
  const bad = await openMessageLink("x".repeat(48), ip);
  report("An unknown token reveals nothing", !bad.ok && bad.reason === "EXPIRED" && Object.keys(bad).length === 2);
  report("A malformed token reveals nothing", !(await openMessageLink("../../etc", ip)).ok);
  const tokRow = await prisma.messageLinkToken.findUniqueOrThrow({ where: { tokenHash: hashLinkToken(raw!) } });
  report("Only the token's hash is stored", tokRow.tokenHash !== raw && !JSON.stringify(tokRow).includes(raw!));
  const ip2 = `10.78.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  for (let i = 0; i < 20; i++) await openMessageLink("y".repeat(48), ip2);
  const limited = await openMessageLink("y".repeat(48), ip2);
  report("21 opens from one address in 15 minutes are rate-limited", !limited.ok && limited.reason === "RATE_LIMITED");

  // 4. No opt-in, nothing sent.
  const Q = await linkedPatient(c.facilityId);
  await visit(Q.patientId);
  report("No opt-in: nothing goes out on WhatsApp or SMS", outbox(WHATSAPP_OUTBOX_FILE, Q.phone).length === 0 && outbox(SMS_OUTBOX_FILE, Q.phone).length === 0);
  report("…but the app still has it (PRESCRIPTION_READY)", (await prisma.personNotification.count({ where: { personId: Q.personId, kind: "PRESCRIPTION_READY" } })) === 1);

  // 5. A patient with no account: the desk's opt-in, by code.
  const phoneR = `98${String(Date.now()).slice(-8)}`;
  const R = await registerWalkIn(deskCtx, { fullName: `No Account ${tag}`, sex: "MALE", ageYears: 61, phone: phoneR });
  await moveToken(deskCtx, R.tokenId, { to: "CANCELLED" }).catch(() => undefined);
  const before = outbox(SMS_OUTBOX_FILE, phoneR).length;
  await visit(R.patientId);
  report("No account and no opt-in: nothing sent", outbox(SMS_OUTBOX_FILE, phoneR).length === before);
  const opt = await startMessagingOptIn(deskCtx, { patientId: R.patientId, channels: ["SMS"] });
  report("The opt-in code goes to the patient's phone (masked in the reply)", opt.sentTo.endsWith(phoneR.slice(-4)) && !opt.sentTo.includes(phoneR.slice(0, 6)));
  report("A wrong code records nothing", await refused(confirmMessagingOptIn(deskCtx, { codeId: opt.codeId, code: lastSmsCode(`+91${phoneR}`) === "000000" ? "111111" : "000000" })));
  await confirmMessagingOptIn(deskCtx, { codeId: opt.codeId, code: lastSmsCode(`+91${phoneR}`) });
  await drain();
  await visit(R.patientId);
  const rSms = outbox(SMS_OUTBOX_FILE, phoneR).filter((m) => tokenIn(m.text));
  report("After the desk's opt-in the prescription reaches them by SMS with a link", rSms.length === 1);
  await deskOptOut({ userId: desk.userId, facilityId: c.facilityId }, { patientId: R.patientId, channel: "SMS" });
  await visit(R.patientId);
  report("After the desk records their stop, nothing more is sent", outbox(SMS_OUTBOX_FILE, phoneR).filter((m) => tokenIn(m.text)).length === 1);

  // 5b. The strength, on every surface, for a new and a repeated prescription (patient safety).
  const T = await linkedPatient(c.facilityId);
  await setOwnMessagingPreference(T.userId, { channel: "WHATSAPP", optedIn: true });
  const open = async (patientId: string) => (await startVisit(doc, { tokenId: (await registerWalkIn(deskCtx, { patientId })).tokenId })).encounterId;
  const printed = async (documentId: string) => (await pdfText(new Uint8Array((await getStorageAdapter().get((await prisma.clinicalDocument.findUniqueOrThrow({ where: { id: documentId }, select: { storageRef: true } })).storageRef!)).bytes))).replace(/\s+/g, " ");
  const viaLink = async (text: string) => {
    const hash = hashLinkToken(tokenIn(text)!);
    const o = await openMessageLink(tokenIn(text)!, `10.79.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`);
    return o.ok ? printed((await prisma.messageLinkToken.findUniqueOrThrow({ where: { tokenHash: hash } })).clinicalDocumentId) : "";
  };
  const STRENGTH = /Amlodipine 5 mg/;
  const e1 = await open(T.patientId);
  report("Repeat last isn't offered with no earlier prescription at this clinic", (await visitView(doc, e1)).canRepeat === false && (await lastPrescription(doc, e1)).lines.length === 0);
  const s1 = await signPrescription(doc, e1, { lines: [AMLO] });
  const e2 = await open(T.patientId);
  report("Repeat last is offered once there is one", (await visitView(doc, e2)).canRepeat === true);
  const s2 = await signPrescription(doc, e2, { lines: (await lastPrescription(doc, e2)).lines, repeated: "LAST" });
  await drain();
  const app = (await personPrescriptions(T.userId)).prescriptions;
  const texts = outbox(WHATSAPP_OUTBOX_FILE, T.phone).filter((m) => m.template === "RX_READY").map((m) => m.text);
  report("Both prescriptions reached the patient on WhatsApp", texts.length === 2);
  for (const [kind, s, enc2, text] of [["new", s1, e1, texts[0]], ["repeat", s2, e2, texts[1]]] as const) {
    const onPaper = await printed(s.documentId);
    report(`Strength (${kind}): on the printed PDF`, STRENGTH.test(onPaper), onPaper.slice(0, 200));
    report(`The registration isn't labelled twice ("Reg. No. Reg. No.") (${kind})`, /Reg\. No\./.test(onPaper) && !/Reg\. No\.\s*Reg\. No\./.test(onPaper));
    const v2 = app.find((p) => p.visitId === enc2);
    report(`Strength (${kind}): in the app, with its PDF`, (v2?.lines as { strength: string | null }[] | undefined)?.[0]?.strength === "5 mg" && v2?.documentId === s.documentId && !!(await prescriptionPdf(T.userId, s.documentId)).downloadUrl);
    report(`Strength (${kind}): in the prescription the WhatsApp link opens, and never in the text`, STRENGTH.test(await viaLink(text)) && !/amlodipine|5 ?mg/i.test(text));
  }
  report("Strength: in the prescription the SMS link opens (a patient with no account), and never in the text", STRENGTH.test(await viaLink(rSms[0].text)) && !/amlodipine|5 ?mg/i.test(rSms[0].text));

  // An order signed before strengths were saved.
  await prisma.medicationOrder.updateMany({ where: { patientId: T.patientId }, data: { strength: null } });
  const reprint = await printed((await printPrescription(doc, e1)).clinicalDocumentId);
  report("Reprinted, it says the strength wasn't recorded, in the strength's place", /Amlodipine,\s*strength not recorded/i.test(reprint) && !STRENGTH.test(reprint), reprint.slice(0, 260));
  const oldLine = (await personPrescriptions(T.userId)).prescriptions.find((p) => p.visitId === e1)?.lines as { noStrength: boolean; strength: string | null }[] | undefined;
  report("…and the patient's app is told so", oldLine?.[0]?.noStrength === true && oldLine[0].strength === null);
  const e3 = await open(T.patientId);
  const past = (await visitView(doc, e3)).pastVisits.flatMap((p) => p.medicines);
  report("…and so are the doctor's earlier visits", past.length === 2 && past.every((m) => m.noStrength));
  const old = (await lastPrescription(doc, e3)).lines;
  report("An old prescription comes back with no strength (never a guessed one)", old.length === 1 && old[0].strength === undefined);
  const before3 = await prisma.medicationOrder.count({ where: { patientId: T.patientId } });
  report("Repeating it without a strength is refused, and nothing is signed", (await refused(signPrescription(doc, e3, { lines: old, repeated: "LAST" }))) && (await refused(signPrescription(doc, e3, { lines: [{ ...old[0], strength: "  " }], repeated: "LAST" }))) && (await prisma.medicationOrder.count({ where: { patientId: T.patientId } })) === before3);
  report("The doctor is offered the medicine's listed strengths", (await checkPrescription(doc, e3, { lines: old })).lines[0].strengths.includes("5 mg"));
  await saveFavourite(doc, { label: `Old line ${tag}`, lines: old });
  const fav = (await listFavourites(doc)).find((f) => f.label === `Old line ${tag}`)!;
  report("A favourite saved from it can't be signed without one either", await refused(signPrescription(doc, e3, { lines: fav.lines, repeated: "FAVOURITE", favouriteId: fav.id })));
  const s3 = await signPrescription(doc, e3, { lines: [{ ...old[0], strength: "5 mg" }], repeated: "LAST" });
  report("With the strength chosen it signs, and prints it", STRENGTH.test(await printed(s3.documentId)));
  await drain();

  // 6. Opted out between queueing and sending: skipped, link revoked.
  const S = await linkedPatient(c.facilityId);
  await setOwnMessagingPreference(S.userId, { channel: "WHATSAPP", optedIn: true });
  await drain();
  const t = await registerWalkIn(deskCtx, { patientId: S.patientId });
  const vis = await startVisit(doc, { tokenId: t.tokenId });
  const signed = await signPrescription(doc, vis.encounterId, { lines: [AMLO] });
  const id = await prisma.$transaction((tx) => queueForPersonTx(tx, { personId: S.personId, template: "RX_READY", refs: { documentId: signed.documentId, facilityId: c.facilityId, encounterId: `x${vis.encounterId}` } }));
  await setOwnMessagingPreference(S.userId, { channel: "WHATSAPP", optedIn: false });
  const outcome = id ? await sendQueuedMessage(id) : null;
  const tokens = id ? await prisma.messageLinkToken.findMany({ where: { messageId: id } }).catch(() => []) : [];
  report("Opted out before sending: the message is skipped", outcome === "SKIPPED" || outcome === null, String(outcome));
  report("…and no live link remains for it", tokens.every((x) => x.revokedAt !== null));

  await done();
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
