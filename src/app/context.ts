import { EvmAdapter } from "../adapters/evm/evm-adapter.js";
import { AccountService } from "../core/account/account-service.js";
import { AlertService } from "../core/alert/alert-service.js";
import { ChainService } from "../core/chain/chain-service.js";
import { MetricsService } from "../core/monitoring/metrics-service.js";
import { SystemStatusService } from "../core/monitoring/system-status-service.js";
import { RiskController } from "../core/risk/risk-controller.js";
import { ScanEngine } from "../core/scan/scan-engine.js";
import { BullMqScanScheduler } from "../core/scheduler/bullmq-scan-scheduler.js";
import { SchedulerStateService } from "../core/scheduler/scheduler-state-service.js";
import type { ScanSchedulerController } from "../core/scheduler/types.js";
import { AuditService } from "../core/security/audit-service.js";
import { SweepEngine } from "../core/sweep/sweep-engine.js";
import { TokenService } from "../core/token/token-service.js";
import { bootstrapDatabase } from "../db/bootstrap.js";

export interface AppContext {
  chainService: ChainService;
  tokenService: TokenService;
  accountService: AccountService;
  scanEngine: ScanEngine;
  scanScheduler: ScanSchedulerController;
  sweepEngine: SweepEngine;
  riskController: RiskController;
  alertService: AlertService;
  auditService: AuditService;
  metricsService: MetricsService;
  systemStatusService: SystemStatusService;
}

export interface CreateAppContextOptions {
  runQueueWorker?: boolean;
  skipDatabaseBootstrap?: boolean;
  deferSchedulerStart?: boolean;
}

let initialized = false;

export async function createAppContext(
  options?: CreateAppContextOptions,
): Promise<AppContext> {
  if (!initialized && !options?.skipDatabaseBootstrap) {
    await bootstrapDatabase();
    initialized = true;
  } else if (options?.skipDatabaseBootstrap) {
    initialized = true;
  }

  const chainService = new ChainService();
  const tokenService = new TokenService();
  const accountService = new AccountService();
  const riskController = new RiskController();
  const alertService = new AlertService();
  const auditService = new AuditService();
  const metricsService = new MetricsService();
  const evmAdapter = new EvmAdapter();
  const sweepEngine = new SweepEngine(
    accountService,
    chainService,
    tokenService,
    evmAdapter,
    riskController,
  );
  const scanEngine = new ScanEngine(
    chainService,
    tokenService,
    accountService,
    sweepEngine,
  );

  const schedulerStateService = new SchedulerStateService();
  const scanScheduler: ScanSchedulerController = new BullMqScanScheduler(
    scanEngine,
    schedulerStateService,
    chainService,
    sweepEngine,
    metricsService,
    {
      runWorker: options?.runQueueWorker ?? false,
    },
  );
  if (!options?.deferSchedulerStart) {
    await scanScheduler.start();
  }

  const systemStatusService = new SystemStatusService();

  return {
    chainService,
    tokenService,
    accountService,
    scanEngine,
    scanScheduler,
    sweepEngine,
    riskController,
    alertService,
    auditService,
    metricsService,
    systemStatusService,
  };
}
