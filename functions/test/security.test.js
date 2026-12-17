"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  ARMED_RADIUS_METERS,
  SILENCE_TIMEOUT_MS,
  distanceMeters,
  evaluateSecurity,
  evaluateSilence,
  recordSecurityEvaluation,
  checkSilentDevices,
} = require("../security");
const { fakeDb } = require("./helpers/fake-db");

const CENTER = { lat: -36.82699, lng: -73.04977 };
const METERS_PER_DEG_LAT = 111194.9;

/// Posicion `meters` al norte del centro.
function north(meters, extra = {}) {
  return { lat: CENTER.lat + meters / METERS_PER_DEG_LAT, lng: CENTER.lng, gpsFix: true, ...extra };
}

const armedState = (timestamp = 1000) => ({
  systemMode: "armed",
  armedAt: { lat: CENTER.lat, lng: CENTER.lng, timestamp },
});
const geofenceState = (radiusMeters = 500, extra = {}) => ({
  geofence: { enabled: true, centerLat: CENTER.lat, centerLng: CENTER.lng, radiusMeters, ...extra },
});

/// Corre una secuencia de lecturas y devuelve los eventos de cada paso.
function run(deviceState, locations, previous = null) {
  let alerts = previous;
  const steps = [];
  for (const [index, location] of locations.entries()) {
    const result = evaluateSecurity(deviceState, location, alerts, 1000 + index);
    alerts = result.alerts;
    steps.push(result.events);
  }
  return { alerts, steps };
}

test("distanceMeters: coincide con la distancia construida al norte", () => {
  const point = north(250);
  assert.ok(Math.abs(distanceMeters(CENTER.lat, CENTER.lng, point.lat, point.lng) - 250) < 0.5);
});

test("sin armado ni geocerca solo se registra la hora de la telemetria", () => {
  assert.deepEqual(evaluateSecurity({ systemMode: "normal" }, north(5000), null, 42), {
    alerts: { lastTelemetryAt: 42 },
    events: [],
  });
  assert.deepEqual(evaluateSecurity(null, north(5000), null, 42).events, []);
});

test("armado: una sola lectura afuera (salto del GPS) no alerta", () => {
  const { steps, alerts } = run(armedState(), [north(10), north(300), north(10)]);
  assert.deepEqual(steps, [[], [], []]);
  assert.equal(alerts.armedMovement.active, false);
});

test("armado: dos lecturas seguidas afuera alertan una sola vez mientras siga afuera", () => {
  const { steps, alerts } = run(armedState(), [north(150), north(200), north(400), north(900)]);
  assert.equal(steps[0].length, 0);
  assert.equal(steps[1].length, 1);
  assert.equal(steps[1][0].tipo, "vehicleMovedWhileArmed");
  assert.equal(steps[1][0].distanciaMetros, 200);
  assert.deepEqual(steps.slice(2), [[], []]);
  assert.equal(alerts.armedMovement.active, true);
  assert.equal(alerts.armedMovement.armedAtTimestamp, 1000);
});

test("armado: una lectura entre 80% y 100% del radio corta la racha", () => {
  const { steps } = run(armedState(), [north(150), north(90), north(150)]);
  assert.deepEqual(steps, [[], [], []]);
});

test("armado: con alerta activa, volver al borde no rearma; volver bien adentro si", () => {
  const { steps } = run(armedState(), [
    north(150), north(150), // alerta
    north(90), north(150), north(150), // borde: sigue activa, no re-alerta
    north(50), north(150), north(150), // adentro: se rearma y vuelve a alertar
  ]);
  assert.deepEqual(steps.map((events) => events.length), [0, 1, 0, 0, 0, 0, 0, 1]);
});

test("armado: re-armar en otro momento reinicia el estado aunque hubiera una alerta activa", () => {
  const first = run(armedState(1000), [north(150), north(150)]);
  assert.equal(first.alerts.armedMovement.active, true);
  const second = run(armedState(2000), [north(150)], first.alerts);
  assert.equal(second.alerts.armedMovement.active, false);
  assert.equal(second.alerts.armedMovement.outsideCount, 1);
  assert.equal(second.alerts.armedMovement.armedAtTimestamp, 2000);
});

test("armado: desarmar borra su estado", () => {
  const armed = run(armedState(), [north(150), north(150)]);
  const disarmed = evaluateSecurity({ systemMode: "normal", armedAt: null }, north(150), armed.alerts);
  assert.equal(disarmed.alerts.armedMovement, undefined);
});

test("lecturas sin fix, en 0,0 o con precision peor que el radio no cuentan ni reinician", () => {
  const { steps, alerts } = run(armedState(), [
    north(150),
    north(5000, { gpsFix: false }),
    { lat: 0, lng: 0 },
    north(150, { accuracyMeters: ARMED_RADIUS_METERS + 1 }),
    north(150),
  ]);
  assert.deepEqual(steps.map((events) => events.length), [0, 0, 0, 0, 1]);
  assert.equal(alerts.armedMovement.active, true);
});

test("geocerca: alerta con distancia y radio, independiente del modo armado", () => {
  const { steps } = run(geofenceState(500), [north(600), north(700)]);
  assert.deepEqual(steps[1], [{ tipo: "geocercaSobrepasada", distanciaMetros: 700, radioMetros: 500 }]);
});

test("geocerca: desactivada o sin centro no se evalua", () => {
  assert.equal(evaluateSecurity(geofenceState(500, { enabled: false }), north(900), null).alerts.geofence, undefined);
  assert.equal(
    evaluateSecurity({ geofence: { enabled: true, radiusMeters: 500 } }, north(900), null).alerts.geofence,
    undefined,
  );
});

test("geocerca: cambiar el radio reinicia el estado", () => {
  const first = run(geofenceState(500), [north(600), north(600)]);
  assert.equal(first.alerts.geofence.active, true);
  const second = run(geofenceState(1000), [north(600)], first.alerts);
  assert.equal(second.alerts.geofence.active, false);
});

test("armado y geocerca a la vez generan un evento cada uno", () => {
  const state = { ...armedState(), ...geofenceState(500) };
  const { steps, alerts } = run(state, [north(700), north(700)]);
  assert.deepEqual(steps[1].map((event) => event.tipo).sort(), ["geocercaSobrepasada", "vehicleMovedWhileArmed"]);
  assert.equal(alerts.armedMovement.active, true);
  assert.equal(alerts.geofence.active, true);
});

test("recordSecurityEvaluation: persiste el estado y escribe el evento en eventos/ una sola vez", async () => {
  const db = fakeDb({ dispositivos: { "GPS-1": { ...armedState(), latitud: CENTER.lat } } });

  assert.deepEqual(await recordSecurityEvaluation(db, "GPS-1", { sequence: 1, location: north(150) }, 5000), []);
  assert.equal(db.data.dispositivos["GPS-1"].securityAlerts.armedMovement.outsideCount, 1);

  const events = await recordSecurityEvaluation(db, "GPS-1", { sequence: 2, location: north(160) }, 6000);
  assert.equal(events.length, 1);
  await recordSecurityEvaluation(db, "GPS-1", { sequence: 3, location: north(170) }, 7000);

  const eventos = Object.values(db.data.eventos["GPS-1"]);
  assert.equal(eventos.length, 1);
  assert.deepEqual(eventos[0], {
    tipo: "vehicleMovedWhileArmed",
    distanciaMetros: 160,
    actorUid: "deviceApi",
    actorRole: "system",
    sequence: 2,
    timestamp: 6000,
  });
  assert.equal(db.data.dispositivos["GPS-1"].securityAlerts.armedMovement.activeSince, 6000);
});

test("recordSecurityEvaluation: dispositivo inexistente no escribe nada", async () => {
  const db = fakeDb({});
  assert.deepEqual(await recordSecurityEvaluation(db, "GPS-X", { sequence: 1, location: north(150) }), []);
  assert.deepEqual(db.data, {});
});

// --- Silencio estando armado ---

const MIN = 60 * 1000;
const T0 = 1_700_000_000_000;
const armedSilent = (overrides = {}) => ({
  systemMode: "armed",
  armedAt: { lat: CENTER.lat, lng: CENTER.lng, timestamp: T0 },
  lastSeenAt: T0,
  latitud: CENTER.lat,
  longitud: CENTER.lng,
  ...overrides,
});

test("silencio: el timeout es de 3 minutos", () => {
  assert.equal(SILENCE_TIMEOUT_MS, 3 * MIN);
});

test("silencio: antes del timeout no alerta; pasado el timeout alerta con ultima ubicacion", () => {
  assert.equal(evaluateSilence(armedSilent(), null, T0 + 3 * MIN - 1), null);
  const result = evaluateSilence(armedSilent(), null, T0 + 4 * MIN);
  assert.deepEqual(result.event, {
    tipo: "dispositivoSinSenalArmado",
    minutosSinSenal: 4,
    lat: CENTER.lat,
    lng: CENTER.lng,
  });
  assert.deepEqual(result.alerts.silence, { active: true, since: T0, alertedAt: T0 + 4 * MIN });
});

test("silencio: una alerta activa no se repite", () => {
  const first = evaluateSilence(armedSilent(), null, T0 + 4 * MIN);
  assert.equal(evaluateSilence(armedSilent(), first.alerts, T0 + 10 * MIN), null);
});

test("silencio: sin armar nunca alerta", () => {
  assert.equal(evaluateSilence(armedSilent({ systemMode: "normal" }), null, T0 + 60 * MIN), null);
});

test("silencio: se cuenta desde que se armo si el equipo ya estaba callado", () => {
  const state = armedSilent({ lastSeenAt: T0 - 60 * MIN });
  assert.equal(evaluateSilence(state, null, T0 + 2 * MIN), null);
  assert.equal(evaluateSilence(state, null, T0 + 3 * MIN + 1).event.minutosSinSenal, 3);
});

test("silencio: lastTelemetryAt de securityAlerts cuenta aunque lastSeenAt este viejo", () => {
  const current = { lastTelemetryAt: T0 + 5 * MIN };
  assert.equal(evaluateSilence(armedSilent(), current, T0 + 6 * MIN), null);
});

test("silencio: sin ninguna referencia de tiempo no alerta", () => {
  assert.equal(evaluateSilence({ systemMode: "armed" }, null, T0), null);
});

test("silencio: sin posicion valida alerta igual, sin lat/lng", () => {
  const result = evaluateSilence(armedSilent({ latitud: 0, longitud: 0 }), null, T0 + 4 * MIN);
  assert.equal(result.event.lat, undefined);
});

test("silencio: la siguiente telemetria lo cierra y avisa que volvio, conservando el resto", () => {
  const silent = evaluateSilence({ ...armedSilent(), ...geofenceState(500) }, null, T0 + 4 * MIN);
  const back = evaluateSecurity({ ...armedSilent(), ...geofenceState(500) }, north(10), silent.alerts, T0 + 9 * MIN);
  assert.deepEqual(back.events, [{ tipo: "dispositivoVolvioAReportar", minutosSinSenal: 9 }]);
  assert.equal(back.alerts.silence, undefined);
  assert.equal(back.alerts.lastTelemetryAt, T0 + 9 * MIN);
  assert.ok(back.alerts.armedMovement);
});

test("checkSilentDevices: alerta solo armados en silencio, una vez, y escribe en eventos/", async () => {
  const db = fakeDb({
    dispositivos: {
      "GPS-SILENCIO": armedSilent(),
      "GPS-REPORTANDO": armedSilent({ lastSeenAt: T0 + 9 * MIN }),
      "GPS-DESARMADO": armedSilent({ systemMode: "normal" }),
    },
  });

  assert.deepEqual(await checkSilentDevices(db, T0 + 10 * MIN), ["GPS-SILENCIO"]);
  assert.deepEqual(await checkSilentDevices(db, T0 + 11 * MIN), []);

  const eventos = Object.values(db.data.eventos["GPS-SILENCIO"]);
  assert.equal(eventos.length, 1);
  assert.equal(eventos[0].tipo, "dispositivoSinSenalArmado");
  assert.equal(eventos[0].minutosSinSenal, 10);
  assert.equal(eventos[0].actorRole, "system");
  assert.equal(db.data.eventos["GPS-REPORTANDO"], undefined);
  assert.equal(db.data.dispositivos["GPS-SILENCIO"].securityAlerts.silence.active, true);
});

test("recordSecurityEvaluation: al volver a reportar registra dispositivoVolvioAReportar", async () => {
  const db = fakeDb({ dispositivos: { "GPS-1": armedSilent() } });
  await checkSilentDevices(db, T0 + 5 * MIN);
  const events = await recordSecurityEvaluation(db, "GPS-1", { sequence: 9, location: north(5) }, T0 + 7 * MIN);
  assert.deepEqual(events, [{ tipo: "dispositivoVolvioAReportar", minutosSinSenal: 7 }]);
  assert.equal(db.data.dispositivos["GPS-1"].securityAlerts.silence, undefined);
  assert.equal(Object.keys(db.data.eventos["GPS-1"]).length, 2);
});
