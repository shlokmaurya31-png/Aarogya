import { prisma } from "@/lib/db";
import type { Range } from "./metrics/query";

/** Command centre §17.3: chart annotations: production deploys (the Vercel import) and incidents declared, by India day. */
export async function annotations(r: Range): Promise<{ t: string; label: string; kind: "deploy" | "incident" }[]> {
  const from = new Date(r.from.getTime() - 330 * 60_000), to = new Date(r.to.getTime() + 86_400_000 - 330 * 60_000);
  const day = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const [deploys, incidents] = await Promise.all([
    prisma.vercelDeployment.findMany({ where: { createdAt: { gte: from, lt: to }, target: "production", state: "READY" }, select: { createdAt: true, commitSha: true }, orderBy: { createdAt: "asc" }, take: 30 }),
    prisma.platformIncident.findMany({ where: { declaredAt: { gte: from, lt: to } }, select: { declaredAt: true, severity: true }, take: 30 }),
  ]);
  return [
    ...deploys.map((d) => ({ t: day(d.createdAt), label: `deploy ${d.commitSha?.slice(0, 7) ?? ""}`.trim(), kind: "deploy" as const })),
    ...incidents.map((i) => ({ t: day(i.declaredAt), label: i.severity, kind: "incident" as const })),
  ];
}
