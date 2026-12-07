import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type {
  AttemptDetail,
  AttemptEventRecord,
  ClientRecord,
} from "../lib/admin-contracts";
import { ActorLabel } from "./ActorLabel";
import type { FollowUpError } from "./AgentFollowUpThread";
import { AdminIcon, type AdminIconName } from "./AdminIcon";
import { isSiteGeneration } from "./site-groups";
import { AttemptSitePreview } from "./AttemptSitePreview";
import { AttemptSeoResearch } from "./AttemptSeoResearch";
import { WorkflowRunPanel } from "./ClientWorkflow";
import { DetailValue } from "./DetailValue";
import { AttemptRunCodeChanges, GenerationActivity } from "./GenerationActivity";
import { activityStageLabel } from "./generation-activity-format";
import { RevisionTimeline } from "./RevisionTimeline";
import type { AdminApi } from "./api";
import {
  DeliveryStatusBadge,
  ExecutionStatusBadge,
  StatusBadge,
} from "./StatusBadge";
import {
  focusedDiagnosticPreviewUrl,
  formatCost,
  formatElapsed,
  formatProfile,
  formatTimestamp,
  previewHref,
  relatedPreviewLink,
  safeEvidenceUrl,
  safeSiteUrl,
} from "./format";

type InspectorView = "overview" | "workflow" | "activity" | "seo" | "preview";

const VIEWS: { id: InspectorView; label: string; icon: AdminIconName }[] = [
  { id: "overview", label: "Overview", icon: "generations" },
  { id: "workflow", label: "Workflow", icon: "operations" },
  { id: "activity", label: "Agent runs", icon: "operations" },
  { id: "seo", label: "SEO research", icon: "search" },
  { id: "preview", label: "Site preview", icon: "panel" },
];

export type AttemptInspectorProps = {
  api: AdminApi;
  attempt: AttemptDetail | null;
  client: ClientRecord | null;
  loading: boolean;
  error: string | null;
  events: AttemptEventRecord[];
  eventsNextCursor: string | null;
  eventCount: number;
  eventsLoading: boolean;
  eventsError: string | null;
  activityEnabled?: boolean;
  followUpsEnabled?: boolean;
  openActivity?: boolean;
  onWorkflowPollingChange?: (attemptId: string | null) => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onClose: () => void;
  onRetry: () => void;
  onLoadMoreEvents: () => void;
  onOpenClient: (clientId: string) => void;
  onOpenAttempt: (attemptId: string) => void;
};

function FailureSection({ attempt }: { attempt: AttemptDetail }) {
  const failure = attempt.failure;
  const evidenceUrl = safeEvidenceUrl(failure.evidenceUrl);
  const hasRecordedFailure = Boolean(
    failure.category ||
    failure.stage ||
    failure.summary ||
    failure.evidenceUrl ||
    failure.nextStep,
  );
  if (
    !hasRecordedFailure &&
    attempt.executionStatus !== "failed" &&
    attempt.executionStatus !== "unknown"
  )
    return null;
  return (
    <section
      className="admin-inspector__block"
      aria-labelledby="attempt-failure-title"
    >
      <h3 id="attempt-failure-title">Failure evidence</h3>
      <dl className="admin-detail-grid">
        <div>
          <dt>Category</dt>
          <dd>{failure.category || "Not recorded"}</dd>
        </div>
        <div>
          <dt>Stage</dt>
          <dd>{failure.stage || "Not recorded"}</dd>
        </div>
      </dl>
      {failure.code ? (
        <p className="admin-muted">
          Code <code>{failure.code}</code>
        </p>
      ) : null}
      {failure.detail &&
      failure.detail.trim() !== (failure.summary || "").trim() ? (
        <pre className="admin-detail-code">{failure.detail}</pre>
      ) : null}
      <div className="admin-inspector__summary">
        <DetailValue value={failure.summary || "Cause not recorded."} />
      </div>
      {failure.nextStep ? (
        <div className="admin-failure-next">
          <strong>Next step</strong>
          <DetailValue value={failure.nextStep} />
        </div>
      ) : (
        <p className="admin-muted">No next step recorded.</p>
      )}
      {!evidenceUrl && failure.evidenceUrl ? (
        <p className="admin-muted">
          Run evidence is available inside the workflow view.
        </p>
      ) : null}
    </section>
  );
}

function EventTimeline({
  events,
  nextCursor,
  eventCount,
  loading,
  error,
  onLoadMore,
  drawer = false,
}: {
  events: AttemptEventRecord[];
  nextCursor: string | null;
  eventCount: number;
  loading: boolean;
  error: string | null;
  onLoadMore: () => void;
  drawer?: boolean;
}) {
  return (
    <section
      className={
        drawer
          ? "admin-inspector__block admin-inspector__block--drawer"
          : "admin-inspector__block"
      }
      aria-labelledby={drawer ? undefined : "attempt-events-title"}
    >
      {drawer ? null : (
        <div className="admin-inspector__block-head">
          <h3 id="attempt-events-title">Stage timeline</h3>
          <span className="admin-muted">{eventCount} events</span>
        </div>
      )}
      {events.length ? (
        <ol
          className={
            drawer ? "admin-timeline admin-timeline--drawer" : "admin-timeline"
          }
        >
          {events.map((event) => {
            const statusTone =
              event.status === "completed" || event.status === "succeeded"
                ? "success"
                : event.status === "failed" || event.status === "error"
                  ? "failure"
                  : event.status === "running" || event.status === "in_progress"
                    ? "running"
                    : "neutral";
            return (
              <li
                key={event.eventKey}
                className="admin-timeline__item"
                data-status-tone={statusTone}
              >
                <div className="admin-timeline__head">
                  <span className="admin-timeline__stage">
                    {activityStageLabel(event.stage)}
                  </span>
                  <StatusBadge label={event.status} />
                  <span className="admin-muted">
                    {formatTimestamp(event.createdAt)}
                  </span>
                </div>
                {event.detail ? <DetailValue value={event.detail} /> : null}
                <dl className="admin-event-facts">
                  {event.provider ? (
                    <div>
                      <dt>Provider</dt>
                      <dd>{event.provider}</dd>
                    </div>
                  ) : null}
                  {event.model ? (
                    <div>
                      <dt>Model</dt>
                      <dd>{event.model}</dd>
                    </div>
                  ) : null}
                  {event.costUsd !== null ? (
                    <div>
                      <dt>
                        {event.costKind === "actual"
                          ? "Actual cost"
                          : event.costKind === "estimated"
                            ? "Estimated cost"
                            : "Unreported cost"}
                      </dt>
                      <dd>${event.costUsd.toFixed(4)}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt>Source</dt>
                    <dd>{event.source}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="admin-muted">No stage events recorded.</p>
      )}
      {error ? (
        <p className="admin-inline-error" role="alert">
          {error}
        </p>
      ) : null}
      {nextCursor ? (
        <button
          type="button"
          className="admin-button admin-button--quiet"
          onClick={onLoadMore}
          disabled={loading}
        >
          {loading ? "Loading events..." : "Load more events"}
        </button>
      ) : null}
    </section>
  );
}

export function AttemptInspector({
  api,
  attempt,
  client,
  loading,
  error,
  events,
  eventsNextCursor,
  eventCount,
  eventsLoading,
  eventsError,
  activityEnabled = false,
  followUpsEnabled = false,
  openActivity = false,
  headingRef,
  onClose,
  onRetry,
  onLoadMoreEvents,
  onOpenClient,
  onOpenAttempt,
  onWorkflowPollingChange,
}: AttemptInspectorProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const timelineTriggerRef = useRef<HTMLButtonElement | null>(null);
  const timelineCloseRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [timelineState, setTimelineState] = useState<{
    attemptId: string;
    open: boolean;
  }>({ attemptId: "", open: false });
  const [selection, setSelection] = useState<{
    attemptId: string;
    view: InspectorView;
  }>();
  const [visitedAgentRun, setVisitedAgentRun] = useState<string | null>(null);
  const [workflowError, setWorkflowError] = useState<{
    attemptId: string;
    error: FollowUpError;
  } | null>(null);
  const consumeWorkflowError = useCallback(() => setWorkflowError(null), []);
  const view =
    selection &&
    selection.attemptId === attempt?.attemptId &&
    (selection.view !== "activity" || activityEnabled)
      ? selection.view
      : openActivity && activityEnabled ? "activity" : "overview";
  useEffect(() => {
    if (view === "activity" && followUpsEnabled)
      setVisitedAgentRun(attempt?.attemptId ?? null);
  }, [view, attempt?.attemptId, followUpsEnabled]);
  useEffect(() => {
    onWorkflowPollingChange?.(
      view === "workflow" ? (attempt?.attemptId ?? null) : null,
    );
    return () => onWorkflowPollingChange?.(null);
  }, [view, attempt?.attemptId, onWorkflowPollingChange]);
  const timelineOpen =
    view === "activity" &&
    Boolean(attempt?.attemptId) &&
    timelineState.attemptId === attempt?.attemptId &&
    timelineState.open;

  function selectView(next: InspectorView) {
    if (!attempt || next === view) return;
    setTimelineState((current) =>
      current.open ? { ...current, open: false } : current,
    );
    setSelection({ attemptId: attempt.attemptId, view: next });
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }

  function openTimeline() {
    if (!attempt) return;
    setTimelineState({ attemptId: attempt.attemptId, open: true });
    window.requestAnimationFrame(() => timelineCloseRef.current?.focus());
  }

  function closeTimeline(restoreFocus = true) {
    setTimelineState((current) => ({ ...current, open: false }));
    if (restoreFocus) {
      window.requestAnimationFrame(() => timelineTriggerRef.current?.focus());
    }
  }
  const focused = attempt ? !isSiteGeneration(attempt) : false;
  const attemptSiteUrl = attempt ? safeSiteUrl(attempt.siteUrl) : null;
  const previewUrl =
    focused && attempt
      ? focusedDiagnosticPreviewUrl(attempt)
      : safeSiteUrl(client?.previewUrl) || attemptSiteUrl;
  const productionUrl = focused ? null : safeSiteUrl(client?.productionUrl);
  const siteUrl = previewUrl || productionUrl;
  const siteHref = previewUrl
    ? previewHref(previewUrl) || previewUrl
    : productionUrl;
  // The server only resolves this for full attempts that delivered nothing of
  // their own; the UI repeats that boundary so a focused attempt can never
  // inherit another attempt's preview.
  const relatedPreview =
    attempt && isSiteGeneration(attempt)
      ? relatedPreviewLink(attempt.relatedPreview, siteHref)
      : null;
  const allEvents = Array.from(
    new Map(
      [...(attempt?.events || []), ...events].map((event) => [
        event.eventKey,
        event,
      ]),
    ).values(),
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const frame = window.requestAnimationFrame(() => setOpen(true));
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      if (dialog.open) dialog.close();
    };
  }, []);

  const latestEvent = [
    ...(attempt?.events || []),
    ...events,
  ].reduce<AttemptEventRecord | null>(
    (latest, event) =>
      !latest || event.createdAt > latest.createdAt ? event : latest,
    null,
  );

  const statusNotices = (
    <>
      {attempt?.stale ? (
        <p className="admin-notice admin-notice--attention" role="status">
          This attempt is marked stale. Its recorded outcome may be incomplete.
        </p>
      ) : null}
      {attempt?.deliveryStatus === "diagnostic" ? (
        <p className="admin-notice admin-notice--attention">
          Diagnostic delivery is for review only, not production approval.
        </p>
      ) : null}
      {attempt?.deliveryStatus === "attention" ? (
        <p className="admin-notice admin-notice--attention">
          Delivery has open review warnings. The preview is usable, but the
          listed findings are unresolved.
        </p>
      ) : null}
    </>
  );

  const isActivityView = Boolean(attempt && view === "activity");

  const body = (
    <>
      <div className="admin-sheet__header">
        <div className="admin-sheet__header-copy">
          <div className="admin-sheet__kicker">
            <span>
              {attempt ? formatProfile(attempt.profile) : "Generation"}
            </span>
          </div>
          <h2 id="attempt-inspector-title" ref={headingRef} tabIndex={-1}>
            {attempt ? (
              <>
                {client?.businessName ||
                  client?.contactName ||
                  attempt.clientName ||
                  "Generation detail"}
                <span className="admin-visually-hidden">{` Attempt ${attempt.attemptId}`}</span>
              </>
            ) : (
              "Attempt inspector"
            )}
          </h2>
        </div>
        <button
          className="admin-icon-button"
          type="button"
          aria-label="Close preview"
          onClick={onClose}
        >
          <AdminIcon name="close" />
        </button>
      </div>

      {attempt ? (
        <nav className="admin-attempt-nav" aria-label="Generation detail views">
          {VIEWS.filter(
            (option) => option.id !== "activity" || activityEnabled,
          ).map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={view === option.id}
              aria-controls="attempt-inspector-content"
              onClick={() => selectView(option.id)}
            >
              <AdminIcon name={option.icon} />
              <span>{option.label}</span>
            </button>
          ))}
        </nav>
      ) : null}

      <div
        className={`admin-sheet__body${isActivityView ? " admin-sheet__body--activity" : ""}`}
        id="attempt-inspector-content"
        ref={scrollRef}
      >
        {loading ? (
          <p className="admin-muted" role="status">
            Loading attempt detail...
          </p>
        ) : null}

        {error ? (
          <div className="admin-error" role="alert">
            <p>{error}</p>
            <button type="button" className="admin-button" onClick={onRetry}>
              Retry attempt detail
            </button>
          </div>
        ) : null}

        {!isActivityView ? statusNotices : null}

        {attempt && view === "workflow" ? (
          <WorkflowRunPanel
            key={attempt.attemptId}
            api={api}
            attemptId={attempt.attemptId}
            initialStage={attempt.failure.stage}
            data={attempt}
            heading="Workflow run"
            onFailureHandoff={
              activityEnabled && followUpsEnabled
                ? (error) => {
                    setWorkflowError({ attemptId: attempt.attemptId, error });
                    selectView("activity");
                  }
                : undefined
            }
          />
        ) : null}

        {attempt &&
        (isActivityView ||
          (activityEnabled && followUpsEnabled && visitedAgentRun === attempt.attemptId)) ? (
          <>
            <GenerationActivity
              key={attempt.attemptId}
              api={api}
              identity={{ namespace: "legacy", attemptId: attempt.attemptId }}
              active={
                attempt.executionStatus === "running" ||
                attempt.executionStatus === "queued"
              }
              enabled={activityEnabled}
              visible={isActivityView}
              followUpsEnabled={followUpsEnabled}
              workflowError={
                workflowError?.attemptId === attempt.attemptId
                  ? workflowError.error
                  : null
              }
              failureStage={
                attempt.executionStatus === "failed"
                  ? attempt.failure.stage
                  : null
              }
              onWorkflowErrorConsumed={consumeWorkflowError}
              threaded
              topBanner={statusNotices}
              dockFooter={
                <button
                  ref={timelineTriggerRef}
                  type="button"
                  className="admin-timeline-trigger"
                  aria-expanded={timelineOpen}
                  aria-controls="attempt-stage-timeline-drawer"
                  onClick={() =>
                    timelineOpen ? closeTimeline(false) : openTimeline()
                  }
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="6" cy="6" r="2" />
                    <circle cx="6" cy="12" r="2" />
                    <circle cx="6" cy="18" r="2" />
                    <path d="M6 8v2M6 14v2M11 6h8M11 12h8M11 18h6" />
                  </svg>
                  <span>View timeline</span>
                  <span className="admin-timeline-trigger__count">
                    {eventCount}
                  </span>
                </button>
              }
            />
            {timelineOpen ? (
              <div
                id="attempt-stage-timeline-drawer"
                className="admin-timeline-drawer"
                role="region"
                aria-labelledby="attempt-timeline-drawer-title"
              >
                <div
                  className="admin-timeline-drawer__scrim"
                  aria-hidden="true"
                  onClick={() => closeTimeline(true)}
                />
                <aside className="admin-timeline-drawer__panel">
                  <header className="admin-timeline-drawer__head">
                    <div className="admin-timeline-drawer__title-group">
                      <h3 id="attempt-timeline-drawer-title">Stage timeline</h3>
                      <span className="admin-timeline-drawer__count">
                        {eventCount} {eventCount === 1 ? "event" : "events"}
                      </span>
                    </div>
                    <button
                      ref={timelineCloseRef}
                      type="button"
                      className="admin-icon-button admin-timeline-drawer__close"
                      aria-label="Close stage timeline"
                      onClick={() => closeTimeline(true)}
                    >
                      <AdminIcon name="close" />
                    </button>
                  </header>
                  <div className="admin-timeline-drawer__body">
                    <EventTimeline
                      events={events}
                      nextCursor={eventsNextCursor}
                      eventCount={eventCount}
                      loading={eventsLoading}
                      error={eventsError}
                      onLoadMore={onLoadMoreEvents}
                      drawer
                    />
                  </div>
                </aside>
              </div>
            ) : null}
          </>
        ) : null}

        {attempt && view === "seo" ? (
          <AttemptSeoResearch
            events={allEvents}
            loading={eventsLoading}
            error={eventsError}
            hasMore={Boolean(eventsNextCursor)}
            onLoadMore={onLoadMoreEvents}
          />
        ) : null}

        {attempt && view === "overview" ? (
          <>
            <dl className="admin-panel-outcomes" data-attempt-outcomes>
              <div>
                <dt>Execution</dt>
                <dd>
                  <ExecutionStatusBadge
                    status={attempt.executionStatus}
                    stale={attempt.stale}
                  />
                </dd>
              </div>
              <div>
                <dt>Delivery</dt>
                <dd>
                  <DeliveryStatusBadge status={attempt.deliveryStatus} />
                </dd>
              </div>
            </dl>

            <dl className="admin-panel-metrics" data-attempt-metrics>
              <div>
                <dt>Elapsed</dt>
                <dd data-attempt-elapsed>
                  {formatElapsed(
                    attempt.startedAt,
                    attempt.completedAt,
                    attempt.stale ||
                      [
                        "succeeded",
                        "failed",
                        "cancelled",
                        "skipped",
                        "unknown",
                      ].includes(attempt.executionStatus),
                  )}
                </dd>
              </div>
              <div>
                <dt>Actual cost</dt>
                <dd>{formatCost(attempt.costs).actual}</dd>
              </div>
              <div>
                <dt>Estimated cost</dt>
                <dd>{formatCost(attempt.costs).estimated}</dd>
              </div>
            </dl>
            {attempt.costs.unreportedCount > 0 ? (
              <p className="admin-cost-coverage">
                {formatCost(attempt.costs).unreported}
              </p>
            ) : null}
            {activityEnabled &&
            attempt.executionStatus !== "queued" &&
            attempt.executionStatus !== "running" ? (
              <AttemptRunCodeChanges
                key={attempt.attemptId}
                api={api}
                attemptId={attempt.attemptId}
              />
            ) : null}

            <div className="admin-panel-actions">
              {siteHref ? (
                <a
                  className="admin-button"
                  href={siteHref}
                  target="_blank"
                  rel="noreferrer"
                >
                  Visit site
                </a>
              ) : null}
              <button
                type="button"
                className="admin-button admin-button--quiet"
                onClick={() =>
                  setSelection({
                    attemptId: attempt.attemptId,
                    view: "workflow",
                  })
                }
              >
                View workflow
              </button>
              {attempt.clientId ? (
                <button
                  type="button"
                  className="admin-link-button"
                  onClick={() => onOpenClient(attempt.clientId!)}
                >
                  Open client dossier
                </button>
              ) : null}
            </div>

            <FailureSection attempt={attempt} />

            {attempt.executionStatus === "running" ||
            attempt.executionStatus === "queued" ? (
              <div
                className="admin-live-stage"
                role="status"
                aria-live="polite"
              >
                <span
                  className="admin-status__dot admin-status__dot--running"
                  aria-hidden="true"
                />
                <span>
                  {latestEvent
                    ? `Current stage: ${latestEvent.stage} (${latestEvent.status})`
                    : "Waiting for the first stage event"}
                </span>
              </div>
            ) : null}

            <RevisionTimeline api={api} repository={attempt.repository} />

            <EventTimeline
              events={events}
              nextCursor={eventsNextCursor}
              eventCount={eventCount}
              loading={eventsLoading}
              error={eventsError}
              onLoadMore={onLoadMoreEvents}
            />
          </>
        ) : null}

        {attempt && view === "preview" ? (
          <>
            <AttemptSitePreview
              attempt={attempt}
              siteUrl={siteUrl}
              siteHref={siteHref}
              focused={focused}
              related={Boolean(relatedPreview)}
            />

            {relatedPreview ? (
              <section
                className="admin-inspector__block"
                aria-labelledby="attempt-related-preview-title"
                data-related-preview
              >
                <h3 id="attempt-related-preview-title">
                  Preview from another attempt
                </h3>
                <p className="admin-inspector__summary">
                  No preview delivery is recorded for this attempt. The latest
                  successful generation for issue {relatedPreview.issueNumber}{" "}
                  was{" "}
                  <span className="admin-mono">{relatedPreview.attemptId}</span>
                  {relatedPreview.runId
                    ? ` (run ${relatedPreview.runId}${
                        relatedPreview.runAttempt
                          ? `, attempt ${relatedPreview.runAttempt}`
                          : ""
                      })`
                    : ""}
                  , completed {formatTimestamp(relatedPreview.completedAt)}. The
                  verified preview recorded for this issue is still available.
                </p>
                <div className="admin-inspector__related-actions">
                  <a
                    className="admin-button admin-button--quiet"
                    href={relatedPreview.href}
                    target="_blank"
                    rel="noreferrer"
                    data-related-preview-link
                    aria-label={`Open the verified preview for issue ${relatedPreview.issueNumber} delivered by attempt ${relatedPreview.attemptId}`}
                  >
                    Visit related preview
                  </a>
                  <button
                    type="button"
                    className="admin-link-button"
                    onClick={() => onOpenAttempt(relatedPreview.attemptId)}
                  >
                    Open related attempt
                  </button>
                </div>
                <p className="admin-muted">
                  This link is not this attempt's own preview.
                </p>
              </section>
            ) : null}
          </>
        ) : null}

        {attempt && view === "overview" ? (
          <>
            <details className="admin-panel-disclosure">
              <summary>Record details</summary>
              <section
                className="admin-inspector__block"
                aria-labelledby="attempt-summary-title"
              >
                <h3 id="attempt-summary-title">Attempt summary</h3>
                <dl className="admin-detail-grid">
                  <div>
                    <dt>Attempt reference</dt>
                    <dd className="admin-mono">{attempt.attemptId}</dd>
                  </div>
                  <div>
                    <dt>Client</dt>
                    <dd>
                      <span>
                        {client
                          ? client.businessName ||
                            client.contactName ||
                            client.clientId
                          : attempt.clientName ||
                            attempt.clientId ||
                            "Not recorded"}
                      </span>
                      {client && attempt.clientId ? (
                        <span className="admin-mono admin-block">
                          {client.clientId}
                        </span>
                      ) : null}
                    </dd>
                  </div>
                  <div>
                    <dt>Profile</dt>
                    <dd>{formatProfile(attempt.profile)}</dd>
                  </div>
                  <div>
                    <dt>Issue</dt>
                    <dd>{attempt.issueNumber ?? "Not recorded"}</dd>
                  </div>
                  <div>
                    <dt>Request</dt>
                    <dd className="admin-mono">
                      {attempt.requestId || "Not recorded"}
                    </dd>
                  </div>
                  <div>
                    <dt>Repository</dt>
                    <dd className="admin-mono">
                      {attempt.repository || "Not recorded"}
                    </dd>
                  </div>
                  <div>
                    <dt>Workflow run</dt>
                    <dd>
                      {attempt.runId
                        ? `${attempt.runId}${
                            attempt.runAttempt
                              ? ` / attempt ${attempt.runAttempt}`
                              : ""
                          }`
                        : "Not recorded"}
                    </dd>
                  </div>
                  <div>
                    <dt>Created</dt>
                    <dd>{formatTimestamp(attempt.createdAt)}</dd>
                  </div>
                  <div>
                    <dt>Started</dt>
                    <dd>{formatTimestamp(attempt.startedAt)}</dd>
                  </div>
                  <div>
                    <dt>Completed</dt>
                    <dd>{formatTimestamp(attempt.completedAt)}</dd>
                  </div>
                </dl>
              </section>
            </details>
            <section
              className="admin-inspector__block"
              aria-labelledby="attempt-actors-title"
            >
              <h3 id="attempt-actors-title">Attribution</h3>
              <dl className="admin-detail-grid">
                <div>
                  <dt>Initiator</dt>
                  <dd>
                    <ActorLabel actor={attempt.initiator} />
                  </dd>
                </div>
                <div>
                  <dt>Invitation creator</dt>
                  <dd>
                    <ActorLabel actor={attempt.invitationCreator} />
                  </dd>
                </div>
              </dl>
            </section>
          </>
        ) : null}
      </div>
    </>
  );

  return (
    <dialog
      id="attempt-inspector"
      ref={dialogRef}
      className={`admin-sheet admin-detail-panel admin-attempt-drawer${open ? " is-open" : ""}`}
      data-inspector-surface="dialog"
      aria-modal="true"
      aria-labelledby="attempt-inspector-title"
      aria-busy={loading || eventsLoading}
      onCancel={(event) => {
        event.preventDefault();
        if (timelineOpen) {
          closeTimeline(true);
          return;
        }
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const dialog = dialogRef.current;
        if (!dialog) return;
        const focusable = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((element) => element.getClientRects().length > 0);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (!dialog.contains(active)) {
          event.preventDefault();
          first.focus();
          return;
        }
        const index = active ? focusable.indexOf(active) : -1;
        if (index === -1) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && index === 0) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && index === focusable.length - 1) {
          event.preventDefault();
          first.focus();
        }
      }}
    >
      {body}
    </dialog>
  );
}
