import React from 'react';
import { formatCount } from '../utils/format';
import { ContextWindow } from '../types';
import { harnessName } from '../words';

// How full the context is against the model's window, and where this vendor's
// harness compacts: the practical number of the context view. A thin track as
// wide as the window, a fill as wide as what is used, a mark where compaction
// begins. It never invents a number: an assumed window says so.
//
// The mark is the CLI's own compaction point, named by the CLI, and marked
// as its default setting where the harness publishes only that. It is not
// AgentBus's history budget (Settings, Context), which is a different
// measure: what AgentBus carries into a turn, not when the CLI compacts.
// That budget gets its own mark, at the value the turn recorded when it
// started. A turn that recorded none shows no budget mark, never today's
// setting.

// The fill reads red once it passes the window; below that it stays in the
// cockpit's own ink, as the other tabs do. There is no third colour.
function over(percentFull: number): boolean {
  return percentFull >= 100;
}

export const ContextMeter: React.FC<{ window: ContextWindow }> = ({ window: w }) => {
  const fillWidth = Math.min(100, Math.max(0, w.percent_full));
  const windowLabel = `${formatCount(w.window_tokens)} token window${w.window_known ? '' : ' (assumed)'}`;
  const showMark = w.compaction_pct != null && w.compaction_pct <= 100;
  const cli = harnessName(w.harness);
  const itsDefault = w.compaction_source === 'default' && w.compaction_is_default;
  const compacts = `${cli} compacts at ~${w.compaction_pct}%`;
  const budget = w.history_budget_pct != null ? `AgentBus history budget, ${w.history_budget_pct}%` : undefined;
  const showBudget = budget != null && w.history_budget_pct! <= 100;
  return (
    <>
      <div className="tab-sum">
        <b className={over(w.percent_full) ? 'bad' : undefined}>{w.percent_full}% full</b>
        <span className="sep"> · </span>
        {formatCount(w.used_tokens)} of {windowLabel}
        {w.compaction_pct != null && (
          <>
            <span className="sep"> · </span>
            {compacts}
            {itsDefault && <span className="dim">, its default setting</span>}
          </>
        )}
        {budget && (
          <>
            <span className="sep"> · </span>
            {budget}
          </>
        )}
      </div>
      <div
        className={`ctx-meter${over(w.percent_full) ? ' over' : ''}`}
        role="img"
        aria-label={`${w.percent_full}% of the ${windowLabel} used${w.compaction_pct != null ? `, ${cli} compacts at about ${w.compaction_pct}%` : ''}${budget ? `, ${budget}` : ''}`}
      >
        <i style={{ width: `${fillWidth}%` }} />
        {showMark && <span className="mk" data-mark="compaction" style={{ left: `${w.compaction_pct}%` }} title={`${compacts}${itsDefault ? ', its default setting' : ''}. Not AgentBus's history budget.`} />}
        {showBudget && <span className="mk" data-mark="history-budget" style={{ left: `${w.history_budget_pct}%` }} title={`${budget}: the share of the window AgentBus keeps this turn's history within.`} />}
      </div>
    </>
  );
};
