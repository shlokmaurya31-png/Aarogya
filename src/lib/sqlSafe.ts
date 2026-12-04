import { Prisma } from "@prisma/client";
import { BadRequestError } from "@/lib/auth/rbac";

/**
 * The one place raw SQL fragments are built (src/lib/rawSqlBan.test.ts and the lint rule keep it that way).
 *
 *   sqlEnum       an enum value as a bound parameter with its type cast: `$1::"WasteReason"`. The value is checked
 *                 against the enum's members first (an unknown value throws before any SQL is sent).
 *   sqlIdent      a table or column name, quoted, only if it is on the caller's allow-list.
 *   sqlAlias      a bare alias such as c or e, only if it is on the caller's allow-list.
 *
 * Everything else is a bound parameter in a Prisma.sql template.
 */
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

export class SqlValueError extends BadRequestError {
  constructor(what: string) {
    super(what);
    this.name = "SqlValueError";
  }
}

function checkIdent(name: string, allowed: readonly string[], what: string): string {
  if (!IDENT.test(name) || !allowed.includes(name)) throw new SqlValueError(`Unknown ${what}.`);
  return name;
}

/** An enum value as `$n::"TypeName"`; `null` stays NULL. Throws SqlValueError for anything not in `members`. */
export function sqlEnum(value: unknown, members: Record<string, string> | readonly string[], typeName: string, opts: { nullable?: boolean } = {}): Prisma.Sql {
  const list = Array.isArray(members) ? (members as readonly string[]) : Object.values(members as Record<string, string>);
  checkIdent(typeName, [typeName], "type");
  if (value === null || value === undefined) {
    if (opts.nullable) return Prisma.sql`NULL`;
    throw new SqlValueError(`A ${typeName} is required.`);
  }
  if (typeof value !== "string" || !list.includes(value)) throw new SqlValueError(`Not a valid ${typeName}.`);
  return Prisma.sql`${value}::${Prisma.raw(`"${typeName}"`)}`;
}

/** Is `value` one of the enum's members? (For validating before a service does anything.) */
export function isEnumMember(value: unknown, members: Record<string, string>): value is string {
  return typeof value === "string" && Object.values(members).includes(value);
}

/** A quoted identifier (table or column), allowed only from the caller's list. */
export function sqlIdent(name: string, allowed: readonly string[]): Prisma.Sql {
  return Prisma.raw(`"${checkIdent(name, allowed, "identifier")}"`);
}

/** `alias."column"`, both from the caller's lists. */
export function sqlColumn(alias: string, column: string, aliases: readonly string[], columns: readonly string[]): Prisma.Sql {
  return Prisma.raw(`${checkIdent(alias, aliases, "alias")}."${checkIdent(column, columns, "column")}"`);
}

/** A bare alias (c, e, …), allowed only from the caller's list. */
export function sqlAlias(alias: string, aliases: readonly string[]): Prisma.Sql {
  return Prisma.raw(checkIdent(alias, aliases, "alias"));
}
