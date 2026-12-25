/**
 * Command centre (local tooling, never run in CI or production): a synthetic console owner on the VERIFY database,
 * for screenshots and manual checks. Refuses any database but aarogya_verify. Prints the TOTP secret to a file only.
 */
import "./gateBootstrap";
import { writeFileSync } from "node:fs";
import { prisma } from "../../src/lib/db";
import { hashPassword } from "../../src/lib/auth/password";
import { beginTotpEnrolment, confirmTotpEnrolment, base32Decode, hotp, stepAt } from "../../src/lib/auth/totp";

async function main() {
  if (!/\/aarogya_verify(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("devConsoleOwner runs only against aarogya_verify.");
  const out = process.argv[2];
  const email = `cc-owner-${Date.now().toString(36)}@verify.aarogya`;
  const u = await prisma.user.create({ data: { email, passwordHash: await hashPassword("copper lantern river kettle"), role: "AAROGYA_ADMIN", displayName: "Command Centre Owner" } });
  await prisma.platformMember.updateMany({ where: { removedAt: null }, data: { removedAt: new Date() } });
  await prisma.platformMember.create({ data: { userId: u.id, role: "PLATFORM_OWNER" } });
  const b = await beginTotpEnrolment(u.id);
  await confirmTotpEnrolment(u.id, hotp(base32Decode(b.secret), stepAt(Date.now())));
  writeFileSync(out, JSON.stringify({ email, password: "copper lantern river kettle", secret: b.secret }));
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
