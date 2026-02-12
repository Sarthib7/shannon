// Copyright (C) 2025 Keygraph, Inc.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License version 3
// as published by the Free Software Foundation.

/**
 * Skill Forge — In-Memory Store
 *
 * Simple in-memory store for execution_log, skill_stats, and
 * skill_versions. No database, no files — data lives for the
 * duration of the process.
 *
 * The forge runs once when the agent calls it, uses whatever
 * profiler data has accumulated in memory, and returns a report.
 * Next process restart = fresh slate.
 */

import type {
  ExecutionLogEntry,
  SkillStats,
  SkillVersion,
} from './types.js';

// ---------------------------------------------------------------------------
// In-memory store
// ---------------------------------------------------------------------------

export class ForgeStore {
  private executionLog: ExecutionLogEntry[] = [];
  private skillStats: Record<string, SkillStats> = {};
  private skillVersions: SkillVersion[] = [];
  private nextExecId = 1;
  private nextVersionId = 1;

  // -------------------------------------------------------------------------
  // execution_log
  // -------------------------------------------------------------------------

  insertExecution(entry: Omit<ExecutionLogEntry, 'id'>): number {
    const id = this.nextExecId++;
    this.executionLog.push({ ...entry, id });
    return id;
  }

  getExecutionsBySkill(skillId: string, limit: number = 100): ExecutionLogEntry[] {
    return this.executionLog
      .filter((e) => e.skill_id === skillId)
      .sort((a, b) => (b.id ?? 0) - (a.id ?? 0))
      .slice(0, limit);
  }

  getExecutionsBySession(sessionId: string): ExecutionLogEntry[] {
    return this.executionLog.filter((e) => e.session_id === sessionId);
  }

  getAllExecutions(limit: number = 500): ExecutionLogEntry[] {
    return this.executionLog
      .sort((a, b) => (b.id ?? 0) - (a.id ?? 0))
      .slice(0, limit);
  }

  // -------------------------------------------------------------------------
  // skill_stats — computed aggregates
  // -------------------------------------------------------------------------

  refreshSkillStats(): void {
    const grouped = new Map<string, ExecutionLogEntry[]>();
    for (const entry of this.executionLog) {
      const existing = grouped.get(entry.skill_id) ?? [];
      existing.push(entry);
      grouped.set(entry.skill_id, existing);
    }

    const newStats: Record<string, SkillStats> = {};
    for (const [skillId, entries] of grouped) {
      const durations = entries
        .filter((e) => e.duration_ms !== null)
        .map((e) => e.duration_ms!);
      const tokensIn = entries
        .filter((e) => e.tokens_in !== null)
        .map((e) => e.tokens_in!);
      const tokensOut = entries
        .filter((e) => e.tokens_out !== null)
        .map((e) => e.tokens_out!);
      const costs = entries
        .filter((e) => e.cost_usd !== null)
        .map((e) => e.cost_usd!);
      const successCount = entries.filter((e) => e.success).length;

      const avg = (arr: number[]) =>
        arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
      const p95 = (arr: number[]) => {
        if (arr.length === 0) return 0;
        const sorted = [...arr].sort((a, b) => a - b);
        const idx = Math.ceil(sorted.length * 0.95) - 1;
        return sorted[Math.max(0, idx)] ?? 0;
      };

      // Trend: compare last 5 durations vs previous 5
      const recentDurations = durations.slice(-5);
      const olderDurations = durations.slice(-10, -5);
      let trend: 'improving' | 'degrading' | 'stable' = 'stable';
      if (recentDurations.length >= 3 && olderDurations.length >= 3) {
        const recentAvg = avg(recentDurations);
        const olderAvg = avg(olderDurations);
        const delta = (recentAvg - olderAvg) / olderAvg;
        if (delta < -0.1) trend = 'improving';
        else if (delta > 0.1) trend = 'degrading';
      }

      const lastEntry = entries[entries.length - 1];
      newStats[skillId] = {
        skill_id: skillId,
        total_runs: entries.length,
        avg_duration_ms: Math.round(avg(durations)),
        p95_duration_ms: Math.round(p95(durations)),
        avg_tokens_in: Math.round(avg(tokensIn)),
        avg_tokens_out: Math.round(avg(tokensOut)),
        avg_cost_usd: parseFloat(avg(costs).toFixed(4)),
        success_rate: entries.length > 0 ? parseFloat((successCount / entries.length).toFixed(3)) : 0,
        last_run_at: lastEntry?.finished_at ?? lastEntry?.started_at ?? '',
        trend,
      };
    }

    this.skillStats = newStats;
  }

  getSkillStats(skillId: string): SkillStats | null {
    return this.skillStats[skillId] ?? null;
  }

  getAllSkillStats(): SkillStats[] {
    return Object.values(this.skillStats);
  }

  // -------------------------------------------------------------------------
  // skill_versions
  // -------------------------------------------------------------------------

  insertVersion(version: Omit<SkillVersion, 'id'>): number {
    const id = this.nextVersionId++;
    this.skillVersions.push({ ...version, id });
    return id;
  }

  getVersions(skillId: string): SkillVersion[] {
    return this.skillVersions
      .filter((v) => v.skill_id === skillId)
      .sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
  }

  getActiveVersion(skillId: string): SkillVersion | null {
    return this.skillVersions.find(
      (v) => v.skill_id === skillId && v.is_active
    ) ?? null;
  }

  setActiveVersion(skillId: string, versionId: string): void {
    for (const v of this.skillVersions) {
      if (v.skill_id === skillId) {
        v.is_active = v.version_id === versionId;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Utility
  // -------------------------------------------------------------------------

  clear(): void {
    this.executionLog = [];
    this.skillStats = {};
    this.skillVersions = [];
    this.nextExecId = 1;
    this.nextVersionId = 1;
  }
}

// ---------------------------------------------------------------------------
// Singleton — lives for the process lifetime
// ---------------------------------------------------------------------------

let _instance: ForgeStore | null = null;

export function getForgeStore(): ForgeStore {
  if (!_instance) {
    _instance = new ForgeStore();
  }
  return _instance;
}

export function resetForgeStore(): void {
  _instance = null;
}
