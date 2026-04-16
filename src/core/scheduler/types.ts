import type { ScanOnceResult } from "../scan/scan-engine.js";
import type { SchedulerMode } from "../../types/domain.js";

export interface SchedulerQueueDepth {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
}

export interface SchedulerChainQueueDepth {
  chainId: string;
  scan: SchedulerQueueDepth;
  sweep: SchedulerQueueDepth;
}

export interface SchedulerStatus {
  mode: SchedulerMode;
  running: boolean;
  intervalMs: number;
  inFlight: boolean;
  autoSweep: boolean;
  startedAt: string | null;
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastResult: ScanOnceResult | null;
  queueDepth?: SchedulerQueueDepth;
  queueDepthByChain?: SchedulerChainQueueDepth[];
  dlqDepth?: number;
}

export interface SchedulerStartInput {
  intervalMs?: number;
  autoSweep?: boolean;
}

export interface SchedulerTriggerInput {
  autoSweep?: boolean;
}

export interface SchedulerTriggerResult {
  queued: boolean;
  jobId?: string;
  jobIds?: string[];
  queuedCount?: number;
  result?: ScanOnceResult;
}

export interface ScanSchedulerController {
  start(input?: SchedulerStartInput): Promise<SchedulerStatus>;
  stop(): Promise<SchedulerStatus>;
  triggerOnce(input?: SchedulerTriggerInput): Promise<SchedulerTriggerResult>;
  getStatus(): Promise<SchedulerStatus>;
  startWorker?(): Promise<void>;
  stopWorker?(): Promise<void>;
  close?(): Promise<void>;
}
