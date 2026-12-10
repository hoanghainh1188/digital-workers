import { FileText, FlaskConical, Paperclip, Pencil, Trash2 } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { CheckList } from '@/components/skills/check-list';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Textarea } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import {
  draftHeader,
  findMarker,
  frameSections,
  hasFullFrame,
  MAX_SESSION_FILES,
  type SessionView,
  sessionFilePath,
} from '@/lib/skill-builder';
import { type Check, formatBytes } from '@/lib/skills';
import { cn } from '@/lib/utils';
import { DraftChecks } from './draft-checks.tsx';
import { SkillMdView } from './skill-md-view.tsx';

export type DraftSaveResult =
  | { ok: true }
  | { ok: false; conflict: boolean; message: string; checks: Check[] | null };

/** Head line: name and what saving makes ("chưa lưu", or "v3 → v4 chưa lưu"). */
function headLine(view: SessionView, name: string | null): string {
  const unsaved = t('builder.draft.unsaved');
  if (view.mode === 'edit' && view.base) {
    const next = view.base.status === 'draft' ? view.base.number : view.base.number + 1;
    return `${name ?? ''} · v${view.base.number} → v${next} ${unsaved}`;
  }
  return `${name ?? ''} · ${unsaved}`;
}

/**
 * Khung bản nháp (spec "Khung bản nháp", "Sửa tay trên web", "Kiểm tra gói trên màn"): the
 * 5 sections with markers, `SKILL.md` (read or edit by hand), diff of an edit session,
 * files, checks; and the Chạy thử tab (`testPane`), off until the draft has its 5 sections (D9).
 */
export function DraftPane({
  view,
  readOnly,
  onSaveDraft,
  onRename,
  onAddFiles,
  onRemoveFile,
  tab,
  onTab,
  testPane,
  footer,
}: {
  view: SessionView;
  readOnly: boolean;
  onSaveDraft: (skillMd: string, revision: number) => Promise<DraftSaveResult>;
  onRename: (name: string) => Promise<void>;
  onAddFiles: (files: File[]) => Promise<string | null>;
  onRemoveFile: (path: string) => Promise<void>;
  tab: 'draft' | 'test';
  onTab: (tab: 'draft' | 'test') => void;
  testPane: ReactNode;
  footer?: ReactNode;
}) {
  const header = draftHeader(view.skillMd);
  const sections = frameSections(view.skillMd);
  const [focus, setFocus] = useState<{ section: string; nonce: number } | null>(null);
  const [editing, setEditing] = useState<{ text: string; revision: number } | null>(null);
  const [problem, setProblem] = useState<Exclude<DraftSaveResult, { ok: true }> | null>(null);
  const [saving, setSaving] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const started = view.skillMd.trim() !== '' && (view.started || view.mode === 'edit');
  const frameReady = hasFullFrame(view.skillMd);
  const testing = tab === 'test' && frameReady;

  function jump(section: string) {
    if (editing && editor.current) {
      const range = findMarker(editing.text, section);
      if (!range) return;
      editor.current.focus();
      editor.current.setSelectionRange(range[0], range[1]);
      return;
    }
    setFocus((current) => ({ section, nonce: (current?.nonce ?? 0) + 1 }));
  }

  async function saveEdit() {
    if (!editing) return;
    setSaving(true);
    setProblem(null);
    const result = await onSaveDraft(editing.text, editing.revision);
    setSaving(false);
    if (result.ok) setEditing(null);
    else setProblem(result);
  }

  return (
    <section
      aria-labelledby="builder-draft-heading"
      className="flex min-w-0 flex-col gap-4 overflow-hidden rounded-xl border bg-card p-4"
    >
      <header>
        <h2 id="builder-draft-heading" className="text-sm font-semibold">
          {header.title ?? t('builder.draft.tabs')}
        </h2>
        <p className="text-xs text-muted-foreground">{headLine(view, header.name)}</p>
      </header>
      <div role="tablist" aria-label={t('builder.draft.tabs')} className="flex gap-1 border-b">
        <TabButton id="skill" selected={!testing} onSelect={() => onTab('draft')}>
          <FileText aria-hidden="true" className="mr-1.5 inline size-4" />
          {t('builder.draft.tabSkill')}
        </TabButton>
        <TabButton
          id="test"
          selected={testing}
          disabled={!frameReady}
          title={frameReady ? undefined : t('builder.draft.tabTestDisabled')}
          onSelect={() => onTab('test')}
        >
          <FlaskConical aria-hidden="true" className="mr-1.5 inline size-4" />
          {t('builder.draft.tabTest')}
        </TabButton>
      </div>
      {frameReady ? null : (
        <p className="-mt-2 text-xs text-muted-foreground">{t('builder.draft.tabTestDisabled')}</p>
      )}
      <div
        id="builder-tab-test-panel"
        role="tabpanel"
        aria-labelledby="builder-tab-test"
        hidden={!testing}
        className="grid gap-4"
      >
        {frameReady ? testPane : null}
      </div>
      <div
        id="builder-tab-skill-panel"
        role="tabpanel"
        aria-labelledby="builder-tab-skill"
        hidden={testing}
        className="grid gap-4"
      >
        <SectionList sections={sections} writing={view.busy} onJump={jump} />
        {view.mode === 'edit' && view.diff && view.base ? (
          <DiffView diff={view.diff} baseNumber={view.base.number} />
        ) : null}
        {editing ? (
          <div className="grid gap-2">
            <label htmlFor="builder-skill-md" className="sr-only">
              {t('builder.draft.editor')}
            </label>
            <Textarea
              ref={editor}
              id="builder-skill-md"
              rows={18}
              className="font-mono text-xs"
              value={editing.text}
              onChange={(event) => setEditing({ ...editing, text: event.target.value })}
            />
            {problem ? (
              <Callout tone={problem.conflict ? 'warning' : 'danger'} role="alert">
                <p>{problem.conflict ? t('builder.draft.changed') : problem.message}</p>
                {problem.checks ? <CheckList checks={problem.checks} /> : null}
                {problem.conflict ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-2"
                    onClick={() => {
                      setEditing({ text: view.skillMd, revision: view.revision });
                      setProblem(null);
                    }}
                  >
                    {t('builder.draft.loadLatest')}
                  </Button>
                ) : null}
              </Callout>
            ) : null}
            <div className="flex gap-2">
              <Button type="button" disabled={saving} onClick={saveEdit}>
                {saving ? <Spinner /> : null}
                {t('builder.draft.saveEdit')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  setEditing(null);
                  setProblem(null);
                }}
              >
                {t('builder.draft.cancelEdit')}
              </Button>
            </div>
          </div>
        ) : started ? (
          <div className="grid gap-2">
            <SkillMdView skillMd={view.skillMd} focus={focus} />
            {readOnly ? null : (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={view.busy}
                  onClick={() => setEditing({ text: view.skillMd, revision: view.revision })}
                >
                  <Pencil />
                  {t('builder.draft.edit')}
                </Button>
              </div>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('builder.draft.empty')}</p>
        )}
        <FileList
          view={view}
          readOnly={readOnly}
          onAddFiles={onAddFiles}
          onRemoveFile={onRemoveFile}
        />
        {started ? (
          <DraftChecks view={view} disabled={readOnly || view.busy} onRename={onRename} />
        ) : null}
      </div>
      {footer}
    </section>
  );
}

function TabButton({
  id,
  selected,
  disabled,
  title,
  onSelect,
  children,
}: {
  id: 'skill' | 'test';
  selected: boolean;
  disabled?: boolean;
  title?: string;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      id={`builder-tab-${id}`}
      type="button"
      role="tab"
      aria-selected={selected}
      aria-controls={`builder-tab-${id}-panel`}
      disabled={disabled}
      title={title}
      onClick={onSelect}
      className={cn(
        '-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        selected
          ? 'border-primary text-primary-ink'
          : 'border-transparent text-muted-foreground hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}

function SectionList({
  sections,
  writing,
  onJump,
}: {
  sections: ReturnType<typeof frameSections>;
  writing: boolean;
  onJump: (section: string) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <h3 className="text-xs text-muted-foreground">
        {writing ? t('builder.draft.frameWriting') : t('builder.draft.frame')}
      </h3>
      <ul aria-label={t('builder.draft.sections')} className="flex flex-wrap gap-1.5">
        {sections.map((section) => {
          const label = section.missing
            ? tf('builder.draft.section.missing', { name: section.name, n: section.missing })
            : section.present
              ? tf('builder.draft.section.ok', { name: section.name })
              : tf('builder.draft.section.empty', { name: section.name });
          const tone = section.missing
            ? 'border-warning-soft bg-warning-soft text-warning-ink'
            : section.present
              ? 'border-success-soft bg-success-soft text-success-ink'
              : 'text-muted-foreground';
          return (
            <li key={section.name}>
              {section.missing ? (
                <button
                  type="button"
                  onClick={() => onJump(section.name)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-xs font-medium underline-offset-2 hover:underline',
                    tone,
                  )}
                >
                  {label}
                </button>
              ) : (
                <span className={cn('inline-block rounded-full border px-2.5 py-1 text-xs', tone)}>
                  {section.present ? '✓ ' : ''}
                  {label}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function DiffView({
  diff,
  baseNumber,
}: {
  diff: NonNullable<SessionView['diff']>;
  baseNumber: number;
}) {
  const changed = diff.added + diff.removed > 0;
  // Changed lines with one line of context around them.
  const keep = new Set<number>();
  diff.lines.forEach((line, index) => {
    if (line.op === 'same') return;
    for (const near of [index - 1, index, index + 1]) keep.add(near);
  });
  return (
    <section aria-labelledby="builder-diff" className="grid gap-1.5">
      <h3 id="builder-diff" className="flex items-center gap-2 text-sm font-semibold">
        {tf('builder.draft.diff', { n: baseNumber })}
        <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium tabular-nums">
          {tf('builder.draft.diffCount', { added: diff.added, removed: diff.removed })}
        </span>
      </h3>
      {changed ? (
        <pre
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable block must be reachable by keyboard
          tabIndex={0}
          className="max-h-64 overflow-auto rounded-lg bg-canvas p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words"
        >
          {diff.lines.map((line, index) =>
            keep.has(index) ? (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
                key={index}
                className={cn(
                  'block',
                  line.op === 'add' && 'bg-success-soft text-success-ink',
                  line.op === 'del' && 'bg-destructive-soft text-destructive-ink line-through',
                )}
              >
                {line.op === 'add' ? '+ ' : line.op === 'del' ? '- ' : '  '}
                {line.text}
              </span>
            ) : null,
          )}
        </pre>
      ) : (
        <p className="text-xs text-muted-foreground">
          {tf('builder.draft.diffNone', { n: baseNumber })}
        </p>
      )}
    </section>
  );
}

function FileList({
  view,
  readOnly,
  onAddFiles,
  onRemoveFile,
}: {
  view: SessionView;
  readOnly: boolean;
  onAddFiles: (files: File[]) => Promise<string | null>;
  onRemoveFile: (path: string) => Promise<void>;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const canChange = view.mode === 'create' && !readOnly && !view.busy;
  return (
    <section aria-labelledby="builder-files" className="grid gap-1.5 text-sm">
      <div className="flex items-baseline gap-2">
        <h3 id="builder-files" className="text-sm font-semibold">
          {view.files.length
            ? tf('builder.draft.files', { n: view.files.length })
            : t('builder.draft.noFiles')}
        </h3>
        <span className="text-xs text-muted-foreground">{formatBytes(view.checks.totalBytes)}</span>
      </div>
      {view.files.length ? (
        <ul className="grid gap-1">
          {view.files.map((file) => (
            <li key={file.path} className="flex items-center gap-2">
              <Paperclip aria-hidden="true" className="size-3.5 text-muted-foreground" />
              <span className="min-w-0 truncate font-mono text-xs">{file.path}</span>
              <span className="text-xs text-muted-foreground">{formatBytes(file.size)}</span>
              {canChange ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={tf('builder.draft.removeFile', { path: file.path })}
                  onClick={() => void onRemoveFile(file.path)}
                >
                  <Trash2 />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {view.mode === 'edit' ? (
        <p className="text-xs text-muted-foreground">{t('builder.edit.filesLocked')}</p>
      ) : null}
      {canChange && view.files.length < MAX_SESSION_FILES ? (
        <div>
          <input
            ref={picker}
            type="file"
            multiple
            className="sr-only"
            // The visible button opens it: hidden from assistive technology so it is not listed twice.
            aria-hidden="true"
            tabIndex={-1}
            onChange={async (event) => {
              const picked = [...(event.target.files ?? [])];
              if (picker.current) picker.current.value = '';
              const refused = picked.filter((file) => !sessionFilePath(file.name));
              const accepted = picked.filter((file) => sessionFilePath(file.name));
              const bad = refused.map((file) => tf('builder.start.badFile', { name: file.name }));
              const failed = accepted.length ? await onAddFiles(accepted) : null;
              const all = [...bad, ...(failed ? [failed] : [])];
              setProblem(all.length ? all.join(' ') : null);
            }}
          />
          <Button type="button" variant="outline" onClick={() => picker.current?.click()}>
            <Paperclip />
            {t('builder.draft.addFile')}
          </Button>
        </div>
      ) : null}
      {problem ? (
        <Callout tone="danger" role="alert">
          {problem}
        </Callout>
      ) : null}
    </section>
  );
}
