/**
 * The database schema, in Drizzle's terms. Every change goes through a generated migration
 * (`npm run db:generate`), never a hand edit, per CLAUDE.md.
 */
import { sql } from 'drizzle-orm'
import {
  type AnySQLiteColumn,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex
} from 'drizzle-orm/sqlite-core'
import { compressedText } from './compressed-text'

/**
 * An airline the pilot made up (winglog-backend's docs/plans/virtual-airline.md, step 1): its codes, callsign, hub, colour and a small logo.
 * Aircraft and flights point at it by `airline_id`; null there means the personal fleet. Synced as a whole row (the newest copy wins), with
 * `createdAt` carried so "Since <date>" reads the same on every computer. A deleted airline keeps its row with `deletedAt` set: its flights
 * still show its name, and the deletion reaches the other computers.
 */
export const airline = sqliteTable('airline', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** The airline's identity on every computer; `id` is local. */
  uuid: text('uuid').notNull().unique(),
  name: text('name').notNull(),
  /** The airline's own three-letter code, which may be one a real airline uses. */
  icao: text('icao'),
  iata: text('iata'),
  /** The telephony callsign ("SPEEDBIRD"). */
  callsign: text('callsign'),
  /** The airline's colour, `#rrggbb`. */
  colour: text('colour'),
  hubIcao: text('hub_icao'),
  /** The logo as a PNG data URL, a small square copy of the picture the pilot chose; null means the IATA code is drawn on the colour. */
  logo: text('logo'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at')
})

// Identity + linkage only, per docs/decisions.md's Fleet-simplification entry:
// all performance data (weights, equip, PBN, wake cat...) lives in the linked SimBrief
// profile now, not duplicated here. Hours/cycles are computed live from flight history
// (flight-repo.ts's getFleetStats) rather than stored — this table never carried the
// authoritative values for those anyway.
export const aircraft = sqliteTable(
  'aircraft',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    registration: text('registration').notNull().unique(),
    icaoType: text('icao_type').notNull(),
    operator: text('operator'),
    operatorIata: text('operator_iata'),
    // ICAO code of the operator — SimBrief's `airline` generation parameter wants this,
    // not IATA (which drives the logo instead). Neither derives reliably from the other,
    // so both are stored (docs/decisions.md, SimBrief-generation entry).
    operatorIcao: text('operator_icao'),
    simbriefAirframeId: text('simbrief_airframe_id'),
    // A chosen SimBrief *default* type (e.g. this A320 flies as SimBrief's "A20N Neo"
    // rather than its base A320 default) — separate from simbriefAirframeId, which is a
    // saved custom profile. Dispatch's precedence: custom airframe ID if set, else
    // simbrief_type ?? icaoType (docs/decisions.md, fleet-simbrief-airframe entry). Not a
    // vendored/validated list — SimBrief validates the type itself and falls back to its
    // own default on anything it doesn't recognise, same as icaoType already does.
    simbriefType: text('simbrief_type'),
    // Denormalized label for whichever of simbriefAirframeId/simbriefType is currently set —
    // snapshotted once, when the SimBrief community-airframe picker (docs/plans/
    // simbrief-airframe-picker.md) sets either field, rather than re-resolved from SimBrief's
    // live dataset on every Fleet-page render. Null for a manually-typed id/type (falls back
    // to the plain id/type display) or when nothing's set. All three travel together — a
    // picker choice always sets (or clears) them as a set, never independently.
    simbriefAirframeDeveloper: text('simbrief_airframe_developer'),
    simbriefAirframeEngines: text('simbrief_airframe_engines'),
    simbriefAirframeRegistration: text('simbrief_airframe_registration'),
    currentIcao: text('current_icao'),
    createdAt: text('created_at')
      .notNull()
      .default(sql`(current_timestamp)`),
    // Cloud-sync identity (winglog-backend/docs/plans/cloud-sync.md). Nullable rather
    // than NOT NULL: SQLite's ALTER TABLE ADD COLUMN bakes a non-constant default (e.g. a
    // random-blob expression) into every existing row identically, which would give every
    // pre-migration aircraft the *same* uuid — the opposite of what sync identity needs.
    // The migration backfills existing rows with distinct values via a plain per-row
    // UPDATE instead; every repo write path from here on always supplies both explicitly,
    // so in practice this is never actually null once written by this app version.
    uuid: text('uuid'),
    updatedAt: text('updated_at'),
    // Aircraft replacement (winglog-backend/docs/plans/aircraft-replacement.md) — null
    // (the default) means active/selectable. Set means this row is retired, superseded by
    // the aircraft at that id: its flights have already been reassigned there, and every
    // identity field on this row (registration, type, operator...) stays untouched purely
    // for display, e.g. Fleet's "G-XXXX, retired, replaced by G-YYYY". Self-referencing, so
    // the arrow-function form is required (and must be annotated AnySQLiteColumn —
    // `aircraft`'s own type isn't inferred yet while this object literal is still being
    // evaluated, so TS can't resolve `aircraft.id`'s type without the hint).
    replacedByAircraftId: integer('replaced_by_aircraft_id').references((): AnySQLiteColumn => aircraft.id),
    // When each field last changed, JSON by unit (field-units.ts), stamped by triggers: sync merges field by field on it.
    fieldTimes: text('field_times'),
    // ISO 8601 UTC. Set by a plain Retire (winglog-backend docs/plans/fleet-retire.md): the
    // aircraft keeps its own flights, unlike replacedByAircraftId above. Retired means either
    // column is set — see src/shared/aircraft.ts's isRetired.
    retiredAt: text('retired_at'),
    // Real-world livery photo thumbnail from adsbdb's registration lookup (docs/plans/fleet-redesign.md #3), stored at lookup
    // time rather than fetched per detail-page view (local-first); it goes stale if the photo is replaced, an accepted
    // tradeoff. About 150 px wide, so only the fallback now; photoUrl is the one shown. adsbdb gives no photographer name,
    // so the UI credits airport-data.com.
    photoThumbnailUrl: text('photo_thumbnail_url'),
    // The same photo at full size (adsbdb's `url_photo`, about 1900 px wide), stored at lookup time too (docs/plans/
    // aircraft-photos.md). Null for an aircraft saved before this column or never looked up; the thumbnail stands in.
    photoUrl: text('photo_url'),
    // The pilot's own picture of this aircraft, as a JPEG data URL (docs/plans/aircraft-photos.md): shown in place of the
    // lookup's photos, which it leaves in place so removing it brings them back. Shrunk to 1280 px before it is stored.
    customPhoto: text('custom_photo'),
    // The photo of this aircraft from Planespotters.net's photo API (docs/plans/aircraft-photos.md): newer than airport-data's and
    // shown ahead of it. Its terms require the photographer's name beside the photo and a link to the photo's page, so all three
    // travel together: the image (280 px high, usually 420 wide), who took it, and its page on planespotters.net. Null when it has none for this aircraft.
    planespottersPhotoUrl: text('planespotters_photo_url'),
    planespottersPhotographer: text('planespotters_photographer'),
    planespottersPageUrl: text('planespotters_page_url'),
    // Soft-delete tombstone (winglog-backend/docs/plans/cloud-sync-v2.md #3a) — a hard
    // DELETE is indistinguishable from "never created" once it reaches the sync protocol, so
    // a pull would resurrect it on every other device. Null (the default) means live; set
    // means deleted, filtered out of every read path (listAircraft) but still synced like any
    // other field change — deletedAt/updatedAt just ride the existing last-write-wins upsert,
    // no special sync-engine handling needed. Never purged (see PLAN's "leaving them forever
    // is simplest and, at this data volume, entirely affordable").
    deletedAt: text('deleted_at'),
    // The airline whose fleet this aircraft is in; null is the personal fleet. A local id, so sync sends the airline's uuid instead.
    airlineId: integer('airline_id').references(() => airline.id)
  },
  (table) => [index('aircraft_uuid_idx').on(table.uuid)]
)

// Flight table per PLAN.md §5. `law_kg` in that sketch was landing weight — named
// `ldw_kg` here to match both SimBrief's own field name (`est_ldw`) and standard
// aviation terminology. Altitude and weights are SI per docs/decisions.md §5; times are
// ISO 8601 UTC strings (SimBrief reports unix epoch seconds — converted on fetch).
// actual_*/block/air/fuel_out/fuel_in/fuel_burn/sim_version stay null until M4 tracking
// fills them in; M3 only ever writes a 'planned' row from a fetched OFP.
export const flight = sqliteTable(
  'flight',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    // Nullable since free-flight-tracking.md's "don't add to fleet" option (added after this
    // was NOT NULL from M3 onward) — a free flight can be tracked without ever creating or
    // linking a fleet aircraft. simRegistration/simIcaoType below carry the sim-reported
    // identity in that case; when aircraftId is set, those two stay null and the aircraft
    // table is the source of truth instead, same as before.
    aircraftId: integer('aircraft_id').references(() => aircraft.id),
    // As read from the sim at free-flight start (StartFreeFlightDialog's own prefill/parse),
    // kept only for a flight with no aircraftId — the identity a fleet aircraft record would
    // otherwise have provided. Always null together with a non-null aircraftId.
    simRegistration: text('sim_registration'),
    simIcaoType: text('sim_icao_type'),
    // The raw sim `title` at free-flight start (e.g. "FenixA320 IAE SL") — same
    // null-together-with-aircraftId convention as the two fields above. Exists only so
    // linkAircraftToFlight (flight-repo.ts) can seed the title -> aircraft memory
    // (settings-repo.ts's rememberAircraftForTitle) retroactively, when "Add to fleet" happens
    // from Logbook after the flight completes rather than inline in the start dialog.
    simTitle: text('sim_title'),
    status: text('status', { enum: ['planned', 'active', 'completed', 'abandoned'] })
      .notNull()
      .default('planned'),
    flightNumber: text('flight_number'),
    depIcao: text('dep_icao').notNull(),
    arrIcao: text('arr_icao').notNull(),
    altnIcao: text('altn_icao'),
    routeString: text('route_string'),
    cruiseAltM: real('cruise_alt_m'),
    schedOutUtc: text('sched_out_utc'),
    schedInUtc: text('sched_in_utc'),
    actualOutUtc: text('actual_out_utc'),
    actualOffUtc: text('actual_off_utc'),
    actualOnUtc: text('actual_on_utc'),
    actualInUtc: text('actual_in_utc'),
    blockMinutes: real('block_minutes'),
    airMinutes: real('air_minutes'),
    fuelPlannedKg: real('fuel_planned_kg'),
    fuelOutKg: real('fuel_out_kg'),
    fuelInKg: real('fuel_in_kg'),
    fuelBurnKg: real('fuel_burn_kg'),
    pax: integer('pax'),
    cargoKg: real('cargo_kg'),
    zfwKg: real('zfw_kg'),
    towKg: real('tow_kg'),
    ldwKg: real('ldw_kg'),
    ofpId: text('ofp_id'),
    // The SimBrief OFP, stored compressed (compressed-text.ts): about 70% of the database before that.
    ofpJson: compressedText('ofp_json'),
    simVersion: text('sim_version'),
    createdAt: text('created_at')
      .notNull()
      .default(sql`(current_timestamp)`),
    // See aircraft.uuid's comment for why these are nullable rather than NOT NULL.
    uuid: text('uuid'),
    updatedAt: text('updated_at'),
    // Derived, simplified flown path (winglog-backend/docs/plans/cloud-sync.md, "The
    // flown route, not the full track") — a lightweight polyline computed from this
    // flight's own track_point rows at completion, for cloud sync and a second device's
    // map. Null for any flight that hasn't completed, or completed before this existed;
    // the full-resolution track_point table stays local-only and is never itself synced.
    flownRouteJson: text('flown_route_json'),
    // Stretches of the flown path the pilot asked to be estimated from the flight plan (Logbook's "Fill gaps from the flight plan",
    // winglog-backend's docs/plans/track-gap-fill.md): a JSON list of { coordinates, lengthNm, fromTsUtc, toTsUtc }. Kept apart from
    // track_point on purpose: an estimate is never a recorded point, so analysis and exports can't mistake one for the other.
    // Null means none; syncs like flownRouteJson, so a second device's map shows it too.
    estimatedTrackJson: text('estimated_track_json'),
    // The procedures actually chosen, live — written at flight save and again (overwriting)
    // at flight completion, whichever is later, from Dispatch/Track's shared live-selection
    // state (winglog-backend's docs/plans/navdata-without-navigraph.md, Phase 5). Null
    // means nothing was ever chosen for that slot — a pre-Phase-5 flight, or a field the
    // pilot never touched — not "SimBrief's own choice was deliberately kept": there's no
    // separate "use SimBrief's choice" state any more, see shared/ipc.ts's
    // ProcedureSelection doc comment.
    selectedDepartureRunway: text('selected_departure_runway'),
    selectedSidIdent: text('selected_sid_ident'),
    selectedSidTransition: text('selected_sid_transition'),
    selectedStarIdent: text('selected_star_ident'),
    selectedStarTransition: text('selected_star_transition'),
    selectedApproachIdent: text('selected_approach_ident'),
    selectedApproachTransition: text('selected_approach_transition'),
    // The airport the selected STAR/approach belong to when the pilot switched the Procedures
    // dialog to the alternate (a diversion); null = the filed destination (v1.1.1).
    selectedArrivalIcao: text('selected_arrival_icao'),
    // Soft-delete tombstone — see aircraft.deletedAt's comment for why. deleteFlight cascades
    // this to the flight's own landing/flightInvoice rows too (track_point, never synced,
    // stays hard-deleted as before).
    deletedAt: text('deleted_at'),
    // The stand the aircraft finished at ("N32" at VHHH), found from the sim's own stand data
    // when the flight completed (winglog-backend's docs/plans/stand-positions.md). Null for
    // flights before this existed, or when no stand was within reach of the final position.
    parkedStandIcao: text('parked_stand_icao'),
    parkedStand: text('parked_stand'),
    // The online network the flight was flown on and the callsign used there, written when the flight
    // completes if the pilot was seen online while airborne (winglog-backend docs/plans/vatsim-build.md,
    // Step 2). Null for a flight flown offline, or before this existed.
    onlineNetwork: text('online_network', { enum: ['vatsim', 'ivao'] }),
    onlineCallsign: text('online_callsign'),
    // The go-arounds flown on this flight, each with its time, kind and airport: a JSON array (shared/go-arounds.ts), null for none or for a
    // flight before this existed. Written by the sim PC while it tracks the flight (winglog-backend docs/plans/approach-phase.md, step 3).
    goAroundsJson: text('go_arounds_json'),
    // See aircraft.fieldTimes.
    fieldTimes: text('field_times'),
    // The airline the flight was flown for: copied from the aircraft when the flight is created, and kept if the aircraft moves
    // (winglog-backend's docs/plans/virtual-airline.md, D5). Null is the personal fleet. A local id, like aircraft.airlineId.
    airlineId: integer('airline_id').references(() => airline.id)
  },
  (table) => [
    index('flight_aircraft_id_idx').on(table.aircraftId),
    index('flight_status_idx').on(table.status),
    // A synced row is looked up by its uuid on every pull and every twin point (winglog-backend docs/plans/flight-test-findings-2026-11-13.md, D2).
    // Plain, not unique: other installs cannot be checked for a repeated uuid, and a unique index that failed to build would stop the app at launch.
    index('flight_uuid_idx').on(table.uuid)
  ]
)

// Local app settings — key/value so future milestones (map tile source, etc.) don't need
// a new migration per setting. Not an "account": nothing here leaves the machine.
export const appSetting = sqliteTable('app_setting', {
  key: text('key').primaryKey(),
  value: text('value').notNull()
})

// This database's own change counter for sync (winglog-backend docs/plans/sync-cursors.md). One entry per synced row, kept by triggers (the
// custom migration after this table's): every insert of a synced row, and every update that sets its updated_at, replaces the row's entry with
// a new, higher seq. A peer's cursor is a seq, never a time, so it can't skip a row the way a time taken from another clock could.
// `origin` is null for a change made here, or names the peer a row was applied from ('cloud', 'host', 'twin:<id>'), so a row is not sent back
// to the peer it came from, while a row that came from one peer is still sent on to another. `updated_at` stays what it always was: the
// last-write-wins clock that settles a conflict.
export const syncChange = sqliteTable(
  'sync_change',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    tableName: text('table_name').notNull(),
    uuid: text('uuid').notNull(),
    origin: text('origin')
  },
  (table) => [uniqueIndex('sync_change_table_uuid_idx').on(table.tableName, table.uuid)]
)

// A row from a peer refused only because its time is more than a day ahead of this computer's clock, kept to apply once the clock catches up,
// so a computer whose clock is slow does not pass a real edit over for good (winglog-backend's docs/plans/security-audit-v2.md, step 23).
// One per peer, table and row (the newest kept), and only so many per peer (sync-deferred-repo.ts).
export const syncDeferredRow = sqliteTable(
  'sync_deferred_row',
  {
    peer: text('peer').notNull(),
    tableName: text('table_name').notNull(),
    uuid: text('uuid').notNull(),
    updatedAt: text('updated_at').notNull(),
    data: text('data').notNull()
  },
  (table) => [uniqueIndex('sync_deferred_row_key_idx').on(table.peer, table.tableName, table.uuid)]
)

// A phone or tablet paired with the second-screen server (winglog-backend's docs/plans/lan-web-viewer.md). Only a SHA-256 hash of its
// token is stored, so a copy of the database can't be replayed against the server. Revoked rows are kept, with revoked_at set.
export const lanDevice = sqliteTable('lan_device', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  // What the device is: a second screen (a phone or tablet) or a twin (another WingLog, which may sync and send flight commands).
  kind: text('kind', { enum: ['screen', 'twin'] })
    .notNull()
    .default('screen'),
  createdAt: text('created_at').notNull(),
  lastSeenAt: text('last_seen_at'),
  revokedAt: text('revoked_at')
})

// A snapshot of a matched GSX ground-service receipt, taken at flight completion rather
// than read live from the folder — GSX's own admin UI can bulk-delete old receipts, so a
// Logbook that only ever reads the live folder would silently lose historical costs the
// day someone tidies up (docs/decisions.md, gsx-invoices entry). logoDataUri is stripped
// from receiptJson before storage — 16-30 KB of repeated base64 PNG nothing here renders.
export const flightInvoice = sqliteTable(
  'flight_invoice',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    flightId: integer('flight_id')
      .notNull()
      .references(() => flight.id),
    serviceGroup: text('service_group', { enum: ['catering', 'fuel', 'handling', 'passengerBus'] }).notNull(),
    receiptId: text('receipt_id').notNull(),
    issuedUtc: text('issued_utc').notNull(),
    icao: text('icao').notNull(),
    tail: text('tail').notNull(),
    operator: text('operator'),
    // USD equivalent GSX itself computed, for cross-currency totals — never re-derived from
    // the local-currency text, which isn't safely parseable (docs/gsx-notes.md).
    totalUsd: real('total_usd'),
    totalText: text('total_text'),
    sourceHtmlPath: text('source_html_path').notNull(),
    receiptJson: text('receipt_json').notNull(),
    // See aircraft.uuid's comment for why these are nullable rather than NOT NULL. No
    // createdAt column exists on this table to backfill updatedAt from — the migration
    // backfills it from the parent flight's createdAt instead, the closest real timestamp
    // available for a pre-existing receipt.
    uuid: text('uuid'),
    updatedAt: text('updated_at'),
    // Soft-delete tombstone, set by deleteFlight cascading from its parent flight — see
    // aircraft.deletedAt's comment for why. No standalone delete path exists for this table.
    deletedAt: text('deleted_at')
  },
  (table) => [
    index('flight_invoice_flight_id_idx').on(table.flightId),
    index('flight_invoice_uuid_idx').on(table.uuid)
  ]
)

// track_point per PLAN.md §5 — "keep sparse; this table gets big". FlightRecorder
// (src/main/tracking) downsamples cruise to ~15s intervals and writes every other phase
// at the sim feed's own 1 Hz, so a short flight is a few hundred rows, not tens of
// thousands. SI throughout per docs/decisions.md §5 — convert only at the UI layer.
export const trackPoint = sqliteTable(
  'track_point',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    flightId: integer('flight_id')
      .notNull()
      .references(() => flight.id),
    tsUtc: text('ts_utc').notNull(),
    latitude: real('latitude').notNull(),
    longitude: real('longitude').notNull(),
    altitudeM: real('altitude_m').notNull(),
    // Barometric altitude with the Kohlsman on standard (winglog-backend's docs/plans/
    // logbook-detail-improvements.md, Phase 3) — nullable, unlike every other telemetry
    // column here: existing rows predate this and stay null forever, nothing backfills them.
    // altitudeM (true/geometric) stays the source for everything geometric; this is read-only
    // display data, used above the OFP's transition altitude.
    pressureAltitudeM: real('pressure_altitude_m'),
    altitudeAglM: real('altitude_agl_m').notNull(),
    indicatedAirspeedMs: real('indicated_airspeed_ms').notNull(),
    // Default 0 only so ALTER TABLE ADD COLUMN can backfill pre-existing NOT NULL rows —
    // every new row from FlightRecorder.toTrackPoint always supplies a real value, same
    // pattern as gForce/windSpeedMs/windDirectionDeg below.
    machSpeed: real('mach_speed').notNull().default(0),
    groundSpeedMs: real('ground_speed_ms').notNull(),
    verticalSpeedMs: real('vertical_speed_ms').notNull(),
    headingTrueDeg: real('heading_true_deg').notNull(),
    pitchDeg: real('pitch_deg').notNull(),
    bankDeg: real('bank_deg').notNull(),
    phase: text('phase', {
      enum: [
        'preflight',
        'pushback',
        'taxi',
        'takeoff',
        'climb',
        'cruise',
        'descent',
        'approach',
        'landing',
        'shutdown'
      ]
    }).notNull(),
    onGround: integer('on_ground', { mode: 'boolean' }).notNull(),
    fuelKg: real('fuel_kg').notNull(),
    // Added for landing analysis (PLAN.md M6, docs/decisions.md) — already computed and
    // shown live (Track's telemetry overlay) from every tick, but discarded before this;
    // a landing record needs at least G-force and wind at the touchdown moment, and having
    // them on every point (not just the touchdown one) also lets a future wind/G trace be
    // plotted alongside the existing altitude/speed charts. Defaults exist only so SQLite's
    // ALTER TABLE ADD COLUMN can backfill pre-existing rows (a NOT NULL column added via
    // ALTER TABLE must have one) — every new row from FlightRecorder.toTrackPoint always
    // supplies real values explicitly, so these are never actually relied on going forward.
    gForce: real('g_force').notNull().default(1),
    windSpeedMs: real('wind_speed_ms').notNull().default(0),
    windDirectionDeg: real('wind_direction_deg').notNull().default(0),
    // Resume-track cleanup (winglog-backend's docs/plans/done/resume-track-cleanup.md) — marks
    // rather than deletes, so the raw samples stay available for re-running the cleanup after
    // a threshold change. Defaults exist only so ALTER TABLE ADD COLUMN can backfill
    // pre-existing rows (all as segment 0, sim rate 1x, nothing excluded — the only sane
    // reading of "no resume ever happened" for a flight recorded before this existed); every
    // new row from FlightRecorder.toTrackPoint always supplies real values explicitly.
    resumeSegment: integer('resume_segment').notNull().default(0),
    simRate: real('sim_rate').notNull().default(1),
    excludedReason: text('excluded_reason', { enum: ['resume-spurious', 'resume-superseded'] })
  },
  (table) => [index('track_point_flight_id_idx').on(table.flightId)]
)

// One row per touchdown — many per flight (winglog-backend's docs/plans/
// multiple-landings.md). Captured off the raw on-ground false->true transition directly
// (TrackingController), not the phase machine's descent -> landing edge, which has real
// holes for circuit flying (see that plan's "finding that changes the design"). SI
// throughout per docs/decisions.md §5. Runway fields are null when no matching runway end
// was found in resources/runways.csv (an unlisted airstrip, or a match outside the
// plausible heading tolerance) — a landing record without runway context is still worth
// having (touchdown rate, G, wind alone).
export const landing = sqliteTable(
  'landing',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    flightId: integer('flight_id')
      .notNull()
      .references(() => flight.id),
    // 1-based, per flight, in touchdown order — gives every landing a stable identity
    // (Logbook's "Landing 2") and, paired with flightId, a conflict target that keeps a
    // re-capture (a replay, a rescan) idempotent now that flightId alone isn't unique.
    // Default exists only so SQLite's ALTER TABLE ADD COLUMN can backfill every
    // pre-existing (necessarily single) landing as seq 1 — same pattern as
    // trackPoint.gForce etc. above; every new row from buildLandingRecord always supplies
    // a real value explicitly.
    seq: integer('seq').notNull().default(1),
    // The airport *this* touchdown happened at, resolved from position at capture time
    // (nearestAirport, airport-search.ts) — not assumed to be flight.arr_icao, which is
    // wrong the moment a flight touches down somewhere else (a circuit, a diversion, a
    // free flight with no filed arrival). Null when nothing vendored is in range.
    icao: text('icao'),
    touchdownTsUtc: text('touchdown_ts_utc').notNull(),
    verticalSpeedMs: real('vertical_speed_ms').notNull(),
    gForce: real('g_force').notNull(),
    pitchDeg: real('pitch_deg').notNull(),
    bankDeg: real('bank_deg').notNull(),
    headingTrueDeg: real('heading_true_deg').notNull(),
    indicatedAirspeedMs: real('indicated_airspeed_ms').notNull(),
    groundSpeedMs: real('ground_speed_ms').notNull(),
    windSpeedMs: real('wind_speed_ms').notNull(),
    windDirectionDeg: real('wind_direction_deg').notNull(),
    headwindMs: real('headwind_ms'),
    crosswindMs: real('crosswind_ms'),
    crabDeg: real('crab_deg'),
    runwayIdent: text('runway_ident'),
    distanceFromThresholdM: real('distance_from_threshold_m'),
    centrelineOffsetM: real('centreline_offset_m'),
    flapSetting: integer('flap_setting'),
    // 'derived' throughout — scripts/spike-landing.ts confirmed that MSFS 2024's
    // dedicated touchdown SimVars disagree with the derived value in trend, not just
    // magnitude, across a real bounce; nothing writes 'simvar'.
    touchdownSource: text('touchdown_source', { enum: ['simvar', 'derived'] })
      .notNull()
      .default('derived'),
    // Whose runway the position, offset and distance above were measured against: the sim's own (its cached facility data, which is
    // where the aircraft actually was) or the vendored OurAirports slice. Null for every landing recorded before this column, read as
    // 'database', which is what they were. A later lookup of the same runway (the score, the touchdown diagram) uses the same source.
    runwaySource: text('runway_source', { enum: ['database', 'sim'] }),
    // The landing's score as the sim PC worked it out (db/kept-landing-score.ts): the result, the runway figures and wake category it used,
    // and the score's version. Null means not worked out yet. Every device shows this and none works a score out to show it.
    scoreJson: text('score_json'),
    // See aircraft.uuid's comment for why these are nullable rather than NOT NULL. The
    // migration backfills updatedAt from touchdownTsUtc, the closest real timestamp
    // available for a pre-existing landing record.
    uuid: text('uuid'),
    updatedAt: text('updated_at'),
    // Soft-delete tombstone, set by deleteFlight cascading from its parent flight — see
    // aircraft.deletedAt's comment for why. No standalone delete path exists for this table.
    deletedAt: text('deleted_at'),
    // See aircraft.fieldTimes.
    fieldTimes: text('field_times')
  },
  (table) => [
    uniqueIndex('landing_flight_id_seq_idx').on(table.flightId, table.seq),
    index('landing_uuid_idx').on(table.uuid)
  ]
)

// Cached navdata for one airport, from src/main/navdata/'s NavdataProvider (Phase 3,
// winglog-backend's docs/plans/navdata-without-navigraph.md) — SimConnect Facilities is
// the only provider today, so there's no AIRAC package/subscription state to track; each
// table is simply replaced wholesale for an ICAO whenever navdata-repo.ts's
// replaceAirportNavdata re-fetches it. `source` stays a column (not hardcoded) so a future
// second provider (e.g. Navigraph, if credentials ever arrive) is a new value here, not a
// schema change. Never synced (no uuid/updatedAt) — purely a local cache of what the sim
// itself already has, cheap to lose and re-fetch.
export const navdataRunway = sqliteTable(
  'navdata_runway',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    icao: text('icao').notNull(),
    ident: text('ident').notNull(),
    headingTrueDeg: real('heading_true_deg').notNull(),
    lengthM: real('length_m').notNull(),
    widthM: real('width_m').notNull(),
    // Raw SimConnect surface-type integer, not yet mapped to a name — see facility-fields.ts.
    surface: integer('surface').notNull(),
    // This end's own threshold, derived from the RUNWAY record's centre ± length/2 along
    // heading (navdata-notes.md: RUNWAY.LATITUDE/LONGITUDE is the strip's centre, confirmed
    // live, not a threshold) — not the centre point itself.
    thresholdLat: real('threshold_lat').notNull(),
    thresholdLon: real('threshold_lon').notNull(),
    // How far along from the pavement end this end's landing threshold is, metres, read from the sim's own PRIMARY_THRESHOLD and
    // SECONDARY_THRESHOLD records (navdata-notes.md, 2026-10-17). Null = cached before it was fetched: such a cache is stale and is
    // fetched again the next time the airport is used, as hold-short points were.
    displacedThresholdM: real('displaced_threshold_m'),
    source: text('source', { enum: ['sim-facility'] }).notNull(),
    fetchedAt: text('fetched_at').notNull()
  },
  (table) => [index('navdata_runway_icao_idx').on(table.icao)]
)

// One row per (icao, kind, identifier), not per transition: runway and enroute-transition variation are independent axes on
// the same procedure, not row-multiplying dimensions (docs/navdata-notes.md): EGLL/VHHH's SIDs have exactly one runway
// transition each and no enroute transitions; VHHH's STARs can have several runway transitions and still none enroute.
// Both lists are kept as metadata here for filtering and listing; navdataProcedureLeg (below) holds the per-runway and
// per-transition leg data.
export const navdataProcedure = sqliteTable(
  'navdata_procedure',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    icao: text('icao').notNull(),
    kind: text('kind', { enum: ['sid', 'star', 'approach'] }).notNull(),
    // For 'sid'/'star', a raw SimConnect NAME. For 'approach', a constructed display label ("ILS 07C", "RNP Z 07R"):
    // approaches have no NAME field of their own, see facility-fields.ts's ParsedApproachHeader.
    identifier: text('identifier').notNull(),
    // JSON array of runway idents this procedure's RUNWAY_TRANSITION list names, e.g.
    // '["07L","07R"]' — null means no runway transitions were registered for it (applies to
    // any runway), not "applies to none". For 'approach', always a single-element array — an
    // approach belongs to exactly one runway.
    runwayIdentsJson: text('runway_idents_json'),
    // JSON array of this procedure's ENROUTE_TRANSITION names; null means none registered (EGLL and VHHH have none). For
    // 'approach', its APPROACH_TRANSITION names instead (e.g. '["LIMES","TD"]'): a transition's name is the fix a STAR hands
    // off at, the link used to auto-connect a chosen STAR onto a chosen approach.
    transitionNamesJson: text('transition_names_json'),
    source: text('source', { enum: ['sim-facility'] }).notNull(),
    fetchedAt: text('fetched_at').notNull()
  },
  (table) => [index('navdata_procedure_icao_kind_idx').on(table.icao, table.kind)]
)

// One row per leg. `runwayIdent`/`transitionName` are mutually exclusive: both null means a common leg (registered on the
// procedure itself, outside any transition; EGLL's STARs put all of theirs there); `runwayIdent` set means a leg nested
// inside that RUNWAY_TRANSITION (where EGLL/VHHH's SIDs and VHHH's STARs put theirs); `transitionName` set means a leg nested
// inside that ENROUTE_TRANSITION (a supported nesting, though no real procedure seen has one; docs/navdata-notes.md).
// A flyable path for a chosen (runway, transition) pair is, for a SID: that runway's legs + the common legs + that
// transition's legs (initial climb-out, shared body, exit transition). For a STAR it is the reverse: that transition's legs
// + the common legs + that runway's legs (entry, shared body, runway-specific final legs). A STAR assembled in departure
// order drew two spurious lines across a real arrival (docs/plans/star-leg-ordering.md, winglog-backend).
//
// For `kind: 'approach'`: `runwayIdent` is never set (an approach's one runway is on the procedure row); `transitionName`
// set means a leg inside that APPROACH_TRANSITION (the STAR-handoff/IAF entry legs); both null means the approach's own
// FINAL_APPROACH_LEG list. Order is the same as a STAR's: transition legs first, then the shared final segment.
//
// ARINC 424 repeats the boundary fix between adjacent groups (a transition's last leg is the same fix as the common
// route's first leg, or the common route's last leg the same as a runway transition's first, depending on direction), so a
// reader assembling the flyable path drops the duplicate at each boundary it crosses (listCachedProcedureLegs does this).
export const navdataProcedureLeg = sqliteTable(
  'navdata_procedure_leg',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    procedureId: integer('procedure_id')
      .notNull()
      .references(() => navdataProcedure.id),
    runwayIdent: text('runway_ident'),
    transitionName: text('transition_name'),
    seq: integer('seq').notNull(),
    type: integer('type').notNull(),
    fixIdent: text('fix_ident'),
    fixType: text('fix_type'),
    fixLatitude: real('fix_latitude').notNull(),
    fixLongitude: real('fix_longitude').notNull(),
    turnDirection: integer('turn_direction').notNull(),
    courseDeg: real('course_deg').notNull(),
    altitude1: real('altitude1').notNull(),
    altitude2: real('altitude2').notNull(),
    speedLimit: real('speed_limit').notNull(),
    // Metres; set on FC, FD, TF and CF legs (see ParsedLeg.routeDistanceM). Default 0 covers legs cached before this column
    // existed — they read as "no distance known" until refreshed.
    routeDistanceM: real('route_distance_m').notNull().default(0),
    // The leg's recommended navaid (ParsedLeg.originIdent), which an FD leg's DME is measured from. Null on legs cached before
    // these columns existed, which are fetched again (fdLegsLackNavaid); empty where the sim names none.
    originIdent: text('origin_ident'),
    originLatitude: real('origin_latitude'),
    originLongitude: real('origin_longitude')
  },
  (table) => [index('navdata_procedure_leg_procedure_id_idx').on(table.procedureId)]
)

// One row per taxi-network segment (a single TAXI_PATH record, resolved down to real lat/lon
// endpoints — see fetchTaxiNetwork in sim-facilities-fetch.ts). Deliberately flat, no separate
// points table: BIAS_X/BIAS_Z -> lat/lon conversion and NAME_INDEX -> name resolution both
// happen before a row is ever written, so a read is a plain SELECT, no join. Paths of TYPE 1, 2
// and 4 are kept (facility-fields.ts's TaxiPathType); listCachedTaxiSegments returns the drivable
// 1 and 4.
export const navdataTaxiSegment = sqliteTable(
  'navdata_taxi_segment',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    icao: text('icao').notNull(),
    startLat: real('start_lat').notNull(),
    startLon: real('start_lon').notNull(),
    endLat: real('end_lat').notNull(),
    endLon: real('end_lon').notNull(),
    name: text('name'),
    // Null = cached before hold-short points were fetched; hasCachedTaxiNetwork
    // treats such a cache as stale so it's re-fetched once, rather than silently lacking them.
    startHoldShort: integer('start_hold_short', { mode: 'boolean' }),
    endHoldShort: integer('end_hold_short', { mode: 'boolean' }),
    // Null = cached before the whole network was fetched in one request (taxi-network-as-flown.md), when only TYPE 1 and 4 were
    // kept: such a row is drivable, as it always was.
    pathType: integer('path_type'),
    widthM: real('width_m'),
    weight: integer('weight'),
    // A runway path's runway (TYPE 2 only); null on every other path.
    runwayNumber: integer('runway_number'),
    runwayDesignator: integer('runway_designator'),
    source: text('source', { enum: ['sim-facility'] }).notNull(),
    fetchedAt: text('fetched_at').notNull()
  },
  (table) => [index('navdata_taxi_segment_icao_idx').on(table.icao)]
)

// An airport's stands/gates from the sim (TAXI_PARKING, confirmed live — see
// sim-facilities-fetch.ts's fetchStands). Fetched on demand, replaced wholesale per airport.
export const navdataStand = sqliteTable(
  'navdata_stand',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    icao: text('icao').notNull(),
    /** As ATC says it: "N32", "79". */
    name: text('name').notNull(),
    nameCode: integer('name_code').notNull(),
    number: integer('number').notNull(),
    suffix: integer('suffix').notNull(),
    headingDeg: real('heading_deg').notNull(),
    lat: real('lat').notNull(),
    lon: real('lon').notNull(),
    fetchedAt: text('fetched_at').notNull()
  },
  (table) => [index('navdata_stand_icao_idx').on(table.icao)]
)
/**
 * A GSX routine, or a built-in routine the pilot deleted (winglog-backend's docs/plans/gsx-routines-sync.md). One row per routine, synced
 * like the logbook so a routine made or edited on one computer reaches the others. `uuid` is the routine's own id (letters, digits and
 * hyphens), or `hidden-<built-in id>` for a deleted built-in, so the same routine is the same row on every computer.
 */
export const gsxRoutine = sqliteTable('gsx_routine', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  uuid: text('uuid').notNull().unique(),
  kind: text('kind', { enum: ['routine', 'hidden'] }).notNull(),
  /** The routine as JSON (`GsxRoutine`); `{}` for a hidden built-in. */
  data: text('data').notNull(),
  updatedAt: text('updated_at').notNull(),
  /** Set when the routine is deleted; the row stays so the deletion reaches the other computers. */
  deletedAt: text('deleted_at')
})

/**
 * A flight planned ahead for an aircraft (docs/plans/virtual-airline.md, step 1): an intention that touches nothing until the pilot presses
 * Fly now. It has no airline of its own: the airline is its aircraft's. Whether it is waiting, in Dispatch or flying is worked out when read
 * from the flight `flightUuid` names, never stored. Synced field by field (field-units.ts).
 */
export const scheduledFlight = sqliteTable('scheduled_flight', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  uuid: text('uuid').notNull().unique(),
  aircraftId: integer('aircraft_id')
    .notNull()
    .references(() => aircraft.id),
  depIcao: text('dep_icao').notNull(),
  arrIcao: text('arr_icao').notNull(),
  /** The flight number alone, as Dispatch's field holds it ("02"), without the airline code. */
  flightNumber: text('flight_number'),
  /** When the flight is to leave the gate, ISO 8601 UTC. */
  scheduledOutUtc: text('scheduled_out_utc').notNull(),
  /** The uuid of the flight Dispatch saved for this row; null until then. A uuid, not an id, since ids differ between computers. */
  flightUuid: text('flight_uuid'),
  // See aircraft.fieldTimes.
  fieldTimes: text('field_times'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  /** Set when the flight is deleted, or flown: the row stays so that reaches the other computers. */
  deletedAt: text('deleted_at')
})
