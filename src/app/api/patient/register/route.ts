import { NextRequest, NextResponse } from "next/server";
import { checkNewPassword } from "@/lib/auth/passwordPolicy";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { markEmailVerificationPending, NEUTRAL_REGISTRATION, sendAccountExistsEmail, sendVerificationEmail } from "@/lib/auth/emailVerification";
import { logError } from "@/lib/safeLog";
import { clientIp, rateLimit } from "@/lib/auth/rateLimit";
import { BadRequestError } from "@/lib/auth/rbac";
import { registerPatientAccount } from "@/lib/patient/selfRegistration";

/**
 * Patient self-registration (src/lib/patient/selfRegistration.ts). Creates
 * the PATIENT account, then either a new Patient record or, when the person
 * likely already has a record at this facility, a link request that needs a
 * one-time code (sent to the phone ON THE RECORD) or front-desk review. A
 * likely match is never auto-linked, and nothing about the matched record is
 * returned beyond a masked phone number.
 */
const RegisterSchema = z.object({
  fullName: z.string().min(2),
  email: z.string().email(),
  password: z.string(),
  sex: z.string().min(1),
  phone: z.string().optional(),
  dob: z.string().optional(),
  facilityId: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const rl = await rateLimit(`patient-register:ip:${clientIp(req.headers)}`, 20, 60 * 60_000);
  if (!rl.allowed) return NextResponse.json({ error: "Too many registrations. Try again later." }, { status: 429 });

  const body = await req.json().catch(() => null);
  const parsed = RegisterSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid registration data.", issues: parsed.error.issues }, { status: 400 });
  }
  const input = parsed.data;
  const email = input.email.toLowerCase();
  // OWASP ASVS V2.1 (src/lib/auth/passwordPolicy.ts).
  const weak = checkNewPassword(input.password, { email, names: [input.fullName] });
  if (weak) return NextResponse.json({ error: weak }, { status: 400 });
  const dob = input.dob ? new Date(input.dob) : undefined;
  if (dob && Number.isNaN(dob.getTime())) return NextResponse.json({ error: "Invalid date of birth." }, { status: 400 });

  // Security wave 1: the same answer whatever the email or the details match. The password is hashed either way (so
  // timing doesn't tell); an address with an account gets a note and nothing is created; a new account waits for its
  // owner to open the emailed link, and only then (signed in) does the app show what was found.
  const passwordHash = await hashPassword(input.password);
  if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
    await sendAccountExistsEmail(email).catch((e) => logError("patient.register.existsEmail", e));
    return NextResponse.json(NEUTRAL_REGISTRATION, { status: 202 });
  }
  let outcome;
  try {
    outcome = await registerPatientAccount({ fullName: input.fullName, email, passwordHash, sex: input.sex, phone: input.phone, dob, facilityId: input.facilityId });
  } catch (err) {
    if (err instanceof BadRequestError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  await markEmailVerificationPending(outcome.userId);
  await sendVerificationEmail(outcome.userId, email);
  return NextResponse.json(NEUTRAL_REGISTRATION, { status: 202 });
}
