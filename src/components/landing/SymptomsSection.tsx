"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Siren, MessageCircleQuestion } from "lucide-react";
import { SectionHeading } from "./SectionHeading";
import { cn } from "@/lib/utils";

/**
 * What the AI does with symptoms, as built (RAG Phase 6b): it never triages, diagnoses or suggests a dose. An urgent
 * symptom gets one fixed message (the same words in every language, no model involved); anything else is a question
 * for the doctor, and the AI can help prepare it from the record.
 */
const SYMPTOMS: { name: string; urgent: boolean }[] = [
  { name: "Chest pain", urgent: true },
  { name: "Can't breathe properly", urgent: true },
  { name: "Fainted", urgent: true },
  { name: "Fatigue", urgent: false },
  { name: "Frequent thirst", urgent: false },
  { name: "Headache", urgent: false },
  { name: "Joint pain", urgent: false },
  { name: "Blurred vision", urgent: false },
];

const URGENT_MESSAGE = "Contact your doctor or emergency services now: call 112 or go to the nearest emergency department.";

export function SymptomsSection() {
  const [selected, setSelected] = useState<string[]>([]);
  const urgent = selected.some((s) => SYMPTOMS.find((x) => x.name === s)?.urgent);

  function toggle(s: string) {
    setSelected((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
  }

  return (
    <section className="relative border-y border-hairline bg-surface px-6 py-28 sm:px-10 sm:py-36">
      <div className="mx-auto max-w-[1400px]">
        <SectionHeading
          align="center"
          eyebrow="What it won't do"
          title="It explains. Your doctor decides."
          subtitle="Aarogya's AI never diagnoses, triages or suggests a dose. Pick a symptom to see what it does instead."
        />

        <div className="mx-auto mt-12 flex max-w-2xl flex-wrap justify-center gap-2.5">
          {SYMPTOMS.map(({ name }) => {
            const active = selected.includes(name);
            return (
              <button
                key={name}
                type="button"
                onClick={() => toggle(name)}
                aria-pressed={active}
                className={cn(
                  "rounded-full border px-4 py-2 text-[13px] transition-all duration-200 active:scale-95",
                  active
                    ? "border-cyan/50 bg-cyan/15 text-cyan shadow-[0_0_20px_-6px_rgba(120,200,255,0.5)]"
                    : "border-hairline bg-black/[0.035] text-text-secondary hover:border-hairline-strong hover:text-text-primary"
                )}
              >
                {name}
              </button>
            );
          })}
        </div>

        <div className="mx-auto mt-8 max-w-xl" aria-live="polite">
          <AnimatePresence mode="wait">
            {selected.length > 0 && (
              <motion.div
                key={urgent ? "urgent" : "ask"}
                initial={{ opacity: 0, y: 14, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.98 }}
                transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                className="rounded-[24px] border border-hairline bg-card p-6"
              >
                {urgent ? (
                  <>
                    <div className="flex items-center gap-2.5 text-[12px] font-medium text-red">
                      <Siren size={14} aria-hidden /> One fixed message, in every language
                    </div>
                    <p className="mt-3.5 text-[14px] font-medium leading-relaxed text-text-primary">{URGENT_MESSAGE}</p>
                    <p className="mt-3 text-[11.5px] text-text-tertiary">No AI wording, no guess about the cause: the same words every time.</p>
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-2.5 text-[12px] font-medium text-cyan">
                      <MessageCircleQuestion size={14} aria-hidden /> A question for your doctor
                    </div>
                    <p className="mt-3.5 text-[13.5px] leading-relaxed text-text-secondary">
                      The AI won&apos;t say what it means. It can explain your past reports in plain language and help you
                      prepare questions for your visit, each one tied to your record.
                    </p>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
