"use strict";

// Deteccion de alertas de seguridad a partir de la telemetria del
// dispositivo: movimiento estando armado y salida de geocerca. Antes las
// calculaba la app (VehiculoController) y solo funcionaban con la app
// abierta; aca corren en cada telemetria que llega a deviceApi, este o no
// el telefono del dueño conectado (docs/plan-de-trabajo.md, 2026-09-23).
// Tambien el silencio estando armado (la *falta* de telemetria), que revisa
// el watchdog programado (watchdog.js), y su cierre cuando vuelve a reportar.
//
// El alejamiento usuario-vehiculo (`posibleAlejamientoVehiculo`) NO se
// evalua aca: depende de `usuarios/{uid}/liveLocation`, que solo se
// actualiza con la app abierta — con una ubicacion vieja del telefono cada
// salida en auto del dueño se veria como un robo.
//
// `evaluateSecurity` es pura (sin DB) para poder testearla directo. El
// estado entre telemetrias (`securityAlerts`) se guarda en
// `dispositivos/{deviceId}/securityAlerts`, que la app ya escucha para los
// banners y que el cliente no puede escribir (sin regla de escritura).

/// Espejo del radio que usaba la app (`_armedRadiusMeters`), dentro del
/// rango sugerido en docs/physical-device-integration.md (80 a 150 m).
const ARMED_RADIUS_METERS = 100;

/// Lecturas seguidas fuera de la zona antes de alertar. Filtra un salto
/// aislado del GPS (tipico estacionado bajo techo) a costa de un intervalo
/// de telemetria de latencia.
const CONSECUTIVE_READINGS_TO_ALERT = 2;

/// Una alerta activa solo se "rearma" (puede volver a disparar) cuando el
/// vehiculo vuelve a estar bien adentro: por debajo de esta fraccion del
/// radio. Evita alertas repetidas si queda estacionado justo en el borde.
const REARM_RADIUS_FRACTION = 0.8;

/// Sin telemetria por mas de esto estando armado = posible sabotaje
/// (desconexion, inhibidor, equipo arrancado). Tope del rango sugerido en
/// docs/physical-device-integration.md (`heartbeatTimeoutSeconds`: 60 a
/// 180 s): con LTE Cat-1 en estacionamientos subterraneos hay cortes
/// normales de 1-2 min. Pendiente de confirmar con el cliente. Requiere que
/// el firmware mande heartbeat estando armado mas seguido que esto (ver
/// docs/device-api-contract.md, "Frecuencia De Telemetria").
const SILENCE_TIMEOUT_MS = 3 * 60 * 1000;

const EARTH_RADIUS_METERS = 6371000;

function distanceMeters(latA, lngA, latB, lngB) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(latB - latA);
  const dLng = toRad(lngB - lngA);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(latA)) * Math.cos(toRad(latB)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/// Un paso de la maquina de estados de una zona (armado o geocerca).
/// `reading` es null si la lectura no sirve para decidir (sin fix, o con
/// precision peor que el radio): no cuenta como afuera ni como adentro.
function stepZone(previous, zone, reading, now) {
  const base =
    previous && previous.configKey === zone.configKey
      ? previous
      : { configKey: zone.configKey, outsideCount: 0, active: false };
  const state = { ...base, ...zone.extra };

  if (!reading || (isFiniteNumber(reading.accuracyMeters) && reading.accuracyMeters > zone.radiusMeters)) {
    return { state, alert: null };
  }

  const distance = distanceMeters(reading.lat, reading.lng, zone.centerLat, zone.centerLng);

  if (distance > zone.radiusMeters) {
    const outsideCount = base.outsideCount + 1;
    if (!base.active && outsideCount >= CONSECUTIVE_READINGS_TO_ALERT) {
      return {
        state: { ...state, outsideCount, active: true, activeSince: now },
        alert: { distanciaMetros: Math.round(distance) },
      };
    }
    return { state: { ...state, outsideCount }, alert: null };
  }

  if (distance < zone.radiusMeters * REARM_RADIUS_FRACTION) {
    const { activeSince, ...rest } = state;
    return { state: { ...rest, outsideCount: 0, active: false }, alert: null };
  }

  // Entre el 80% y el 100% del radio: corta la racha de lecturas afuera,
  // pero una alerta ya activa se mantiene.
  return { state: { ...state, outsideCount: 0 }, alert: null };
}

function usableReading(location) {
  if (!location || location.gpsFix === false) return null;
  const lat = Number(location.lat);
  const lng = Number(location.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  const accuracy = Number(location.accuracyMeters);
  return { lat, lng, accuracyMeters: Number.isFinite(accuracy) ? accuracy : undefined };
}

function armedZone(deviceState) {
  const armedAt = deviceState && deviceState.armedAt;
  if (!deviceState || deviceState.systemMode !== "armed" || !armedAt) return null;
  const lat = Number(armedAt.lat);
  const lng = Number(armedAt.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  // `armedAtTimestamp` queda guardado en el estado para que la app pueda
  // descartar una alerta de un armado anterior mientras llega la siguiente
  // telemetria (que la reinicia por cambio de configKey).
  const armedAtTimestamp = armedAt.timestamp === undefined ? null : armedAt.timestamp;
  return {
    configKey: `${armedAtTimestamp}:${lat},${lng}`,
    centerLat: lat,
    centerLng: lng,
    radiusMeters: ARMED_RADIUS_METERS,
    extra: { armedAtTimestamp },
  };
}

function geofenceZone(deviceState) {
  const geofence = deviceState && deviceState.geofence;
  if (!geofence || geofence.enabled !== true) return null;
  const lat = Number(geofence.centerLat);
  const lng = Number(geofence.centerLng);
  const radius = Number(geofence.radiusMeters);
  if (geofence.centerLat == null || geofence.centerLng == null) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(radius) || radius <= 0) return null;
  return {
    configKey: `${lat},${lng},${radius}`,
    centerLat: lat,
    centerLng: lng,
    radiusMeters: radius,
    extra: {},
  };
}

function minutesBetween(from, to) {
  return Math.max(1, Math.round((to - from) / 60000));
}

/// `deviceState` es `dispositivos/{deviceId}` (config de armado/geocerca),
/// `location` el `telemetry.location` recien llegado, `previous` el
/// `securityAlerts` guardado. Devuelve el nuevo `securityAlerts` y los
/// eventos a registrar en `eventos/{deviceId}`, con el mismo `tipo` que
/// escribia la app para que el historial y las notificaciones no cambien.
///
/// `lastTelemetryAt` queda dentro de `securityAlerts` (y no se lee de
/// `lastSeenAt`) para que el watchdog de silencio lo vea en la misma
/// transaccion y no pueda alertar justo cuando el dispositivo volvio.
function evaluateSecurity(deviceState, location, previous, now = Date.now()) {
  const reading = usableReading(location);
  const prev = previous || {};
  const alerts = { lastTelemetryAt: now };
  const events = [];

  // Cualquier telemetria cierra un silencio: el dispositivo volvio.
  if (prev.silence && prev.silence.active) {
    events.push({
      tipo: "dispositivoVolvioAReportar",
      minutosSinSenal: minutesBetween(prev.silence.since, now),
    });
  }

  const armed = armedZone(deviceState);
  if (armed) {
    const { state, alert } = stepZone(prev.armedMovement, armed, reading, now);
    alerts.armedMovement = state;
    if (alert) events.push({ tipo: "vehicleMovedWhileArmed", ...alert });
  }

  const geofence = geofenceZone(deviceState);
  if (geofence) {
    const { state, alert } = stepZone(prev.geofence, geofence, reading, now);
    alerts.geofence = state;
    if (alert) events.push({ tipo: "geocercaSobrepasada", ...alert, radioMetros: geofence.radiusMeters });
  }

  return { alerts, events };
}

/// Paso del watchdog programado para un dispositivo. `current` es su
/// `securityAlerts`. Devuelve `null` si no hay que cambiar nada, o el nuevo
/// `securityAlerts` y el evento a registrar. Solo aplica estando armado:
/// sin armar, un auto en un subterraneo generaria ruido constante (el panel
/// ya muestra "offline" al staff).
function evaluateSilence(deviceState, current, now = Date.now()) {
  if (!deviceState || deviceState.systemMode !== "armed") return null;
  const alerts = current || {};
  if (alerts.silence && alerts.silence.active) return null;

  // Se cuenta desde lo mas reciente entre el ultimo reporte y el momento de
  // armar: armar un equipo que ya estaba callado no alerta de inmediato.
  const armedAt = deviceState.armedAt || {};
  const baseline = Math.max(
    Number(alerts.lastTelemetryAt) || 0,
    Number(deviceState.lastSeenAt) || 0,
    Number(armedAt.timestamp) || 0,
  );
  if (!baseline || now - baseline < SILENCE_TIMEOUT_MS) return null;

  const event = { tipo: "dispositivoSinSenalArmado", minutosSinSenal: minutesBetween(baseline, now) };
  const lat = Number(deviceState.latitud);
  const lng = Number(deviceState.longitud);
  if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) {
    event.lat = lat;
    event.lng = lng;
  }
  return {
    alerts: { ...alerts, silence: { active: true, since: baseline, alertedAt: now } },
    event,
  };
}

/// Registra en `eventos/` con el mismo formato que los que escribia la app:
/// el historial del cliente los muestra y el trigger notifyClientSecurityEvent
/// manda la push. `extra` son campos propios del origen (ej. `sequence`).
async function pushSystemEvents(db, deviceId, events, now, extra = {}) {
  for (const event of events) {
    await db.ref(`eventos/${deviceId}`).push({
      ...event,
      ...extra,
      actorUid: "deviceApi",
      actorRole: "system",
      timestamp: now,
    });
  }
}

/// Aplica `evaluateSecurity` contra la DB real. El estado se actualiza en
/// una transaccion para que dos telemetrias procesadas a la vez (reintento
/// del STM en otra instancia de la funcion) no disparen la misma alerta dos
/// veces. La config de armado/geocerca se lee afuera: si cambia justo en
/// medio, la siguiente telemetria lo corrige.
async function recordSecurityEvaluation(db, deviceId, telemetry, now = Date.now()) {
  const deviceState = (await db.ref(`dispositivos/${deviceId}`).get()).val();
  if (!deviceState) return [];

  let events = [];
  const result = await db.ref(`dispositivos/${deviceId}/securityAlerts`).transaction((current) => {
    const evaluation = evaluateSecurity(deviceState, telemetry.location, current, now);
    events = evaluation.events;
    return evaluation.alerts;
  });
  if (!result.committed || !events.length) return [];

  await pushSystemEvents(db, deviceId, events, now, { sequence: telemetry.sequence });
  return events;
}

/// Revisa los dispositivos armados y alerta los que llevan mas de
/// SILENCE_TIMEOUT_MS sin reportar. La consulta por `systemMode` necesita
/// `.indexOn` en `dispositivos` (database.rules.json).
async function checkSilentDevices(db, now = Date.now()) {
  const snapshot = await db.ref("dispositivos").orderByChild("systemMode").equalTo("armed").get();
  const armed = snapshot.val() || {};
  const alerted = [];

  for (const [deviceId, deviceState] of Object.entries(armed)) {
    let event = null;
    const result = await db.ref(`dispositivos/${deviceId}/securityAlerts`).transaction((current) => {
      const evaluation = evaluateSilence(deviceState, current, now);
      event = evaluation && evaluation.event;
      return evaluation ? evaluation.alerts : undefined;
    });
    if (result.committed && event) {
      await pushSystemEvents(db, deviceId, [event], now);
      alerted.push(deviceId);
    }
  }
  return alerted;
}

module.exports = {
  ARMED_RADIUS_METERS,
  CONSECUTIVE_READINGS_TO_ALERT,
  REARM_RADIUS_FRACTION,
  SILENCE_TIMEOUT_MS,
  distanceMeters,
  evaluateSecurity,
  evaluateSilence,
  recordSecurityEvaluation,
  checkSilentDevices,
  pushSystemEvents,
};
