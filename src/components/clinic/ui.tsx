"use client";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { BACKGROUND_HEADER } from "@/lib/auth/background";

/**
 * Clinic first — the clinic screens' small, plain building blocks: phone-first (48px touch targets, 16px text so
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
        "inline-flex min-h-12 items-center justify-center gap-2 rounded-lg px-4 text-[16px] font-medium disabled:opacity-50 sm:min-h-10 sm:text-[14px]",
        tone === "primary" && "bg-[#0b5c4b] text-white",
        tone === "plain" && "border border-hairline bg-card text-text-primary",
        tone === "danger" && "border border-danger text-danger",
        className,
      )}
    />
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("flex flex-col gap-1 text-[14px] text-text-secondary", className)}>
      <span>{label}</span>
      {children}
      {hint ? <span className="text-[12px] text-text-tertiary">{hint}</span> : null}
    </label>
  );
}

const box = "min-h-12 w-full rounded-lg border border-hairline bg-card px-3 text-[16px] text-text-primary sm:min-h-10 sm:text-[14px]";
export function TextIn(p: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cn(box, p.className)} />;
}
export function Pick({ children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={cn(box, p.className)}>{children}</select>;
}

export function Panel({ title, children, className, actions }: { title?: string; children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <section className={cn("rounded-xl border border-hairline bg-card p-4", className)}>
      {title || actions ? (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title ? <h2 className="text-[16px] font-semibold text-text-primary">{title}</h2> : <span />}
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Note({ tone = "info", children }: { tone?: "info" | "error" | "ok"; children: ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={cn("rounded-lg px-3 py-2 text-[14px]", tone === "error" ? "bg-red-50 text-red-800" : tone === "ok" ? "bg-emerald-50 text-emerald-900" : "bg-slate-100 text-slate-800")}>
      {children}
    </p>
  );
}

export function rupees(minor: number) {
  return `₹${(minor / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}
