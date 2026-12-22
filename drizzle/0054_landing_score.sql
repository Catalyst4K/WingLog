-- A landing's score, kept on its row (DevVault Projects/WingLog/plans/landing-score-on-row.md). The column is drizzle-kit's; the rest is written by
-- hand: the landing's two time-per-field triggers (0051) are made again with a unit for `score_json`, as 0053 did for aircraft and flight. The
-- scores themselves are worked out by the app, on the sim PC (src/main/db/landing-score-store.ts), not here.
ALTER TABLE `landing` ADD `score_json` text;
--> statement-breakpoint
DROP TRIGGER `field_times_landing_insert`;
--> statement-breakpoint
DROP TRIGGER `field_times_landing_update`;
--> statement-breakpoint
CREATE TRIGGER `field_times_landing_insert` AFTER INSERT ON `landing` WHEN NEW.field_times IS NULL AND NEW.updated_at IS NOT NULL
BEGIN
  UPDATE `landing` SET field_times = json_patch('{}', json_object(
    'runway', CASE WHEN NEW.`runway_ident` IS NOT NULL OR NEW.`runway_source` IS NOT NULL OR NEW.`distance_from_threshold_m` IS NOT NULL OR NEW.`centreline_offset_m` IS NOT NULL THEN NEW.updated_at END,
    'seq', CASE WHEN NEW.`seq` IS NOT NULL THEN NEW.updated_at END,
    'icao', CASE WHEN NEW.`icao` IS NOT NULL THEN NEW.updated_at END,
    'touchdownTsUtc', CASE WHEN NEW.`touchdown_ts_utc` IS NOT NULL THEN NEW.updated_at END,
    'verticalSpeedMs', CASE WHEN NEW.`vertical_speed_ms` IS NOT NULL THEN NEW.updated_at END,
    'gForce', CASE WHEN NEW.`g_force` IS NOT NULL THEN NEW.updated_at END,
    'pitchDeg', CASE WHEN NEW.`pitch_deg` IS NOT NULL THEN NEW.updated_at END,
    'bankDeg', CASE WHEN NEW.`bank_deg` IS NOT NULL THEN NEW.updated_at END,
    'headingTrueDeg', CASE WHEN NEW.`heading_true_deg` IS NOT NULL THEN NEW.updated_at END,
    'indicatedAirspeedMs', CASE WHEN NEW.`indicated_airspeed_ms` IS NOT NULL THEN NEW.updated_at END,
    'groundSpeedMs', CASE WHEN NEW.`ground_speed_ms` IS NOT NULL THEN NEW.updated_at END,
    'windSpeedMs', CASE WHEN NEW.`wind_speed_ms` IS NOT NULL THEN NEW.updated_at END,
    'windDirectionDeg', CASE WHEN NEW.`wind_direction_deg` IS NOT NULL THEN NEW.updated_at END,
    'headwindMs', CASE WHEN NEW.`headwind_ms` IS NOT NULL THEN NEW.updated_at END,
    'crosswindMs', CASE WHEN NEW.`crosswind_ms` IS NOT NULL THEN NEW.updated_at END,
    'crabDeg', CASE WHEN NEW.`crab_deg` IS NOT NULL THEN NEW.updated_at END,
    'flapSetting', CASE WHEN NEW.`flap_setting` IS NOT NULL THEN NEW.updated_at END,
    'touchdownSource', CASE WHEN NEW.`touchdown_source` IS NOT NULL THEN NEW.updated_at END,
    'scoreJson', CASE WHEN NEW.`score_json` IS NOT NULL THEN NEW.updated_at END,
    'deletedAt', CASE WHEN NEW.`deleted_at` IS NOT NULL THEN NEW.updated_at END))
  WHERE id = NEW.id;
END
--> statement-breakpoint
CREATE TRIGGER `field_times_landing_update` AFTER UPDATE OF updated_at ON `landing` WHEN NEW.updated_at IS NOT NULL
BEGIN
  UPDATE `landing` SET field_times = json_patch(CASE WHEN json_valid(field_times) THEN field_times ELSE '{}' END, json_patch('{}', json_object(
    'runway', CASE WHEN OLD.`runway_ident` IS NOT NEW.`runway_ident` OR OLD.`runway_source` IS NOT NEW.`runway_source` OR OLD.`distance_from_threshold_m` IS NOT NEW.`distance_from_threshold_m` OR OLD.`centreline_offset_m` IS NOT NEW.`centreline_offset_m` THEN NEW.updated_at END,
    'seq', CASE WHEN OLD.`seq` IS NOT NEW.`seq` THEN NEW.updated_at END,
    'icao', CASE WHEN OLD.`icao` IS NOT NEW.`icao` THEN NEW.updated_at END,
    'touchdownTsUtc', CASE WHEN OLD.`touchdown_ts_utc` IS NOT NEW.`touchdown_ts_utc` THEN NEW.updated_at END,
    'verticalSpeedMs', CASE WHEN OLD.`vertical_speed_ms` IS NOT NEW.`vertical_speed_ms` THEN NEW.updated_at END,
    'gForce', CASE WHEN OLD.`g_force` IS NOT NEW.`g_force` THEN NEW.updated_at END,
    'pitchDeg', CASE WHEN OLD.`pitch_deg` IS NOT NEW.`pitch_deg` THEN NEW.updated_at END,
    'bankDeg', CASE WHEN OLD.`bank_deg` IS NOT NEW.`bank_deg` THEN NEW.updated_at END,
    'headingTrueDeg', CASE WHEN OLD.`heading_true_deg` IS NOT NEW.`heading_true_deg` THEN NEW.updated_at END,
    'indicatedAirspeedMs', CASE WHEN OLD.`indicated_airspeed_ms` IS NOT NEW.`indicated_airspeed_ms` THEN NEW.updated_at END,
    'groundSpeedMs', CASE WHEN OLD.`ground_speed_ms` IS NOT NEW.`ground_speed_ms` THEN NEW.updated_at END,
    'windSpeedMs', CASE WHEN OLD.`wind_speed_ms` IS NOT NEW.`wind_speed_ms` THEN NEW.updated_at END,
    'windDirectionDeg', CASE WHEN OLD.`wind_direction_deg` IS NOT NEW.`wind_direction_deg` THEN NEW.updated_at END,
    'headwindMs', CASE WHEN OLD.`headwind_ms` IS NOT NEW.`headwind_ms` THEN NEW.updated_at END,
    'crosswindMs', CASE WHEN OLD.`crosswind_ms` IS NOT NEW.`crosswind_ms` THEN NEW.updated_at END,
    'crabDeg', CASE WHEN OLD.`crab_deg` IS NOT NEW.`crab_deg` THEN NEW.updated_at END,
    'flapSetting', CASE WHEN OLD.`flap_setting` IS NOT NEW.`flap_setting` THEN NEW.updated_at END,
    'touchdownSource', CASE WHEN OLD.`touchdown_source` IS NOT NEW.`touchdown_source` THEN NEW.updated_at END,
    'scoreJson', CASE WHEN OLD.`score_json` IS NOT NEW.`score_json` THEN NEW.updated_at END,
    'deletedAt', CASE WHEN OLD.`deleted_at` IS NOT NEW.`deleted_at` THEN NEW.updated_at END)))
  WHERE id = NEW.id;
END
