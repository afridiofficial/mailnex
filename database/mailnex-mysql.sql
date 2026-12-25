-- MailNex 0.9.3 (MySQL) — database for aaPanel
-- Import in aaPanel: Database -> Add database "mailnex" -> Import -> this file.
-- Safe to import again: tables use IF NOT EXISTS. MySQL 5.7+/8.0, MariaDB 10.4+.
-- Datetimes are stored in UTC by the app. utf8mb4_unicode_ci = case-insensitive
-- email/domain matching, Bangla + emoji safe.
CREATE DATABASE IF NOT EXISTS `mailnex` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE `mailnex`;
SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS `agent_approvals` (
	`id` varchar(36) NOT NULL,
	`conversation_id` varchar(36),
	`tool` varchar(255) NOT NULL,
	`args` json NOT NULL,
	`summary` mediumtext NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'pending',
	`result` json,
	`created_at` datetime(3) NOT NULL,
	`decided_at` datetime(3),
	CONSTRAINT `agent_approvals_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `agent_briefs` (
	`id` varchar(36) NOT NULL,
	`kind` varchar(255) NOT NULL,
	`date_key` varchar(255) NOT NULL,
	`title` varchar(512) NOT NULL,
	`body` mediumtext NOT NULL,
	`data` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `agent_briefs_id` PRIMARY KEY(`id`),
	CONSTRAINT `agent_brief_unique` UNIQUE(`kind`,`date_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `agent_conversations` (
	`id` varchar(36) NOT NULL,
	`title` varchar(512) NOT NULL DEFAULT 'New chat',
	`provider` varchar(255),
	`model` varchar(255),
	`tokens_in` int NOT NULL DEFAULT 0,
	`tokens_out` int NOT NULL DEFAULT 0,
	`cost_usd` decimal(10,6) NOT NULL DEFAULT '0',
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `agent_conversations_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `agent_memory` (
	`id` varchar(36) NOT NULL,
	`kind` varchar(255) NOT NULL DEFAULT 'fact',
	`content` mediumtext NOT NULL,
	`source` varchar(255) NOT NULL DEFAULT 'owner',
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `agent_memory_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `agent_messages` (
	`id` varchar(36) NOT NULL,
	`conversation_id` varchar(36) NOT NULL,
	`role` varchar(255) NOT NULL,
	`content` mediumtext NOT NULL,
	`tool_calls` json,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `agent_messages_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ai_runs` (
	`id` varchar(36) NOT NULL,
	`task` varchar(255) NOT NULL,
	`provider` varchar(255) NOT NULL,
	`model` varchar(255) NOT NULL,
	`prompt_version` varchar(255) NOT NULL DEFAULT 'v1',
	`tokens_in` int DEFAULT 0,
	`tokens_out` int DEFAULT 0,
	`cost_usd` decimal(10,6) DEFAULT '0',
	`output` json,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `ai_runs_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `alert_channels` (
	`id` varchar(36) NOT NULL,
	`kind` varchar(255) NOT NULL,
	`label` varchar(255) NOT NULL,
	`config` json NOT NULL,
	`encrypted_secret` mediumtext,
	`events` json NOT NULL,
	`active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `alert_channels_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `alert_events` (
	`id` varchar(36) NOT NULL,
	`rule_id` varchar(255) NOT NULL,
	`fingerprint` varchar(255) NOT NULL,
	`severity` varchar(255) NOT NULL DEFAULT 'warning',
	`status` varchar(255) NOT NULL DEFAULT 'active',
	`title` varchar(512) NOT NULL,
	`message` mediumtext NOT NULL,
	`runbook` mediumtext,
	`data` json NOT NULL,
	`channels` json NOT NULL,
	`occurrences` int NOT NULL DEFAULT 1,
	`first_seen_at` datetime(3) NOT NULL,
	`last_seen_at` datetime(3) NOT NULL,
	`last_notified_at` datetime(3),
	`acknowledged_at` datetime(3),
	`acknowledged_by` varchar(255),
	`resolved_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`active_fingerprint` varchar(255) GENERATED ALWAYS AS (case when status = 'active' then fingerprint else null end) VIRTUAL,
	CONSTRAINT `alert_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `alert_active_fingerprint_unique` UNIQUE(`active_fingerprint`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `api_keys` (
	`id` varchar(36) NOT NULL,
	`name` varchar(512) NOT NULL,
	`prefix` varchar(255) NOT NULL,
	`key_hash` varchar(128) NOT NULL,
	`scopes` json NOT NULL,
	`last_used_at` datetime(3),
	`expires_at` datetime(3),
	`revoked_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `api_keys_id` PRIMARY KEY(`id`),
	CONSTRAINT `api_keys_key_hash_unique` UNIQUE(`key_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `app_locks` (
	`name` varchar(64) NOT NULL,
	CONSTRAINT `app_locks_name` PRIMARY KEY(`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `audit_cache` (
	`id` varchar(36) NOT NULL,
	`url` varchar(512) NOT NULL,
	`result` json NOT NULL,
	`fetched_at` datetime(3) NOT NULL,
	CONSTRAINT `audit_cache_id` PRIMARY KEY(`id`),
	CONSTRAINT `audit_cache_url_unique` UNIQUE(`url`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `audits` (
	`id` varchar(36) NOT NULL,
	`company_id` varchar(36) NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'pending',
	`findings` json,
	`pain_points` json,
	`video_url` varchar(255),
	`video_script` mediumtext,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `audits_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `automation_actions` (
	`id` varchar(36) NOT NULL,
	`actor` varchar(255) NOT NULL DEFAULT 'system',
	`rule_id` varchar(255),
	`action` varchar(255) NOT NULL,
	`entity_type` varchar(255),
	`entity_id` varchar(36),
	`data` json,
	`undo_token` varchar(255),
	`undone_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `automation_actions_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `availability_overrides` (
	`id` varchar(36) NOT NULL,
	`date` varchar(255) NOT NULL,
	`is_off` boolean DEFAULT true,
	`start_time` varchar(255),
	`end_time` varchar(255),
	`note` mediumtext,
	CONSTRAINT `availability_overrides_id` PRIMARY KEY(`id`),
	CONSTRAINT `availability_overrides_date_unique` UNIQUE(`date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `availability_rules` (
	`id` varchar(36) NOT NULL,
	`weekday` int NOT NULL,
	`start_time` varchar(255) NOT NULL,
	`end_time` varchar(255) NOT NULL,
	`timezone` varchar(255) NOT NULL DEFAULT 'Asia/Dhaka',
	CONSTRAINT `availability_rules_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `blocklist_checks` (
	`id` varchar(36) NOT NULL,
	`domain` varchar(255) NOT NULL,
	`results` json NOT NULL,
	`status` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `blocklist_checks_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `booking_events` (
	`id` varchar(36) NOT NULL,
	`booking_id` varchar(36) NOT NULL,
	`type` varchar(255) NOT NULL,
	`data` json,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `booking_events_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `bookings` (
	`id` varchar(36) NOT NULL,
	`meeting_type_id` varchar(36) NOT NULL,
	`lead_id` varchar(36),
	`campaign_id` varchar(36),
	`name` varchar(512) NOT NULL,
	`email` varchar(320) NOT NULL,
	`timezone` varchar(255) NOT NULL,
	`starts_at` datetime(3) NOT NULL,
	`ends_at` datetime(3) NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'confirmed',
	`manage_token` varchar(128) NOT NULL,
	`notes` mediumtext,
	`meeting_notes` mediumtext,
	`no_show` boolean DEFAULT false,
	`created_at` datetime(3) NOT NULL,
	`confirmed_start` datetime(3) GENERATED ALWAYS AS (case when status = 'confirmed' then starts_at else null end) VIRTUAL,
	CONSTRAINT `bookings_id` PRIMARY KEY(`id`),
	CONSTRAINT `bookings_manage_token_unique` UNIQUE(`manage_token`),
	CONSTRAINT `bookings_confirmed_start_unique` UNIQUE(`confirmed_start`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `call_briefs` (
	`id` varchar(36) NOT NULL,
	`booking_id` varchar(36) NOT NULL,
	`content` json NOT NULL,
	`ai` json NOT NULL,
	`generated_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `call_briefs_id` PRIMARY KEY(`id`),
	CONSTRAINT `call_briefs_booking_id_unique` UNIQUE(`booking_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `call_notes` (
	`id` varchar(36) NOT NULL,
	`booking_id` varchar(36) NOT NULL,
	`raw_text` mediumtext NOT NULL,
	`summary` json NOT NULL,
	`ai` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `call_notes_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `campaigns` (
	`id` varchar(36) NOT NULL,
	`offer_id` varchar(36),
	`name` varchar(512) NOT NULL,
	`offer` mediumtext NOT NULL,
	`icp` mediumtext,
	`status` enum('draft','active','paused','completed') NOT NULL DEFAULT 'draft',
	`daily_cap` int NOT NULL DEFAULT 50,
	`timezone` varchar(255) NOT NULL DEFAULT 'America/New_York',
	`automation_mode` varchar(255) NOT NULL DEFAULT 'autopilot',
	`is_pilot` boolean NOT NULL DEFAULT true,
	`track_opens` boolean NOT NULL DEFAULT false,
	`track_clicks` boolean NOT NULL DEFAULT false,
	`segment` json NOT NULL,
	`mailbox_pool` json NOT NULL,
	`send_window` json NOT NULL,
	`pilot_size` int NOT NULL DEFAULT 40,
	`offer_version` int,
	`offer_snapshot` json,
	`archived_at` datetime(3),
	`launched_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `campaigns_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `care_plans` (
	`id` varchar(36) NOT NULL,
	`client_id` varchar(36) NOT NULL,
	`offer_id` varchar(36),
	`name` varchar(512) NOT NULL,
	`amount_cents` int NOT NULL DEFAULT 0,
	`currency` varchar(255) NOT NULL DEFAULT 'USD',
	`cadence` varchar(255) NOT NULL DEFAULT 'monthly',
	`next_due_at` datetime(3),
	`status` varchar(255) NOT NULL DEFAULT 'active',
	`notes` mediumtext,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `care_plans_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `case_studies` (
	`id` varchar(36) NOT NULL,
	`project_id` varchar(36) NOT NULL,
	`title` varchar(512) NOT NULL,
	`body` mediumtext NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'draft',
	`approved_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `case_studies_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `classifications` (
	`id` varchar(36) NOT NULL,
	`message_id` varchar(36),
	`thread_id` varchar(36),
	`category` varchar(255) NOT NULL,
	`confidence` int,
	`source` varchar(255) DEFAULT 'rules',
	`data` json,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `classifications_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `clients` (
	`id` varchar(36) NOT NULL,
	`lead_id` varchar(36),
	`company_id` varchar(36),
	`deal_id` varchar(36),
	`name` varchar(512) NOT NULL,
	`company_name` varchar(255),
	`email` varchar(320),
	`status` varchar(255) NOT NULL DEFAULT 'active',
	`started_at` datetime(3),
	`notes` mediumtext,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `clients_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `companies` (
	`id` varchar(36) NOT NULL,
	`name` varchar(512) NOT NULL,
	`domain` varchar(255),
	`platform` varchar(255),
	`industry` varchar(255),
	`country` varchar(255),
	`signals` json,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `companies_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `competitor_comparisons` (
	`id` varchar(36) NOT NULL,
	`company_id` varchar(36),
	`lead_id` varchar(36),
	`urls` json NOT NULL,
	`result` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `competitor_comparisons_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `copy_templates` (
	`id` varchar(36) NOT NULL,
	`slug` varchar(191) NOT NULL,
	`kind` varchar(255) NOT NULL DEFAULT 'template',
	`name` varchar(512) NOT NULL,
	`category` varchar(255) NOT NULL DEFAULT 'general',
	`subject` varchar(512),
	`body` mediumtext NOT NULL,
	`variables` json NOT NULL,
	`notes` mediumtext,
	`seeded` boolean NOT NULL DEFAULT false,
	`confirmed` boolean NOT NULL DEFAULT false,
	`active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `copy_templates_id` PRIMARY KEY(`id`),
	CONSTRAINT `copy_templates_slug_unique` UNIQUE(`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `credentials` (
	`id` varchar(36) NOT NULL,
	`kind` varchar(255) NOT NULL,
	`encrypted_value` mediumtext NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `credentials_id` PRIMARY KEY(`id`),
	CONSTRAINT `credentials_kind_unique` UNIQUE(`kind`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `dead_letters` (
	`id` varchar(36) NOT NULL,
	`queue` varchar(255) NOT NULL,
	`job_id` varchar(255),
	`payload` json,
	`error` mediumtext,
	`attempts` int DEFAULT 0,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `dead_letters_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `deals` (
	`id` varchar(36) NOT NULL,
	`lead_id` varchar(36),
	`offer_id` varchar(36),
	`offer_version` int,
	`offer_snapshot` json,
	`stage` varchar(255) NOT NULL DEFAULT 'replied',
	`value_usd` decimal(12,2) DEFAULT '0',
	`notes` mediumtext,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `deals_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `dedupe_suggestions` (
	`id` varchar(36) NOT NULL,
	`keep_lead_id` varchar(36) NOT NULL,
	`drop_lead_id` varchar(36) NOT NULL,
	`kind` varchar(255) NOT NULL,
	`score` int NOT NULL DEFAULT 0,
	`reasons` json NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'pending',
	`decided_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `dedupe_suggestions_id` PRIMARY KEY(`id`),
	CONSTRAINT `dedupe_pair_unique` UNIQUE(`keep_lead_id`,`drop_lead_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `dmarc_reports` (
	`id` varchar(36) NOT NULL,
	`org_name` varchar(255),
	`report_id` varchar(255),
	`domain` varchar(255),
	`period_start` datetime(3),
	`period_end` datetime(3),
	`records` json NOT NULL,
	`summary` json NOT NULL,
	`filename` varchar(255),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `dmarc_reports_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `dns_snapshots` (
	`id` varchar(36) NOT NULL,
	`domain` varchar(255) NOT NULL,
	`report` json NOT NULL,
	`fingerprint` varchar(255) NOT NULL,
	`changed` boolean NOT NULL DEFAULT false,
	`checked` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `dns_snapshots_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `domains` (
	`id` varchar(36) NOT NULL,
	`domain` varchar(255) NOT NULL,
	`purpose` varchar(255) NOT NULL DEFAULT 'outreach',
	`spf_ok` boolean DEFAULT false,
	`dkim_ok` boolean DEFAULT false,
	`dmarc_ok` boolean DEFAULT false,
	`mx_ok` boolean DEFAULT false,
	`health_score` int DEFAULT 0,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `domains_id` PRIMARY KEY(`id`),
	CONSTRAINT `domains_domain_unique` UNIQUE(`domain`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `drafts` (
	`id` varchar(36) NOT NULL,
	`lead_id` varchar(36),
	`campaign_id` varchar(36),
	`kind` varchar(255) NOT NULL DEFAULT 'cold_email',
	`subject` varchar(512) NOT NULL,
	`body` mediumtext NOT NULL,
	`status` enum('pending_approval','approved','rejected','sent') NOT NULL DEFAULT 'pending_approval',
	`confidence` int,
	`claim_trace` json,
	`review_reason` mediumtext,
	`step_number` int DEFAULT 1,
	`version` int NOT NULL DEFAULT 1,
	`angle` varchar(255),
	`subject_style` varchar(255),
	`variant_label` varchar(255),
	`parent_draft_id` varchar(36),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `drafts_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `enrollments` (
	`id` varchar(36) NOT NULL,
	`campaign_id` varchar(36) NOT NULL,
	`lead_id` varchar(36) NOT NULL,
	`mailbox_id` varchar(36),
	`status` enum('active','replied','bounced','unsubscribed','finished','paused') NOT NULL DEFAULT 'active',
	`current_step` int NOT NULL DEFAULT 1,
	`next_send_at` datetime(3),
	`lane` varchar(255) NOT NULL DEFAULT 'normal',
	`paused_until` datetime(3),
	`pause_reason` mediumtext,
	`last_sent_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `enrollments_id` PRIMARY KEY(`id`),
	CONSTRAINT `enrollment_unique` UNIQUE(`campaign_id`,`lead_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `error_events` (
	`id` varchar(36) NOT NULL,
	`source` varchar(255) NOT NULL,
	`message` mediumtext NOT NULL,
	`code` varchar(255),
	`path` varchar(255),
	`data` json NOT NULL,
	`resolved_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `error_events_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `eval_runs` (
	`id` varchar(36) NOT NULL,
	`mode` varchar(255) NOT NULL,
	`provider` varchar(255),
	`model` varchar(255),
	`total` int NOT NULL DEFAULT 0,
	`passed` int NOT NULL DEFAULT 0,
	`refusal_total` int NOT NULL DEFAULT 0,
	`refusal_passed` int NOT NULL DEFAULT 0,
	`results` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `eval_runs_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `events` (
	`id` varchar(36) NOT NULL,
	`type` varchar(255) NOT NULL,
	`entity_type` varchar(255),
	`entity_id` varchar(36),
	`data` json,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `events_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `import_mappings` (
	`id` varchar(36) NOT NULL,
	`signature` varchar(512) NOT NULL,
	`source_label` varchar(255),
	`preset` varchar(255),
	`headers` json NOT NULL,
	`mapping` json NOT NULL,
	`times_used` int NOT NULL DEFAULT 1,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `import_mappings_id` PRIMARY KEY(`id`),
	CONSTRAINT `import_mappings_signature_unique` UNIQUE(`signature`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `imports` (
	`id` varchar(36) NOT NULL,
	`list_id` varchar(36),
	`filename` varchar(255),
	`status` varchar(255) NOT NULL DEFAULT 'preview',
	`mapping` json,
	`report` json,
	`raw_csv` mediumtext,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `imports_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `invoices` (
	`id` varchar(36) NOT NULL,
	`client_id` varchar(36) NOT NULL,
	`project_id` varchar(36),
	`number` varchar(64) NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'draft',
	`currency` varchar(255) NOT NULL DEFAULT 'USD',
	`items` json NOT NULL,
	`tax_bps` int NOT NULL DEFAULT 0,
	`discount_cents` int NOT NULL DEFAULT 0,
	`subtotal_cents` int NOT NULL DEFAULT 0,
	`tax_cents` int NOT NULL DEFAULT 0,
	`total_cents` int NOT NULL DEFAULT 0,
	`issued_at` datetime(3),
	`due_at` datetime(3),
	`sent_at` datetime(3),
	`paid_at` datetime(3),
	`token_hash` varchar(128),
	`notes` mediumtext,
	`payment_instructions` mediumtext,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `invoices_id` PRIMARY KEY(`id`),
	CONSTRAINT `invoices_number_unique` UNIQUE(`number`),
	CONSTRAINT `invoices_token_hash_unique` UNIQUE(`token_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `lead_lists` (
	`id` varchar(36) NOT NULL,
	`name` varchar(512) NOT NULL,
	`filename` varchar(255),
	`source` varchar(255) DEFAULT 'csv_upload',
	`rows_total` int DEFAULT 0,
	`rows_inserted` int DEFAULT 0,
	`rows_skipped` int DEFAULT 0,
	`rows_invalid` int DEFAULT 0,
	`column_mapping` json,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `lead_lists_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `lead_suggestions` (
	`id` varchar(36) NOT NULL,
	`source_lead_id` varchar(36),
	`thread_id` varchar(36),
	`message_id` varchar(36),
	`email` varchar(320),
	`name` varchar(512),
	`role` varchar(255),
	`reason` mediumtext NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'pending',
	`created_lead_id` varchar(36),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `lead_suggestions_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `leads` (
	`id` varchar(36) NOT NULL,
	`company_id` varchar(36),
	`email` varchar(320) NOT NULL,
	`first_name` varchar(255),
	`last_name` varchar(255),
	`title` varchar(512),
	`country` varchar(255),
	`source` varchar(255) NOT NULL DEFAULT 'manual',
	`legal_basis` varchar(255) NOT NULL,
	`status` enum('new','verified','enrolled','in_sequence','replied','bounced','unsubscribed','finished','call_booked','client','suppressed') NOT NULL DEFAULT 'new',
	`icp_score` int DEFAULT 0,
	`notes` mediumtext,
	`list_tag` varchar(255),
	`custom_fields` json,
	`timezone` varchar(255),
	`tags` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `leads_id` PRIMARY KEY(`id`),
	CONSTRAINT `leads_email_unique` UNIQUE(`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mailbox_health_events` (
	`id` varchar(36) NOT NULL,
	`mailbox_id` varchar(36),
	`domain` varchar(255),
	`score` int,
	`data` json,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `mailbox_health_events_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mailboxes` (
	`id` varchar(36) NOT NULL,
	`domain_id` varchar(36),
	`email` varchar(320) NOT NULL,
	`display_name` varchar(255),
	`provider` varchar(255) NOT NULL DEFAULT 'local',
	`status` enum('warming','healthy','resting','burned','disconnected') NOT NULL DEFAULT 'warming',
	`daily_cap` int NOT NULL DEFAULT 15,
	`connection_type` varchar(255) NOT NULL DEFAULT 'local',
	`smtp_host` varchar(255),
	`smtp_port` int,
	`imap_host` varchar(255),
	`imap_port` int,
	`username` varchar(255),
	`encrypted_credentials` mediumtext,
	`last_test_at` datetime(3),
	`test_status` varchar(255),
	`last_error` mediumtext,
	`health_score` int,
	`rested_until` datetime(3),
	`imap_state` json,
	`ramp` json NOT NULL,
	`last_sync_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `mailboxes_id` PRIMARY KEY(`id`),
	CONSTRAINT `mailboxes_email_unique` UNIQUE(`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `manual_touches` (
	`id` varchar(36) NOT NULL,
	`lead_id` varchar(36) NOT NULL,
	`campaign_id` varchar(36),
	`channel` varchar(255) NOT NULL,
	`title` varchar(512) NOT NULL,
	`template` mediumtext,
	`profile_url` varchar(1024),
	`status` varchar(255) NOT NULL DEFAULT 'open',
	`due_at` datetime(3),
	`remind_at` datetime(3),
	`reminded_at` datetime(3),
	`done_at` datetime(3),
	`notes` mediumtext,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `manual_touches_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `meeting_types` (
	`id` varchar(36) NOT NULL,
	`slug` varchar(191) NOT NULL,
	`name` varchar(512) NOT NULL,
	`duration_minutes` int NOT NULL DEFAULT 20,
	`buffer_minutes` int NOT NULL DEFAULT 10,
	`minimum_notice_hours` int NOT NULL DEFAULT 12,
	`max_per_day` int NOT NULL DEFAULT 4,
	`location` varchar(512) DEFAULT 'Video call (link sent after booking)',
	`offer_id` varchar(36),
	`description` mediumtext,
	`is_active` boolean DEFAULT true,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `meeting_types_id` PRIMARY KEY(`id`),
	CONSTRAINT `meeting_types_slug_unique` UNIQUE(`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `messages` (
	`id` varchar(36) NOT NULL,
	`thread_id` varchar(36),
	`enrollment_id` varchar(36),
	`mailbox_id` varchar(36),
	`direction` enum('outbound','inbound') NOT NULL,
	`from_email` varchar(320) NOT NULL,
	`to_email` varchar(320) NOT NULL,
	`subject` varchar(512) NOT NULL,
	`body_text` mediumtext NOT NULL,
	`provider_message_id` varchar(255),
	`idempotency_key` varchar(512),
	`status` varchar(255) NOT NULL DEFAULT 'queued',
	`headers` json,
	`sent_at` datetime(3),
	`kind` varchar(255) NOT NULL DEFAULT 'test',
	`lead_id` varchar(36),
	`campaign_id` varchar(36),
	`step` int,
	`track_opens` boolean NOT NULL DEFAULT false,
	`track_clicks` boolean NOT NULL DEFAULT false,
	`read_at` datetime(3),
	`angle` varchar(255),
	`subject_style` varchar(255),
	`variant_label` varchar(255),
	`pain_point` varchar(255),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `messages_id` PRIMARY KEY(`id`),
	CONSTRAINT `message_idempotency_unique` UNIQUE(`idempotency_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `metrics_snapshots` (
	`id` varchar(36) NOT NULL,
	`taken_at` datetime(3) NOT NULL,
	`source` varchar(255) NOT NULL DEFAULT 'worker',
	`demo` boolean NOT NULL DEFAULT true,
	`db_ok` boolean NOT NULL DEFAULT false,
	`redis_ok` boolean NOT NULL DEFAULT false,
	`worker_heartbeat_age_seconds` int,
	`disk_used_percent` float,
	`disk_free_bytes` bigint,
	`memory_used_percent` float,
	`memory_total_bytes` bigint,
	`process_rss_bytes` bigint,
	`db_bytes` bigint,
	`queues` json NOT NULL,
	`queue_waiting_total` int,
	`dead_letters_24h` int,
	`outbox_pending` int,
	`errors_1h` int,
	`errors_24h` int,
	`cold_sent_24h` int,
	`active_alerts` int,
	`data` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `metrics_snapshots_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notifications` (
	`id` varchar(36) NOT NULL,
	`kind` varchar(255) NOT NULL,
	`title` varchar(512) NOT NULL,
	`body` mediumtext,
	`entity_type` varchar(255),
	`entity_id` varchar(36),
	`read_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `notifications_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `objection_library` (
	`id` varchar(36) NOT NULL,
	`key` varchar(191) NOT NULL,
	`label` varchar(255) NOT NULL,
	`guidance` mediumtext NOT NULL,
	`draft_template` mediumtext NOT NULL,
	`approval_tier` varchar(255) NOT NULL DEFAULT 'owner_exact_text',
	`active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `objection_library_id` PRIMARY KEY(`id`),
	CONSTRAINT `objection_library_key_unique` UNIQUE(`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `offer_versions` (
	`id` varchar(36) NOT NULL,
	`offer_id` varchar(36) NOT NULL,
	`version` int NOT NULL,
	`snapshot` json NOT NULL,
	`change_note` mediumtext,
	`actor` varchar(255) NOT NULL DEFAULT 'owner',
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `offer_versions_id` PRIMARY KEY(`id`),
	CONSTRAINT `offer_version_unique` UNIQUE(`offer_id`,`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `offers` (
	`id` varchar(36) NOT NULL,
	`name` varchar(512) NOT NULL,
	`slug` varchar(191),
	`description` mediumtext NOT NULL,
	`price` varchar(255),
	`is_primary` boolean DEFAULT false,
	`editable_draft` boolean DEFAULT true,
	`details` json NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'draft',
	`kind` varchar(255) NOT NULL DEFAULT 'primary',
	`is_default` boolean NOT NULL DEFAULT false,
	`confirmed` boolean NOT NULL DEFAULT false,
	`tagline` mediumtext,
	`niche` varchar(255),
	`platform` varchar(255),
	`tags` json NOT NULL,
	`price_amount_cents` int,
	`currency` varchar(255) NOT NULL DEFAULT 'USD',
	`billing_type` varchar(255) NOT NULL DEFAULT 'fixed',
	`timeline_days` int,
	`timeline_text` varchar(255),
	`deliverables` json NOT NULL,
	`exclusions` json NOT NULL,
	`guarantee` mediumtext,
	`terms` mediumtext,
	`payment_terms` varchar(255),
	`cta` mediumtext,
	`proof_links` json NOT NULL,
	`upsell_offer_id` varchar(36),
	`downsell_offer_id` varchar(36),
	`care_plan_offer_id` varchar(36),
	`capacity_slots_per_month` int,
	`valid_from` datetime(3),
	`valid_until` datetime(3),
	`sequence_angles` json NOT NULL,
	`booking_headline` varchar(255),
	`booking_sub` mediumtext,
	`booking_copy` mediumtext,
	`proposal_intro` mediumtext,
	`price_visibility` varchar(255) NOT NULL DEFAULT 'after_reply_or_call',
	`version` int NOT NULL DEFAULT 1,
	`archived_at` datetime(3),
	`updated_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`default_guard` varchar(10) GENERATED ALWAYS AS (case when is_default = 1 then 'x' else null end) VIRTUAL,
	CONSTRAINT `offers_id` PRIMARY KEY(`id`),
	CONSTRAINT `offers_slug_unique` UNIQUE(`slug`),
	CONSTRAINT `offers_one_default` UNIQUE(`default_guard`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `onboarding_checklists` (
	`id` varchar(36) NOT NULL,
	`deal_id` varchar(36) NOT NULL,
	`items` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `onboarding_checklists_id` PRIMARY KEY(`id`),
	CONSTRAINT `onboarding_checklists_deal_id_unique` UNIQUE(`deal_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `operator_state` (
	`key` varchar(191) NOT NULL,
	`data` json NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `operator_state_key` PRIMARY KEY(`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `ops_jobs` (
	`id` varchar(36) NOT NULL,
	`kind` varchar(255) NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'queued',
	`requested_by` varchar(255) NOT NULL DEFAULT 'owner',
	`note` mediumtext,
	`result` json NOT NULL,
	`completed_at` datetime(3),
	`updated_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`open_kind` varchar(64) GENERATED ALWAYS AS (case when status in ('queued','running') then kind else null end) VIRTUAL,
	CONSTRAINT `ops_jobs_id` PRIMARY KEY(`id`),
	CONSTRAINT `ops_jobs_open_kind_unique` UNIQUE(`open_kind`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `outbox` (
	`id` varchar(36) NOT NULL,
	`queue` varchar(255) NOT NULL,
	`job_name` varchar(255) NOT NULL,
	`payload` json NOT NULL,
	`dedupe_key` varchar(512) NOT NULL,
	`dispatched_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `outbox_id` PRIMARY KEY(`id`),
	CONSTRAINT `outbox_dedupe_key_unique` UNIQUE(`dedupe_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `owner_profile` (
	`id` int NOT NULL DEFAULT 1,
	`name` varchar(512) NOT NULL,
	`website` varchar(512),
	`headline` mediumtext,
	`services` json,
	`signature` varchar(512),
	`business_address` mediumtext,
	`calendar_link` varchar(512),
	`portfolio_links` json,
	`target_niche` varchar(255),
	`target_countries` json,
	`daily_send_cap` int NOT NULL DEFAULT 50,
	`automation_mode` varchar(255) NOT NULL DEFAULT 'autopilot',
	`paused` boolean NOT NULL DEFAULT false,
	`approval_required` boolean NOT NULL DEFAULT false,
	`external_sending_enabled` boolean NOT NULL DEFAULT false,
	`password_hash` mediumtext,
	`rules_overrides` json,
	`sending_hours` json,
	`settings` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `owner_profile_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `pagespeed_runs` (
	`id` varchar(36) NOT NULL,
	`company_id` varchar(36),
	`url` varchar(512) NOT NULL,
	`strategy` varchar(255) NOT NULL DEFAULT 'mobile',
	`status` varchar(255) NOT NULL,
	`scores` json,
	`metrics` json,
	`note` mediumtext,
	`fetched_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `pagespeed_runs_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `projects` (
	`id` varchar(36) NOT NULL,
	`client_id` varchar(36) NOT NULL,
	`name` varchar(512) NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'active',
	`started_at` datetime(3),
	`due_at` datetime(3),
	`deliverables` json NOT NULL,
	`notes` mediumtext,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `projects_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `proof_items` (
	`id` varchar(36) NOT NULL,
	`client_id` varchar(36),
	`title` varchar(512) NOT NULL,
	`claim` mediumtext NOT NULL,
	`metric` varchar(255),
	`permission` boolean NOT NULL DEFAULT false,
	`permission_note` mediumtext,
	`source_note` mediumtext,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `proof_items_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `proposal_events` (
	`id` varchar(36) NOT NULL,
	`proposal_id` varchar(36) NOT NULL,
	`type` varchar(255) NOT NULL,
	`data` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `proposal_events_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `proposals` (
	`id` varchar(36) NOT NULL,
	`lead_id` varchar(36),
	`deal_id` varchar(36),
	`offer_id` varchar(36),
	`offer_version` int,
	`offer_snapshot` json,
	`booking_id` varchar(36),
	`title` varchar(512) NOT NULL,
	`sections` json NOT NULL,
	`price_text` varchar(255),
	`status` varchar(255) NOT NULL DEFAULT 'draft',
	`token_hash` varchar(128),
	`exact_text_hash` mediumtext,
	`approved_at` datetime(3),
	`approved_by` varchar(255),
	`sent_at` datetime(3),
	`first_viewed_at` datetime(3),
	`decided_at` datetime(3),
	`decision_note` mediumtext,
	`expires_at` datetime(3),
	`nudged_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `proposals_id` PRIMARY KEY(`id`),
	CONSTRAINT `proposals_token_hash_unique` UNIQUE(`token_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `public_tokens` (
	`id` varchar(36) NOT NULL,
	`kind` varchar(255) NOT NULL,
	`token_hash` varchar(128) NOT NULL,
	`lead_id` varchar(36),
	`company_id` varchar(36),
	`audit_id` varchar(36),
	`email` varchar(320),
	`expires_at` datetime(3),
	`used_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `public_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `public_tokens_token_hash_unique` UNIQUE(`token_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `reminders` (
	`id` varchar(36) NOT NULL,
	`booking_id` varchar(36) NOT NULL,
	`kind` varchar(255) NOT NULL,
	`due_at` datetime(3) NOT NULL,
	`sent_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `reminders_id` PRIMARY KEY(`id`),
	CONSTRAINT `reminder_unique` UNIQUE(`booking_id`,`kind`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `saved_segments` (
	`id` varchar(36) NOT NULL,
	`name` varchar(512) NOT NULL,
	`description` mediumtext,
	`criteria` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `saved_segments_id` PRIMARY KEY(`id`),
	CONSTRAINT `saved_segments_name_unique` UNIQUE(`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `seed_addresses` (
	`id` varchar(36) NOT NULL,
	`email` varchar(320) NOT NULL,
	`provider` varchar(255) NOT NULL DEFAULT 'other',
	`label` varchar(255),
	`active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `seed_addresses_id` PRIMARY KEY(`id`),
	CONSTRAINT `seed_addresses_email_unique` UNIQUE(`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `seed_test_results` (
	`id` varchar(36) NOT NULL,
	`seed_test_id` varchar(36) NOT NULL,
	`seed_address_id` varchar(36),
	`email` varchar(320) NOT NULL,
	`provider` varchar(255) NOT NULL DEFAULT 'other',
	`placement` varchar(255) NOT NULL DEFAULT 'unknown',
	`detail` mediumtext,
	`recorded_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `seed_test_results_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `seed_tests` (
	`id` varchar(36) NOT NULL,
	`mailbox_id` varchar(36),
	`subject` varchar(512) NOT NULL,
	`mode` varchar(255) NOT NULL DEFAULT 'demo_mailpit',
	`status` varchar(255) NOT NULL DEFAULT 'created',
	`note` mediumtext,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `seed_tests_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sequence_steps` (
	`id` varchar(36) NOT NULL,
	`campaign_id` varchar(36) NOT NULL,
	`step_number` int NOT NULL,
	`delay_days` int NOT NULL DEFAULT 0,
	`subject` varchar(512) NOT NULL,
	`body` mediumtext NOT NULL,
	`angle` varchar(255),
	`enabled` boolean NOT NULL DEFAULT true,
	`guidance` mediumtext,
	CONSTRAINT `sequence_steps_id` PRIMARY KEY(`id`),
	CONSTRAINT `step_unique` UNIQUE(`campaign_id`,`step_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sessions` (
	`id` varchar(36) NOT NULL,
	`token_hash` varchar(128) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `sessions_token_hash_unique` UNIQUE(`token_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `step_variants` (
	`id` varchar(36) NOT NULL,
	`step_id` varchar(36) NOT NULL,
	`label` varchar(255) NOT NULL,
	`subject` varchar(512) NOT NULL,
	`body` mediumtext NOT NULL,
	`weight` int DEFAULT 50,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `step_variants_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `suppressions` (
	`id` varchar(36) NOT NULL,
	`email` varchar(320),
	`domain` varchar(255),
	`reason` enum('unsubscribed','hard_bounce','complaint','manual','client','competitor','do_not_contact') NOT NULL,
	`note` mediumtext,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `suppressions_id` PRIMARY KEY(`id`),
	CONSTRAINT `suppressions_email_unique` UNIQUE(`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `tasks` (
	`id` varchar(36) NOT NULL,
	`lead_id` varchar(36),
	`title` varchar(512) NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'open',
	`due_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `tasks_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `threads` (
	`id` varchar(36) NOT NULL,
	`lead_id` varchar(36),
	`subject` varchar(512),
	`classification` varchar(255),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `threads_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `tracking_events` (
	`id` varchar(36) NOT NULL,
	`type` varchar(255) NOT NULL,
	`message_id` varchar(36),
	`lead_id` varchar(36),
	`campaign_id` varchar(36),
	`enrollment_id` varchar(36),
	`step` int,
	`link_kind` varchar(255),
	`ua_class` varchar(255),
	`user_agent` mediumtext,
	`ip_hash` varchar(255),
	`classification` varchar(255) NOT NULL DEFAULT 'unknown',
	`demo` boolean NOT NULL DEFAULT false,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `tracking_events_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `two_factor` (
	`id` int NOT NULL DEFAULT 1,
	`enabled` boolean NOT NULL DEFAULT false,
	`encrypted_secret` mediumtext,
	`pending_encrypted_secret` mediumtext,
	`recovery_code_hashes` json NOT NULL,
	`enrolled_at` datetime(3),
	`last_totp_counter` bigint,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `two_factor_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `variant_assignments` (
	`id` varchar(36) NOT NULL,
	`campaign_id` varchar(36) NOT NULL,
	`lead_id` varchar(36) NOT NULL,
	`variant_label` varchar(255) NOT NULL,
	`angle` varchar(255),
	`subject_style` varchar(255),
	`hash_bucket` int NOT NULL,
	`method` varchar(255) NOT NULL DEFAULT 'sha256(campaign:lead)%10000',
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `variant_assignments_id` PRIMARY KEY(`id`),
	CONSTRAINT `variant_assignment_unique` UNIQUE(`campaign_id`,`lead_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `verifications` (
	`id` varchar(36) NOT NULL,
	`lead_id` varchar(36) NOT NULL,
	`provider` varchar(255) NOT NULL,
	`status` enum('valid','risky','catch_all','invalid','unknown') NOT NULL,
	`detail` json,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `verifications_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `webhook_deliveries` (
	`id` varchar(36) NOT NULL,
	`webhook_id` varchar(36) NOT NULL,
	`event` varchar(255) NOT NULL,
	`payload` json NOT NULL,
	`status` varchar(255) NOT NULL DEFAULT 'pending',
	`attempts` int NOT NULL DEFAULT 0,
	`response_status` int,
	`error` mediumtext,
	`next_attempt_at` datetime(3),
	`delivered_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `webhook_deliveries_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `webhooks` (
	`id` varchar(36) NOT NULL,
	`name` varchar(512) NOT NULL,
	`url` varchar(512) NOT NULL,
	`events` json NOT NULL,
	`encrypted_secret` mediumtext,
	`active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `webhooks_id` PRIMARY KEY(`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE `agent_approvals` ADD CONSTRAINT `agent_approvals_conversation_id_agent_conversations_id_fk` FOREIGN KEY (`conversation_id`) REFERENCES `agent_conversations`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `agent_messages` ADD CONSTRAINT `agent_messages_conversation_id_agent_conversations_id_fk` FOREIGN KEY (`conversation_id`) REFERENCES `agent_conversations`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `audits` ADD CONSTRAINT `audits_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `booking_events` ADD CONSTRAINT `booking_events_booking_id_bookings_id_fk` FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `bookings` ADD CONSTRAINT `bookings_meeting_type_id_meeting_types_id_fk` FOREIGN KEY (`meeting_type_id`) REFERENCES `meeting_types`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `bookings` ADD CONSTRAINT `bookings_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `bookings` ADD CONSTRAINT `bookings_campaign_id_campaigns_id_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `call_briefs` ADD CONSTRAINT `call_briefs_booking_id_bookings_id_fk` FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `call_notes` ADD CONSTRAINT `call_notes_booking_id_bookings_id_fk` FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `campaigns` ADD CONSTRAINT `campaigns_offer_id_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `care_plans` ADD CONSTRAINT `care_plans_client_id_clients_id_fk` FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `care_plans` ADD CONSTRAINT `care_plans_offer_id_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `case_studies` ADD CONSTRAINT `case_studies_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `classifications` ADD CONSTRAINT `classifications_message_id_messages_id_fk` FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `classifications` ADD CONSTRAINT `classifications_thread_id_threads_id_fk` FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `clients` ADD CONSTRAINT `clients_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `clients` ADD CONSTRAINT `clients_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `clients` ADD CONSTRAINT `clients_deal_id_deals_id_fk` FOREIGN KEY (`deal_id`) REFERENCES `deals`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `competitor_comparisons` ADD CONSTRAINT `competitor_comparisons_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `competitor_comparisons` ADD CONSTRAINT `competitor_comparisons_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `deals` ADD CONSTRAINT `deals_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `deals` ADD CONSTRAINT `deals_offer_id_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `dedupe_suggestions` ADD CONSTRAINT `dedupe_suggestions_keep_lead_id_leads_id_fk` FOREIGN KEY (`keep_lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `dedupe_suggestions` ADD CONSTRAINT `dedupe_suggestions_drop_lead_id_leads_id_fk` FOREIGN KEY (`drop_lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `drafts` ADD CONSTRAINT `drafts_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `drafts` ADD CONSTRAINT `drafts_campaign_id_campaigns_id_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `enrollments` ADD CONSTRAINT `enrollments_campaign_id_campaigns_id_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `enrollments` ADD CONSTRAINT `enrollments_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `enrollments` ADD CONSTRAINT `enrollments_mailbox_id_mailboxes_id_fk` FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `imports` ADD CONSTRAINT `imports_list_id_lead_lists_id_fk` FOREIGN KEY (`list_id`) REFERENCES `lead_lists`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `invoices` ADD CONSTRAINT `invoices_client_id_clients_id_fk` FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `invoices` ADD CONSTRAINT `invoices_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `lead_suggestions` ADD CONSTRAINT `lead_suggestions_source_lead_id_leads_id_fk` FOREIGN KEY (`source_lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `lead_suggestions` ADD CONSTRAINT `lead_suggestions_thread_id_threads_id_fk` FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `lead_suggestions` ADD CONSTRAINT `lead_suggestions_message_id_messages_id_fk` FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `lead_suggestions` ADD CONSTRAINT `lead_suggestions_created_lead_id_leads_id_fk` FOREIGN KEY (`created_lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `leads` ADD CONSTRAINT `leads_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `mailbox_health_events` ADD CONSTRAINT `mailbox_health_events_mailbox_id_mailboxes_id_fk` FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `mailboxes` ADD CONSTRAINT `mailboxes_domain_id_domains_id_fk` FOREIGN KEY (`domain_id`) REFERENCES `domains`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `manual_touches` ADD CONSTRAINT `manual_touches_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `manual_touches` ADD CONSTRAINT `manual_touches_campaign_id_campaigns_id_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `meeting_types` ADD CONSTRAINT `meeting_types_offer_id_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `messages` ADD CONSTRAINT `messages_thread_id_threads_id_fk` FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `messages` ADD CONSTRAINT `messages_enrollment_id_enrollments_id_fk` FOREIGN KEY (`enrollment_id`) REFERENCES `enrollments`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `messages` ADD CONSTRAINT `messages_mailbox_id_mailboxes_id_fk` FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `messages` ADD CONSTRAINT `messages_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `messages` ADD CONSTRAINT `messages_campaign_id_campaigns_id_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `offer_versions` ADD CONSTRAINT `offer_versions_offer_id_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `onboarding_checklists` ADD CONSTRAINT `onboarding_checklists_deal_id_deals_id_fk` FOREIGN KEY (`deal_id`) REFERENCES `deals`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `pagespeed_runs` ADD CONSTRAINT `pagespeed_runs_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `projects` ADD CONSTRAINT `projects_client_id_clients_id_fk` FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `proof_items` ADD CONSTRAINT `proof_items_client_id_clients_id_fk` FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `proposal_events` ADD CONSTRAINT `proposal_events_proposal_id_proposals_id_fk` FOREIGN KEY (`proposal_id`) REFERENCES `proposals`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `proposals` ADD CONSTRAINT `proposals_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `proposals` ADD CONSTRAINT `proposals_deal_id_deals_id_fk` FOREIGN KEY (`deal_id`) REFERENCES `deals`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `proposals` ADD CONSTRAINT `proposals_offer_id_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `proposals` ADD CONSTRAINT `proposals_booking_id_bookings_id_fk` FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `public_tokens` ADD CONSTRAINT `public_tokens_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `public_tokens` ADD CONSTRAINT `public_tokens_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `public_tokens` ADD CONSTRAINT `public_tokens_audit_id_audits_id_fk` FOREIGN KEY (`audit_id`) REFERENCES `audits`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `reminders` ADD CONSTRAINT `reminders_booking_id_bookings_id_fk` FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `seed_test_results` ADD CONSTRAINT `seed_test_results_seed_test_id_seed_tests_id_fk` FOREIGN KEY (`seed_test_id`) REFERENCES `seed_tests`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `seed_test_results` ADD CONSTRAINT `seed_test_results_seed_address_id_seed_addresses_id_fk` FOREIGN KEY (`seed_address_id`) REFERENCES `seed_addresses`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `seed_tests` ADD CONSTRAINT `seed_tests_mailbox_id_mailboxes_id_fk` FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `sequence_steps` ADD CONSTRAINT `sequence_steps_campaign_id_campaigns_id_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `step_variants` ADD CONSTRAINT `step_variants_step_id_sequence_steps_id_fk` FOREIGN KEY (`step_id`) REFERENCES `sequence_steps`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `tasks` ADD CONSTRAINT `tasks_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `threads` ADD CONSTRAINT `threads_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `tracking_events` ADD CONSTRAINT `tracking_events_message_id_messages_id_fk` FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `tracking_events` ADD CONSTRAINT `tracking_events_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `tracking_events` ADD CONSTRAINT `tracking_events_campaign_id_campaigns_id_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `tracking_events` ADD CONSTRAINT `tracking_events_enrollment_id_enrollments_id_fk` FOREIGN KEY (`enrollment_id`) REFERENCES `enrollments`(`id`) ON DELETE no action ON UPDATE no action;
ALTER TABLE `variant_assignments` ADD CONSTRAINT `variant_assignments_campaign_id_campaigns_id_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `variant_assignments` ADD CONSTRAINT `variant_assignments_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `verifications` ADD CONSTRAINT `verifications_lead_id_leads_id_fk` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE cascade ON UPDATE no action;
ALTER TABLE `webhook_deliveries` ADD CONSTRAINT `webhook_deliveries_webhook_id_webhooks_id_fk` FOREIGN KEY (`webhook_id`) REFERENCES `webhooks`(`id`) ON DELETE cascade ON UPDATE no action;
CREATE INDEX `agent_approvals_status_idx` ON `agent_approvals` (`status`,`created_at`);
CREATE INDEX `agent_briefs_idx` ON `agent_briefs` (`kind`,`created_at`);
CREATE INDEX `agent_messages_conv_idx` ON `agent_messages` (`conversation_id`,`created_at`);
CREATE INDEX `alert_events_status_idx` ON `alert_events` (`status`,`last_seen_at`);
CREATE INDEX `alert_events_rule_idx` ON `alert_events` (`rule_id`,`created_at`);
CREATE INDEX `auto_actions_idx` ON `automation_actions` (`action`,`created_at`);
CREATE INDEX `blocklist_domain_idx` ON `blocklist_checks` (`domain`,`created_at`);
CREATE INDEX `bookings_start_idx` ON `bookings` (`starts_at`);
CREATE INDEX `call_notes_booking_idx` ON `call_notes` (`booking_id`,`created_at`);
CREATE INDEX `clients_status_idx` ON `clients` (`status`,`created_at`);
CREATE INDEX `companies_domain_idx` ON `companies` (`domain`);
CREATE INDEX `copy_templates_kind_idx` ON `copy_templates` (`kind`,`category`);
CREATE INDEX `dedupe_status_idx` ON `dedupe_suggestions` (`status`,`created_at`);
CREATE INDEX `dmarc_domain_idx` ON `dmarc_reports` (`domain`,`created_at`);
CREATE INDEX `dns_snapshots_domain_idx` ON `dns_snapshots` (`domain`,`created_at`);
CREATE INDEX `enroll_due_idx` ON `enrollments` (`status`,`next_send_at`);
CREATE INDEX `error_events_idx` ON `error_events` (`created_at`);
CREATE INDEX `events_type_idx` ON `events` (`type`,`created_at`);
CREATE INDEX `invoices_status_idx` ON `invoices` (`status`,`created_at`);
CREATE INDEX `invoices_client_idx` ON `invoices` (`client_id`);
CREATE INDEX `lead_suggestions_status_idx` ON `lead_suggestions` (`status`,`created_at`);
CREATE INDEX `leads_status_idx` ON `leads` (`status`);
CREATE INDEX `touches_status_idx` ON `manual_touches` (`status`,`due_at`);
CREATE INDEX `touches_lead_idx` ON `manual_touches` (`lead_id`);
CREATE INDEX `messages_thread_idx` ON `messages` (`thread_id`);
CREATE INDEX `messages_kind_idx` ON `messages` (`kind`,`created_at`);
CREATE INDEX `metrics_snapshots_taken_idx` ON `metrics_snapshots` (`taken_at`);
CREATE INDEX `notifications_created_idx` ON `notifications` (`created_at`);
CREATE INDEX `offer_versions_offer_idx` ON `offer_versions` (`offer_id`,`version`);
CREATE INDEX `offers_status_idx` ON `offers` (`status`,`kind`);
CREATE INDEX `ops_jobs_created_idx` ON `ops_jobs` (`created_at`);
CREATE INDEX `pagespeed_url_idx` ON `pagespeed_runs` (`url`,`fetched_at`);
CREATE INDEX `projects_client_idx` ON `projects` (`client_id`,`status`);
CREATE INDEX `proposal_events_idx` ON `proposal_events` (`proposal_id`,`created_at`);
CREATE INDEX `proposals_status_idx` ON `proposals` (`status`,`created_at`);
CREATE INDEX `proposals_lead_idx` ON `proposals` (`lead_id`);
CREATE INDEX `seed_results_test_idx` ON `seed_test_results` (`seed_test_id`);
CREATE INDEX `suppression_domain_idx` ON `suppressions` (`domain`);
CREATE INDEX `tracking_type_idx` ON `tracking_events` (`type`,`created_at`);
CREATE INDEX `tracking_message_idx` ON `tracking_events` (`message_id`);
CREATE INDEX `tracking_campaign_idx` ON `tracking_events` (`campaign_id`);
CREATE INDEX `tracking_lead_idx` ON `tracking_events` (`lead_id`);
CREATE INDEX `variant_campaign_idx` ON `variant_assignments` (`campaign_id`,`variant_label`);
CREATE INDEX `webhook_deliveries_idx` ON `webhook_deliveries` (`webhook_id`,`created_at`);
CREATE INDEX `webhook_due_idx` ON `webhook_deliveries` (`status`,`next_attempt_at`);

SET FOREIGN_KEY_CHECKS = 1;
INSERT IGNORE INTO `app_locks` (`name`) VALUES ('booking'), ('offers');
