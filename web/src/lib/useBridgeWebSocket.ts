/**
 * useBridgeWebSocket — Bridge WebSocket Hook
 *
 * Connects to AI Agent backend WebSocket (/ws) for real-time events:
 * - Multi-agent coordination progress
 * - Tool execution progress
 * - Context compaction notifications
 * - Task status updates
 */
import { useState, useEffect, useRef, useCallback } from 'react';

// Mirror of BridgeEventType from AI Agent backend
export enum BridgeEventType {
  STREAM_DELTA = 'stream_delta',
  STREAM_DONE = 'stream_done',
  TOOL_START = 'tool_start',
  TOOL_DONE = 'tool_done',
  COMPACT = 'compact',
  MEMORY_UPDATE = 'memory_update',
  TASK_UPDATE = 'task_update',
  COST_UPDATE = 'cost_update',
  COORD_START = 'coord_start',
  COORD_AGENT_DISPATCH = 'coord_agent_dispatch',
  COORD_AGENT_DONE = 'coord_agent_done',
  COORD_AGENT_ERROR = 'coord_agent_error',
  COORD_END = 'coord_end',
}

export interface BridgeEvent {
  event: BridgeEventType;
  agentId?: number;
  conversationId?: number;
  data: any;
  timestamp: number;
}

export interface CoordAgentState {
  agentId: number;
  agentName: string;
  status: 'dispatched' | 'running' | 'completed' | 'failed';
  task?: string;
  durationMs?: number;
  error?: string;
  dispatchedAt: number;
  completedAt?: number;
}

export interface CoordSession {
  sessionId: string;
  pattern: string;
  agentIds: number[];
  teamId?: number;
  agents: Map<number, CoordAgentState>;
  status: 'running' | 'completed' | 'failed';
  startedAt: number;
  endedAt?: number;
  totalDurationMs?: number;
}

interface UseBridgeOptions {
  wsUrl?: string;
  userId?: number;
  tenantId?: number;
  channels?: string[];
  enabled?: boolean;
}

export function useBridgeWebSocket(options: UseBridgeOptions = {}) {
  const {
    wsUrl = `ws://localhost:5715/ws`,
    userId = 0,
    tenantId = 0,
    channels = ['global'],
    enabled = true,
  } = options;

  const [connected, setConnected] = useState(false);
  const [coordSession, setCoordSession] = useState<CoordSession | null>(null);
  const [events, setEvents] = useState<BridgeEvent[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listenersRef = useRef<Map<string, Set<(evt: BridgeEvent) => void>>>(new Map());

  const addListener = useCallback((eventType: string, callback: (evt: BridgeEvent) => void) => {
    if (!listenersRef.current.has(eventType)) {
      listenersRef.current.set(eventType, new Set());
    }
    listenersRef.current.get(eventType)!.add(callback);
    return () => {
      listenersRef.current.get(eventType)?.delete(callback);
    };
  }, []);

  const handleBridgeEvent = useCallback((evt: BridgeEvent) => {
    setEvents(prev => [...prev.slice(-99), evt]);

    // Notify listeners
    const listeners = listenersRef.current.get(evt.event);
    if (listeners) {
      listeners.forEach(cb => cb(evt));
    }
    const allListeners = listenersRef.current.get('*');
    if (allListeners) {
      allListeners.forEach(cb => cb(evt));
    }

    // Handle coordination events → update coordSession
    switch (evt.event) {
      case BridgeEventType.COORD_START: {
        const { sessionId, pattern, agentIds, teamId } = evt.data;
        setCoordSession({
          sessionId,
          pattern,
          agentIds,
          teamId,
          agents: new Map(),
          status: 'running',
          startedAt: evt.timestamp,
        });
        break;
      }

      case BridgeEventType.COORD_AGENT_DISPATCH: {
        const { sessionId, agentName, task } = evt.data;
        setCoordSession(prev => {
          if (!prev || prev.sessionId !== sessionId) return prev;
          const agents = new Map(prev.agents);
          agents.set(evt.agentId!, {
            agentId: evt.agentId!,
            agentName,
            status: 'running',
            task,
            dispatchedAt: evt.timestamp,
          });
          return { ...prev, agents };
        });
        break;
      }

      case BridgeEventType.COORD_AGENT_DONE: {
        const { sessionId, agentName, durationMs } = evt.data;
        setCoordSession(prev => {
          if (!prev || prev.sessionId !== sessionId) return prev;
          const agents = new Map(prev.agents);
          const existing = agents.get(evt.agentId!);
          agents.set(evt.agentId!, {
            ...(existing || { agentId: evt.agentId!, agentName, dispatchedAt: evt.timestamp }),
            agentName,
            status: 'completed',
            durationMs,
            completedAt: evt.timestamp,
          });
          return { ...prev, agents };
        });
        break;
      }

      case BridgeEventType.COORD_AGENT_ERROR: {
        const { sessionId, agentName, error } = evt.data;
        setCoordSession(prev => {
          if (!prev || prev.sessionId !== sessionId) return prev;
          const agents = new Map(prev.agents);
          const existing = agents.get(evt.agentId!);
          agents.set(evt.agentId!, {
            ...(existing || { agentId: evt.agentId!, agentName, dispatchedAt: evt.timestamp }),
            agentName,
            status: 'failed',
            error,
            completedAt: evt.timestamp,
          });
          return { ...prev, agents };
        });
        break;
      }

      case BridgeEventType.COORD_END: {
        const { sessionId, status, totalDurationMs } = evt.data;
        setCoordSession(prev => {
          if (!prev || prev.sessionId !== sessionId) return prev;
          return {
            ...prev,
            status: status === 'completed' ? 'completed' : 'failed',
            endedAt: evt.timestamp,
            totalDurationMs,
          };
        });
        // Auto-clear after 10s
        setTimeout(() => {
          setCoordSession(prev => {
            if (prev?.sessionId === sessionId) return null;
            return prev;
          });
        }, 10000);
        break;
      }
    }
  }, []);

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    try {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        // Authenticate
        ws.send(JSON.stringify({ type: 'auth', payload: { userId, tenantId } }));
        // Subscribe to channels
        for (const ch of channels) {
          ws.send(JSON.stringify({ type: 'subscribe', payload: { channel: ch } }));
        }
      };

      ws.onmessage = (msgEvt) => {
        try {
          const msg = JSON.parse(msgEvt.data);
          if (msg.type === 'event' && msg.payload) {
            handleBridgeEvent(msg.payload as BridgeEvent);
          }
        } catch { /* ignore parse errors */ }
      };

      ws.onclose = () => {
        setConnected(false);
        wsRef.current = null;
        // Reconnect after 3s
        if (enabled) {
          reconnectTimer.current = setTimeout(connect, 3000);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      // Connection failed, retry
      if (enabled) {
        reconnectTimer.current = setTimeout(connect, 5000);
      }
    }
  }, [wsUrl, userId, tenantId, channels, enabled, handleBridgeEvent]);

  useEffect(() => {
    if (enabled) {
      connect();
    }
    return () => {
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [enabled, connect]);

  const clearCoordSession = useCallback(() => {
    setCoordSession(null);
  }, []);

  return {
    connected,
    coordSession,
    events,
    addListener,
    clearCoordSession,
  };
}
