-- A time per field, so sync can merge two copies of a row field by field (winglog-backend docs/plans/flight-458-notes.md, step 5a). The columns
-- are drizzle-kit's; the rest is written by hand (generated once from src/main/db/field-units.ts), as 0043's triggers were: drizzle-kit does not
-- know about triggers, and a later migration that recreates one of these tables drops them silently. A test checks them.
ALTER TABLE `aircraft` ADD `field_times` text;--> statement-breakpoint
ALTER TABLE `flight` ADD `field_times` text;--> statement-breakpoint
ALTER TABLE `landing` ADD `field_times` text;
--> statement-breakpoint
-- Rows from before: each filled unit counts as changed when the row did; an empty one gets no time. updated_at is not touched, so nothing is re-sent.
UPDATE `aircraft` SET field_times = json_patch('{}', json_object(
    'airframe', CASE WHEN `simbrief_airframe_id` IS NOT NULL OR `simbrief_type` IS NOT NULL OR `simbrief_airframe_developer` IS NOT NULL OR `simbrief_airframe_engines` IS NOT NULL OR `simbrief_airframe_registration` IS NOT NULL THEN updated_at END,
    'planespotters', CASE WHEN `planespotters_photo_url` IS NOT NULL OR `planespotters_photographer` IS NOT NULL OR `planespotters_page_url` IS NOT NULL THEN updated_at END,
    'registration', CASE WHEN `registration` IS NOT NULL THEN updated_at END,
    'icaoType', CASE WHEN `icao_type` IS NOT NULL THEN updated_at END,
    'operator', CASE WHEN `operator` IS NOT NULL THEN updated_at END,
    'operatorIata', CASE WHEN `operator_iata` IS NOT NULL THEN updated_at END,
    'operatorIcao', CASE WHEN `operator_icao` IS NOT NULL THEN updated_at END,
    'currentIcao', CASE WHEN `current_icao` IS NOT NULL THEN updated_at END,
    'retiredAt', CASE WHEN `retired_at` IS NOT NULL THEN updated_at END,
    'photoThumbnailUrl', CASE WHEN `photo_thumbnail_url` IS NOT NULL THEN updated_at END,
    'photoUrl', CASE WHEN `photo_url` IS NOT NULL THEN updated_at END,
    'customPhoto', CASE WHEN `custom_photo` IS NOT NULL THEN updated_at END,
    'deletedAt', CASE WHEN `deleted_at` IS NOT NULL THEN updated_at END))
WHERE updated_at IS NOT NULL
--> statement-breakpoint
UPDATE `flight` SET field_times = json_patch(json_patch('{}', json_object(
    'ofp', CASE WHEN `ofp_id` IS NOT NULL OR `ofp_json` IS NOT NULL THEN updated_at END,
    'procedures', CASE WHEN `selected_departure_runway` IS NOT NULL OR `selected_sid_ident` IS NOT NULL OR `selected_sid_transition` IS NOT NULL OR `selected_star_ident` IS NOT NULL OR `selected_star_transition` IS NOT NULL OR `selected_approach_ident` IS NOT NULL OR `selected_approach_transition` IS NOT NULL OR `selected_arrival_icao` IS NOT NULL THEN updated_at END,
    'stand', CASE WHEN `parked_stand_icao` IS NOT NULL OR `parked_stand` IS NOT NULL THEN updated_at END,
    'online', CASE WHEN `online_network` IS NOT NULL OR `online_callsign` IS NOT NULL THEN updated_at END,
    'aircraftId', CASE WHEN `aircraft_id` IS NOT NULL THEN updated_at END,
    'simRegistration', CASE WHEN `sim_registration` IS NOT NULL THEN updated_at END,
    'simIcaoType', CASE WHEN `sim_icao_type` IS NOT NULL THEN updated_at END,
    'simTitle', CASE WHEN `sim_title` IS NOT NULL THEN updated_at END,
    'status', CASE WHEN `status` IS NOT NULL THEN updated_at END,
    'flightNumber', CASE WHEN `flight_number` IS NOT NULL THEN updated_at END,
    'depIcao', CASE WHEN `dep_icao` IS NOT NULL THEN updated_at END,
    'arrIcao', CASE WHEN `arr_icao` IS NOT NULL THEN updated_at END,
    'altnIcao', CASE WHEN `altn_icao` IS NOT NULL THEN updated_at END,
    'routeString', CASE WHEN `route_string` IS NOT NULL THEN updated_at END,
    'cruiseAltM', CASE WHEN `cruise_alt_m` IS NOT NULL THEN updated_at END,
    'schedOutUtc', CASE WHEN `sched_out_utc` IS NOT NULL THEN updated_at END,
    'schedInUtc', CASE WHEN `sched_in_utc` IS NOT NULL THEN updated_at END,
    'actualOutUtc', CASE WHEN `actual_out_utc` IS NOT NULL THEN updated_at END,
    'actualOffUtc', CASE WHEN `actual_off_utc` IS NOT NULL THEN updated_at END,
    'actualOnUtc', CASE WHEN `actual_on_utc` IS NOT NULL THEN updated_at END,
    'actualInUtc', CASE WHEN `actual_in_utc` IS NOT NULL THEN updated_at END,
    'blockMinutes', CASE WHEN `block_minutes` IS NOT NULL THEN updated_at END,
    'airMinutes', CASE WHEN `air_minutes` IS NOT NULL THEN updated_at END,
    'fuelPlannedKg', CASE WHEN `fuel_planned_kg` IS NOT NULL THEN updated_at END,
    'fuelOutKg', CASE WHEN `fuel_out_kg` IS NOT NULL THEN updated_at END)), json_object(
    'fuelInKg', CASE WHEN `fuel_in_kg` IS NOT NULL THEN updated_at END,
    'fuelBurnKg', CASE WHEN `fuel_burn_kg` IS NOT NULL THEN updated_at END,
    'pax', CASE WHEN `pax` IS NOT NULL THEN updated_at END,
    'cargoKg', CASE WHEN `cargo_kg` IS NOT NULL THEN updated_at END,
    'zfwKg', CASE WHEN `zfw_kg` IS NOT NULL THEN updated_at END,
    'towKg', CASE WHEN `tow_kg` IS NOT NULL THEN updated_at END,
    'ldwKg', CASE WHEN `ldw_kg` IS NOT NULL THEN updated_at END,
    'simVersion', CASE WHEN `sim_version` IS NOT NULL THEN updated_at END,
    'flownRouteJson', CASE WHEN `flown_route_json` IS NOT NULL THEN updated_at END,
    'estimatedTrackJson', CASE WHEN `estimated_track_json` IS NOT NULL THEN updated_at END,
    'deletedAt', CASE WHEN `deleted_at` IS NOT NULL THEN updated_at END))
WHERE updated_at IS NOT NULL
--> statement-breakpoint
UPDATE `landing` SET field_times = json_patch('{}', json_object(
    'runway', CASE WHEN `runway_ident` IS NOT NULL OR `runway_source` IS NOT NULL OR `distance_from_threshold_m` IS NOT NULL OR `centreline_offset_m` IS NOT NULL THEN updated_at END,
    'seq', CASE WHEN `seq` IS NOT NULL THEN updated_at END,
    'icao', CASE WHEN `icao` IS NOT NULL THEN updated_at END,
    'touchdownTsUtc', CASE WHEN `touchdown_ts_utc` IS NOT NULL THEN updated_at END,
    'verticalSpeedMs', CASE WHEN `vertical_speed_ms` IS NOT NULL THEN updated_at END,
    'gForce', CASE WHEN `g_force` IS NOT NULL THEN updated_at END,
    'pitchDeg', CASE WHEN `pitch_deg` IS NOT NULL THEN updated_at END,
    'bankDeg', CASE WHEN `bank_deg` IS NOT NULL THEN updated_at END,
    'headingTrueDeg', CASE WHEN `heading_true_deg` IS NOT NULL THEN updated_at END,
    'indicatedAirspeedMs', CASE WHEN `indicated_airspeed_ms` IS NOT NULL THEN updated_at END,
    'groundSpeedMs', CASE WHEN `ground_speed_ms` IS NOT NULL THEN updated_at END,
    'windSpeedMs', CASE WHEN `wind_speed_ms` IS NOT NULL THEN updated_at END,
    'windDirectionDeg', CASE WHEN `wind_direction_deg` IS NOT NULL THEN updated_at END,
    'headwindMs', CASE WHEN `headwind_ms` IS NOT NULL THEN updated_at END,
    'crosswindMs', CASE WHEN `crosswind_ms` IS NOT NULL THEN updated_at END,
    'crabDeg', CASE WHEN `crab_deg` IS NOT NULL THEN updated_at END,
    'flapSetting', CASE WHEN `flap_setting` IS NOT NULL THEN updated_at END,
    'touchdownSource', CASE WHEN `touchdown_source` IS NOT NULL THEN updated_at END,
    'deletedAt', CASE WHEN `deleted_at` IS NOT NULL THEN updated_at END))
WHERE updated_at IS NOT NULL
--> statement-breakpoint
-- A write that stamps updated_at times the units it changed, at that time. A sync write sets field_times in a statement of its own, after.
CREATE TRIGGER `field_times_aircraft_insert` AFTER INSERT ON `aircraft` WHEN NEW.field_times IS NULL AND NEW.updated_at IS NOT NULL
BEGIN
  UPDATE `aircraft` SET field_times = json_patch('{}', json_object(
    'airframe', CASE WHEN NEW.`simbrief_airframe_id` IS NOT NULL OR NEW.`simbrief_type` IS NOT NULL OR NEW.`simbrief_airframe_developer` IS NOT NULL OR NEW.`simbrief_airframe_engines` IS NOT NULL OR NEW.`simbrief_airframe_registration` IS NOT NULL THEN NEW.updated_at END,
    'planespotters', CASE WHEN NEW.`planespotters_photo_url` IS NOT NULL OR NEW.`planespotters_photographer` IS NOT NULL OR NEW.`planespotters_page_url` IS NOT NULL THEN NEW.updated_at END,
    'registration', CASE WHEN NEW.`registration` IS NOT NULL THEN NEW.updated_at END,
    'icaoType', CASE WHEN NEW.`icao_type` IS NOT NULL THEN NEW.updated_at END,
    'operator', CASE WHEN NEW.`operator` IS NOT NULL THEN NEW.updated_at END,
    'operatorIata', CASE WHEN NEW.`operator_iata` IS NOT NULL THEN NEW.updated_at END,
    'operatorIcao', CASE WHEN NEW.`operator_icao` IS NOT NULL THEN NEW.updated_at END,
    'currentIcao', CASE WHEN NEW.`current_icao` IS NOT NULL THEN NEW.updated_at END,
    'retiredAt', CASE WHEN NEW.`retired_at` IS NOT NULL THEN NEW.updated_at END,
    'photoThumbnailUrl', CASE WHEN NEW.`photo_thumbnail_url` IS NOT NULL THEN NEW.updated_at END,
    'photoUrl', CASE WHEN NEW.`photo_url` IS NOT NULL THEN NEW.updated_at END,
    'customPhoto', CASE WHEN NEW.`custom_photo` IS NOT NULL THEN NEW.updated_at END,
    'deletedAt', CASE WHEN NEW.`deleted_at` IS NOT NULL THEN NEW.updated_at END))
  WHERE id = NEW.id;
END
--> statement-breakpoint
CREATE TRIGGER `field_times_aircraft_update` AFTER UPDATE OF updated_at ON `aircraft` WHEN NEW.updated_at IS NOT NULL
BEGIN
  UPDATE `aircraft` SET field_times = json_patch(CASE WHEN json_valid(field_times) THEN field_times ELSE '{}' END, json_patch('{}', json_object(
    'airframe', CASE WHEN OLD.`simbrief_airframe_id` IS NOT NEW.`simbrief_airframe_id` OR OLD.`simbrief_type` IS NOT NEW.`simbrief_type` OR OLD.`simbrief_airframe_developer` IS NOT NEW.`simbrief_airframe_developer` OR OLD.`simbrief_airframe_engines` IS NOT NEW.`simbrief_airframe_engines` OR OLD.`simbrief_airframe_registration` IS NOT NEW.`simbrief_airframe_registration` THEN NEW.updated_at END,
    'planespotters', CASE WHEN OLD.`planespotters_photo_url` IS NOT NEW.`planespotters_photo_url` OR OLD.`planespotters_photographer` IS NOT NEW.`planespotters_photographer` OR OLD.`planespotters_page_url` IS NOT NEW.`planespotters_page_url` THEN NEW.updated_at END,
    'registration', CASE WHEN OLD.`registration` IS NOT NEW.`registration` THEN NEW.updated_at END,
    'icaoType', CASE WHEN OLD.`icao_type` IS NOT NEW.`icao_type` THEN NEW.updated_at END,
    'operator', CASE WHEN OLD.`operator` IS NOT NEW.`operator` THEN NEW.updated_at END,
    'operatorIata', CASE WHEN OLD.`operator_iata` IS NOT NEW.`operator_iata` THEN NEW.updated_at END,
    'operatorIcao', CASE WHEN OLD.`operator_icao` IS NOT NEW.`operator_icao` THEN NEW.updated_at END,
    'currentIcao', CASE WHEN OLD.`current_icao` IS NOT NEW.`current_icao` THEN NEW.updated_at END,
    'retiredAt', CASE WHEN OLD.`retired_at` IS NOT NEW.`retired_at` THEN NEW.updated_at END,
    'photoThumbnailUrl', CASE WHEN OLD.`photo_thumbnail_url` IS NOT NEW.`photo_thumbnail_url` THEN NEW.updated_at END,
    'photoUrl', CASE WHEN OLD.`photo_url` IS NOT NEW.`photo_url` THEN NEW.updated_at END,
    'customPhoto', CASE WHEN OLD.`custom_photo` IS NOT NEW.`custom_photo` THEN NEW.updated_at END,
    'deletedAt', CASE WHEN OLD.`deleted_at` IS NOT NEW.`deleted_at` THEN NEW.updated_at END)))
  WHERE id = NEW.id;
END
--> statement-breakpoint
CREATE TRIGGER `field_times_flight_insert` AFTER INSERT ON `flight` WHEN NEW.field_times IS NULL AND NEW.updated_at IS NOT NULL
BEGIN
  UPDATE `flight` SET field_times = json_patch(json_patch('{}', json_object(
    'ofp', CASE WHEN NEW.`ofp_id` IS NOT NULL OR NEW.`ofp_json` IS NOT NULL THEN NEW.updated_at END,
    'procedures', CASE WHEN NEW.`selected_departure_runway` IS NOT NULL OR NEW.`selected_sid_ident` IS NOT NULL OR NEW.`selected_sid_transition` IS NOT NULL OR NEW.`selected_star_ident` IS NOT NULL OR NEW.`selected_star_transition` IS NOT NULL OR NEW.`selected_approach_ident` IS NOT NULL OR NEW.`selected_approach_transition` IS NOT NULL OR NEW.`selected_arrival_icao` IS NOT NULL THEN NEW.updated_at END,
    'stand', CASE WHEN NEW.`parked_stand_icao` IS NOT NULL OR NEW.`parked_stand` IS NOT NULL THEN NEW.updated_at END,
    'online', CASE WHEN NEW.`online_network` IS NOT NULL OR NEW.`online_callsign` IS NOT NULL THEN NEW.updated_at END,
    'aircraftId', CASE WHEN NEW.`aircraft_id` IS NOT NULL THEN NEW.updated_at END,
    'simRegistration', CASE WHEN NEW.`sim_registration` IS NOT NULL THEN NEW.updated_at END,
    'simIcaoType', CASE WHEN NEW.`sim_icao_type` IS NOT NULL THEN NEW.updated_at END,
    'simTitle', CASE WHEN NEW.`sim_title` IS NOT NULL THEN NEW.updated_at END,
    'status', CASE WHEN NEW.`status` IS NOT NULL THEN NEW.updated_at END,
    'flightNumber', CASE WHEN NEW.`flight_number` IS NOT NULL THEN NEW.updated_at END,
    'depIcao', CASE WHEN NEW.`dep_icao` IS NOT NULL THEN NEW.updated_at END,
    'arrIcao', CASE WHEN NEW.`arr_icao` IS NOT NULL THEN NEW.updated_at END,
    'altnIcao', CASE WHEN NEW.`altn_icao` IS NOT NULL THEN NEW.updated_at END,
    'routeString', CASE WHEN NEW.`route_string` IS NOT NULL THEN NEW.updated_at END,
    'cruiseAltM', CASE WHEN NEW.`cruise_alt_m` IS NOT NULL THEN NEW.updated_at END,
    'schedOutUtc', CASE WHEN NEW.`sched_out_utc` IS NOT NULL THEN NEW.updated_at END,
    'schedInUtc', CASE WHEN NEW.`sched_in_utc` IS NOT NULL THEN NEW.updated_at END,
    'actualOutUtc', CASE WHEN NEW.`actual_out_utc` IS NOT NULL THEN NEW.updated_at END,
    'actualOffUtc', CASE WHEN NEW.`actual_off_utc` IS NOT NULL THEN NEW.updated_at END,
    'actualOnUtc', CASE WHEN NEW.`actual_on_utc` IS NOT NULL THEN NEW.updated_at END,
    'actualInUtc', CASE WHEN NEW.`actual_in_utc` IS NOT NULL THEN NEW.updated_at END,
    'blockMinutes', CASE WHEN NEW.`block_minutes` IS NOT NULL THEN NEW.updated_at END,
    'airMinutes', CASE WHEN NEW.`air_minutes` IS NOT NULL THEN NEW.updated_at END,
    'fuelPlannedKg', CASE WHEN NEW.`fuel_planned_kg` IS NOT NULL THEN NEW.updated_at END,
    'fuelOutKg', CASE WHEN NEW.`fuel_out_kg` IS NOT NULL THEN NEW.updated_at END)), json_object(
    'fuelInKg', CASE WHEN NEW.`fuel_in_kg` IS NOT NULL THEN NEW.updated_at END,
    'fuelBurnKg', CASE WHEN NEW.`fuel_burn_kg` IS NOT NULL THEN NEW.updated_at END,
    'pax', CASE WHEN NEW.`pax` IS NOT NULL THEN NEW.updated_at END,
    'cargoKg', CASE WHEN NEW.`cargo_kg` IS NOT NULL THEN NEW.updated_at END,
    'zfwKg', CASE WHEN NEW.`zfw_kg` IS NOT NULL THEN NEW.updated_at END,
    'towKg', CASE WHEN NEW.`tow_kg` IS NOT NULL THEN NEW.updated_at END,
    'ldwKg', CASE WHEN NEW.`ldw_kg` IS NOT NULL THEN NEW.updated_at END,
    'simVersion', CASE WHEN NEW.`sim_version` IS NOT NULL THEN NEW.updated_at END,
    'flownRouteJson', CASE WHEN NEW.`flown_route_json` IS NOT NULL THEN NEW.updated_at END,
    'estimatedTrackJson', CASE WHEN NEW.`estimated_track_json` IS NOT NULL THEN NEW.updated_at END,
    'deletedAt', CASE WHEN NEW.`deleted_at` IS NOT NULL THEN NEW.updated_at END))
  WHERE id = NEW.id;
END
--> statement-breakpoint
CREATE TRIGGER `field_times_flight_update` AFTER UPDATE OF updated_at ON `flight` WHEN NEW.updated_at IS NOT NULL
BEGIN
  UPDATE `flight` SET field_times = json_patch(CASE WHEN json_valid(field_times) THEN field_times ELSE '{}' END, json_patch(json_patch('{}', json_object(
    'ofp', CASE WHEN OLD.`ofp_id` IS NOT NEW.`ofp_id` OR OLD.`ofp_json` IS NOT NEW.`ofp_json` THEN NEW.updated_at END,
    'procedures', CASE WHEN OLD.`selected_departure_runway` IS NOT NEW.`selected_departure_runway` OR OLD.`selected_sid_ident` IS NOT NEW.`selected_sid_ident` OR OLD.`selected_sid_transition` IS NOT NEW.`selected_sid_transition` OR OLD.`selected_star_ident` IS NOT NEW.`selected_star_ident` OR OLD.`selected_star_transition` IS NOT NEW.`selected_star_transition` OR OLD.`selected_approach_ident` IS NOT NEW.`selected_approach_ident` OR OLD.`selected_approach_transition` IS NOT NEW.`selected_approach_transition` OR OLD.`selected_arrival_icao` IS NOT NEW.`selected_arrival_icao` THEN NEW.updated_at END,
    'stand', CASE WHEN OLD.`parked_stand_icao` IS NOT NEW.`parked_stand_icao` OR OLD.`parked_stand` IS NOT NEW.`parked_stand` THEN NEW.updated_at END,
    'online', CASE WHEN OLD.`online_network` IS NOT NEW.`online_network` OR OLD.`online_callsign` IS NOT NEW.`online_callsign` THEN NEW.updated_at END,
    'aircraftId', CASE WHEN OLD.`aircraft_id` IS NOT NEW.`aircraft_id` THEN NEW.updated_at END,
    'simRegistration', CASE WHEN OLD.`sim_registration` IS NOT NEW.`sim_registration` THEN NEW.updated_at END,
    'simIcaoType', CASE WHEN OLD.`sim_icao_type` IS NOT NEW.`sim_icao_type` THEN NEW.updated_at END,
    'simTitle', CASE WHEN OLD.`sim_title` IS NOT NEW.`sim_title` THEN NEW.updated_at END,
    'status', CASE WHEN OLD.`status` IS NOT NEW.`status` THEN NEW.updated_at END,
    'flightNumber', CASE WHEN OLD.`flight_number` IS NOT NEW.`flight_number` THEN NEW.updated_at END,
    'depIcao', CASE WHEN OLD.`dep_icao` IS NOT NEW.`dep_icao` THEN NEW.updated_at END,
    'arrIcao', CASE WHEN OLD.`arr_icao` IS NOT NEW.`arr_icao` THEN NEW.updated_at END,
    'altnIcao', CASE WHEN OLD.`altn_icao` IS NOT NEW.`altn_icao` THEN NEW.updated_at END,
    'routeString', CASE WHEN OLD.`route_string` IS NOT NEW.`route_string` THEN NEW.updated_at END,
    'cruiseAltM', CASE WHEN OLD.`cruise_alt_m` IS NOT NEW.`cruise_alt_m` THEN NEW.updated_at END,
    'schedOutUtc', CASE WHEN OLD.`sched_out_utc` IS NOT NEW.`sched_out_utc` THEN NEW.updated_at END,
    'schedInUtc', CASE WHEN OLD.`sched_in_utc` IS NOT NEW.`sched_in_utc` THEN NEW.updated_at END,
    'actualOutUtc', CASE WHEN OLD.`actual_out_utc` IS NOT NEW.`actual_out_utc` THEN NEW.updated_at END,
    'actualOffUtc', CASE WHEN OLD.`actual_off_utc` IS NOT NEW.`actual_off_utc` THEN NEW.updated_at END,
    'actualOnUtc', CASE WHEN OLD.`actual_on_utc` IS NOT NEW.`actual_on_utc` THEN NEW.updated_at END,
    'actualInUtc', CASE WHEN OLD.`actual_in_utc` IS NOT NEW.`actual_in_utc` THEN NEW.updated_at END,
    'blockMinutes', CASE WHEN OLD.`block_minutes` IS NOT NEW.`block_minutes` THEN NEW.updated_at END,
    'airMinutes', CASE WHEN OLD.`air_minutes` IS NOT NEW.`air_minutes` THEN NEW.updated_at END,
    'fuelPlannedKg', CASE WHEN OLD.`fuel_planned_kg` IS NOT NEW.`fuel_planned_kg` THEN NEW.updated_at END,
    'fuelOutKg', CASE WHEN OLD.`fuel_out_kg` IS NOT NEW.`fuel_out_kg` THEN NEW.updated_at END)), json_object(
    'fuelInKg', CASE WHEN OLD.`fuel_in_kg` IS NOT NEW.`fuel_in_kg` THEN NEW.updated_at END,
    'fuelBurnKg', CASE WHEN OLD.`fuel_burn_kg` IS NOT NEW.`fuel_burn_kg` THEN NEW.updated_at END,
    'pax', CASE WHEN OLD.`pax` IS NOT NEW.`pax` THEN NEW.updated_at END,
    'cargoKg', CASE WHEN OLD.`cargo_kg` IS NOT NEW.`cargo_kg` THEN NEW.updated_at END,
    'zfwKg', CASE WHEN OLD.`zfw_kg` IS NOT NEW.`zfw_kg` THEN NEW.updated_at END,
    'towKg', CASE WHEN OLD.`tow_kg` IS NOT NEW.`tow_kg` THEN NEW.updated_at END,
    'ldwKg', CASE WHEN OLD.`ldw_kg` IS NOT NEW.`ldw_kg` THEN NEW.updated_at END,
    'simVersion', CASE WHEN OLD.`sim_version` IS NOT NEW.`sim_version` THEN NEW.updated_at END,
    'flownRouteJson', CASE WHEN OLD.`flown_route_json` IS NOT NEW.`flown_route_json` THEN NEW.updated_at END,
    'estimatedTrackJson', CASE WHEN OLD.`estimated_track_json` IS NOT NEW.`estimated_track_json` THEN NEW.updated_at END,
    'deletedAt', CASE WHEN OLD.`deleted_at` IS NOT NEW.`deleted_at` THEN NEW.updated_at END)))
  WHERE id = NEW.id;
END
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
    'deletedAt', CASE WHEN OLD.`deleted_at` IS NOT NEW.`deleted_at` THEN NEW.updated_at END)))
  WHERE id = NEW.id;
END
