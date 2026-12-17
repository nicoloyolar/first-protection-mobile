"use strict";

// Notificaciones push de seguridad (docs/plan-de-trabajo.md, seccion 10,
// punto 0): se notifica EXCLUSIVAMENTE lo de seguridad, pero absolutamente
// todo dentro de esa categoria — cero telemetria rutinaria, cero eventos de
// seguridad silenciosos.
//
// Las funciones classify* son puras (sin DB ni FCM) para poder testearlas
// directo: reciben el evento tal como se guarda en RTDB y devuelven
// `{ type, title, body }` si hay que notificar, o `null` si no.

// Eventos en `eventos/{deviceId}` (esquema legacy, campo `tipo`): el
// alejamiento lo escribe la app (database_service.dart,
// registrarAlertaProximidad); geocerca y movimiento estando armado los
// escribe deviceApi (security.js); silencio y comandos expirados, el
// watchdog programado (watchdog.js). Un builder que devuelve null = no se
// notifica.
const CLIENT_SECURITY_EVENTS = {
  posibleAlejamientoVehiculo: (evento) => ({
    title: "Posible robo: el vehículo se aleja",
    body: withMeters(
      "El vehículo está en movimiento y lejos de tu teléfono",
      evento.distanciaMetros,
      "de distancia",
    ),
  }),
  vehicleMovedWhileArmed: (evento) => ({
    title: "Vehículo se movió estando armado",
    body: withMeters(
      "El vehículo se desplazó desde donde quedó estacionado",
      evento.distanciaMetros,
      "desde el punto de armado",
    ),
  }),
  geocercaSobrepasada: (evento) => ({
    title: "El vehículo salió de la geocerca",
    body: withMeters("El vehículo está fuera de la zona configurada", evento.distanciaMetros, "del centro"),
  }),
  dispositivoSinSenalArmado: (evento) => ({
    title: "Sin señal del vehículo estando armado",
    body: [
      `El dispositivo dejó de reportar hace ${withMinutes(evento.minutosSinSenal)}. Posible desconexión o sabotaje.`,
      lastKnownLocation(evento),
    ]
      .filter(Boolean)
      .join(" "),
  }),
  dispositivoVolvioAReportar: (evento) => ({
    title: "El dispositivo volvió a reportar",
    body: `Se recuperó la señal tras ${withMinutes(evento.minutosSinSenal)} sin reportes`,
  }),
  // Solo actuadores fisicos (checklist item 1), igual que los ACK.
  comandoExpirado: (evento) => {
    const label = COMMAND_LABELS[evento.target];
    if (!label) return null;
    const action = evento.valor ? "activar" : "desactivar";
    const detail =
      evento.estadoPrevio === "received"
        ? "El dispositivo lo recibió pero no confirmó si lo ejecutó"
        : "El dispositivo no lo recibió a tiempo";
    return { title: `${label}: comando sin confirmar`, body: `${detail} (${action}).` };
  },
};

// Eventos reportados por el dispositivo via POST /events (esquema nuevo,
// campo `type`). Catalogo en docs/device-api-contract.md.
const DEVICE_SECURITY_EVENTS = {
  panicButtonPressed: { title: "Botón de pánico presionado", body: "Se presionó el botón físico del vehículo" },
  vehicleMovedWhileArmed: {
    title: "Vehículo se movió estando armado",
    body: "El dispositivo detectó movimiento con el sistema armado",
  },
  tamperDetected: { title: "Posible manipulación del dispositivo", body: "El dispositivo reportó manipulación o apertura" },
  gpsLost: { title: "Señal GPS perdida", body: "El dispositivo dejó de recibir posición GPS" },
  powerDisconnected: {
    title: "Alimentación desconectada",
    body: "El dispositivo perdió la alimentación del vehículo",
  },
};

// Comandos cuyo resultado (ACK) siempre se notifica: son los actuadores
// fisicos, ver checklist item 1.
const COMMAND_LABELS = {
  cortaCorriente: "Corte de corriente",
  humo: "Humo",
  sirena: "Sirena",
  protocoloActivo: "Protocolo de emergencia",
};

function withMinutes(minutes) {
  const value = Math.max(1, Math.round(Number(minutes) || 0));
  return value === 1 ? "1 minuto" : `${value} minutos`;
}

function lastKnownLocation(evento) {
  const lat = Number(evento.lat);
  const lng = Number(evento.lng);
  if (evento.lat == null || evento.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return "";
  return `Última ubicación conocida: ${lat.toFixed(5)}, ${lng.toFixed(5)}.`;
}

function withMeters(text, meters, suffix) {
  const value = Number(meters);
  if (!Number.isFinite(value) || value <= 0) return text;
  return `${text} (${Math.round(value)} m ${suffix})`;
}

function classifyClientEvent(evento) {
  if (!evento || typeof evento !== "object") return null;
  const build = CLIENT_SECURITY_EVENTS[evento.tipo];
  const built = build && build(evento);
  if (!built) return null;
  return { type: evento.tipo, ...built };
}

/// `deviceState` es `dispositivos/{deviceId}` al momento del evento (puede
/// ser null). Solo se usa para `ignitionOn`, que es de seguridad unicamente
/// si el sistema esta armado (checklist item 11).
function classifyDeviceEvent(event, deviceState) {
  if (!event || typeof event !== "object" || !event.type) return null;
  if (event.type === "heartbeat" || event.type === "commandAck") return null;

  const known = DEVICE_SECURITY_EVENTS[event.type];
  if (known) return { type: event.type, ...known };

  if (event.type === "ignitionOn" && deviceState && deviceState.systemMode === "armed") {
    return {
      type: "ignitionWhileArmed",
      title: "Encendido con el sistema armado",
      body: "Alguien encendió el vehículo mientras estaba armado",
    };
  }

  // Red de seguridad para "cero eventos de seguridad silenciosos": cualquier
  // evento que el firmware marque como critico se notifica aunque todavia no
  // tenga texto propio aca (ej. bateria de respaldo baja, protocolo activado
  // por pulsacion larga — aun sin nombre de evento definido en el contrato).
  if (event.severity === "critical") {
    return {
      type: event.type,
      title: "Alerta crítica del dispositivo",
      body: `El dispositivo reportó: ${event.type}`,
    };
  }
  return null;
}

/// `command` es el comando original de `device_commands` (puede ser null si
/// no se pudo leer), `ack` el body del ACK del dispositivo.
function classifyCommandAck(command, ack) {
  if (!ack || !ack.status) return null;
  const target = (ack.result && ack.result.target) || (command && command.target);
  const label = COMMAND_LABELS[target];
  if (!label) return null;

  const value =
    ack.result && typeof ack.result.actuatorState !== "undefined"
      ? Boolean(ack.result.actuatorState)
      : Boolean(command && command.value);
  const action = value ? "activado" : "desactivado";

  if (ack.status === "executed") {
    return {
      type: "commandExecuted",
      title: `${label} ${action}`,
      body: `El dispositivo confirmó: ${label.toLowerCase()} ${action}`,
    };
  }
  if (ack.status === "failed" || ack.status === "rejected") {
    const verb = ack.status === "failed" ? "falló" : "fue rechazado";
    const detail = ack.message ? `: ${ack.message}` : "";
    return {
      type: "commandFailed",
      title: `${label}: comando no ejecutado`,
      body: `El comando (${action}) ${verb} en el dispositivo${detail}`,
    };
  }
  return null;
}

const STAFF_ROLES_NOTIFIED = ["admin", "operator"];
const INVALID_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);

function vehicleLabel(meta, deviceId) {
  if (!meta) return deviceId;
  const alias = meta.alias ? String(meta.alias) : "";
  const patente = meta.patente ? String(meta.patente) : "";
  if (alias && patente) return `${alias} (${patente})`;
  return alias || patente || deviceId;
}

/// Tokens guardados por la app en `usuarios/{uid}/fcmTokens/{key}` como
/// `{ token, platform, updatedAt }`. Devuelve pares `{ uid, key, token }`
/// para poder borrar despues los que FCM reporte como invalidos.
function collectTokens(uid, userValue) {
  const tokens = [];
  const byKey = (userValue && userValue.fcmTokens) || {};
  for (const [key, value] of Object.entries(byKey)) {
    if (value && typeof value.token === "string" && value.token) {
      tokens.push({ uid, key, token: value.token });
    }
  }
  return tokens;
}

async function resolveRecipients(db, ownerUid) {
  const recipients = new Map();

  if (ownerUid) {
    const ownerSnap = await db.ref(`usuarios/${ownerUid}`).get();
    for (const entry of collectTokens(ownerUid, ownerSnap.val())) {
      recipients.set(entry.token, entry);
    }
  }

  for (const role of STAFF_ROLES_NOTIFIED) {
    const staffSnap = await db.ref("usuarios").orderByChild("role").equalTo(role).get();
    const staff = staffSnap.val() || {};
    for (const [uid, value] of Object.entries(staff)) {
      for (const entry of collectTokens(uid, value)) {
        recipients.set(entry.token, entry);
      }
    }
  }

  return [...recipients.values()];
}

/// Envia la notificacion al propietario del vehiculo y a todo el staff
/// (admin/operator), y deja registro en `notifications_log/{deviceId}` —
/// incluso si no habia ningun token registrado, para que un evento de
/// seguridad "sin destinatarios" quede visible en vez de perderse en
/// silencio.
async function dispatchSecurityNotification({ db, messaging, deviceId, notification, source }) {
  const metaSnap = await db.ref(`vehicles_meta/${deviceId}`).get();
  const meta = metaSnap.val();
  const ownerUid = meta && (meta.idPropietario || meta.idDueno);
  const title = `${notification.title} · ${vehicleLabel(meta, deviceId)}`;

  const recipients = await resolveRecipients(db, ownerUid);
  let successCount = 0;
  let failureCount = 0;

  if (recipients.length) {
    const response = await messaging.sendEachForMulticast({
      tokens: recipients.map((r) => r.token),
      notification: { title, body: notification.body },
      data: { deviceId, type: notification.type, source },
      android: {
        priority: "high",
        notification: { channelId: "security_alerts", sound: "default", priority: "max" },
      },
      apns: { headers: { "apns-priority": "10" }, payload: { aps: { sound: "default" } } },
      webpush: { headers: { Urgency: "high" }, notification: { requireInteraction: true } },
    });
    successCount = response.successCount;
    failureCount = response.failureCount;

    const cleanup = {};
    response.responses.forEach((result, index) => {
      if (!result.success && result.error && INVALID_TOKEN_CODES.has(result.error.code)) {
        const { uid, key } = recipients[index];
        cleanup[`usuarios/${uid}/fcmTokens/${key}`] = null;
      }
    });
    if (Object.keys(cleanup).length) await db.ref().update(cleanup);
  }

  await db.ref(`notifications_log/${deviceId}`).push({
    type: notification.type,
    source,
    title,
    body: notification.body,
    recipients: recipients.length,
    successCount,
    failureCount,
    timestamp: Date.now(),
  });

  return { recipients: recipients.length, successCount, failureCount };
}

module.exports = {
  classifyClientEvent,
  classifyDeviceEvent,
  classifyCommandAck,
  dispatchSecurityNotification,
  vehicleLabel,
};
