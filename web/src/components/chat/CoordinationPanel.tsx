/**
 * CoordinationPanel — Multi-Agent Coordination Visualization
 *
 * Shows a real-time card in the chat when a team agent is processing,
 * displaying which agents are dispatched, running, completed, or failed.
 *
 * Inspired by AgentRuntimeDashboard.vue from AI Agent frontend.
 */
import React from 'react';
import type { CoordSession } from '../../lib/useBridgeWebSocket';

interface CoordinationPanelProps {
  session: CoordSession;
  onDismiss?: () => void;
}

const patternLabels: Record<string, string> = {
  parallel: '并行',
  sequential: '顺序',
  router: '路由',
  orchestrator: '编排',
};

const statusIcons: Record<string, string> = {
  running: '⚡',
  dispatched: '📤',
  completed: '✅',
  failed: '❌',
};

const statusColors: Record<string, string> = {
  running: '#165dff',
  dispatched: '#ff7d00',
  completed: '#00b42a',
  failed: '#f53f3f',
};

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export const CoordinationPanel: React.FC<CoordinationPanelProps> = ({ session, onDismiss }) => {
  const agents = Array.from(session.agents.values());
  const runningCount = agents.filter(a => a.status === 'running').length;
  const completedCount = agents.filter(a => a.status === 'completed').length;
  const failedCount = agents.filter(a => a.status === 'failed').length;
  const totalCount = session.agentIds.length;
  const isFinished = session.status === 'completed' || session.status === 'failed';
  const elapsed = isFinished && session.totalDurationMs
    ? session.totalDurationMs
    : Date.now() - session.startedAt;

  return (
    <div className="coord-panel" data-status={session.status}>
      {/* Header */}
      <div className="coord-panel__header">
        <div className="coord-panel__title">
          <span className="coord-panel__icon">
            {isFinished ? (session.status === 'completed' ? '🏁' : '⚠️') : '🚀'}
          </span>
          <span>多智能体协调</span>
          <span className="coord-panel__pattern">
            {patternLabels[session.pattern] || session.pattern}
          </span>
        </div>
        <div className="coord-panel__meta">
          <span className="coord-panel__timer">{formatDuration(elapsed)}</span>
          {onDismiss && isFinished && (
            <button className="coord-panel__dismiss" onClick={onDismiss} title="关闭">×</button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="coord-panel__progress">
        <div className="coord-panel__progress-bar">
          <div
            className="coord-panel__progress-fill coord-panel__progress-fill--completed"
            style={{ width: `${(completedCount / Math.max(totalCount, 1)) * 100}%` }}
          />
          <div
            className="coord-panel__progress-fill coord-panel__progress-fill--failed"
            style={{ width: `${(failedCount / Math.max(totalCount, 1)) * 100}%` }}
          />
          <div
            className="coord-panel__progress-fill coord-panel__progress-fill--running"
            style={{ width: `${(runningCount / Math.max(totalCount, 1)) * 100}%` }}
          />
        </div>
        <div className="coord-panel__progress-text">
          {completedCount + failedCount}/{totalCount} 完成
        </div>
      </div>

      {/* Agent List */}
      <div className="coord-panel__agents">
        {agents.map(agent => (
          <div
            key={agent.agentId}
            className={`coord-agent coord-agent--${agent.status}`}
          >
            <span className="coord-agent__icon">{statusIcons[agent.status] || '◉'}</span>
            <div className="coord-agent__info">
              <span className="coord-agent__name">{agent.agentName}</span>
              {agent.task && <span className="coord-agent__task">{agent.task}</span>}
            </div>
            <div className="coord-agent__status">
              {agent.status === 'running' && (
                <span className="coord-agent__spinner" />
              )}
              {agent.status === 'completed' && agent.durationMs != null && (
                <span className="coord-agent__duration">{formatDuration(agent.durationMs)}</span>
              )}
              {agent.status === 'failed' && agent.error && (
                <span className="coord-agent__error" title={agent.error}>错误</span>
              )}
            </div>
          </div>
        ))}

        {/* Pending agents (dispatched but no event yet) */}
        {session.agentIds
          .filter(id => !session.agents.has(id))
          .map(id => (
            <div key={id} className="coord-agent coord-agent--pending">
              <span className="coord-agent__icon">◇</span>
              <div className="coord-agent__info">
                <span className="coord-agent__name">Agent #{id}</span>
              </div>
              <div className="coord-agent__status">
                <span className="coord-agent__waiting">等待中</span>
              </div>
            </div>
          ))}
      </div>

      {/* Summary */}
      {isFinished && (
        <div className={`coord-panel__summary coord-panel__summary--${session.status}`}>
          {session.status === 'completed'
            ? `✅ 协调完成 · ${completedCount}个智能体 · ${formatDuration(session.totalDurationMs || elapsed)}`
            : `⚠️ 协调失败 · ${failedCount}个错误`}
        </div>
      )}
    </div>
  );
};

export default CoordinationPanel;
