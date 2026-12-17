"use strict";

// Smoke test end-to-end de notificaciones de seguridad contra los emuladores
// reales de Functions + RTDB (exports.deviceApi y
// exports.notifyClientSecurityEvent). Verifica que se decide notificar en
// los 4 caminos (evento del dispositivo, ignicion estando armado, alerta
// escrita por la app en eventos/, y armado/geocerca detectados por deviceApi
// en la telemetria), el watchdog programado (silencio estando armado,
// recuperacion, comando expirado), que un evento no-seguridad no notifica, y la regresion
// del 2026-09-23: la telemetria ya no borra systemMode ni los datos del
// propietario de dispositivos/{id}.
//
// No hay tokens FCM en el emulador, asi que se verifica via
// notifications_log (que se escribe igual con 0 destinatarios).
//
// Ejecutar via:
//   firebase emulators:exec --project demo-first-protection --only functions,database \
//     "node functions/test/emulator-notifications-smoke.js"
//
// El emulador no dispara solo las funciones programadas: el watchdog se
// llama directo (runSecurityWatchdog) con el Admin SDK contra el emulador de
// RTDB, con un `now` adelantado para simular el paso del tiempo.

const assert = require("node:assert/strict");
const { signBody, DEFAULT_DEVICE_SECRET } = require("../index.js");
const DB = "http://127.0.0.1:9000", NS = "?ns=demo-first-protection";
const FN = "http://127.0.0.1:5001/demo-first-protection/us-central1/deviceApi";
const H = { Authorization: "Bearer owner" };
const put = (p, v) => fetch(`${DB}/${p}.json${NS}`, { method: "PUT", headers: H, body: JSON.stringify(v) });
const patch = (p, v) => fetch(`${DB}/${p}.json${NS}`, { method: "PATCH", headers: H, body: JSON.stringify(v) });
const get = async (p) => (await fetch(`${DB}/${p}.json${NS}`, { headers: H })).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function signed(path, payload) {
  const ts = Math.floor(Date.now() / 1000), body = JSON.stringify(payload);
  return fetch(`${FN}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Device-Id": id, "X-Device-Timestamp": String(ts), "X-Device-Signature": signBody(body, ts, DEFAULT_DEVICE_SECRET) }, body });
}
const id = "GPS-E2E";
(async () => {
  for (let i = 0; i < 30; i++) { try { await fetch(FN, { method: "OPTIONS" }); break; } catch {} await sleep(1000); }
  // El emulador aplica firebase.json solo al namespace por defecto; la
  // funcion usa ns=demo-first-protection, asi que se cargan ahi (con el indice).
  const rules = require("fs").readFileSync(require("path").join(__dirname, "..", "..", "database.rules.json"), "utf8");
  assert.equal((await fetch(`${DB}/.settings/rules.json${NS}`, { method: "PUT", headers: H, body: rules })).status, 200);
  await put(`vehicles_meta/${id}`, { idPropietario: "owner1", alias: "Auto demo", patente: "AB-CD-12" });
  await put(`usuarios/owner1`, { role: "client" });
  await put(`dispositivos/${id}`, { systemMode: "armed", nombrePropietario: "Juan", geofence: { enabled: true, radiusMeters: 500 } });

  // 1. Telemetria ya no borra datos del nodo.
  assert.equal((await signed(`/api/v1/devices/${id}/telemetry`, { sequence: 1, timestamp: Math.floor(Date.now()/1000), location: { lat: -36.8, lng: -73, speedKmh: 0 } })).status, 200);
  const dev = await get(`dispositivos/${id}`);
  assert.equal(dev.systemMode, "armed"); assert.equal(dev.nombrePropietario, "Juan"); assert.equal(dev.latitud, -36.8);
  console.log("OK telemetria conserva systemMode/propietario/geofence");

  // 2. Evento de panico del dispositivo -> notifications_log.
  assert.equal((await signed(`/api/v1/devices/${id}/events`, { type: "panicButtonPressed", severity: "critical", timestamp: 1 })).status, 200);
  // 3. ignitionOn con sistema armado -> notifica (lee systemMode que antes se borraba).
  await signed(`/api/v1/devices/${id}/events`, { type: "ignitionOn", severity: "info", timestamp: 2 });
  // 4. Alerta escrita por la app en eventos/ -> trigger.
  await put(`eventos/${id}/evt1`, { tipo: "posibleAlejamientoVehiculo", distanciaMetros: 812, actorRole: "client", timestamp: 3 });
  await put(`eventos/${id}/evt2`, { tipo: "comandoRemoto", campo: "humo", valor: true, timestamp: 4 });

  let log = {};
  for (let i = 0; i < 20; i++) { log = (await get(`notifications_log/${id}`)) || {}; if (Object.keys(log).length >= 3) break; await sleep(1000); }
  await sleep(2000); log = (await get(`notifications_log/${id}`)) || {};
  const entries = Object.values(log).map((e) => `${e.source}:${e.type} -> "${e.title}" (dest=${e.recipients})`);
  console.log(entries.join("\n"));
  assert.deepEqual(Object.values(log).map((e) => e.type).sort(), ["ignitionWhileArmed", "panicButtonPressed", "posibleAlejamientoVehiculo"]);
  console.log("OK E2E notificaciones (dispositivo + app)");

  // 5. Armado + geocerca con centro: deviceApi detecta la salida sin app.
  //    1 lectura afuera no alerta; la 2a si; la 3a no repite.
  await patch(`dispositivos/${id}`, {
    armedAt: { lat: -36.8, lng: -73, timestamp: 111 },
    geofence: { enabled: true, centerLat: -36.8, centerLng: -73, radiusMeters: 500 },
  });
  const far = (sequence) => signed(`/api/v1/devices/${id}/telemetry`, { sequence, timestamp: Math.floor(Date.now()/1000), location: { lat: -36.79, lng: -73, speedKmh: 30, gpsFix: true, accuracyMeters: 8 } });
  assert.equal((await far(2)).status, 200);
  const afterOne = await get(`dispositivos/${id}/securityAlerts`);
  assert.equal(afterOne.armedMovement.outsideCount, 1); assert.equal(afterOne.armedMovement.active, false);
  assert.equal((await far(3)).status, 200);
  assert.equal((await far(4)).status, 200);
  const alerts = await get(`dispositivos/${id}/securityAlerts`);
  assert.equal(alerts.armedMovement.active, true); assert.equal(alerts.geofence.active, true);
  const backendEvents = Object.values((await get(`eventos/${id}`)) || {}).filter((e) => e.actorRole === "system");
  assert.deepEqual(backendEvents.map((e) => `${e.tipo}@${e.sequence}`).sort(), ["geocercaSobrepasada@3", "vehicleMovedWhileArmed@3"]);
  for (let i = 0; i < 20; i++) { log = (await get(`notifications_log/${id}`)) || {}; if (Object.keys(log).length >= 5) break; await sleep(1000); }
  await sleep(2000); log = (await get(`notifications_log/${id}`)) || {};
  console.log(Object.values(log).slice(3).map((e) => `${e.source}:${e.type} -> "${e.title}"`).join("\n"));
  assert.deepEqual(Object.values(log).map((e) => `${e.source}:${e.type}`).sort(), ["backend:geocercaSobrepasada", "backend:vehicleMovedWhileArmed", "client:posibleAlejamientoVehiculo", "device:ignitionWhileArmed", "device:panicButtonPressed"]);
  console.log("OK E2E alertas detectadas por deviceApi (una vez cada una, notificadas)");

  // 6. Watchdog: silencio estando armado -> alerta una vez -> vuelve a reportar.
  const admin = require("firebase-admin");
  const { runSecurityWatchdog } = require("../watchdog");
  const adminDb = admin
    .initializeApp({ projectId: "demo-first-protection", databaseURL: `${DB}?ns=demo-first-protection` }, "smoke")
    .database();
  const inFourMinutes = Date.now() + 4 * 60 * 1000;
  assert.deepEqual((await runSecurityWatchdog(adminDb, inFourMinutes)).silent, [id]);
  assert.deepEqual((await runSecurityWatchdog(adminDb, inFourMinutes + 60 * 1000)).silent, []);
  assert.equal((await get(`dispositivos/${id}/securityAlerts/silence/active`)), true);
  assert.equal((await far(5)).status, 200);
  assert.equal(await get(`dispositivos/${id}/securityAlerts/silence`), null);
  console.log("OK watchdog: silencio alertado una vez y cerrado al volver a reportar");

  // 7. Comando sin ACK: el trigger lo anota en command_watch y el watchdog lo expira.
  await put(`device_commands/${id}/cmdSinAck`, { type: "setActuator", target: "cortaCorriente", value: true, status: "pending", requestedBy: "owner1", requestedByRole: "client", createdAt: Date.now() - 120000, expiresAt: Date.now() - 60000 });
  let watched = null;
  for (let i = 0; i < 20; i++) { watched = await get(`command_watch/${id}__cmdSinAck`); if (watched) break; await sleep(500); }
  assert.ok(watched, "watchNewCommand no anoto el comando en command_watch");
  assert.deepEqual((await runSecurityWatchdog(adminDb)).expiredCommands, [`${id}/cmdSinAck`]);
  assert.equal(await get(`device_commands/${id}/cmdSinAck/status`), "expired");
  assert.equal(await get(`command_watch/${id}__cmdSinAck`), null);
  console.log("OK watchdog: comando sin ACK marcado expired y sacado del indice");

  const expectedTypes = ["backend:comandoExpirado", "backend:dispositivoSinSenalArmado", "backend:dispositivoVolvioAReportar", "backend:geocercaSobrepasada", "backend:vehicleMovedWhileArmed", "client:posibleAlejamientoVehiculo", "device:ignitionWhileArmed", "device:panicButtonPressed"];
  for (let i = 0; i < 20; i++) { log = (await get(`notifications_log/${id}`)) || {}; if (Object.keys(log).length >= expectedTypes.length) break; await sleep(1000); }
  await sleep(2000); log = (await get(`notifications_log/${id}`)) || {};
  console.log(Object.values(log).slice(5).map((e) => `${e.source}:${e.type} -> "${e.title}" | ${e.body}`).join("\n"));
  assert.deepEqual(Object.values(log).map((e) => `${e.source}:${e.type}`).sort(), expectedTypes);
  console.log("OK E2E watchdog notificado (silencio, recuperacion, comando expirado)");

  // 8. Reinicio del dispositivo: sequence vuelve a 1 con hora actual -> se procesa.
  assert.equal((await signed(`/api/v1/devices/${id}/telemetry`, { sequence: 1, timestamp: Math.floor(Date.now()/1000) + 1, location: { lat: -36.81, lng: -73, speedKmh: 0, gpsFix: true } })).status, 200);
  assert.equal(await get(`dispositivos/${id}/latitud`), -36.81);
  console.log("OK telemetria tras reinicio del dispositivo (sequence=1) se procesa");
  await admin.app("smoke").delete();
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
