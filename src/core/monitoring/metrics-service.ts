import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from "prom-client";

import type {
  SchedulerMode,
  SchedulerRunStatus,
  SchedulerTriggerType,
} from "../../types/domain.js";

const registry = new Registry();
collectDefaultMetrics({ register: registry });

const schedulerRunCounter = new Counter({
  name: "sweeper_scheduler_runs_total",
  help: "Total scheduler runs",
  labelNames: ["mode", "status", "trigger"],
  registers: [registry],
});

const schedulerJobDurationHistogram = new Histogram({
  name: "sweeper_scheduler_job_duration_seconds",
  help: "Scheduler job execution duration in seconds",
  labelNames: ["mode", "queue_type", "chain"],
  buckets: [0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
  registers: [registry],
});

const queueDepthGauge = new Gauge({
  name: "sweeper_scheduler_queue_depth",
  help: "Queue depth by state",
  labelNames: ["mode", "queue_type", "chain", "state"],
  registers: [registry],
});

const dlqCounter = new Counter({
  name: "sweeper_scheduler_dlq_total",
  help: "Total dead-letter queue entries",
  labelNames: ["queue_type", "chain"],
  registers: [registry],
});

export class MetricsService {
  incSchedulerRun(input: {
    mode: SchedulerMode;
    status: SchedulerRunStatus;
    trigger: SchedulerTriggerType;
  }): void {
    schedulerRunCounter.inc({
      mode: input.mode,
      status: input.status,
      trigger: input.trigger,
    });
  }

  observeJobDuration(input: {
    mode: SchedulerMode;
    queueType: "scan" | "sweep";
    chain: string;
    seconds: number;
  }): void {
    schedulerJobDurationHistogram.observe(
      {
        mode: input.mode,
        queue_type: input.queueType,
        chain: input.chain,
      },
      input.seconds,
    );
  }

  setQueueDepth(input: {
    mode: SchedulerMode;
    queueType: "scan" | "sweep";
    chain: string;
    state: "waiting" | "active" | "delayed" | "failed";
    value: number;
  }): void {
    queueDepthGauge.set(
      {
        mode: input.mode,
        queue_type: input.queueType,
        chain: input.chain,
        state: input.state,
      },
      input.value,
    );
  }

  incDlq(input: { queueType: "scan" | "sweep"; chain: string }): void {
    dlqCounter.inc({
      queue_type: input.queueType,
      chain: input.chain,
    });
  }

  async renderMetrics(): Promise<string> {
    return registry.metrics();
  }

  getContentType(): string {
    return registry.contentType;
  }
}
