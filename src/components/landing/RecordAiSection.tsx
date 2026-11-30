"use client";

import { useRef } from "react";
import { motion, useInView } from "framer-motion";
import { Sparkles, Quote, SearchX, LockKeyhole } from "lucide-react";
import { SectionHeading } from "./SectionHeading";
import { StreamingText } from "@/components/ai/StreamingText";

/**
 * The record AI as built (RAG Phases 1-6): answers only from the record the reader may see, every line cited, "no
 * record" rather than a guess, never a diagnosis or a dose. The demo answer is illustrative (synthetic values).
 */
const ANSWER =
  "Your report says: Hemoglobin 11.2 g/dL (reference 12.0 - 15.5), low, 1 Oct 2026 [1]. An earlier result: 10.1 g/dL, 3 Aug 2026 [2].";

const CAPABILITIES = [
  {
    icon: Quote,
    title: "Every line cited",
    text: "Each sentence points to the report, result or note it came from, and the source opens in one tap.",
  },
  {
    icon: SearchX,
    title: "\"No record\", not a guess",
    text: "When the record doesn't hold the answer, it says so, and says what it searched.",
  },
  {
    icon: LockKeyhole,
    title: "Your consent comes first",
    text: "You can turn your AI off at any time, and it stops at once. Family members you trust see only what you gave them.",
  },
];

export function RecordAiSection() {
  const cardRef = useRef<HTMLDivElement>(null);
  const inView = useInView(cardRef, { once: true, margin: "-120px" });

  return (
    <section className="relative mx-auto max-w-[1400px] px-6 py-28 sm:px-10 sm:py-36">
      <div className="grid grid-cols-1 items-center gap-14 lg:grid-cols-2">
        <div>
          <SectionHeading
            eyebrow="AI on your record"
            title="Answers from your record, with the source."
            subtitle="Aarogya's AI reads only what you're allowed to see and explains it in plain language. It never diagnoses and never suggests a dose: that stays with your doctor."
          />
          <div className="mt-10 space-y-6">
            {CAPABILITIES.map((c, i) => {
              const Icon = c.icon;
              return (
                <motion.div
                  key={c.title}
                  initial={{ opacity: 0, x: -18 }}
                  whileInView={{ opacity: 1, x: 0 }}
                  viewport={{ once: true, margin: "-60px" }}
                  transition={{ duration: 0.6, delay: i * 0.1, ease: [0.16, 1, 0.3, 1] }}
                  className="flex gap-4"
                >
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-hairline bg-black/[0.035] text-cyan">
                    <Icon size={16} />
                  </span>
                  <div>
                    <h3 className="text-[15px] font-semibold text-text-primary">{c.title}</h3>
                    <p className="mt-1 max-w-sm text-[13.5px] leading-relaxed text-text-secondary">{c.text}</p>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>

        {/* an answer, streaming, with its sources and its label */}
        <motion.div
          ref={cardRef}
          initial={{ opacity: 0, y: 28, scale: 0.98 }}
          whileInView={{ opacity: 1, y: 0, scale: 1 }}
          viewport={{ once: true, margin: "-120px" }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
          className="relative overflow-hidden rounded-[28px] border border-hairline bg-card p-1"
        >
          <div aria-hidden className="pointer-events-none absolute -top-20 left-1/2 h-40 w-3/4 -translate-x-1/2 bg-cyan/10 blur-3xl" />
          <div className="rounded-[24px] bg-black/[0.025] p-6">
            <div className="flex items-center justify-between border-b border-hairline pb-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-full border border-cyan/25 bg-cyan/10">
                  <Sparkles size={13} className="text-cyan" />
                </span>
                <span className="text-[13px] font-medium text-text-primary">&ldquo;What was my last hemoglobin?&rdquo;</span>
              </div>
              <span className="font-mono text-[11px] text-text-tertiary">2 sources</span>
            </div>
            <p className="mt-4 rounded-lg border border-hairline px-3 py-2 text-[12px] text-text-secondary">
              AI explanation, not a diagnosis. Ask your doctor.
            </p>
            <p className="mt-4 min-h-[96px] font-mono text-[13px] leading-[1.75] text-text-secondary">
              {inView && <StreamingText text={ANSWER} speed={18} />}
              <motion.span
                animate={{ opacity: [1, 0] }}
                transition={{ duration: 0.8, repeat: Infinity }}
                className="ml-0.5 inline-block h-[1em] w-[7px] translate-y-[2px] bg-cyan/70"
              />
            </p>
            <ol className="mt-4 space-y-1.5 border-t border-hairline pt-4 text-[12px] text-text-secondary">
              <li><span className="text-cyan">[1]</span> Lab result · Hemoglobin · 1 Oct 2026 · verified</li>
              <li><span className="text-cyan">[2]</span> Lab result · Hemoglobin · 3 Aug 2026 · verified</li>
            </ol>
            <div className="mt-5 flex flex-wrap gap-2 border-t border-hairline pt-4">
              {["Cited sources", "Never a diagnosis", "Consent first"].map((t) => (
                <span key={t} className="rounded-full border border-hairline px-2.5 py-1 font-mono text-[10.5px] text-text-tertiary">
                  {t}
                </span>
              ))}
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
