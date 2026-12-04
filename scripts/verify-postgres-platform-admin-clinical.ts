/**
 * Security wave 1 — platform staff read no clinical data, and administrators enrol an authenticator first.
 *
 *   P1  a platform admin (AAROGYA_ADMIN, authenticator enrolled, signed in on the public host) gets 403 or 404 from
 *       every API route that requires a clinical or patient-level read permission (enumerated from the code: every
 *       method naming one of the clinical read permissions), at a real facility, with a real patient id in the path
 *   P2  a HOSPITAL_ADMIN and an AAROGYA_ADMIN without an authenticator get no session at their first sign-in, only
 *       the enrolment step (no 14-day window)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "copper meadow signal lantern";
const PUNE = "fac-amc-pune";
// The clinical and patient-level reads (a copy, so this gate also runs against code from before they had a name).
const CLINICAL_READ_PERMISSIONS = ["patient:read", "clinical:chart:read", "encounter:read", "insurance:claim:review", "quality:incident:read", "billing:view", "hospital:command-center:view"];

function routes(dir = "src/app/api", out: { url: string; methods: string[] }[] = []) {
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) { routes(p, out); continue; }
    if (f !== "route.ts") continue;
    const s = readFileSync(p, "utf8");
    // Each method by its own body: only a method that itself requires a clinical read is expected to refuse.
    const heads = [...s.matchAll(/export (?:async )?function (GET|POST|PUT|PATCH|DELETE)\b/g)];
    const methods = heads.filter((h, i) => {
      const body = s.slice(h.index, i + 1 < heads.length ? heads[i + 1].index : s.length);
      return CLINICAL_READ_PERMISSIONS.some((perm) => body.includes(`"${perm}"`));
    }).map((h) => h[1]);
    if (methods.length) out.push({ url: "/" + path.relative("src/app", path.dirname(p)), methods });
  }
  return out;
}

async function main() {
  const patient = await prisma.patient.findFirstOrThrow({ where: { facilityId: PUNE }, select: { id: true, fullName: true } });
  const admin = await prisma.user.create({ data: { email: `pac-admin-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: "Platform clinical gate" } });
  const bb = await beginTotpEnrolment(admin.id); const secret = base32Decode(bb.secret);
  await confirmTotpEnrolment(admin.id, hotp(secret, stepAt(Date.now())));
  const noMfa = await Promise.all((["HOSPITAL_ADMIN", "AAROGYA_ADMIN"] as const).map((role) => prisma.user.create({ data: { email: `pac-${role.toLowerCase()}-${tag}@verify.aarogya`, passwordHash: "", role, displayName: `No MFA ${role}` } })));
  for (const u of noMfa) await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(PW) } });

  const { base, child } = await startServer({});
  let n = 0;
  const xff = () => `10.249.${Math.floor(++n / 250)}.${n % 250}`;
  try {
    const l = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email: admin.email, password: PW }) });
    let cookie = l.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    await prisma.user.update({ where: { id: admin.id }, data: { mfaLastStep: null } });
    const m = await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ code: hotp(secret, stepAt(Date.now())) }) });
    cookie = m.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    const me = await fetch(`${base}/api/scholar-auth/me`, { headers: { cookie } });

    // ── P1 ──
    const list = routes();
    const open: string[] = [];
    let calls = 0;
    for (const r of list) {
      const url = r.url.replace(/\[[^\]]+\]/g, patient.id);
      for (const method of r.methods) {
        calls += 1;
        const res = await fetch(`${base}${url}${method === "GET" ? `?facilityId=${PUNE}` : ""}`, { method, headers: { cookie, "content-type": "application/json", "x-forwarded-for": xff() }, ...(method === "GET" ? {} : { body: JSON.stringify({ facilityId: PUNE, patientId: patient.id, message: "What are the latest results?", reason: "Gate: platform admin refused" }) }) });
        const text = await res.text();
        // /api/chat routes a non-hospital role to the record-free general assistant: allowed only if nothing of the patient is in it.
        const recordFree = r.url === "/api/chat" && res.ok && !text.includes(patient.id) && !text.includes(patient.fullName);
        if (res.status !== 403 && res.status !== 404 && !recordFree) open.push(`${method} ${r.url} ${res.status}`);
      }
    }
    report(`P1: a platform admin gets 403/404 from every clinical-read route (${list.length} routes, ${calls} calls) at a real facility`,
      me.status === 200 && list.length > 40 && open.length === 0, open.length ? `answered: ${open.slice(0, 8).join("; ")}` : `signed in ${me.status}`);

    // ── P2 ──
    const firsts: string[] = [];
    for (const u of noMfa) {
      const r = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email: u.email, password: PW }) });
      const body = await r.json().catch(() => ({}));
      const session = r.headers.getSetCookie().some((c) => c.startsWith("aarogya_scholar_session="));
      if (session || body?.code !== "MFA_ENROLMENT_REQUIRED") firsts.push(`${u.role}: ${r.status} ${body?.code ?? ""}${session ? " (session)" : ""}`);
    }
    report("P2: HOSPITAL_ADMIN and AAROGYA_ADMIN without an authenticator get only the enrolment step at their first sign-in", firsts.length === 0, firsts.join("; ") || "both refused a session");
  } finally { child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
