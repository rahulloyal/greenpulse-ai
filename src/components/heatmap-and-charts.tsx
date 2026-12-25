"use client";

import React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

function cellColor(count: number): string {
  if (count <= 0) return "bg-[#17171b] border-white/[0.06]";
  if (count === 1) return "bg-[#0e4429] border-[#135c37]";
  if (count === 2) return "bg-[#006d32] border-[#048840]";
  if (count === 3) return "bg-[#26a641] border-[#33ba50]";
  return "bg-[#39d353] border-[#4ae363]";
}

export function ContributionHeatmap({
  data,
}: {
  data: Array<{ date: string; count: number }>;
}) {
  const weeks: Array<Array<{ date: string; count: number }>> = [];
  for (let i = 0; i < data.length; i += 7) {
    weeks.push(data.slice(i, i + 7));
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto pb-1">
        <div className="inline-flex gap-1">
          {weeks.map((week, wIdx) => (
            <div key={wIdx} className="flex flex-col gap-1">
              {week.map((day) => (
                <div
                  key={day.date}
                  title={`${day.date}: ${day.count} commit${day.count === 1 ? "" : "s"}`}
                  className={`h-3.5 w-3.5 rounded-[3px] border transition-transform hover:scale-125 ${cellColor(day.count)}`}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between text-[11px] text-[#5c6b7e]">
        <span>Tracked commits pushed by GreenPulse AI (last 26 weeks)</span>
        <div className="flex items-center gap-1">
          <span>Less</span>
          {[0, 1, 2, 3, 4].map((level) => (
            <span
              key={level}
              className={`inline-block h-2.5 w-2.5 rounded-[2px] border ${cellColor(level)}`}
            />
          ))}
          <span>More</span>
        </div>
      </div>
    </div>
  );
}

export function ActivityChart({
  series,
}: {
  series: Array<{
    date: string;
    commits: number;
    dryRuns: number;
    tokens: number;
    avgLatencyMs: number;
  }>;
}) {
  const hasAny = series.some((d) => d.commits > 0 || d.dryRuns > 0 || d.tokens > 0);
  if (!hasAny) {
    return (
      <div className="flex h-52 items-center justify-center rounded-lg border border-dashed border-white/[0.08] bg-[#0a0a0c] text-xs text-[#5c6b7e]">
        Run a live AI router test or repository dry-run to populate charts.
      </div>
    );
  }

  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={series} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1b2430" vertical={false} />
          <XAxis
            dataKey="date"
            stroke="#5c6b7e"
            tick={{ fontSize: 11, fill: "#8b9bb0" }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            stroke="#5c6b7e"
            tick={{ fontSize: 11, fill: "#8b9bb0" }}
            axisLine={false}
            tickLine={false}
            allowDecimals={false}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "#121216",
              borderColor: "rgba(255,255,255,0.12)",
              borderRadius: "8px",
              fontSize: "12px",
              color: "#eef2f6",
            }}
            cursor={{ fill: "rgba(34,197,94,0.06)" }}
          />
          <Bar dataKey="commits" name="Live Commits" fill="#22c55e" radius={[4, 4, 0, 0]} />
          <Bar dataKey="dryRuns" name="Dry-Run Previews" fill="#38bdf8" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
