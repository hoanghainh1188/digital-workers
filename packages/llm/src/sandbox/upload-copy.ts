import type { UploadFile } from './anthropic-api.ts';

/**
 * The per-run copy of a skill sent to the provider (change add-skill-scripts D1 step 2,
 * 0.2 #288). The workspace is shared by every company, so the name is unique per run; and the
 * Skills API refuses names with `anthropic` / `claude` and XML tags in name or description,
 * which our own package rules allow. Only SKILL.md's frontmatter is rewritten: its body,
 * scripts/ and every other file stay byte for byte.
 */

const FRONTMATTER = /^﻿?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const DESCRIPTION_MAX = 1024;
const FALLBACK_DESCRIPTION = 'Chạy script của kỹ năng theo yêu cầu.';

export function uploadName(runId: string): string {
  return `dw-${runId.toLowerCase()}`;
}

export function sanitizeDescription(description: string): string {
  const clean = description.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  const cut = [...clean].slice(0, DESCRIPTION_MAX).join('');
  return cut || FALLBACK_DESCRIPTION;
}

export function rewriteSkillMd(skillMd: string, name: string, description: string): string {
  const match = FRONTMATTER.exec(skillMd);
  const body = match ? skillMd.slice(match[0].length) : skillMd;
  // JSON strings are valid YAML double-quoted scalars.
  return `---\nname: ${name}\ndescription: ${JSON.stringify(sanitizeDescription(description))}\n---\n${body}`;
}

export function uploadCopy(
  files: readonly UploadFile[],
  name: string,
  description: string,
): UploadFile[] {
  return files.map((file) =>
    file.path === 'SKILL.md'
      ? {
          path: file.path,
          content: Buffer.from(rewriteSkillMd(file.content.toString('utf8'), name, description)),
        }
      : file,
  );
}
