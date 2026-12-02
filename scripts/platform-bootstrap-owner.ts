/**
 * Platform console (docs/PLATFORM_CONSOLE_DESIGN.md §2): the only way to create the first console owner. Never a web
 * route. Refuses if any owner exists. The password is read from standard input (never an argument, never printed) and
 * must pass the password policy; the owner enrols an authenticator app at first sign-in (the console requires one).
 *
 *   echo "$PASSWORD" | npm run platform:bootstrap-owner -- --email owner@aparix.example --name "Platform Owner"
 *   echo "$PASSWORD" | npm run platform:bootstrap-owner -- --account-only --email … --name …   (another platform
 *        account, with no console role: an owner or admin grants one in the console)
 */
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { checkNewPassword } from "../src/lib/auth/passwordPolicy";
import { recordConsoleAction } from "../src/lib/platform/audit";
import { CLI_ACCOUNT_ACTION } from "../src/lib/platform/demoGuard";

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) throw new Error("Pipe the password on standard input (it is never taken as an argument).");
  let s = ""; for await (const c of process.stdin) s += c;
  return s.replace(/\r?\n$/, "");
}

async function main() {
  const email = arg("email")?.trim().toLowerCase(), name = arg("name")?.trim();
  const accountOnly = process.argv.includes("--account-only");
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !name) throw new Error("Usage: --email <address> --name <display name> [--account-only]");
  if (!accountOnly && (await prisma.platformMember.count({ where: { role: "PLATFORM_OWNER", removedAt: null } })) > 0) throw new Error("Refusing: a console owner already exists. Further owners are granted in the console (two people).");
  if (await prisma.user.findUnique({ where: { email } })) throw new Error("Refusing: an account with this email already exists (use a new platform address).");
  const password = await readStdin();
  const weak = checkNewPassword(password, { email, names: [name] });
  if (weak) throw new Error(`Refusing the password: ${weak}`);
  const user = await prisma.user.create({ data: { email, passwordHash: await hashPassword(password), role: "AAROGYA_ADMIN", displayName: name } });
  // Decision 3a: staging:check accepts only platform accounts this CLI created (this row says so).
  await prisma.$transaction((tx) => recordConsoleAction(tx, { actor: null, action: CLI_ACCOUNT_ACTION, targetType: "User", targetId: user.id, reason: accountOnly ? "platform account, CLI" : "first owner's account, CLI", outcome: "DONE" }));
  if (!accountOnly) {
    await prisma.$transaction(async (tx) => {
      await tx.platformMember.create({ data: { userId: user.id, role: "PLATFORM_OWNER" } });
      await recordConsoleAction(tx, { actor: null, action: "member.bootstrapOwner", targetType: "User", targetId: user.id, reason: "first owner, CLI", outcome: "DONE" });
    });
  }
  console.log(accountOnly ? `Platform account created for ${email} (no console role yet).` : `First console owner created for ${email}. Sign in on the console host and enrol an authenticator app.`);
  await prisma.$disconnect();
}

main().catch(async (err) => { console.error((err as Error).message); await prisma.$disconnect(); process.exit(1); });
