CREATE TABLE "account_addresses" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"chain_id" text NOT NULL,
	"address" text NOT NULL,
	"derivation_path" text,
	"scan_enabled" boolean DEFAULT true NOT NULL,
	"last_scanned_at" timestamp with time zone,
	"total_swept_amount" text DEFAULT '0' NOT NULL,
	"sweep_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "account_addresses_chain_address_unique" UNIQUE("chain_id","address")
);
--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text,
	"key_type" text NOT NULL,
	"encrypted_key" text NOT NULL,
	"key_iv" text NOT NULL,
	"key_tag" text NOT NULL,
	"risk_score" integer DEFAULT 100 NOT NULL,
	"risk_status" text DEFAULT 'active' NOT NULL,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"last_success_at" timestamp with time zone,
	"last_failure_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "alert_channels" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"channel_type" text NOT NULL,
	"config" jsonb NOT NULL,
	"min_severity" text DEFAULT 'warning' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chains" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"chain_type" text NOT NULL,
	"chain_id" integer,
	"native_symbol" text NOT NULL,
	"native_decimals" integer DEFAULT 18 NOT NULL,
	"rpc_endpoints" jsonb NOT NULL,
	"explorer_url" text,
	"confirmations" integer DEFAULT 12 NOT NULL,
	"scan_interval_ms" integer DEFAULT 30000 NOT NULL,
	"gas_strategy" text DEFAULT 'eip1559' NOT NULL,
	"collector_address" text NOT NULL,
	"min_sweep_wei" text DEFAULT '0' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "risk_events" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"event_type" text NOT NULL,
	"score_delta" integer NOT NULL,
	"score_after" integer NOT NULL,
	"description" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scan_records" (
	"id" text PRIMARY KEY NOT NULL,
	"account_address_id" text NOT NULL,
	"chain_id" text NOT NULL,
	"token_id" text NOT NULL,
	"balance" text NOT NULL,
	"block_number" text,
	"scanned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sweep_transactions" (
	"id" text PRIMARY KEY NOT NULL,
	"account_address_id" text NOT NULL,
	"chain_id" text NOT NULL,
	"token_id" text NOT NULL,
	"from_address" text NOT NULL,
	"to_address" text NOT NULL,
	"amount" text NOT NULL,
	"tx_hash" text,
	"gas_used" text,
	"gas_cost" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"failure_reason" text,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "sweep_transactions_tx_chain_unique" UNIQUE("tx_hash","chain_id")
);
--> statement-breakpoint
CREATE TABLE "tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"chain_id" text NOT NULL,
	"symbol" text NOT NULL,
	"name" text NOT NULL,
	"token_type" text NOT NULL,
	"contract_address" text,
	"decimals" integer NOT NULL,
	"min_sweep_amount" text DEFAULT '0' NOT NULL,
	"sweep_gas_limit" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"priority" integer DEFAULT 10 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tokens_chain_contract_unique" UNIQUE("chain_id","contract_address")
);
--> statement-breakpoint
ALTER TABLE "account_addresses" ADD CONSTRAINT "account_addresses_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_addresses" ADD CONSTRAINT "account_addresses_chain_id_chains_id_fk" FOREIGN KEY ("chain_id") REFERENCES "public"."chains"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_events" ADD CONSTRAINT "risk_events_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_records" ADD CONSTRAINT "scan_records_account_address_id_account_addresses_id_fk" FOREIGN KEY ("account_address_id") REFERENCES "public"."account_addresses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sweep_transactions" ADD CONSTRAINT "sweep_transactions_account_address_id_account_addresses_id_fk" FOREIGN KEY ("account_address_id") REFERENCES "public"."account_addresses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_chain_id_chains_id_fk" FOREIGN KEY ("chain_id") REFERENCES "public"."chains"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_account_addresses_scan" ON "account_addresses" USING btree ("chain_id","scan_enabled","last_scanned_at");--> statement-breakpoint
CREATE INDEX "idx_scan_records_lookup" ON "scan_records" USING btree ("account_address_id","token_id","scanned_at");--> statement-breakpoint
CREATE INDEX "idx_sweep_status" ON "sweep_transactions" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "idx_sweep_account" ON "sweep_transactions" USING btree ("account_address_id","created_at");