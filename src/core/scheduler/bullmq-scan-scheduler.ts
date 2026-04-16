import { randomUUID } from "node:crypto";

import {
  Queue,
  Worker,
  type ConnectionOptions,
  type Job,
  type JobsOptions,
} from "bullmq";

import { getEnv } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { MetricsService } from "../monitoring/metrics-service.js";
import {
  ScanEngine,
  type ScanOnceResult,
  type SweepCandidate,
} from "../scan/scan-engine.js";
import { SweepEngine } from "../sweep/sweep-engine.js";
import { ChainService } from "../chain/chain-service.js";
import {
  SCAN_SCHEDULER_ID,
  SchedulerStateService,
} from "./scheduler-state-service.js";
import type {
  ScanSchedulerController,
  SchedulerChainQueueDepth,
  SchedulerQueueDepth,
  SchedulerStartInput,
  SchedulerStatus,
  SchedulerTriggerInput,
  SchedulerTriggerResult,
} from "./types.js";
import type { SchedulerTriggerType } from "../../types/domain.js";

interface ScanJobData {
  chainId: string;
  autoSweep: boolean;
  triggerType: SchedulerTriggerType;
}

interface SweepJobData {
  chainId: string;
  accountAddressId: string;
  tokenId: string;
  triggerType: SchedulerTriggerType;
}

interface DlqJobData {
  mode: "bullmq";
  queueType: "scan" | "sweep";
  chainId: string;
  queueName: string;
  jobName: string;
  jobId: string;
  payload: Record<string, unknown>;
  errorMessage: string;
  attemptsMade: number;
  failedAt: string;
}

const SCHEDULED_JOB_NAME = "scan.scheduled";
const MANUAL_SCAN_JOB_NAME = "scan.manual";
const MANUAL_SWEEP_JOB_NAME = "sweep.manual";

export class BullMqScanScheduler implements ScanSchedulerController {
  private readonly env = getEnv();
  private readonly connection: ConnectionOptions;
  private readonly scanQueues = new Map<string, Queue<ScanJobData>>();
  private readonly sweepQueues = new Map<string, Queue<SweepJobData>>();
  private readonly scanWorkers = new Map<
    string,
    Worker<ScanJobData, ScanOnceResult>
  >();
  private readonly sweepWorkers = new Map<
    string,
    Worker<SweepJobData, unknown>
  >();
  private readonly dlqQueue: Queue<DlqJobData>;
  private workerStarted = false;

  constructor(
    private readonly scanEngine: ScanEngine = new ScanEngine(),
    private readonly stateService: SchedulerStateService = new SchedulerStateService(),
    private readonly chainService: ChainService = new ChainService(),
    private readonly sweepEngine: SweepEngine = new SweepEngine(),
    private readonly metricsService: MetricsService = new MetricsService(),
    private readonly options?: { runWorker?: boolean },
  ) {
    this.connection = this.buildConnectionOptions(this.env.REDIS_URL);
    this.dlqQueue = new Queue<DlqJobData>(this.env.DLQ_QUEUE_NAME, {
      connection: this.connection,
    });
  }

  async start(input?: SchedulerStartInput): Promise<SchedulerStatus> {
    const currentConfig = await this.stateService.getConfig(SCAN_SCHEDULER_ID);
    const intervalMs =
      input?.intervalMs ??
      currentConfig?.intervalMs ??
      this.env.DEFAULT_SCAN_INTERVAL_MS;
    const autoSweep = input?.autoSweep ?? currentConfig?.autoSweep ?? false;
    const chainIds = await this.listEnabledChainIds();

    logger.info(
      {
        mode: "bullmq",
        intervalMs,
        autoSweep,
        chainCount: chainIds.length,
      },
      "starting bullmq scan scheduler",
    );

    await this.ensureChainQueues(chainIds);
    await this.removeAllRepeatables();

    for (const chainId of chainIds) {
      const queue = this.scanQueues.get(chainId);
      if (!queue) {
        continue;
      }

      const repeatOptions: JobsOptions = {
        jobId: this.scheduledJobId(chainId),
        removeOnComplete: 1000,
        removeOnFail: 1000,
        attempts: this.env.BULLMQ_SCAN_ATTEMPTS,
        backoff: {
          type: "exponential",
          delay: this.env.BULLMQ_BACKOFF_MS,
        },
        repeat: {
          every: intervalMs,
        },
      };

      await queue.add(
        SCHEDULED_JOB_NAME,
        {
          chainId,
          autoSweep,
          triggerType: "scheduled",
        },
        repeatOptions,
      );
    }

    await this.stateService.upsertConfig({
      id: SCAN_SCHEDULER_ID,
      mode: "bullmq",
      enabled: true,
      intervalMs,
      autoSweep,
      startedAt: new Date(),
    });

    if (this.options?.runWorker) {
      await this.startWorker();
    }

    logger.info(
      {
        mode: "bullmq",
        intervalMs,
        autoSweep,
        chainCount: chainIds.length,
      },
      "bullmq scan scheduler started",
    );

    return this.getStatus();
  }

  async stop(): Promise<SchedulerStatus> {
    const currentConfig = await this.stateService.getConfig(SCAN_SCHEDULER_ID);
    const intervalMs =
      currentConfig?.intervalMs ?? this.env.DEFAULT_SCAN_INTERVAL_MS;
    const autoSweep = currentConfig?.autoSweep ?? false;

    logger.info(
      {
        mode: "bullmq",
        intervalMs,
        autoSweep,
      },
      "stopping bullmq scan scheduler",
    );

    await this.removeAllRepeatables();

    await this.stateService.upsertConfig({
      id: SCAN_SCHEDULER_ID,
      mode: "bullmq",
      enabled: false,
      intervalMs,
      autoSweep,
      startedAt: null,
    });

    logger.info(
      {
        mode: "bullmq",
        intervalMs,
        autoSweep,
      },
      "bullmq scan scheduler stopped",
    );

    return this.getStatus();
  }

  async triggerOnce(
    input?: SchedulerTriggerInput,
  ): Promise<SchedulerTriggerResult> {
    const currentConfig = await this.stateService.getConfig(SCAN_SCHEDULER_ID);
    const autoSweep = input?.autoSweep ?? currentConfig?.autoSweep ?? false;
    const chainIds = await this.listEnabledChainIds();

    logger.info(
      {
        mode: "bullmq",
        trigger: "manual",
        autoSweep,
        chainCount: chainIds.length,
      },
      "manual bullmq scan trigger requested",
    );

    await this.ensureChainQueues(chainIds);

    const jobIds: string[] = [];
    for (const chainId of chainIds) {
      const queue = this.scanQueues.get(chainId);
      if (!queue) {
        continue;
      }

      const job = await queue.add(
        MANUAL_SCAN_JOB_NAME,
        {
          chainId,
          autoSweep,
          triggerType: "manual",
        },
        {
          jobId: `scan-manual-${chainId}-${randomUUID()}`,
          removeOnComplete: 1000,
          removeOnFail: 1000,
          attempts: this.env.BULLMQ_SCAN_ATTEMPTS,
          backoff: {
            type: "exponential",
            delay: this.env.BULLMQ_BACKOFF_MS,
          },
        },
      );

      jobIds.push(String(job.id));
    }

    logger.info(
      {
        mode: "bullmq",
        trigger: "manual",
        autoSweep,
        queuedCount: jobIds.length,
      },
      "manual bullmq scan jobs enqueued",
    );

    return {
      queued: true,
      jobIds,
      queuedCount: jobIds.length,
    };
  }

  async getStatus(): Promise<SchedulerStatus> {
    const [config, latestRun, latestSuccess, chainIds] = await Promise.all([
      this.stateService.getConfig(SCAN_SCHEDULER_ID),
      this.stateService.getLatestRun(SCAN_SCHEDULER_ID, "bullmq"),
      this.stateService.getLatestRunByStatus(
        "success",
        SCAN_SCHEDULER_ID,
        "bullmq",
      ),
      this.listEnabledChainIds(),
    ]);

    await this.ensureChainQueues(chainIds);

    const queueDepthByChain: SchedulerChainQueueDepth[] = [];
    for (const chainId of chainIds) {
      const scanQueue = this.scanQueues.get(chainId);
      const sweepQueue = this.sweepQueues.get(chainId);
      if (!scanQueue || !sweepQueue) {
        continue;
      }

      const [scanDepth, sweepDepth] = await Promise.all([
        this.readQueueDepth(scanQueue),
        this.readQueueDepth(sweepQueue),
      ]);

      queueDepthByChain.push({
        chainId,
        scan: scanDepth,
        sweep: sweepDepth,
      });

      this.emitQueueDepthMetrics("scan", chainId, scanDepth);
      this.emitQueueDepthMetrics("sweep", chainId, sweepDepth);
    }

    const queueDepth = queueDepthByChain.reduce(
      (acc, item) => ({
        waiting: acc.waiting + item.scan.waiting + item.sweep.waiting,
        active: acc.active + item.scan.active + item.sweep.active,
        delayed: acc.delayed + item.scan.delayed + item.sweep.delayed,
        failed: acc.failed + item.scan.failed + item.sweep.failed,
      }),
      { waiting: 0, active: 0, delayed: 0, failed: 0 },
    );

    const dlqDepth = await this.dlqQueue.getJobCountByTypes(
      "waiting",
      "active",
      "delayed",
      "failed",
    );
    const running = await this.isAnyRepeatableActive(chainIds);

    return {
      mode: "bullmq",
      running,
      intervalMs: config?.intervalMs ?? this.env.DEFAULT_SCAN_INTERVAL_MS,
      inFlight: queueDepth.active > 0,
      autoSweep: config?.autoSweep ?? false,
      startedAt: config?.startedAt ?? null,
      lastRunAt: latestRun?.startedAt ?? null,
      lastSuccessAt: latestSuccess?.startedAt ?? null,
      lastError: latestRun?.status === "failed" ? latestRun.errorMessage : null,
      lastResult: latestRun?.status === "success" ? latestRun.metrics : null,
      queueDepth,
      queueDepthByChain,
      dlqDepth,
    };
  }

  async startWorker(): Promise<void> {
    if (this.workerStarted) {
      logger.info(
        {
          mode: "bullmq",
        },
        "bullmq worker start ignored because workers are already running",
      );
      return;
    }

    const chainIds = await this.listEnabledChainIds();
    await this.ensureChainQueues(chainIds);

    for (const chainId of chainIds) {
      await this.ensureScanWorker(chainId);
      await this.ensureSweepWorker(chainId);
    }

    this.workerStarted = true;
    logger.info(
      {
        mode: "bullmq",
        chainCount: chainIds.length,
      },
      "bullmq workers started",
    );
  }

  async stopWorker(): Promise<void> {
    const scanClosings = Array.from(this.scanWorkers.values()).map((worker) =>
      worker.close(),
    );
    const sweepClosings = Array.from(this.sweepWorkers.values()).map((worker) =>
      worker.close(),
    );

    await Promise.all([...scanClosings, ...sweepClosings]);

    this.scanWorkers.clear();
    this.sweepWorkers.clear();
    this.workerStarted = false;
    logger.info(
      {
        mode: "bullmq",
      },
      "bullmq workers stopped",
    );
  }

  async close(): Promise<void> {
    await this.stopWorker();
    await Promise.all([
      ...Array.from(this.scanQueues.values()).map((queue) => queue.close()),
      ...Array.from(this.sweepQueues.values()).map((queue) => queue.close()),
      this.dlqQueue.close(),
    ]);
    this.scanQueues.clear();
    this.sweepQueues.clear();
  }

  private async ensureScanWorker(chainId: string): Promise<void> {
    if (this.scanWorkers.has(chainId)) {
      return;
    }

    const queueName = this.scanQueueName(chainId);
    const worker = new Worker<ScanJobData, ScanOnceResult>(
      queueName,
      async (job) => this.processScanJob(job),
      {
        connection: this.connection,
        concurrency: this.env.BULLMQ_SCAN_WORKER_CONCURRENCY,
      },
    );

    worker.on("failed", async (job, error) => {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      logger.error(
        { queue: queueName, chainId, jobId: job?.id, error: errorMessage },
        "scan queue job failed",
      );
      await this.tryMoveToDlq("scan", chainId, queueName, job, errorMessage);
    });

    worker.on("completed", (job) => {
      logger.info(
        { queue: queueName, chainId, jobId: job.id },
        "scan queue job completed",
      );
    });

    this.scanWorkers.set(chainId, worker);
  }

  private async ensureSweepWorker(chainId: string): Promise<void> {
    if (this.sweepWorkers.has(chainId)) {
      return;
    }

    const queueName = this.sweepQueueName(chainId);
    const worker = new Worker<SweepJobData, unknown>(
      queueName,
      async (job) => this.processSweepJob(job),
      {
        connection: this.connection,
        concurrency: this.env.BULLMQ_SWEEP_WORKER_CONCURRENCY,
      },
    );

    worker.on("failed", async (job, error) => {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      logger.error(
        { queue: queueName, chainId, jobId: job?.id, error: errorMessage },
        "sweep queue job failed",
      );
      await this.tryMoveToDlq("sweep", chainId, queueName, job, errorMessage);
    });

    worker.on("completed", (job) => {
      logger.info(
        { queue: queueName, chainId, jobId: job.id },
        "sweep queue job completed",
      );
    });

    this.sweepWorkers.set(chainId, worker);
  }

  private async processScanJob(
    job: Job<ScanJobData, ScanOnceResult>,
  ): Promise<ScanOnceResult> {
    const startedAt = process.hrtime.bigint();
    logger.info(
      {
        mode: "bullmq",
        queueType: "scan",
        jobId: job.id,
        chainId: job.data.chainId,
        triggerType: job.data.triggerType,
        autoSweep: job.data.autoSweep,
      },
      "processing bullmq scan job",
    );

    const runId = await this.stateService.createRun({
      schedulerId: SCAN_SCHEDULER_ID,
      mode: "bullmq",
      triggerType: job.data.triggerType,
    });

    try {
      const scanOptions: {
        autoSweep: boolean;
        onDiscoveredBalance?: (candidate: SweepCandidate) => Promise<void>;
      } = {
        autoSweep: false,
      };
      if (job.data.autoSweep) {
        scanOptions.onDiscoveredBalance = async (candidate) =>
          this.enqueueSweepCandidate(candidate, job.data.triggerType);
      }

      const result = await this.scanEngine.scanChain(
        job.data.chainId,
        scanOptions,
      );

      await this.stateService.completeRun(runId, {
        status: "success",
        metrics: {
          chains: 1,
          addresses: result.addresses,
          balancesChecked: result.balancesChecked,
          balancesDiscovered: result.balancesDiscovered,
          sweepsTriggered: result.sweepsTriggered,
        },
      });

      this.metricsService.incSchedulerRun({
        mode: "bullmq",
        status: "success",
        trigger: job.data.triggerType,
      });
      this.metricsService.observeJobDuration({
        mode: "bullmq",
        queueType: "scan",
        chain: job.data.chainId,
        seconds: Number(process.hrtime.bigint() - startedAt) / 1_000_000_000,
      });

      logger.info(
        {
          mode: "bullmq",
          queueType: "scan",
          runId,
          jobId: job.id,
          chainId: job.data.chainId,
          triggerType: job.data.triggerType,
          autoSweep: job.data.autoSweep,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          addresses: result.addresses,
          balancesChecked: result.balancesChecked,
          balancesDiscovered: result.balancesDiscovered,
          sweepsTriggered: result.sweepsTriggered,
          discoveredButNotSwept:
            result.balancesDiscovered - result.sweepsTriggered,
        },
        "bullmq scan job completed",
      );

      return {
        chains: 1,
        addresses: result.addresses,
        balancesChecked: result.balancesChecked,
        balancesDiscovered: result.balancesDiscovered,
        sweepsTriggered: result.sweepsTriggered,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown_error";
      await this.stateService.completeRun(runId, {
        status: "failed",
        errorMessage: message,
      });

      this.metricsService.incSchedulerRun({
        mode: "bullmq",
        status: "failed",
        trigger: job.data.triggerType,
      });
      this.metricsService.observeJobDuration({
        mode: "bullmq",
        queueType: "scan",
        chain: job.data.chainId,
        seconds: Number(process.hrtime.bigint() - startedAt) / 1_000_000_000,
      });

      logger.error(
        {
          mode: "bullmq",
          queueType: "scan",
          runId,
          jobId: job.id,
          chainId: job.data.chainId,
          triggerType: job.data.triggerType,
          autoSweep: job.data.autoSweep,
          durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
          error: message,
        },
        "bullmq scan job failed",
      );

      throw error;
    }
  }

  private async processSweepJob(
    job: Job<SweepJobData, unknown>,
  ): Promise<unknown> {
    const startedAt = process.hrtime.bigint();

    logger.info(
      {
        mode: "bullmq",
        queueType: "sweep",
        jobId: job.id,
        chainId: job.data.chainId,
        accountAddressId: job.data.accountAddressId,
        tokenId: job.data.tokenId,
        triggerType: job.data.triggerType,
      },
      "processing bullmq sweep job",
    );

    const result = await this.sweepEngine.trigger(
      job.data.accountAddressId,
      job.data.tokenId,
    );
    this.metricsService.observeJobDuration({
      mode: "bullmq",
      queueType: "sweep",
      chain: job.data.chainId,
      seconds: Number(process.hrtime.bigint() - startedAt) / 1_000_000_000,
    });

    logger.info(
      {
        mode: "bullmq",
        queueType: "sweep",
        jobId: job.id,
        chainId: job.data.chainId,
        accountAddressId: job.data.accountAddressId,
        tokenId: job.data.tokenId,
        durationMs: Number(process.hrtime.bigint() - startedAt) / 1_000_000,
        sweepId: result.sweepId,
        status: result.status,
        txHash: result.txHash,
      },
      "bullmq sweep job completed",
    );

    if (result.status === "failed") {
      throw new Error(
        `sweep failed for ${job.data.accountAddressId}/${job.data.tokenId}`,
      );
    }

    return result;
  }

  private async enqueueSweepCandidate(
    candidate: SweepCandidate,
    triggerType: SchedulerTriggerType,
  ): Promise<void> {
    const queue = this.sweepQueues.get(candidate.chainId);
    if (!queue) {
      logger.warn(
        {
          mode: "bullmq",
          chainId: candidate.chainId,
          accountAddressId: candidate.accountAddressId,
          tokenId: candidate.tokenId,
          triggerType,
        },
        "sweep candidate dropped because chain sweep queue is missing",
      );
      return;
    }

    const jobId = this.sweepJobId(
      candidate.chainId,
      candidate.accountAddressId,
      candidate.tokenId,
    );
    const existing = await queue.getJob(jobId);
    let replacedExistingState: string | null = null;
    if (existing) {
      const state = await existing.getState();
      if (state === "waiting" || state === "active" || state === "delayed") {
        logger.info(
          {
            mode: "bullmq",
            chainId: candidate.chainId,
            accountAddressId: candidate.accountAddressId,
            tokenId: candidate.tokenId,
            triggerType,
            jobId,
            state,
          },
          "sweep candidate enqueue skipped because a job is already in-flight",
        );
        return;
      }

      try {
        await existing.remove();
        replacedExistingState = state;
        logger.info(
          {
            mode: "bullmq",
            chainId: candidate.chainId,
            accountAddressId: candidate.accountAddressId,
            tokenId: candidate.tokenId,
            triggerType,
            jobId,
            previousState: state,
          },
          "removed previous sweep job to allow re-enqueue",
        );
      } catch (error) {
        logger.warn(
          {
            mode: "bullmq",
            chainId: candidate.chainId,
            accountAddressId: candidate.accountAddressId,
            tokenId: candidate.tokenId,
            triggerType,
            jobId,
            previousState: state,
            error,
          },
          "failed to remove previous sweep job before re-enqueue",
        );
        return;
      }
    }

    await queue.add(
      MANUAL_SWEEP_JOB_NAME,
      {
        chainId: candidate.chainId,
        accountAddressId: candidate.accountAddressId,
        tokenId: candidate.tokenId,
        triggerType,
      },
      {
        jobId,
        removeOnComplete: 1000,
        removeOnFail: 1000,
        attempts: this.env.BULLMQ_SWEEP_ATTEMPTS,
        backoff: {
          type: "exponential",
          delay: this.env.BULLMQ_BACKOFF_MS,
        },
      },
    );

    logger.info(
      {
        mode: "bullmq",
        chainId: candidate.chainId,
        accountAddressId: candidate.accountAddressId,
        tokenId: candidate.tokenId,
        triggerType,
        jobId,
        replacedExistingState,
      },
      "sweep candidate enqueued to bullmq",
    );
  }

  private async ensureChainQueues(chainIds: string[]): Promise<void> {
    for (const chainId of chainIds) {
      if (!this.scanQueues.has(chainId)) {
        this.scanQueues.set(
          chainId,
          new Queue<ScanJobData>(this.scanQueueName(chainId), {
            connection: this.connection,
          }),
        );
        logger.info(
          {
            mode: "bullmq",
            chainId,
            queueType: "scan",
            queueName: this.scanQueueName(chainId),
          },
          "created bullmq queue",
        );
      }

      if (!this.sweepQueues.has(chainId)) {
        this.sweepQueues.set(
          chainId,
          new Queue<SweepJobData>(this.sweepQueueName(chainId), {
            connection: this.connection,
          }),
        );
        logger.info(
          {
            mode: "bullmq",
            chainId,
            queueType: "sweep",
            queueName: this.sweepQueueName(chainId),
          },
          "created bullmq queue",
        );
      }
    }
  }

  private async removeAllRepeatables(): Promise<void> {
    const removals: Promise<unknown>[] = [];

    for (const queue of this.scanQueues.values()) {
      const repeatables = await queue.getRepeatableJobs();
      for (const item of repeatables) {
        removals.push(queue.removeRepeatableByKey(item.key));
      }
    }

    await Promise.all(removals);
    logger.info(
      {
        mode: "bullmq",
        removedRepeatableCount: removals.length,
      },
      "removed existing bullmq repeatable scan jobs",
    );
  }

  private async isAnyRepeatableActive(chainIds: string[]): Promise<boolean> {
    for (const chainId of chainIds) {
      const queue = this.scanQueues.get(chainId);
      if (!queue) {
        continue;
      }
      const repeatables = await queue.getRepeatableJobs();
      if (repeatables.length > 0) {
        return true;
      }
    }

    return false;
  }

  private async readQueueDepth<T>(
    queue: Queue<T>,
  ): Promise<SchedulerQueueDepth> {
    const counts = await queue.getJobCounts(
      "waiting",
      "active",
      "delayed",
      "failed",
    );
    return {
      waiting: counts.waiting ?? 0,
      active: counts.active ?? 0,
      delayed: counts.delayed ?? 0,
      failed: counts.failed ?? 0,
    };
  }

  private emitQueueDepthMetrics(
    queueType: "scan" | "sweep",
    chainId: string,
    depth: SchedulerQueueDepth,
  ): void {
    this.metricsService.setQueueDepth({
      mode: "bullmq",
      queueType,
      chain: chainId,
      state: "waiting",
      value: depth.waiting,
    });
    this.metricsService.setQueueDepth({
      mode: "bullmq",
      queueType,
      chain: chainId,
      state: "active",
      value: depth.active,
    });
    this.metricsService.setQueueDepth({
      mode: "bullmq",
      queueType,
      chain: chainId,
      state: "delayed",
      value: depth.delayed,
    });
    this.metricsService.setQueueDepth({
      mode: "bullmq",
      queueType,
      chain: chainId,
      state: "failed",
      value: depth.failed,
    });
  }

  private async tryMoveToDlq(
    queueType: "scan" | "sweep",
    chainId: string,
    queueName: string,
    job: Job | undefined,
    errorMessage: string,
  ): Promise<void> {
    if (!job) {
      return;
    }

    const attempts =
      typeof job.opts.attempts === "number" ? job.opts.attempts : 1;
    if (job.attemptsMade < attempts) {
      return;
    }

    await this.dlqQueue.add(
      "dlq.entry",
      {
        mode: "bullmq",
        queueType,
        chainId,
        queueName,
        jobName: job.name,
        jobId: String(job.id),
        payload: (job.data ?? {}) as Record<string, unknown>,
        errorMessage,
        attemptsMade: job.attemptsMade,
        failedAt: new Date().toISOString(),
      },
      {
        removeOnComplete: 5000,
        removeOnFail: 5000,
      },
    );

    this.metricsService.incDlq({ queueType, chain: chainId });
    logger.warn(
      {
        mode: "bullmq",
        queueType,
        chainId,
        queueName,
        jobId: job.id,
        attemptsMade: job.attemptsMade,
        errorMessage,
      },
      "moved failed job to dlq",
    );
  }

  private async listEnabledChainIds(): Promise<string[]> {
    const chains = await this.chainService.listEnabledChains();
    return chains.map((chain) => chain.id);
  }

  private scanQueueName(chainId: string): string {
    return `${this.env.SCAN_QUEUE_NAME}-${chainId}`;
  }

  private sweepQueueName(chainId: string): string {
    return `${this.env.SWEEP_QUEUE_NAME}-${chainId}`;
  }

  private scheduledJobId(chainId: string): string {
    return `scan-scheduled-${chainId}`;
  }

  private sweepJobId(
    chainId: string,
    accountAddressId: string,
    tokenId: string,
  ): string {
    return `sweep-${chainId}-${accountAddressId}-${tokenId}`;
  }

  private buildConnectionOptions(redisUrl: string): ConnectionOptions {
    const parsed = new URL(redisUrl);
    const port = parsed.port ? Number(parsed.port) : 6379;
    const host = parsed.hostname;
    const username = parsed.username || undefined;
    const password = parsed.password || undefined;
    const db =
      parsed.pathname && parsed.pathname !== "/"
        ? Number(parsed.pathname.slice(1))
        : undefined;
    const tls = parsed.protocol === "rediss:" ? {} : undefined;

    return {
      host,
      port,
      username,
      password,
      db,
      tls,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    };
  }
}
