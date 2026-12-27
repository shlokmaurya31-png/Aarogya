"use client";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { BACKGROUND_HEADER } from "@/lib/auth/background";

/**
 * Clinic first — the clinic screens' small building blocks, in the original look (components/kit): phone-first (48px touch targets, 16px text so
 * phones don't zoom), no images or effects, so a mid-range Android phone on slow 4G stays fast (perf:mobile).
 */
export async function api<T = Record<string, unknown>>(url: string, init?: { method?: string; body?: unknown; background?: boolean }): Promise<T> {
  const res = await fetch(url, {
    method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
    headers: { ...(init?.body !== undefined ? { "content-type": "application/json" } : {}), ...(init?.background ? { [BACKGROUND_HEADER]: "1" } : {}) },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? "Error");
  return data;
}
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function Btn({ className, tone = "primary", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "primary" | "plain" | "danger" }) {
  return (
    <button
      {...p}
      className={cn(
        "inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-5 text-[16px] font-medium transition active:scale-[0.98] disabled:opacity-50 sm:min-h-10 sm:px-4 sm:text-[13px]",
        tone === "primary" && "bg-cyan text-ink hover:brightness-110",
        tone === "plain" && "border border-hairline-strong bg-card text-text-primary hover:border-cyan/40 hover:text-cyan",
        tone === "danger" && "border border-red/30 text-red dark:text-[#fca5a5] hover:bg-red/5",
        className,
      )}
    />
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("flex flex-col gap-1.5 text-[13px] text-text-secondary", className)}>
      <span>{label}</span>
      {children}
      {hint ? <span className="text-[12px] text-text-tertiary">{hint}</span> : null}
    </label>
  );
}

const box = "min-h-12 w-full rounded-xl border border-hairline-strong bg-card-raised px-3.5 text-[16px] text-text-primary sm:min-h-10 sm:text-[14px]";
export function TextIn(p: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cn(box, p.className)} />;
}
export function Pick({ children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={cn(box, p.className)}>{children}</select>;
}

export function Panel({ title, children, className, actions }: { title?: string; children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <section className={cn("min-w-0 rounded-[20px] border border-hairline bg-card p-4 sm:p-5 sm:text-[14px]", className)}>
      {title || actions ? (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title ? <h2 className="text-[14px] font-semibold text-text-primary">{title}</h2> : <span />}
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Note({ tone = "info", children }: { tone?: "info" | "error" | "ok"; children: ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={cn("rounded-2xl border px-3.5 py-2.5 text-[14px]", tone === "error" ? "border-red/25 bg-red/5 text-red" : tone === "ok" ? "border-emerald/25 bg-emerald/5 text-emerald" : "border-hairline bg-fill-subtle text-text-secondary")}>
      {children}
    </p>
  );
}

export function rupees(minor: number) {
  return `₹${(minor / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}
