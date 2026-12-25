import { requireClinicStaff } from "@/lib/clinic/context";
import { gettingStarted, SHEET, type Lang } from "@/lib/clinic/gettingStarted";
import { PrintButton } from "@/components/clinic/PrintButton";

/** Clinic pilot (f): the printable one-page "Getting started" sheet, Hindi and English, from this clinic's set-up. */
export default async function GettingStartedPage() {
  const g = await gettingStarted((await requireClinicStaff("clinic:run")).facilityId);
  const column = (lang: Lang) => {
    const s = SHEET[lang];
    return (
      <section lang={lang} className="flex flex-col gap-2" data-testid={`sheet-${lang}`}>
        <h2 className="text-[18px] font-semibold">{s.title}</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-2 text-[14px]">
          <dt className="font-semibold">{s.clinic}</dt><dd>{g.name}{g.address.length ? `, ${g.address.join(", ")}` : ""}</dd>
          {g.phone ? <><dt className="font-semibold">{s.phone}</dt><dd>{g.phone}</dd></> : null}
          {g.timings[lang].length ? <><dt className="font-semibold">{s.timings}</dt><dd>{g.timings[lang].join("; ")}</dd></> : null}
          {g.fee ? <><dt className="font-semibold">{s.fee}</dt><dd>{g.fee}</dd></> : null}
        </dl>
        <ol className="list-decimal ps-5 text-[14px] leading-snug">{s.steps.map((x) => <li key={x} className="mb-1">{x}</li>)}</ol>
        <p className="text-[13px]">{s.patients}</p>
        <p className="text-[13px]">{s.help}</p>
      </section>
    );
  };
  return (
    <article className="mx-auto flex max-w-4xl flex-col gap-4 bg-white p-4 print:p-0" data-testid="getting-started">
      <div className="print:hidden"><PrintButton /></div>
      <div className="grid gap-6 sm:grid-cols-2 print:grid-cols-2">{column("hi")}{column("en")}</div>
    </article>
  );
}
