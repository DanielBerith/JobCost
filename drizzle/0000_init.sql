CREATE TABLE `audit_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`summary` text NOT NULL,
	`changes` text NOT NULL,
	`actor` text NOT NULL,
	`occurred_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_audit_entries_entity` ON `audit_entries` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `ix_audit_entries_occurred_at` ON `audit_entries` (`occurred_at`);--> statement-breakpoint
CREATE TABLE `components` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_id` integer NOT NULL,
	`material_id` integer,
	`sub_assembly_id` integer,
	`quantity` real NOT NULL,
	`scrap_percent` real NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`material_id`) REFERENCES `materials`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sub_assembly_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_components_product` ON `components` (`product_id`);--> statement-breakpoint
CREATE TABLE `cost_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`kind` text NOT NULL,
	`item_id` integer NOT NULL,
	`old_cost` real NOT NULL,
	`new_cost` real NOT NULL,
	`reason` text NOT NULL,
	`changed_at` text NOT NULL,
	`changed_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_cost_changes_item` ON `cost_changes` (`kind`,`item_id`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`number` text NOT NULL,
	`product_id` integer NOT NULL,
	`quantity` integer NOT NULL,
	`due_on` text,
	`status` text NOT NULL,
	`estimated_cost` real NOT NULL,
	`actual_cost` real NOT NULL,
	`is_over_estimate` integer NOT NULL,
	`started_on` text,
	`completed_on` text,
	`quantity_made` integer,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_jobs_number` ON `jobs` (`number`);--> statement-breakpoint
CREATE INDEX `ix_jobs_product` ON `jobs` (`product_id`);--> statement-breakpoint
CREATE TABLE `labour_bookings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`job_id` integer NOT NULL,
	`operation_id` integer NOT NULL,
	`worker` text NOT NULL,
	`worked_on` text NOT NULL,
	`hours` real NOT NULL,
	`hourly_rate` real NOT NULL,
	`overhead_percent` real NOT NULL,
	`booked_by` text NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`operation_id`) REFERENCES `planned_operations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_labour_bookings_job` ON `labour_bookings` (`job_id`);--> statement-breakpoint
CREATE INDEX `ix_labour_bookings_worked_on` ON `labour_bookings` (`worked_on`);--> statement-breakpoint
CREATE TABLE `material_issues` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`job_id` integer NOT NULL,
	`material_id` integer NOT NULL,
	`quantity` real NOT NULL,
	`unit_cost` real NOT NULL,
	`issued_on` text NOT NULL,
	`issued_by` text NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`material_id`) REFERENCES `materials`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_material_issues_job` ON `material_issues` (`job_id`);--> statement-breakpoint
CREATE INDEX `ix_material_issues_issued_on` ON `material_issues` (`issued_on`);--> statement-breakpoint
CREATE TABLE `materials` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`unit` text NOT NULL,
	`cost` real NOT NULL,
	`is_active` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_materials_code` ON `materials` (`code`);--> statement-breakpoint
CREATE TABLE `operations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_id` integer NOT NULL,
	`name` text NOT NULL,
	`minutes` real NOT NULL,
	`hourly_rate` real NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_operations_product` ON `operations` (`product_id`);--> statement-breakpoint
CREATE TABLE `planned_materials` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` integer NOT NULL,
	`material_id` integer NOT NULL,
	`quantity` real NOT NULL,
	`unit_cost` real NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`material_id`) REFERENCES `materials`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_planned_materials_job` ON `planned_materials` (`job_id`);--> statement-breakpoint
CREATE TABLE `planned_operations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` integer NOT NULL,
	`product_id` integer NOT NULL,
	`name` text NOT NULL,
	`hours` real NOT NULL,
	`hourly_rate` real NOT NULL,
	`overhead_percent` real NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_planned_operations_job` ON `planned_operations` (`job_id`);--> statement-breakpoint
CREATE TABLE `products` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`overhead_percent` real NOT NULL,
	`cost` real NOT NULL,
	`is_active` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_products_code` ON `products` (`code`);