"use client";

import React from "react";
import { X } from "lucide-react";

export type BadgeTone = "green" | "amber" | "red" | "blue" | "slate";

const TONE_CLASSES: Record<BadgeTone, string> = {
  green: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  amber: "bg-amber-500/10 text-amber-300 border-amber-500/20",
  red: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  blue: "bg-sky-500/10 text-sky-300 border-sky-500/20",
  slate: "bg-white/[0.04] text-zinc-300 border-white/[0.08]",
};

export function StatusBadge({
  tone,
  children,
  dot = false,
}: {
  tone: BadgeTone;
  children: React.ReactNode;
  dot?: boolean;
}) {
  const dotColor: Record<BadgeTone, string> = {
    green: "bg-emerald-400",
    amber: "bg-amber-400",
    red: "bg-rose-400",
    blue: "bg-sky-400",
    slate: "bg-zinc-400",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${TONE_CLASSES[tone]}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${dotColor[tone]}`} />}
      {children}
    </span>
  );
}

export function Panel({
  title,
  subtitle,
  action,
  children,
  className = "",
}: {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-xl border border-white/[0.08] bg-[#121216] ${className}`}
    >
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div>
            {title && <h2 className="text-sm font-medium text-zinc-100">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-zinc-400">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function MetricCard({
  label,
  value,
  sublabel,
  icon,
}: {
  label: string;
  value: string | number;
  sublabel: string;
  icon: React.ReactNode;
  tone?: BadgeTone;
}) {
  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#121216] p-5 transition-colors hover:border-white/[0.14]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-zinc-400">{label}</p>
          <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-zinc-100 tabular-nums">
            {value}
          </p>
          <p className="mt-1 text-xs text-zinc-500">{sublabel}</p>
        </div>
        <div className="rounded-md border border-white/[0.08] bg-[#18181d] p-2 text-zinc-400">
          {icon}
        </div>
      </div>
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-white/[0.12] bg-[#121216]">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/[0.08] bg-[#121216] px-5 py-4">
          <h3 className="text-sm font-medium text-zinc-100">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-100"
            aria-label="Close modal"
          >
            <X className="h-4 w-4 stroke-[1.5]" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function formatRelativeTime(iso: string | null): string {
  if (!iso) return "Never";
  const diffSec = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 0) {
    const ahead = Math.abs(diffSec);
    if (ahead < 60) return `in ${ahead}s`;
    if (ahead < 3600) return `in ${Math.ceil(ahead / 60)}m`;
    return `in ${Math.ceil(ahead / 3600)}h`;
  }
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}
