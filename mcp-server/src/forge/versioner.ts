// Copyright (C) 2025 Keygraph, Inc.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License version 3
// as published by the Free Software Foundation.

/**
 * Skill Forge — Versioner
 *
 * Manages skill version lifecycle in memory: checkpoint, promote, rollback.
 * No files written — version content is held in the in-memory store.
 */

import { getForgeStore } from './db.js';
import { hashContent } from './profiler.js';
import type { SkillVersion, ForgeConfig } from './types.js';

// In-memory content storage (skill_id/version_id → content)
const _contentStore = new Map<string, string>();

function contentKey(skillId: string, versionId: string): string {
  return `${skillId}/${versionId}`;
}

// ---------------------------------------------------------------------------
// Checkpoint: save the current version of a skill
// ---------------------------------------------------------------------------

/**
 * Create a checkpoint of the current skill content.
 * Returns the version_id of the saved checkpoint.
 */
export function checkpointSkill(
  skillId: string,
  content: string,
  _config?: Partial<ForgeConfig>
): string {
  const store = getForgeStore();

  // Determine version number
  const existingVersions = store.getVersions(skillId);
  const nextNum = existingVersions.length + 1;
  const versionId = `v${nextNum}`;

  // Store content in memory
  _contentStore.set(contentKey(skillId, versionId), content);

  // Check if this is the first version — make it active by default
  const isFirst = existingVersions.length === 0;

  // Record in store
  const version: Omit<SkillVersion, 'id'> = {
    skill_id: skillId,
    version_id: versionId,
    created_at: new Date().toISOString(),
    content_hash: hashContent(content),
    content_path: `memory://${skillId}/${versionId}`,
    is_active: isFirst,
    promoted_from: null,
    promotion_reason: null,
    rollback_of: null,
  };

  store.insertVersion(version);

  return versionId;
}

// ---------------------------------------------------------------------------
// Promote: swap to a new version
// ---------------------------------------------------------------------------

/**
 * Promote a candidate version to active.
 * Records the promotion reason and deactivates the old version.
 */
export function promoteVersion(
  skillId: string,
  candidateVersionId: string,
  reason: string,
  _config?: Partial<ForgeConfig>
): void {
  const store = getForgeStore();

  // Get previous active version
  const previousActive = store.getActiveVersion(skillId);

  // Set new active version
  store.setActiveVersion(skillId, candidateVersionId);

  // Update the candidate's metadata with promotion info
  const versions = store.getVersions(skillId);
  const candidate = versions.find((v) => v.version_id === candidateVersionId);
  if (candidate) {
    candidate.promoted_from = previousActive?.version_id ?? null;
    candidate.promotion_reason = reason;
  }
}

// ---------------------------------------------------------------------------
// Rollback: revert to a previous version
// ---------------------------------------------------------------------------

/**
 * Roll back to a specific previous version.
 * Creates a new version entry that references the rollback source.
 */
export function rollbackVersion(
  skillId: string,
  targetVersionId: string,
  _config?: Partial<ForgeConfig>
): string {
  const store = getForgeStore();

  // Verify target version exists
  const versions = store.getVersions(skillId);
  const targetVersion = versions.find((v) => v.version_id === targetVersionId);
  if (!targetVersion) {
    throw new Error(`Version ${targetVersionId} not found for skill ${skillId}`);
  }

  // Read the target version's content
  const content = _contentStore.get(contentKey(skillId, targetVersionId));
  if (!content) {
    throw new Error(`Version content not found for ${skillId}/${targetVersionId}`);
  }

  // Create a new version as rollback
  const nextNum = versions.length + 1;
  const rollbackVersionId = `v${nextNum}`;
  _contentStore.set(contentKey(skillId, rollbackVersionId), content);

  const rollbackEntry: Omit<SkillVersion, 'id'> = {
    skill_id: skillId,
    version_id: rollbackVersionId,
    created_at: new Date().toISOString(),
    content_hash: targetVersion.content_hash,
    content_path: `memory://${skillId}/${rollbackVersionId}`,
    is_active: true,
    promoted_from: null,
    promotion_reason: `Rollback to ${targetVersionId}`,
    rollback_of: targetVersionId,
  };

  store.insertVersion(rollbackEntry);
  store.setActiveVersion(skillId, rollbackVersionId);

  return rollbackVersionId;
}

// ---------------------------------------------------------------------------
// Utility functions
// ---------------------------------------------------------------------------

/**
 * Get the content of a specific version.
 */
export function getVersionContent(
  skillId: string,
  versionId: string,
  _config?: Partial<ForgeConfig>
): string | null {
  return _contentStore.get(contentKey(skillId, versionId)) ?? null;
}

/**
 * Get the active version's content for a skill.
 */
export function getActiveVersionContent(
  skillId: string,
  _config?: Partial<ForgeConfig>
): string | null {
  const store = getForgeStore();
  const active = store.getActiveVersion(skillId);
  if (!active) return null;
  return _contentStore.get(contentKey(skillId, active.version_id)) ?? null;
}

/**
 * List all versions for a skill with their metadata.
 */
export function listVersions(
  skillId: string,
  _config?: Partial<ForgeConfig>
): SkillVersion[] {
  return getForgeStore().getVersions(skillId);
}

/**
 * Prune old versions (no-op in memory mode — kept for API compatibility).
 */
export function pruneVersions(
  _skillId: string,
  _config?: Partial<ForgeConfig>
): number {
  return 0;
}
