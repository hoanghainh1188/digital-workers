import { SCRIPT_REQUEST_MAX_CHARS } from '@dw/core/skills';
import { Link } from '@tanstack/react-router';
import { Paperclip, TriangleAlert, X } from 'lucide-react';
import {
  type ChangeEvent,
  type Dispatch,
  type SetStateAction,
  useEffect,
  useId,
  useState,
} from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Field, Select, Textarea } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import type { MessageKey } from '@/i18n/vi';
import { formatVnd, microVndToVnd } from '@/lib/money';
import {
  FAKE_FILE_LIMITS,
  type FakeFileProblem,
  formatClock,
  formatSeconds,
  formatSize,
  pickFakeFile,
  reloadsDetail,
  requestLength,
  runStatusKey,
  runTone,
  type ScriptSection,
  type TrialBlock,
  type TrialFile,
  type TrialRun,
  trialBlock,
  trialErrorCode,
  trialErrorKey,
  useDeleteTrialFile,
  useStartTrial,
  useStopTrial,
  useUploadTrialFile,
} from '@/lib/review-scripts';
import { formatAt } from './format.tsx';

/**
 * "Chạy thử" part (spec review-screen "File giả trên web", "Bắt đầu chạy thử trên web",
 * "Theo dõi và dừng chạy thử", "Kết quả chạy thử trên web", design D2–D4). `canRun` is the
 * Owner / Admin of a pending review; everyone else sees the files and the runs only (D4).
 */
export function TrialPart({
  reviewId,
  scanRevision,
  script,
  canDecide,
  pending,
}: {
  reviewId: string;
  scanRevision: number;
  script: ScriptSection;
  /** Owner / Admin; with `pending`, they may run and stop. */
  canDecide: boolean;
  pending: boolean;
}) {
  const canRun = canDecide && pending;
  return (
    <div className="trial-grid">
      <section aria-labelledby={`trial-in-${reviewId}`} className="trial-panel">
        <h3 id={`trial-in-${reviewId}`} className="trial-panel-h">
          {t('reviews.trial.input')}{' '}
          <span className="font-normal text-muted-foreground">{t('reviews.trial.input.only')}</span>
        </h3>
        <div className="trial-panel-b">
          {canRun ? (
            <TrialForm reviewId={reviewId} scanRevision={scanRevision} script={script} />
          ) : (
            <>
              <FakeFileList files={script.trialFiles} />
              <Limits />
              {canDecide ? null : (
                <p className="text-xs text-muted-foreground">{t('reviews.trial.viewOnly')}</p>
              )}
            </>
          )}
        </div>
      </section>
      <section aria-labelledby={`trial-out-${reviewId}`} className="trial-panel">
        <h3 id={`trial-out-${reviewId}`} className="trial-panel-h">
          {t('reviews.trial.result')}
        </h3>
        <div className="trial-panel-b">
          <TrialResults reviewId={reviewId} runs={script.trialRuns} canStop={canRun} />
        </div>
      </section>
    </div>
  );
}

/* ---------- input ---------- */

const BLOCK_KEYS: Readonly<Record<TrialBlock, MessageKey>> = {
  unavailable: 'reviews.trial.blocked.unavailable',
  running: 'reviews.trial.blocked.running',
  limit: 'reviews.trial.blocked.limit',
  tooLong: 'reviews.trial.blocked.tooLong',
};

const PROBLEM_KEYS: Readonly<Record<FakeFileProblem, MessageKey>> = {
  python: 'reviews.trial.error.python',
  tooMany: 'reviews.trial.error.tooMany',
  tooLarge: 'reviews.trial.error.tooLarge',
};

function TrialForm({
  reviewId,
  scanRevision,
  script,
}: {
  reviewId: string;
  scanRevision: number;
  script: ScriptSection;
}) {
  const ids = useId();
  const [chosenScript, setChosenScript] = useState(script.files[0]?.path ?? '');
  const [request, setRequest] = useState('');
  const [inputs, setInputs] = useState<ReadonlySet<string>>(new Set());
  const start = useStartTrial(reviewId);
  const block = trialBlock(script, request);
  const scriptPath = script.files.some((file) => file.path === chosenScript)
    ? chosenScript
    : (script.files[0]?.path ?? '');
  // Files removed meanwhile are dropped from the choice.
  const chosenInputs = script.trialFiles
    .map((file) => file.filename)
    .filter((name) => inputs.has(name));

  function submit() {
    const trimmed = request.trim();
    start.mutate({
      script: scriptPath,
      scanRevision,
      inputs: chosenInputs,
      ...(trimmed ? { request: trimmed } : {}),
    });
  }

  return (
    <>
      <Field id={`${ids}-script`} label={t('reviews.trial.script')}>
        {(props) => (
          <Select
            {...props}
            value={scriptPath}
            onChange={(event) => setChosenScript(event.target.value)}
          >
            {script.files.map((file) => (
              <option key={file.path} value={file.path}>
                {file.path}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field
        id={`${ids}-request`}
        label={
          <>
            {t('reviews.trial.request')}{' '}
            <span className="font-normal text-muted-foreground">
              {t('reviews.trial.requestOptional')}
            </span>
          </>
        }
        hint={tf('reviews.trial.counter', {
          n: requestLength(request),
          max: SCRIPT_REQUEST_MAX_CHARS,
        })}
        error={block === 'tooLong' ? t('reviews.trial.blocked.tooLong') : undefined}
      >
        {(props) => (
          <Textarea
            {...props}
            rows={2}
            value={request}
            onChange={(event) => setRequest(event.target.value)}
          />
        )}
      </Field>
      <FakeFiles
        reviewId={reviewId}
        files={script.trialFiles}
        chosen={inputs}
        onChosen={setInputs}
      />
      <Limits />
      <TrialError error={start.error} />
      <div className="grid justify-items-end gap-1.5">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            {tf('reviews.trial.left', { n: script.trialsLeft })}
          </span>
          <Button
            type="button"
            disabled={block !== null || start.isPending || scriptPath === ''}
            aria-describedby={block ? `${ids}-block` : undefined}
            onClick={submit}
          >
            {start.isPending ? <Spinner /> : null}
            {t(script.trialRuns.length > 0 ? 'reviews.trial.again' : 'reviews.trial.start')}
          </Button>
        </div>
        {block && block !== 'tooLong' ? (
          <p id={`${ids}-block`} className="text-right text-xs text-muted-foreground">
            {t(BLOCK_KEYS[block])}
          </p>
        ) : null}
      </div>
    </>
  );
}

function Limits() {
  const items: ReadonlyArray<[MessageKey, MessageKey]> = [
    ['reviews.trial.limit.timeValue', 'reviews.trial.limit.time'],
    ['reviews.trial.limit.inValue', 'reviews.trial.limit.in'],
    ['reviews.trial.limit.outValue', 'reviews.trial.limit.out'],
  ];
  return (
    <ul className="trial-limits" aria-label={t('reviews.trial.limits')}>
      {items.map(([value, label]) => (
        <li key={label}>
          <b>{t(value)}</b>
          {t(label)}
        </li>
      ))}
    </ul>
  );
}

function FakeBadge() {
  return (
    <span className="trial-fake" title={t('reviews.trial.fake.label')}>
      {t('reviews.trial.fake')}
    </span>
  );
}

/** Read-only list of the fake files (name, size, GIẢ). */
export function FakeFileList({ files }: { files: readonly TrialFile[] }) {
  return (
    <div className="grid gap-1.5">
      <p className="text-sm font-medium">{t('reviews.trial.files')}</p>
      {files.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('reviews.trial.files.none')}</p>
      ) : (
        <ul className="grid gap-1.5">
          {files.map((file) => (
            <li key={file.filename} className="trial-file">
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <b>{file.filename}</b> <small>{formatSize(file.size)}</small>
              </span>
              <FakeBadge />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Upload one file at a time, choose which go into the run, remove (Owner / Admin). */
export function FakeFiles({
  reviewId,
  files,
  chosen,
  onChosen,
}: {
  reviewId: string;
  files: readonly TrialFile[];
  chosen: ReadonlySet<string>;
  /** A state setter: updates take the latest choice, not the one of this render. */
  onChosen: Dispatch<SetStateAction<ReadonlySet<string>>>;
}) {
  const inputId = useId();
  const upload = useUploadTrialFile(reviewId);
  const remove = useDeleteTrialFile(reviewId);
  const [problem, setProblem] = useState<FakeFileProblem | null>(null);

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    upload.reset();
    remove.reset();
    const found = pickFakeFile(files, file, (picked) =>
      upload.mutate(picked, {
        onSuccess: (saved) => onChosen((prev) => new Set([...prev, saved.filename])),
      }),
    );
    setProblem(found);
  }

  function toggle(name: string) {
    onChosen((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function drop(name: string) {
    upload.reset();
    setProblem(null);
    remove.mutate(name);
  }

  const error = problem ? t(PROBLEM_KEYS[problem]) : (upload.error ?? remove.error);
  return (
    <div className="grid gap-1.5">
      <p className="text-sm font-medium">{t('reviews.trial.files')}</p>
      {files.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('reviews.trial.files.none')}</p>
      ) : (
        <ul className="grid gap-1.5">
          {files.map((file) => {
            const checkId = `${inputId}-${file.filename}`;
            return (
              <li key={file.filename} className="trial-file">
                <input
                  id={checkId}
                  type="checkbox"
                  checked={chosen.has(file.filename)}
                  onChange={() => toggle(file.filename)}
                />
                <label htmlFor={checkId} className="min-w-0 [overflow-wrap:anywhere]">
                  <b>{file.filename}</b> <small>{formatSize(file.size)}</small>
                  <span className="sr-only">
                    {' '}
                    {tf('reviews.trial.use', { name: file.filename })}
                  </span>
                </label>
                <FakeBadge />
                <Button
                  type="button"
                  variant="ghost"
                  className="h-7 w-7 px-0"
                  aria-label={tf('reviews.trial.remove', { name: file.filename })}
                  disabled={remove.isPending}
                  onClick={() => drop(file.filename)}
                >
                  <X aria-hidden="true" className="size-4" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <label htmlFor={inputId} className="trial-drop">
        {upload.isPending ? <Spinner /> : <Paperclip aria-hidden="true" className="size-4" />}
        {upload.isPending && upload.variables
          ? tf('reviews.trial.uploading', { name: upload.variables.name })
          : tf('reviews.trial.add', FAKE_FILE_LIMITS)}
      </label>
      <input
        id={inputId}
        type="file"
        className="sr-only"
        disabled={upload.isPending}
        onChange={pick}
      />
      {error ? (
        <p role="alert" className="text-xs text-destructive-ink">
          {typeof error === 'string' ? error : t(trialErrorKey(error))}
        </p>
      ) : null}
      <p className="trial-abroad">
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
        <span>{t('reviews.trial.abroad')}</span>
      </p>
    </div>
  );
}

/** Start / stop errors with their sentence; insufficient credit links to Nạp credit. */
function TrialError({ error }: { error: unknown }) {
  if (!error) return null;
  const code = trialErrorCode(error);
  return (
    <Callout tone={reloadsDetail(error) ? 'warning' : 'danger'} role="alert">
      <p>{t(trialErrorKey(error))}</p>
      {code === 'insufficient_credit' ? (
        <Link to="/credit" className="font-medium text-primary-ink underline">
          {t('reviews.trial.topUp')}
        </Link>
      ) : null}
    </Callout>
  );
}

/* ---------- results ---------- */

/** Newest first, numbered in the order they ran (Lần 1 = the first trial). */
export function orderedRuns(
  runs: readonly TrialRun[],
): ReadonlyArray<{ run: TrialRun; n: number }> {
  return [...runs]
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map((run, index) => ({ run, n: index + 1 }))
    .reverse();
}

export function TrialResults({
  reviewId,
  runs,
  canStop,
}: {
  reviewId: string;
  runs: readonly TrialRun[];
  canStop: boolean;
}) {
  const ordered = orderedRuns(runs);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = ordered.find((item) => item.run.id === openId) ?? ordered[0];
  if (!open) return <p className="trial-empty">{t('reviews.trial.none')}</p>;
  return (
    <>
      <RunCard key={open.run.id} reviewId={reviewId} run={open.run} n={open.n} canStop={canStop} />
      {ordered.length > 1 ? (
        <table className="trial-runs">
          <caption className="review-h3 text-left">{t('reviews.trial.runs')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('reviews.trial.col.no')}</th>
              <th scope="col">{t('reviews.trial.col.result')}</th>
              <th scope="col">{t('reviews.trial.col.time')}</th>
              <th scope="col">{t('reviews.trial.col.charge')}</th>
              <th scope="col">{t('reviews.trial.col.by')}</th>
            </tr>
          </thead>
          <tbody>
            {ordered.map(({ run, n }) => (
              <tr key={run.id} aria-current={run.id === open.run.id ? 'true' : undefined}>
                <td>
                  <button
                    type="button"
                    className="trial-run-open"
                    aria-label={tf('reviews.trial.open', { n })}
                    onClick={() => setOpenId(run.id)}
                  >
                    {n}
                  </button>
                </td>
                <td data-tone={runTone(run.status, run.errorCode)}>
                  {t(runStatusKey(run.status, run.errorCode))}
                  {isStale(run) ? (
                    <small className="block font-normal text-muted-foreground">
                      {t('reviews.trial.stale')}
                    </small>
                  ) : null}
                </td>
                <td className="tabular-nums">
                  {run.durationMs === null
                    ? '—'
                    : tf('reviews.trial.duration', { s: formatSeconds(run.durationMs) })}
                </td>
                <td className="tabular-nums">{formatVnd(microVndToVnd(run.chargeMicroVnd))}</td>
                <td>{run.startedBy?.name ?? t('reviews.trial.someone')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}

/** A succeeded run that no longer counts belongs to an older scan. */
function isStale(run: TrialRun): boolean {
  return run.status === 'succeeded' && !run.countsNow;
}

/** Seconds since `startedAt`, ticking once a second while the run is running. */
function useElapsed(startedAt: string, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [running]);
  return now - Date.parse(startedAt);
}

function RunCard({
  reviewId,
  run,
  n,
  canStop,
}: {
  reviewId: string;
  run: TrialRun;
  n: number;
  canStop: boolean;
}) {
  const stop = useStopTrial(reviewId);
  const running = run.status === 'running';
  const elapsed = useElapsed(run.startedAt, running);
  const stopping = running && (stop.isPending || stop.isSuccess);
  const stopCode = trialErrorCode(stop.error);
  // `not_running` (the run ended before the stop reached it) stays quiet: useStopTrial
  // already reloads the detail on settle (D3).
  const tone = runTone(run.status, run.errorCode);

  return (
    <article className="trial-run" aria-labelledby={`run-${run.id}`}>
      <p id={`run-${run.id}`} className="text-xs text-muted-foreground">
        {tf('reviews.trial.runNo', { n, at: formatAt(run.startedAt) })} ·{' '}
        {tf('reviews.trial.by', {
          name: run.startedBy?.name ?? t('reviews.trial.someone'),
          script: run.script,
        })}
      </p>
      <div className="trial-status" data-tone={tone} role="status">
        <b>{t(runStatusKey(run.status, run.errorCode))}</b>
        {running ? (
          <span className="tabular-nums">
            {tf('reviews.trial.clock', { elapsed: formatClock(elapsed) })}
          </span>
        ) : run.durationMs !== null ? (
          <span className="tabular-nums">
            {tf('reviews.trial.duration', { s: formatSeconds(run.durationMs) })}
          </span>
        ) : null}
        {running ? null : (
          <span className="tabular-nums">
            {tf('reviews.trial.charge', { vnd: formatVnd(microVndToVnd(run.chargeMicroVnd)) })}
          </span>
        )}
        {isStale(run) ? <span>{t('reviews.trial.stale')}</span> : null}
      </div>
      {running && canStop ? (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            disabled={stopping}
            onClick={() => stop.mutate(run.id)}
          >
            {stopping ? <Spinner /> : null}
            {t(stopping ? 'reviews.trial.stopping' : 'reviews.trial.stop')}
          </Button>
        </div>
      ) : null}
      {stop.error && stopCode !== 'not_running' ? <TrialError error={stop.error} /> : null}
      {running ? null : <Outputs run={run} />}
      {running ? null : (
        <div className="grid gap-1">
          <p className="text-sm font-medium">{t('reviews.trial.log')}</p>
          {run.logTail ? (
            <section aria-label={t('reviews.trial.log')} className="contents">
              <pre
                className="trial-log"
                // A scrolling log must be reachable by keyboard (axe scrollable-region-focusable).
                // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users scroll the log.
                tabIndex={0}
              >
                {run.logTail}
              </pre>
            </section>
          ) : (
            <p className="text-xs text-muted-foreground">{t('reviews.trial.logEmpty')}</p>
          )}
        </div>
      )}
    </article>
  );
}

function Outputs({ run }: { run: TrialRun }) {
  return (
    <div className="grid gap-1">
      <p className="text-sm font-medium">{t('reviews.trial.outputs')}</p>
      {run.outputs.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('reviews.trial.outputs.none')}</p>
      ) : (
        <ul className="grid gap-1.5">
          {run.outputs.map((file) => (
            <li key={file.id} className="trial-file">
              {file.purged ? (
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <b>{file.filename}</b>{' '}
                  <small className="text-muted-foreground">{t('reviews.trial.purged')}</small>
                </span>
              ) : (
                <a
                  href={`/files/${encodeURIComponent(run.id)}/${encodeURIComponent(file.id)}`}
                  className="min-w-0 font-medium text-primary-ink underline [overflow-wrap:anywhere]"
                  aria-label={tf('reviews.trial.download', { name: file.filename })}
                >
                  {file.filename}
                </a>
              )}
              <small className="ml-auto shrink-0">{formatSize(file.size)}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
