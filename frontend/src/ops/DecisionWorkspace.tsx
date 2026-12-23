import { Fragment, useState } from 'react';
import { Alert, Badge, Button, Card, ConfidenceMeter, GlassPanel, IconTile } from '../components';
import { Ico } from '../lib/icon';
import {
  getMobileCitizenContext,
  getMobileLocationSummary,
  getMobileSourceSummary,
  isUnconfirmedMobileSeverity,
} from '../lib/mobileProvenance';
import { AiBlock, ApprovalBar, Fact, Prov, SubHead } from './primitives';
import {
  DEC_TABS,
  describeIncidentLifecycle,
  type DecisionTab,
  type OpsState,
  type ProvKind,
} from '../data/mock';
import { useCommandRunner, useOperations } from '../state/OperationsContext';
import {
  approvePlan,
  cancelIncident,
  evaluateReplan,
  generateCandidates,
  generateHospitalOptions,
  patchIncidentFacts,
  selectAlternativePlan,
  selectHospitalDestination,
  sendHospitalPreAlert,
} from '../commands/operationsCommands';
import { RecoveryNotice } from '../recovery/RecoveryNotice';
import type { HospitalOptionRead, ResponsePlanRead, TimelineEventRead } from '../api/types';

/** Prototype audit reference for versioned human-authority commands (SG-INT-06B §11). */
const OPERATOR_REF = 'demo-operator';

/** Incident statuses on which no further candidate generation / approval is meaningful. */
const NON_ACTIONABLE_INCIDENT_STATUSES = new Set([
  'CLOSED',
  'CANCELLED_FALSE_REPORT',
  'DUPLICATE_MERGED',
  'REQUIRES_REVIEW',
]);

/** Ported from ui_kits/operations_center/decision.jsx — bound to canonical backend read state. */

function formatSeconds(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || isNaN(secs)) return '—';
  // Round first, so 179.9 seconds reads 3:00 and not 2:60.
  const total = Math.round(secs);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function humanize(str: string): string {
  return str
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function StateBanner({ state }: { state: OpsState }) {
  const { selectedIncident, replan } = useOperations();
  const inc = selectedIncident.data;
  const rep = replan.data;

  if (state === 'replan') {
    const title = rep?.trigger_reasons && rep.trigger_reasons.length > 0
      ? rep.trigger_reasons.map(humanize).join(', ')
      : 'Replan evaluation';
    const sub = rep?.pending_plan_id
      ? 'A replacement recommendation is ready for operator review. The current response remains active.'
      : rep?.status ? `Status: ${humanize(rep.status)}` : 'No active replan trigger';

    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: 12, borderRadius: 'var(--radius-md)', background: 'var(--color-critical-soft)', border: '1px solid var(--red-200)' }}>
        <IconTile icon={<Ico n="octagon-x" />} tint="red" size={32} />
        <div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>{title}</div>
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>{sub}</div>
        </div>
      </div>
    );
  }

  if (state === 'active') {
    const title = inc?.current_plan_id ? 'Response active' : 'Active response executing';
    const sub = inc?.status ? `Incident status: ${humanize(inc.status)}` : 'No active incident';
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: 12, borderRadius: 'var(--radius-md)', background: 'var(--color-confirmed-soft)', border: '1px solid var(--blue-300)' }}>
        <IconTile icon={<Ico n="check" />} tint="navy" size={32} />
        <div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>{title}</div>
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>{sub}</div>
        </div>
      </div>
    );
  }

  if (state === 'coverage') {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: 12, borderRadius: 'var(--radius-md)', background: 'var(--gray-100)', border: '1px solid var(--color-border-hairline)' }}>
        <IconTile icon={<Ico n="shield-check" />} tint="navy" size={32} />
        <div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Coverage impact</div>
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Coverage detail available in Phase 04 map integration</div>
        </div>
      </div>
    );
  }

  return null;
}

function Row({ a, b, tone }: { a: string; b: string; tone?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--color-border-hairline)', fontSize: 14 }}>
      <span style={{ color: 'var(--color-text-muted)' }}>{a}</span>
      <span style={{ fontWeight: 600, color: tone ?? 'var(--color-text-primary)' }}>{b}</span>
    </div>
  );
}

function OverviewTab({
  state,
  onSelectTab,
  onAdvance,
}: {
  state: OpsState;
  onSelectTab: (t: DecisionTab) => void;
  onAdvance: (state: OpsState) => void;
}) {
  const {
    selectedIncident,
    timeline,
    resources,
    plans,
    operationalState,
    refreshGlobal,
    refreshSelectedIncident,
  } = useOperations();
  const { busyAction, message, run } = useCommandRunner();
  const inc = selectedIncident.data;
  const mobileSummary = getMobileSourceSummary(inc);

  if (state === 'coverage') {
    return (
      <Fragment>
        <SubHead>Zone coverage · before → after</SubHead>
        <div style={{ padding: '12px 0', fontSize: 13.5, color: 'var(--color-text-muted)', lineHeight: 1.6 }}>
          Coverage detail is not yet available in this view.
        </div>
      </Fragment>
    );
  }

  if (state === 'active') {
    const executedEvents = (timeline.data ?? []).slice(-3);
    const incidentId = inc?.id;
    const currentPlan = inc?.current_plan_id
      ? (plans.data ?? []).find((p) => p.id === inc.current_plan_id)
      : undefined;
    const currentPlanResourceIds = new Set(currentPlan?.resource_ids ?? []);
    const assignedResources = (resources.data ?? []).filter(
      (r) =>
        (incidentId && r.assigned_incident_id === incidentId) ||
        (currentPlanResourceIds.size > 0 && currentPlanResourceIds.has(r.id)),
    );
    const tracking = operationalState.data?.responder_tracking ?? [];

    return (
      <Fragment>
        <SubHead>Executed</SubHead>
        {executedEvents.length === 0 ? (
          <div style={{ padding: '8px 0', fontSize: 13, color: 'var(--color-text-muted)' }}>No execution events recorded.</div>
        ) : (
          executedEvents.map((evt) => (
            <div key={evt.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--color-border-hairline)' }}>
              <span style={{ fontSize: 14 }}>{humanize(evt.event_type)}</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--color-text-muted)' }}>
                {evt.created_at ? new Date(evt.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                <span style={{ width: 17, height: 17, display: 'flex', color: 'var(--color-confirmed)' }}>
                  <Ico n="circle-check" />
                </span>
              </span>
            </div>
          ))
        )}
        <SubHead>Units</SubHead>
        {assignedResources.length === 0 ? (
          <div style={{ padding: '8px 0', fontSize: 13, color: 'var(--color-text-muted)' }}>No units currently assigned.</div>
        ) : (
          assignedResources.map((u) => (
            <Row key={u.id} a={u.name || humanize(u.resource_type ?? u.type ?? 'response unit')} b={humanize(u.status)} />
          ))
        )}
        <SubHead>Responder tracking</SubHead>
        {tracking.length === 0 ? (
          <div style={{ padding: '8px 0', fontSize: 13, color: 'var(--color-text-muted)' }}>
            No safe tracking projection is available for the current approved response.
          </div>
        ) : (
          tracking.map((item) => (
            <Card key={item.resource_id} padding={12}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>{item.label}</span>
                <Badge tone={item.data_reality === 'SIMULATED' ? 'simulated' : 'info'}>
                  {item.data_reality === 'SIMULATED' ? 'Simulated' : humanize(item.data_reality)}
                </Badge>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 7, fontSize: 13, color: 'var(--color-text-muted)' }}>
                <span>{humanize(item.status)}</span>
                <span>{item.eta_seconds == null ? 'ETA unknown' : `ETA ${formatSeconds(item.eta_seconds)}`}</span>
              </div>
              <div style={{ height: 7, marginTop: 8, overflow: 'hidden', borderRadius: 4, background: 'var(--gray-200)' }}>
                <div style={{ width: `${Math.round(item.progress_fraction * 100)}%`, height: '100%', borderRadius: 4, background: 'var(--color-accent)' }} />
              </div>
              <div style={{ marginTop: 4, fontSize: 12.5, color: 'var(--color-text-muted)' }}>
                {Math.round(item.progress_fraction * 100)}% along the approved route
              </div>
            </Card>
          ))
        )}
      </Fragment>
    );
  }

  // Mobile placeholder severity is NOT authoritative — never render it as a
  // known severity. The operator fact-correction path is unchanged; once a real
  // severity is recorded, severity_authority clears and normal display returns.
  const severityPending = isUnconfirmedMobileSeverity(inc);
  const sev = severityPending
    ? 'Not confirmed'
    : inc?.severity
    ? humanize(inc.severity)
    : '—';
  const sevTone = severityPending
    ? 'var(--color-text-muted)'
    : inc?.severity?.toLowerCase() === 'critical'
    ? 'var(--color-critical)'
    : 'var(--color-text-primary)';
  const confLevel = inc?.confidence_level?.toLowerCase() as 'low' | 'medium' | 'high' | undefined;

  const citizenCtx = getMobileCitizenContext(inc);
  const locSummary = getMobileLocationSummary(inc);
  const hasEmergencyGps = !!inc && inc.latitude != null && inc.longitude != null;
  const mobileLifecycle = inc ? describeIncidentLifecycle(inc.status) : null;

  return (
    <Fragment>
      <div style={{ display: 'flex', gap: 14, padding: '2px 0 8px' }}>
        <div style={{ flex: 1 }}>
          <SubHead>Severity</SubHead>
          <div style={{ fontSize: severityPending ? 15 : 18, fontWeight: 600, color: sevTone, marginTop: 5 }}>{sev}</div>
        </div>
        <span style={{ width: 1, background: 'var(--color-border-hairline)' }} />
        <div style={{ flex: 1.1 }}>
          <SubHead>{mobileSummary ? 'Source confidence' : 'AI confidence'}</SubHead>
          <div style={{ marginTop: 7 }}>
            <ConfidenceMeter level={confLevel ?? 'low'} label={confLevel ? humanize(confLevel) : 'Not scored'} />
          </div>
        </div>
      </div>
      {mobileSummary && (
        <Fragment>
          <SubHead>New emergency request</SubHead>
          {!inc?.current_plan_id && (
            <Alert tone="attention" title="Pending operator review">
              This citizen request has not dispatched a response. Review the Device GPS and requested service before coordinating a plan.
            </Alert>
          )}
          {mobileLifecycle && <Fact label="Status" value={mobileLifecycle.label} />}
          <Fact label="Request source" value="SirenGrid Citizen" />
          <Fact label="Requested service" value={mobileSummary.requestedService ? humanize(mobileSummary.requestedService) : undefined} unknown={!mobileSummary.requestedService} />
          {citizenCtx?.phone && <Fact label="Phone" value={citizenCtx.phone} />}
          {citizenCtx?.registeredAddress && (
            <Fact label="Registered address (context only)" value={citizenCtx.registeredAddress} />
          )}
          <Fact
            label="Device GPS emergency location"
            value={
              hasEmergencyGps
                ? `${inc!.latitude!.toFixed(5)}, ${inc!.longitude!.toFixed(5)}`
                : undefined
            }
            unknown={!hasEmergencyGps}
          />
          <Fact
            label="Location source"
            value={locSummary?.locationSource === 'DEVICE_GPS' ? 'Device GPS' : locSummary?.locationSource ?? 'Device GPS'}
          />
          {locSummary?.locationAccuracyM != null && (
            <Fact label="Location accuracy" value={`${Math.round(locSummary.locationAccuracyM)} m`} />
          )}
          <Fact
            label="Request time"
            value={
              inc?.created_at
                ? new Date(inc.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                : undefined
            }
            unknown={!inc?.created_at}
          />
          {!inc?.current_plan_id && inc && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
              <Button
                variant="primary"
                size="sm"
                disabled={busyAction !== null}
                onClick={() =>
                  void run('accept-request', {
                    // Accept must do real backend work, not just switch tabs: it
                    // asks the existing canonical planner for candidate response
                    // plans, then reconciles canonical state before advancing the
                    // operator into the (now-simplified) recommendation view.
                    command: () => generateCandidates(inc.id),
                    refetch: async () => {
                      await refreshGlobal({ includeSelected: false });
                      await refreshSelectedIncident(inc.id);
                    },
                    onSuccess: () => onAdvance('plan'),
                    successText: 'Response plans generated. Review the recommended response and approve to dispatch.',
                  })
                }
              >
                {busyAction === 'accept-request' ? 'Working…' : 'Accept Request'}
              </Button>
              <Button
                variant="critical"
                size="sm"
                disabled={busyAction !== null}
                onClick={() =>
                  void run('cancel-mobile-request', {
                    command: () =>
                      cancelIncident(inc.id, {
                        expected_incident_version: inc.version,
                        operator_reference: OPERATOR_REF,
                        reason_code: 'FALSE_REPORT',
                        reason: 'Operator marked mobile request as a false report.',
                      }),
                    refetch: async () => {
                      await refreshGlobal({ includeSelected: false });
                      await refreshSelectedIncident(inc.id);
                    },
                    successText: 'Request dismissed. No response was dispatched.',
                  })
                }
              >
                {busyAction === 'cancel-mobile-request' ? 'Working…' : 'Dismiss Request'}
              </Button>
            </div>
          )}
          {/* §Task7/8 final-cleanup: once a plan exists the recommendation must be
              visible here directly — the operator must never land back on Overview
              (e.g. after reselecting the incident) with no obvious next action. */}
          {inc?.current_plan_id && <RecommendedResponsePanel onStateChange={onAdvance} />}
          {message && (
            <Alert tone={message.kind === 'success' ? 'info' : 'attention'} title={message.kind === 'success' ? 'Updated' : 'Review needed'}>
              {message.text}
            </Alert>
          )}
        </Fragment>
      )}
      <SubHead>Known</SubHead>
      <Row a="Type" b={inc?.incident_type ? humanize(inc.incident_type) : 'Not reported'} />
      <Row a="Trapped" b={inc?.trapped_person === true ? 'Yes' : inc?.trapped_person === false ? 'No' : 'Not reported'} tone={inc?.trapped_person == null ? 'var(--color-text-muted)' : undefined} />
      <Row a="Road" b={inc?.road_blockage === true ? 'Blocked' : inc?.road_blockage === false ? 'Clear' : 'Not reported'} tone={inc?.road_blockage == null ? 'var(--color-text-muted)' : undefined} />
      <Row
        a="Location"
        b={
          inc?.location_text ||
          (inc?.latitude != null && inc?.longitude != null
            ? `${inc.latitude.toFixed(4)}, ${inc.longitude.toFixed(4)}`
            : 'Location pending confirmation')
        }
        tone={!inc?.location_text ? 'var(--color-text-muted)' : undefined}
      />
      <SubHead>Casualties</SubHead>
      <Row
        a="Casualty count"
        b={inc?.casualty_count !== null && inc?.casualty_count !== undefined ? `${inc.casualty_count}` : inc?.casualty_range || 'Not reported'}
        tone={inc?.casualty_count === null && !inc?.casualty_range ? 'var(--color-text-muted)' : undefined}
      />
      <Button variant="ghost" size="sm" full onClick={() => onSelectTab('evidence')}>View full evidence</Button>
    </Fragment>
  );
}

function getCandidateSetId(p: ResponsePlanRead): string | null {
  return (
    p.candidate_set_id ??
    p.metrics?.candidate_set_id ??
    (p.metrics?.phase04 as Record<string, unknown> | undefined)?.candidate_set_id as string | undefined ??
    null
  );
}

function sortCandidatePlans(plans: ResponsePlanRead[]): ResponsePlanRead[] {
  return [...plans].sort((a, b) => {
    const rankA = a.candidate_rank ?? a.metrics?.candidate_rank ?? 999;
    const rankB = b.candidate_rank ?? b.metrics?.candidate_rank ?? 999;
    if (rankA !== rankB) {
      return rankA - rankB;
    }
    const verA = a.plan_version ?? a.version ?? 0;
    const verB = b.plan_version ?? b.version ?? 0;
    return verA - verB;
  });
}

function PlanTab({
  state,
  onStateChange,
}: {
  state: OpsState;
  onStateChange: (state: OpsState) => void;
}) {
  const { plans, replan, selectedIncident, refreshSelectedIncident, refreshGlobal } =
    useOperations();
  const { busyAction, message, run } = useCommandRunner();
  const planList = plans.data ?? [];
  const rep = replan.data;
  const inc = selectedIncident.data;

  const [selId, setSelId] = useState<string | null>(null);

  // §25 safety: while the canonical plan read is errored, current versions cannot
  // be trusted — every plan mutation control is disabled until a good refresh.
  const plansErrored = plans.error != null;

  const plansNotice =
    plans.error != null ? (
      <RecoveryNotice
        kind="UNAVAILABLE"
        title="Response plans unavailable"
        detail={
          planList.length > 0
            ? 'Showing last-known plans. Authority actions are paused until refresh succeeds.'
            : undefined
        }
        compact
        onRetry={inc ? () => void refreshSelectedIncident(inc.id) : undefined}
        retryLabel="Retry"
      />
    ) : plans.loading && plans.data == null ? (
      <RecoveryNotice kind="LOADING" title="Loading response plans" compact />
    ) : null;

  // §13 hardening: committed global resource truth must not depend on the
  // best-effort WebSocket. Each plan authority action explicitly reconciles
  // global reads then the selected incident, once each.
  const reconcileAfterPlanCommand = (incidentId: string) => async () => {
    await refreshGlobal({ includeSelected: false });
    await refreshSelectedIncident(incidentId);
  };

  if (state === 'replan') {
    const pendingPlanId = inc?.pending_replan_plan_id ?? rep?.pending_plan_id ?? null;
    const pendingPlan = pendingPlanId ? planList.find((p) => p.id === pendingPlanId) : undefined;
    const pendingSetId = pendingPlan ? getCandidateSetId(pendingPlan) : null;
    const replanCandidates = pendingSetId
      ? planList.filter((p) => getCandidateSetId(p) === pendingSetId)
      : pendingPlan
      ? [pendingPlan]
      : [];
    const replanPlans = sortCandidatePlans(replanCandidates);
    const activeReplanPlan = replanPlans.find((p) => p.id === selId) ?? replanPlans[0] ?? null;
    const selectedReplanPlanId = activeReplanPlan?.id ?? null;

    // P0 replan bridge: when the backend has recorded a pending trigger but no
    // replacement has been produced yet, the operator must be able to run the
    // existing evaluateReplan() command. Materiality stays backend-authoritative;
    // this UI only forwards the request and reconciles canonical state.
    const replanErrored = replan.error != null;
    const triggerReasons = rep?.trigger_reasons ?? [];
    const replanTriggerPending =
      !!rep && rep.status === 'PENDING' && triggerReasons.length > 0;
    const canEvaluateReplan =
      !!inc &&
      replanTriggerPending &&
      !pendingPlanId &&
      !plansErrored &&
      !replanErrored &&
      busyAction === null;

    const doEvaluateReplan = () => {
      if (!inc) return;
      void run('evaluate-replan', {
        command: () => evaluateReplan(inc.id, { expected_incident_version: inc.version }),
        refetch: reconcileAfterPlanCommand(inc.id),
        successText: 'Replan evaluation complete. Canonical replan state reloaded.',
      });
    };

    // Only the EXACT backend-pending recommended replacement can be approved,
    // and only while it is the visually selected card (§25). Replan alternatives
    // stay view-only — no selectAlternativePlan wiring in replan (§26).
    const pendingIsApproved = pendingPlan?.status === 'APPROVED';
    const canApproveReplacement =
      !!inc &&
      !!pendingPlan &&
      !plansErrored &&
      pendingPlan.status === 'RECOMMENDED' &&
      selectedReplanPlanId === pendingPlan.id &&
      busyAction === null;

    const doApproveReplacement = () => {
      if (!inc || !pendingPlan) return;
      void run('approve-replacement', {
        command: () =>
          approvePlan(pendingPlan.id, {
            expected_incident_version: inc.version,
            expected_plan_version: pendingPlan.plan_version,
            operator_reference: OPERATOR_REF,
          }),
        refetch: reconcileAfterPlanCommand(inc.id),
        onSuccess: () => onStateChange('active'),
        successText: 'Replacement plan approved. Canonical state reloaded.',
      });
    };

    return (
      <Fragment>
        {plansNotice}
        {plansNotice == null && replanPlans.length === 0 ? (
          replanTriggerPending ? (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                padding: 12,
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--red-200)',
                background: 'var(--color-critical-soft)',
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 600 }}>Replan required</div>
              <div style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>
                {triggerReasons.map(humanize).join(', ')}
              </div>
              <div>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!canEvaluateReplan}
                  onClick={canEvaluateReplan ? doEvaluateReplan : undefined}
                >
                  {busyAction === 'evaluate-replan'
                    ? 'Evaluating replacement…'
                    : 'Evaluate replacement'}
                </Button>
              </div>
            </div>
          ) : rep && triggerReasons.length > 0 ? (
            <div style={{ padding: 16, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
              Replan evaluated — no material replacement required.
            </div>
          ) : (
            <div style={{ padding: 16, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
              No pending replan evaluation for this incident.
            </div>
          )
        ) : replanPlans.length === 0 ? null : (
          <div style={{ display: 'flex', gap: 10 }}>
            {replanPlans.slice(0, 3).map((p, idx) => {
              const etaSec = p.metrics?.max_arrival_eta_seconds;
              const isSelected = p.id === selectedReplanPlanId;
              const isPending = p.id === pendingPlan?.id;
              return (
                <button
                  key={p.id}
                  onClick={() => setSelId(p.id)}
                  style={{ flex: 1, cursor: 'pointer', border: 'none', padding: 0, background: 'transparent', fontFamily: 'var(--font-en)', textAlign: 'left' }}
                >
                  <Card
                    padding={13}
                    style={{
                      borderColor: isSelected ? 'var(--color-accent)' : 'var(--color-border-hairline)',
                    }}
                  >
                    <SubHead>{isPending ? 'Pending replacement' : `Candidate ${idx + 1}`}</SubHead>
                    <div style={{ fontSize: 24, fontWeight: 600, marginTop: 4, color: isSelected ? 'var(--color-accent)' : 'var(--color-text-muted)' }}>
                      {formatSeconds(etaSec)}
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--color-text-muted)', marginTop: 2 }}>
                      {isPending ? 'Recommended replacement' : 'Alternative replacement'}
                    </div>
                  </Card>
                </button>
              );
            })}
          </div>
        )}
        <AiBlock title="Replan evaluation">
          {rep?.trigger_reasons && rep.trigger_reasons.length > 0
            ? `Replan triggered by: ${rep.trigger_reasons.map(humanize).join(', ')}.`
            : 'The backend evaluates whether the changed conditions require a replacement. The active response stays in place until an operator approves a replacement.'}
        </AiBlock>
        <ApprovalBar
          approved={!!pendingIsApproved}
          note={
            pendingIsApproved
              ? 'Replacement plan is recorded as approved in canonical backend state.'
              : pendingPlan
              ? 'Approve the exact backend-pending recommended replacement.'
              : 'No pending recommended replacement plan to approve.'
          }
          approveLabel="Approve Replacement"
          onApprove={canApproveReplacement ? doApproveReplacement : undefined}
          disabled={!canApproveReplacement}
          busy={busyAction === 'approve-replacement'}
          statusText={message?.text ?? null}
          statusTone={message?.kind ?? 'neutral'}
        />
      </Fragment>
    );
  }

  return <RecommendedResponsePanel onStateChange={onStateChange} />;
}

/**
 * The compact "one recommendation, one approve button" view. Shared by
 * PlanTab (for a non-replan incident) and OverviewTab (so the operator sees
 * the recommendation immediately without needing to discover the Plan tab —
 * §Task2/3/11/12 of the operator-flow simplification, and §7 of the final
 * UI cleanup pass, which both require this to render without manual tab
 * navigation and regardless of how the incident was (re)selected).
 */
function RecommendedResponsePanel({
  onStateChange,
}: {
  onStateChange: (state: OpsState) => void;
}) {
  const { plans, resources, selectedIncident, refreshSelectedIncident, refreshGlobal } =
    useOperations();
  const { busyAction, message, run } = useCommandRunner();
  const planList = plans.data ?? [];
  const inc = selectedIncident.data;

  const [selId, setSelId] = useState<string | null>(null);
  const [showAlternatives, setShowAlternatives] = useState(false);

  // §25 safety: while the canonical plan read is errored, current versions cannot
  // be trusted — every plan mutation control is disabled until a good refresh.
  const plansErrored = plans.error != null;

  const plansNotice =
    plans.error != null ? (
      <RecoveryNotice
        kind="UNAVAILABLE"
        title="Response plans unavailable"
        detail={
          planList.length > 0
            ? 'Showing last-known plans. Authority actions are paused until refresh succeeds.'
            : undefined
        }
        compact
        onRetry={inc ? () => void refreshSelectedIncident(inc.id) : undefined}
        retryLabel="Retry"
      />
    ) : plans.loading && plans.data == null ? (
      <RecoveryNotice kind="LOADING" title="Loading response plans" compact />
    ) : null;

  // §13 hardening: committed global resource truth must not depend on the
  // best-effort WebSocket. Each plan authority action explicitly reconciles
  // global reads then the selected incident, once each.
  const reconcileAfterPlanCommand = (incidentId: string) => async () => {
    await refreshGlobal({ includeSelected: false });
    await refreshSelectedIncident(incidentId);
  };

  let normalCandidates: ResponsePlanRead[] = [];
  if (inc?.current_plan_id) {
    const currentPlan = planList.find((p) => p.id === inc.current_plan_id);
    const currentSetId = currentPlan ? getCandidateSetId(currentPlan) : null;
    if (currentSetId) {
      normalCandidates = planList.filter((p) => getCandidateSetId(p) === currentSetId);
    } else if (currentPlan) {
      normalCandidates = [currentPlan];
    } else {
      normalCandidates = [];
    }
  } else {
    // If no current plan exists on the incident, look for the newest recommended plan candidate set
    const recommendedPlans = planList.filter((p) => p.status === 'RECOMMENDED');
    const recommendedPlan = recommendedPlans[recommendedPlans.length - 1];
    const recSetId = recommendedPlan ? getCandidateSetId(recommendedPlan) : null;
    if (recSetId) {
      normalCandidates = planList.filter((p) => getCandidateSetId(p) === recSetId);
    } else if (recommendedPlan) {
      normalCandidates = [recommendedPlan];
    } else {
      normalCandidates = [];
    }
  }

  const sortedPlans = sortCandidatePlans(normalCandidates);
  const activePlan = sortedPlans.find((p) => p.id === selId) ?? sortedPlans[0] ?? null;
  const selectedPlanId = activePlan?.id ?? null;

  const resourceMap = new Map((resources.data ?? []).map((r) => [r.id, r.name || 'Assigned unit']));

  // --- Human-authority derivations (all from canonical reads) ---------------
  const currentPlanId = inc?.current_plan_id ?? null;
  const currentPlan = currentPlanId ? planList.find((p) => p.id === currentPlanId) : undefined;
  const showApproved =
    activePlan?.status === 'APPROVED' || currentPlan?.status === 'APPROVED';
  const hasApprovedPlan = planList.some((p) => p.status === 'APPROVED');

  // Approve is offered only for the incident's current RECOMMENDED plan (§21),
  // and never while the canonical plan read is errored (§25).
  const canApprove =
    !!inc &&
    !!activePlan &&
    !plansErrored &&
    activePlan.status === 'RECOMMENDED' &&
    activePlan.id === currentPlanId &&
    busyAction === null;

  // An ALTERNATIVE card must be explicitly selected before it can be approved (§20).
  const canSelectAlternative =
    !!inc && !!activePlan && !plansErrored && activePlan.status === 'ALTERNATIVE' && busyAction === null;

  // Revise / recalculate only pre-approval on an actionable incident (§24).
  const canRevise =
    !!inc &&
    !plansErrored &&
    !hasApprovedPlan &&
    !NON_ACTIONABLE_INCIDENT_STATUSES.has(inc.status) &&
    busyAction === null;

  const doApprove = () => {
    if (!inc || !activePlan) return;
    void run('approve', {
      command: () =>
        approvePlan(activePlan.id, {
          expected_incident_version: inc.version,
          expected_plan_version: activePlan.plan_version,
          operator_reference: OPERATOR_REF,
        }),
      refetch: reconcileAfterPlanCommand(inc.id),
      onSuccess: () => onStateChange('active'),
      successText: 'Plan approved. Canonical state reloaded.',
    });
  };

  const doSelectAlternative = () => {
    if (!inc || !activePlan) return;
    void run('select', {
      command: () =>
        selectAlternativePlan(activePlan.id, {
          expected_incident_version: inc.version,
          expected_plan_version: activePlan.plan_version,
          operator_reference: OPERATOR_REF,
        }),
      refetch: reconcileAfterPlanCommand(inc.id),
      successText: 'Plan selected. Review the updated recommendation and approve explicitly.',
    });
  };

  const doRevise = () => {
    if (!inc) return;
    void run('revise', {
      command: () => generateCandidates(inc.id),
      refetch: reconcileAfterPlanCommand(inc.id),
      successText: 'Response plans generated. Review a plan and approve explicitly.',
    });
  };

  const renderApprovalBar = () => {
    if (showApproved) {
      return (
        <ApprovalBar approved={true} note="Approval is recorded in canonical backend state." />
      );
    }
    if (canSelectAlternative) {
      return (
        <ApprovalBar
          approved={false}
          note="Selected candidate is an alternative. Select it, then approve explicitly."
          approveLabel="Select Plan"
          onApprove={doSelectAlternative}
          disabled={busyAction !== null}
          busy={busyAction === 'select'}
          onRevise={canRevise ? doRevise : undefined}
          reviseDisabled={!canRevise}
          statusText={message?.text ?? null}
          statusTone={message?.kind ?? 'neutral'}
        />
      );
    }
    return (
      <ApprovalBar
        approved={false}
        note={
          canApprove
            ? 'Approve to dispatch this response with its exact canonical versions.'
            : 'Approve is available only for the incident’s current recommended plan.'
        }
        approveLabel="Approve & Dispatch"
        onApprove={canApprove ? doApprove : undefined}
        disabled={!canApprove}
        busy={busyAction === 'approve'}
        onRevise={canRevise ? doRevise : undefined}
        reviseDisabled={!canRevise}
        statusText={message?.text ?? null}
        statusTone={message?.kind ?? 'neutral'}
      />
    );
  };

  if (sortedPlans.length === 0) {
    return (
      <Fragment>
        {plansNotice}
        {/* §26: "No candidate plans" only once loading is done and there is no error. */}
        {plansNotice == null && (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13.5 }}>
            No candidate response plans generated yet.
          </div>
        )}
        {inc && (
          <Button
            variant="primary"
            size="md"
            full
            disabled={!canRevise}
            onClick={canRevise ? doRevise : undefined}
          >
            {busyAction === 'revise' ? 'Generating response plans…' : 'Generate Response Plans'}
          </Button>
        )}
      </Fragment>
    );
  }

  const displayCandidates = sortedPlans.slice(0, 3);

  const getCoverageStr = (p: ResponsePlanRead): string => {
    const cov = p.score_breakdown?.post_dispatch_joint_population_weighted_coverage
      ?? p.metrics?.phase04?.post_dispatch_joint?.population_weighted_coverage;
    if (typeof cov === 'number') {
      return `${Math.round(cov * 100)}%`;
    }
    return '—';
  };

  const getEtaStr = (p: ResponsePlanRead): string => {
    const eta = p.metrics?.max_arrival_eta_seconds ?? p.routes?.[0]?.eta_seconds;
    return formatSeconds(eta);
  };

  const getUnitsCountStr = (p: ResponsePlanRead): string => {
    return `${p.resource_ids.length} units`;
  };

  const compareRows: [string, (p: ResponsePlanRead) => string][] = [
    ['ETA', getEtaStr],
    ['Coverage', getCoverageStr],
    ['Units', getUnitsCountStr],
  ];

  const candidateLabels = ['A', 'B', 'C'];

  // §Task11/12: a new mobile request should land on ONE compact recommendation,
  // not a five-card comparison. `activePlan` is already the top-ranked candidate
  // (or the operator's explicit selection); alternatives are still fully backed
  // by the existing selectAlternativePlan flow, just tucked behind a toggle.
  const recommended = activePlan;
  const recommendedUnitsLabel = recommended
    ? recommended.resource_ids.map((id) => resourceMap.get(id) || 'Assigned unit').join(', ') || 'No units specified'
    : 'No units specified';
  const alternativeCount = Math.max(displayCandidates.length - 1, 0);

  return (
    <Fragment>
      {plansNotice}
      {recommended && (
        <Card padding={14} style={{ border: '1.5px solid var(--color-accent)', background: 'var(--color-accent-soft)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <SubHead>Recommended response</SubHead>
            {recommended.status === 'RECOMMENDED' && <Badge tone="info">Recommended</Badge>}
          </div>
          <div style={{ fontSize: 16, fontWeight: 600, marginTop: 6 }}>{recommendedUnitsLabel}</div>
          <div style={{ display: 'flex', gap: 22, marginTop: 10 }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>ETA</div>
              <div style={{ fontSize: 21, fontWeight: 600 }}>{getEtaStr(recommended)}</div>
            </div>
            <div>
              <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Coverage after dispatch</div>
              <div style={{ fontSize: 21, fontWeight: 600 }}>{getCoverageStr(recommended)}</div>
            </div>
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--color-text-muted)', marginTop: 10 }}>
            {recommended.status === 'RECOMMENDED'
              ? 'Best balance of response time and area coverage, recommended by the backend planner. It is not dispatched until you approve it.'
              : 'Selected alternative response for operator comparison; it is not dispatched until approved.'}
          </div>
        </Card>
      )}
      {alternativeCount > 0 && (
        <Button variant="ghost" size="sm" onClick={() => setShowAlternatives((v) => !v)}>
          {showAlternatives ? 'Hide alternatives' : `View alternatives (${alternativeCount})`}
        </Button>
      )}
      {showAlternatives && (
        <Fragment>
          <div style={{ borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border-hairline)', overflow: 'hidden' }}>
            <div style={{ display: 'grid', gridTemplateColumns: `78px repeat(${displayCandidates.length}, 1fr)`, background: 'var(--gray-100)', fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>
              <div style={{ padding: '9px 10px', textAlign: 'left' }}></div>
              {displayCandidates.map((_, i) => (
                <div key={i} style={{ padding: '9px 10px', textAlign: 'center' }}>{candidateLabels[i]}</div>
              ))}
            </div>
            {compareRows.map(([label, getValue]) => (
              <div key={label} style={{ display: 'grid', gridTemplateColumns: `78px repeat(${displayCandidates.length}, 1fr)`, borderTop: '1px solid var(--color-border-hairline)', alignItems: 'center' }}>
                <div style={{ padding: '10px', fontSize: 13, color: 'var(--color-text-muted)' }}>{label}</div>
                {displayCandidates.map((p, i) => {
                  const val = getValue(p);
                  const isSelected = p.id === selectedPlanId;
                  return (
                    <div
                      key={i}
                      style={{
                        padding: '10px',
                        textAlign: 'center',
                        fontSize: 16,
                        fontWeight: 600,
                        color: isSelected ? 'var(--color-accent)' : 'var(--color-text-primary)',
                        background: isSelected ? 'var(--color-accent-soft)' : 'transparent',
                      }}
                    >
                      {val}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {displayCandidates.map((p, idx) => {
              const isSelected = p.id === selectedPlanId;
              const isRecommended = p.status === 'RECOMMENDED';
              const unitsLabel = p.resource_ids.map((id) => resourceMap.get(id) || 'Assigned unit').join(', ') || 'No units specified';
              return (
                <button
                  key={p.id}
                  onClick={() => setSelId(p.id)}
                  style={{
                    textAlign: 'left',
                    cursor: 'pointer',
                    fontFamily: 'var(--font-en)',
                    borderRadius: 'var(--radius-md)',
                    padding: 12,
                    border: isSelected ? '1.5px solid var(--color-accent)' : '1px solid var(--color-border-hairline)',
                    background: isSelected ? 'var(--color-accent-soft)' : 'var(--color-bg-surface)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 14, fontWeight: 600 }}>
                      {`Plan ${candidateLabels[idx] ?? idx + 1}`}
                    </span>
                    {isRecommended && <Badge tone="info">Recommended</Badge>}
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--color-text-muted)', marginTop: 3 }}>
                    {unitsLabel}
                  </div>
                </button>
              );
            })}
          </div>
        </Fragment>
      )}
      {renderApprovalBar()}
    </Fragment>
  );
}

function HospitalTab() {
  const { operationalState, selectedIncident, refreshSelectedIncident } = useOperations();
  const { busyAction, message, run } = useCommandRunner();
  const inc = selectedIncident.data;
  const opState = operationalState.data;
  const hospitalOptions = opState?.hospital_options ?? null;
  const options = hospitalOptions?.options ?? [];
  const destination = opState?.selected_destination ?? null;
  const preAlert = opState?.hospital_pre_alert ?? null;
  const transportRequired = inc?.transport_required === true;
  // Transport is a human-confirmed incident fact — never inferred from
  // dispatch/severity/responder state. `null` means genuinely unasked yet.
  const transportDeclined = inc?.transport_required === false;
  const transportUnknown = !inc || inc.transport_required == null;

  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);

  // §27/§28: an errored operational-state read is NOT "no hospital options".
  // A 409 here specifically means this incident has no approved operational
  // state yet — a local neutral notice, never a global outage. Any error
  // disables hospital commands that need versions from that missing state.
  const opStateError = operationalState.error;
  const opStateNoApprovedPlan = opStateError?.status === 409;
  const opStateUnavailable = opStateError != null && !opStateNoApprovedPlan;
  const opStateBlocksCommands = opStateError != null;

  const opStateNotice = opStateNoApprovedPlan ? (
    <RecoveryNotice
      kind="UNAVAILABLE"
      title="Operational state not available for this incident yet"
      detail="Hospital and corridor state appear once a response plan is approved."
      compact
    />
  ) : opStateUnavailable ? (
    <RecoveryNotice
      kind="UNAVAILABLE"
      title="Operational state unavailable"
      detail={
        opState
          ? 'Showing last-known operational state. Hospital actions are paused until refresh succeeds.'
          : undefined
      }
      compact
      onRetry={inc ? () => void refreshSelectedIncident(inc.id) : undefined}
    />
  ) : null;

  // Once a destination is committed, visual selection follows canonical state (§30).
  const committedOptionId = destination
    ? options.find((o) => o.hospital.id === destination.hospital_id)?.option_id ?? null
    : null;
  const effectiveOptionId = committedOptionId ?? selectedOptionId;
  const selectedOption = options.find((o) => o.option_id === effectiveOptionId) ?? null;

  const doSetTransportRequired = (value: boolean) => {
    if (!inc) return;
    void run('patch-transport', {
      command: () =>
        patchIncidentFacts(inc.id, {
          expected_incident_version: inc.version,
          operator_reference: OPERATOR_REF,
          transport_required: value,
        }),
      refetch: () => refreshSelectedIncident(inc.id),
      successText: value
        ? 'Transport confirmed. Canonical incident state reloaded.'
        : 'Recorded: no hospital transport required. Canonical incident state reloaded.',
    });
  };

  const doGenerateOptions = () => {
    if (!inc) return;
    void run('gen-options', {
      command: () => generateHospitalOptions(inc.id),
      refetch: () => refreshSelectedIncident(inc.id),
      successText: 'Hospital options generated. Canonical operational state reloaded.',
    });
  };

  const doSelectDestination = () => {
    if (!inc || !hospitalOptions || !selectedOption) return;
    void run('select-dest', {
      command: () =>
        selectHospitalDestination(inc.id, {
          expected_incident_version: hospitalOptions.incident_version,
          expected_plan_version: hospitalOptions.plan_version,
          expected_option_set_version: hospitalOptions.option_set_version,
          hospital_id: selectedOption.hospital.id,
          operator_reference: OPERATOR_REF,
        }),
      refetch: () => refreshSelectedIncident(inc.id),
      successText: 'Destination committed. Showing canonical selected destination.',
    });
  };

  const doPreAlert = () => {
    if (!inc || !destination) return;
    void run('prealert', {
      command: () =>
        sendHospitalPreAlert(inc.id, {
          expected_incident_version: inc.version,
          expected_plan_version: destination.plan_version,
          operator_reference: OPERATOR_REF,
          simulate_failure: false,
        }),
      refetch: () => refreshSelectedIncident(inc.id),
      successText: 'Pre-alert sent. Showing canonical pre-alert status.',
    });
  };

  const commandNotice = message ? (
    <Alert tone={message.kind === 'success' ? 'info' : 'attention'} title={message.kind === 'conflict' ? 'State changed' : message.kind === 'error' ? 'Command failed' : 'Done'}>
      {message.text}
    </Alert>
  ) : null;

  if (transportUnknown && !destination) {
    return (
      <Fragment>
        {opStateNotice}
        <SubHead>Patient transport</SubHead>
        <div style={{ padding: '4px 0 10px', fontSize: 13.5, color: 'var(--color-text-muted)', lineHeight: 1.55 }}>
          Does this patient require transport to a hospital?
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button
            variant="primary"
            size="sm"
            disabled={busyAction !== null || opStateBlocksCommands}
            onClick={() => doSetTransportRequired(true)}
          >
            {busyAction === 'patch-transport' ? 'Working…' : 'Yes — Find Hospital'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={busyAction !== null || opStateBlocksCommands}
            onClick={() => doSetTransportRequired(false)}
          >
            No Transport Required
          </Button>
        </div>
        {commandNotice}
      </Fragment>
    );
  }

  if (transportDeclined && !destination) {
    return (
      <Fragment>
        {opStateNotice}
        <SubHead>Patient transport</SubHead>
        <div style={{ padding: '4px 0 10px', fontSize: 13.5, color: 'var(--color-text-muted)', lineHeight: 1.55 }}>
          No hospital transport required.
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={busyAction !== null || opStateBlocksCommands}
          onClick={() => doSetTransportRequired(true)}
        >
          {busyAction === 'patch-transport' ? 'Working…' : 'Change decision'}
        </Button>
        {commandNotice}
      </Fragment>
    );
  }

  if (options.length === 0) {
    return (
      <Fragment>
        {transportRequired && (
          <Badge tone="confirmed">✓ Transport required</Badge>
        )}
        <AiBlock title="Destination rationale">
          Hospital options are ranked by the backend operational model.
        </AiBlock>
        {opStateNotice}
        <SubHead>Candidates</SubHead>
        {opStateBlocksCommands ? null : (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13.5 }}>
            No hospital options evaluated for this incident.
          </div>
        )}
        {inc && !opStateBlocksCommands && (
          <Button
            variant="secondary"
            size="sm"
            disabled={busyAction !== null}
            onClick={doGenerateOptions}
          >
            {busyAction === 'gen-options' ? 'Working…' : 'Find Recommended Hospital'}
          </Button>
        )}
        {commandNotice}
      </Fragment>
    );
  }

  return (
    <Fragment>
      <AiBlock title="Destination rationale">
        Hospital options are ranked by the backend operational model.
      </AiBlock>
      {opStateNotice}
      <SubHead>{`Hospital options · ${options.length} evaluated`}</SubHead>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        {options.map((opt: HospitalOptionRead) => {
          const h = opt.hospital;
          const isSelected = opt.option_id === effectiveOptionId;
          const isRec = opt.rank === 1;
          const isStale = h.operational_freshness_status === 'STALE';
          const loadPct = h.simulated_load_ratio !== null ? Math.round(h.simulated_load_ratio * 100) : null;
          const etaSec = typeof opt.route?.eta_seconds === 'number' ? opt.route.eta_seconds : null;

          return (
            <button
              key={opt.option_id}
              onClick={() => {
                // Local visual focus only — never commits. Once a destination is
                // committed the selection follows canonical state.
                if (!destination) setSelectedOptionId(opt.option_id);
              }}
              style={{
                textAlign: 'left',
                cursor: destination ? 'default' : 'pointer',
                fontFamily: 'var(--font-en)',
                display: 'flex',
                gap: 12,
                alignItems: 'center',
                padding: 13,
                borderRadius: 'var(--radius-md)',
                border: isSelected ? '1.5px solid var(--color-accent)' : '1px solid var(--color-border-hairline)',
                background: isSelected ? 'var(--color-accent-soft)' : 'var(--color-bg-surface)',
              }}
            >
              <IconTile icon={<Ico n="hospital" />} tint={loadPct !== null && loadPct > 85 ? 'red' : 'navy'} size={38} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 14.5, fontWeight: 600 }}>{h.name || 'Hospital name unavailable'}</span>
                  {isRec && <Badge tone="info">Recommended</Badge>}
                  {isStale && <Badge tone="neutral">Stale</Badge>}
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: 'var(--color-text-muted)', marginTop: 2 }}>
                  <span>{h.static_capabilities.map(humanize).join(', ') || 'Capability unknown'}</span>
                  <span>· {humanize(h.accepting_state)}</span>
                </div>
                {loadPct !== null && (
                  <Fragment>
                    <div style={{ height: 7, borderRadius: 4, background: 'var(--gray-200)', marginTop: 8 }}>
                      <div style={{ width: loadPct + '%', height: '100%', borderRadius: 4, background: loadPct > 85 ? 'var(--color-critical)' : 'var(--color-accent)' }} />
                    </div>
                    <div style={{ fontSize: 13, color: loadPct > 85 ? 'var(--color-critical)' : 'var(--color-text-muted)', marginTop: 4 }}>
                      {loadPct}% modelled load
                    </div>
                  </Fragment>
                )}
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 18, fontWeight: 600 }}>{formatSeconds(etaSec)}</div>
                <div style={{ fontSize: 12.5, color: 'var(--color-text-muted)' }}>ETA</div>
              </div>
            </button>
          );
        })}
      </div>

      {destination ? (
        <div style={{ borderRadius: 'var(--radius-md)', border: '1px solid var(--blue-300)', background: 'var(--color-confirmed-soft)', padding: 12 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600 }}>
            Confirmed destination · {selectedOption?.hospital.name || 'Hospital name unavailable'}
          </div>
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)', marginTop: 2 }}>
            Destination status: {humanize(destination.status)}
            {preAlert ? ` · Pre-alert: ${humanize(preAlert.status)}` : ''}
          </div>
          <div style={{ marginTop: 10 }}>
            <Button
              variant="secondary"
              size="sm"
              disabled={busyAction !== null || opStateBlocksCommands}
              onClick={doPreAlert}
            >
              {busyAction === 'prealert' ? 'Working…' : preAlert ? 'Re-send pre-alert' : 'Send pre-alert'}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          variant="primary"
          size="sm"
          disabled={!selectedOption || busyAction !== null || opStateBlocksCommands}
          onClick={doSelectDestination}
        >
          {busyAction === 'select-dest' ? 'Working…' : 'Confirm Destination'}
        </Button>
      )}
      {commandNotice}
    </Fragment>
  );
}

function deriveReportProv(r: { data_reality: string; source_type: string }): ProvKind {
  if (r.source_type.includes('operator')) return 'operator';
  if (r.source_type.includes('responder')) return 'responder';
  if (r.data_reality === 'SIMULATED' || r.data_reality === 'SYNTHETIC') return 'sim';
  return 'source';
}

function EvidenceTab() {
  const { reports, selectedIncident } = useOperations();
  const reportList = reports.data ?? [];
  const requiresReview = selectedIncident.data?.status === 'REQUIRES_REVIEW';

  return (
    <Fragment>
      <SubHead>{`Evidence · ${reportList.length}`}</SubHead>
      {reportList.length === 0 ? (
        <div style={{ padding: 16, color: 'var(--color-text-muted)', fontSize: 13 }}>
          No evidence reports associated with this incident.
        </div>
      ) : (
        reportList.map((r) => (
          <Card key={r.id} padding={12} style={{ display: 'flex', gap: 11, alignItems: 'flex-start' }}>
            <IconTile icon={<Ico n="file-text" />} tint="slate" size={32} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>{r.source_reference || r.source_type}</span>
                <Prov kind={deriveReportProv(r)} />
              </div>
              <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginTop: 4, lineHeight: 1.5 }}>
                {r.raw_text}
              </div>
              <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 4 }}>
                Received {r.received_at ? new Date(r.received_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'} · {r.data_reality}
              </div>
            </div>
          </Card>
        ))
      )}
      {requiresReview && (
        <Alert tone="attention" title="Operator review required">
          Incident status indicates operator review is required before proceeding.
        </Alert>
      )}
    </Fragment>
  );
}

function deriveTimelineProv(evt: TimelineEventRead): ProvKind {
  const d = evt.details as Record<string, unknown> | undefined;
  if (d?.source === 'operator' || d?.operator_reference) return 'operator';
  if (d?.source === 'responder') return 'responder';
  if (d?.data_reality === 'SIMULATED' || d?.data_reality === 'SYNTHETIC') return 'sim';
  return 'source';
}

function HistoryTab() {
  const { timeline } = useOperations();
  const events = timeline.data ?? [];

  return (
    <Fragment>
      {events.length === 0 ? (
        <div style={{ padding: 16, color: 'var(--color-text-muted)', fontSize: 13 }}>
          No history events recorded for this incident.
        </div>
      ) : (
        events.map((evt, i) => (
          <div key={evt.id || i} style={{ display: 'flex', gap: 13 }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 44, flexShrink: 0 }}>
              <span style={{ fontSize: 13, color: 'var(--color-text-muted)', fontWeight: 600 }}>
                {evt.created_at ? new Date(evt.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
              </span>
              <span style={{ width: 1, flex: 1, background: 'var(--color-border-hairline)', marginTop: 4 }} />
            </div>
            <div style={{ paddingBottom: 15, flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{humanize(evt.event_type)}</div>
              <div style={{ marginTop: 5 }}>
                <Prov kind={deriveTimelineProv(evt)} />
              </div>
            </div>
          </div>
        ))
      )}
    </Fragment>
  );
}

export function DecisionWorkspace({
  state,
  tab,
  setTab,
  setState,
}: {
  state: OpsState;
  tab: DecisionTab;
  setTab: (t: DecisionTab) => void;
  setState: (state: OpsState) => void;
}) {
  const { selectedIncident, selectedIncidentId, refreshSelectedIncident, incidents } =
    useOperations();
  const inc = selectedIncident.data;

  // A clean, intentional empty state — never the "wall of Unknown" data sheet —
  // when no incident is selected and nothing is loading or errored.
  const showEmptyState =
    !selectedIncidentId &&
    selectedIncident.data == null &&
    !selectedIncident.loading &&
    selectedIncident.error == null;
  const incidentCount = incidents.data?.length ?? 0;

  // §23/§24: a failed selected-incident read is visible and retriable; a read
  // that is merely still loading shows "Loading incident", never "Unknown".
  const selectedIncidentNotice =
    selectedIncident.error != null ? (
      <RecoveryNotice
        kind="UNAVAILABLE"
        title="Selected incident unavailable"
        detail={inc ? 'Showing last-known incident facts.' : undefined}
        compact
        onRetry={
          selectedIncidentId
            ? () => void refreshSelectedIncident(selectedIncidentId)
            : undefined
        }
      />
    ) : selectedIncident.loading && selectedIncident.data == null && selectedIncidentId ? (
      <RecoveryNotice kind="LOADING" title="Loading incident" compact />
    ) : null;

  const headerTitle = inc ? humanize(inc.incident_type) : 'No incident selected';
  const headerSub = inc
    ? `Received ${inc.created_at ? new Date(inc.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}`
    : '—';
  const headerSevTone = inc ? (inc.severity.toLowerCase() as 'low' | 'moderate' | 'high' | 'critical') : 'low';
  const headerSeverityPending = isUnconfirmedMobileSeverity(inc);
  // §Task1 final-cleanup: severity-authority (was severity ever confirmed?) must
  // never stand in for operational lifecycle — a dispatched/active incident must
  // never show "Pending confirmation" just because its severity is unconfirmed.
  const headerLifecycle = inc ? describeIncidentLifecycle(inc.status) : null;

  if (showEmptyState) {
    return (
      <GlassPanel
        padding={0}
        style={{ width: 400, flexShrink: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}
      >
        <div
          className="sg-rise"
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            gap: 10,
            padding: '32px 28px',
          }}
        >
          <IconTile icon={<Ico n="siren" />} tint="navy" size={44} />
          <div style={{ fontSize: 16, fontWeight: 600, letterSpacing: '-0.01em' }}>
            {incidentCount > 0 ? 'Select an incident to inspect' : 'No active incidents yet'}
          </div>
          <div style={{ fontSize: 13, color: 'var(--color-text-muted)', lineHeight: 1.55, maxWidth: 280 }}>
            {incidentCount > 0
              ? `This workspace shows facts, plan comparison, hospital options and history for one incident. Pick one of the ${incidentCount} in the rail.`
              : 'The Command Center is monitoring the feed. Citizen mobile requests and operator intake appear in the incident rail automatically.'}
          </div>
          <div
            style={{
              marginTop: 8,
              display: 'flex',
              flexDirection: 'column',
              gap: 7,
              fontSize: 12.5,
              color: 'var(--color-text-secondary)',
              textAlign: 'left',
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ width: 14, height: 14, display: 'flex', color: 'var(--color-accent)' }}>
                <Ico n="clipboard-list" />
              </span>
              Choose an incident from the rail on the left
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ width: 14, height: 14, display: 'flex', color: 'var(--color-accent)' }}>
                <Ico n="sliders-horizontal" />
              </span>
              Or open Demo controls to load a scenario
            </span>
          </div>
        </div>
      </GlassPanel>
    );
  }

  return (
    <GlassPanel padding={0} style={{ width: 400, flexShrink: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div style={{ padding: '15px 16px 12px', borderBottom: '1px solid var(--color-border-hairline)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.015em' }}>{headerTitle}</div>
            <div style={{ fontSize: 13, color: 'var(--color-text-muted)', marginTop: 2 }}>{headerSub}</div>
          </div>
          {inc &&
            (headerSeverityPending ? (
              <Badge tone={headerLifecycle!.tone}>{headerLifecycle!.label}</Badge>
            ) : (
              <Badge severity={headerSevTone} />
            ))}
        </div>
        <div role="tablist" style={{ display: 'flex', gap: 3, padding: 3, borderRadius: 'var(--radius-md)', background: 'var(--gray-100)' }}>
          {DEC_TABS.map(([id, label]) => {
            const on = tab === id;
            return (
              <button
                key={id}
                role="tab"
                aria-selected={on}
                onClick={() => setTab(id)}
                style={{
                  flex: 1,
                  padding: '7px 4px',
                  border: 'none',
                  borderRadius: 'var(--radius-sm)',
                  cursor: 'pointer',
                  fontFamily: 'var(--font-en)',
                  fontSize: 13,
                  fontWeight: on ? 600 : 500,
                  background: on ? 'var(--color-bg-surface)' : 'transparent',
                  color: on ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
                  boxShadow: on ? 'var(--shadow-xs)' : 'none',
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto', minHeight: 0 }}>
        {selectedIncidentNotice}
        <StateBanner state={state} />
        <div key={tab} className="sg-fade" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {tab === 'overview' && (
            <OverviewTab
              state={state}
              onSelectTab={setTab}
              onAdvance={setState}
            />
          )}
          {tab === 'plan' && <PlanTab state={state} onStateChange={setState} />}
          {tab === 'hospital' && <HospitalTab />}
          {tab === 'evidence' && <EvidenceTab />}
          {tab === 'history' && <HistoryTab />}
        </div>
      </div>
    </GlassPanel>
  );
}
