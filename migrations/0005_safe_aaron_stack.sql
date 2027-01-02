CREATE TABLE `tv_sign_ins` (
	`id` text PRIMARY KEY NOT NULL,
	`user_code` text NOT NULL,
	`check_number` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`user_id` text,
	`device` text NOT NULL,
	`place` text,
	`ip_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tv_sign_ins_code_idx` ON `tv_sign_ins` (`user_code`);--> statement-breakpoint
CREATE INDEX `tv_sign_ins_ip_idx` ON `tv_sign_ins` (`ip_hash`,`created_at`);