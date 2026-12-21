CREATE TABLE `airline` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uuid` text NOT NULL,
	`name` text NOT NULL,
	`icao` text,
	`iata` text,
	`callsign` text,
	`colour` text,
	`hub_icao` text,
	`logo` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `airline_uuid_unique` ON `airline` (`uuid`);--> statement-breakpoint
CREATE TABLE `scheduled_flight` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uuid` text NOT NULL,
	`aircraft_id` integer NOT NULL,
	`dep_icao` text NOT NULL,
	`arr_icao` text NOT NULL,
	`flight_number` text,
	`scheduled_out_utc` text NOT NULL,
	`flight_uuid` text,
	`field_times` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`aircraft_id`) REFERENCES `aircraft`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `scheduled_flight_uuid_unique` ON `scheduled_flight` (`uuid`);--> statement-breakpoint
ALTER TABLE `aircraft` ADD `airline_id` integer REFERENCES airline(id);--> statement-breakpoint
ALTER TABLE `flight` ADD `airline_id` integer REFERENCES airline(id);