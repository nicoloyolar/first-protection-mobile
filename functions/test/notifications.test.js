"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  classifyClientEvent,
  classifyDeviceEvent,
  classifyCommandAck,
  dispatchSecurityNotification,
  vehicleLabel,
} = require("../notifications");

// RTDB en memoria con lo minimo que usa dispatchSecurityNotification:
// get(), orderByChild().equalTo().get(), push() y update() multi-ruta.
function fakeDb(initial) {
  const data = JSON.parse(JSON.stringify(initial));
  const read = (path) =>
    path.split("/").filter(Boolean).reduce((node, key) => (node == null ? undefined : node[key]), data);
  const write = (path, value) => {
    const keys = path.split("/").filter(Boolean);
    const last = keys.pop();
    let node = data;
    for (const key of keys) node = node[key] = node[key] || {};
    if (value === null) delete node[last];
    else node[last] = value;
  };
  const snapshot = (value) => ({ val: () => (value === undefined ? null : value) });
  let pushId = 0;

  return {
    data,
    ref(path = "") {
      return {
        get: async () => snapshot(read(path)),
        orderByChild: (child) => ({
          equalTo: (expected) => ({
            get: async () => {
              const matches = {};
              for (const [key, value] of Object.entries(read(path) || {})) {
                if (value && value[child] === expected) matches[key] = value;
              }
              return snapshot(Object.keys(matches).length ? matches : null);
            },
          }),
        }),
        push: async (value) => write(`${path}/push${pushId++}`, value),
        update: async (updates) => {
          for (const [key, value] of Object.entries(updates)) write(`${path}/${key}`, value);
        },
      };
    },
  };
}

function fakeMessaging(failTokens = {}) {
  const sent = [];
  return {
    sent,
    async sendEachForMulticast(message) {
      sent.push(message);
      const responses = message.tokens.map((token) =>
        failTokens[token] ? { success: false, error: { code: failTokens[token] } } : { success: true },
      );
      return {
        responses,
        successCount: responses.filter((r) => r.success).length,
        failureCount: responses.filter((r) => !r.success).length,
      };
    },
  };
}

test("classifyClientEvent: las 3 alertas de la app notifican, el resto no", () => {
  for (const tipo of ["posibleAlejamientoVehiculo", "vehicleMovedWhileArmed", "geocercaSobrepasada"]) {
    const notification = classifyClientEvent({ tipo, distanciaMetros: 812.4 });
    assert.ok(notification, `${tipo} deberia notificar`);
    assert.equal(notification.type, tipo);
    assert.match(notification.body, /812 m/);
  }
  for (const tipo of ["comandoRemoto", "modoArmadoActivado", "geocercaActivada", "geocercaDesactivada"]) {
    assert.equal(classifyClientEvent({ tipo }), null, `${tipo} no es de seguridad`);
  }
  assert.equal(classifyClientEvent(null), null);
});

test("classifyDeviceEvent: eventos de seguridad del catalogo notifican, heartbeat y ack no", () => {
  for (const type of ["panicButtonPressed", "tamperDetected", "gpsLost", "powerDisconnected", "vehicleMovedWhileArmed"]) {
    assert.ok(classifyDeviceEvent({ type, severity: "warning" }, null), `${type} deberia notificar`);
  }
  assert.equal(classifyDeviceEvent({ type: "heartbeat", severity: "critical" }, null), null);
  assert.equal(classifyDeviceEvent({ type: "commandAck", severity: "warning" }, null), null);
  assert.equal(classifyDeviceEvent({ type: "gpsRecovered", severity: "info" }, null), null);
});

test("classifyDeviceEvent: ignitionOn solo notifica si el sistema esta armado", () => {
  assert.equal(classifyDeviceEvent({ type: "ignitionOn" }, { systemMode: "normal" }), null);
  assert.equal(classifyDeviceEvent({ type: "ignitionOn" }, null), null);
  assert.equal(classifyDeviceEvent({ type: "ignitionOn" }, { systemMode: "armed" }).type, "ignitionWhileArmed");
});

test("classifyDeviceEvent: cualquier evento critico desconocido notifica (cero silenciosos)", () => {
  const notification = classifyDeviceEvent({ type: "backupBatteryLow", severity: "critical" }, null);
  assert.ok(notification);
  assert.match(notification.body, /backupBatteryLow/);
  assert.equal(classifyDeviceEvent({ type: "backupBatteryLow", severity: "info" }, null), null);
});

test("classifyCommandAck: executed/failed/rejected de actuadores notifican, received no", () => {
  const command = { target: "cortaCorriente", value: true };
  assert.equal(classifyCommandAck(command, { status: "executed" }).title, "Corte de corriente activado");
  assert.equal(classifyCommandAck(command, { status: "failed", message: "sin energia" }).type, "commandFailed");
  assert.match(classifyCommandAck(command, { status: "failed", message: "sin energia" }).body, /sin energia/);
  assert.equal(classifyCommandAck(command, { status: "rejected" }).type, "commandFailed");
  assert.equal(classifyCommandAck(command, { status: "received" }), null);
  // actuatorState del ACK manda por sobre el value del comando original.
  assert.equal(
    classifyCommandAck({ target: "sirena", value: true }, { status: "executed", result: { actuatorState: false } }).title,
    "Sirena desactivado",
  );
  // Sin el comando original (no se pudo leer), el target viene en result.
  assert.ok(classifyCommandAck(null, { status: "executed", result: { target: "humo", actuatorState: true } }));
  assert.equal(classifyCommandAck({ target: "telemetry" }, { status: "executed" }), null);
});

test("vehicleLabel: usa alias y patente si existen, si no el deviceId", () => {
  assert.equal(vehicleLabel({ alias: "Auto", patente: "AB-CD-12" }, "GPS-1"), "Auto (AB-CD-12)");
  assert.equal(vehicleLabel({ patente: "AB-CD-12" }, "GPS-1"), "AB-CD-12");
  assert.equal(vehicleLabel(null, "GPS-1"), "GPS-1");
});

test("dispatchSecurityNotification: envia al propietario y al staff, no a otros clientes, y deja log", async () => {
  const db = fakeDb({
    vehicles_meta: { "GPS-1": { idPropietario: "owner", alias: "Auto", patente: "AB-CD-12" } },
    usuarios: {
      owner: { role: "client", fcmTokens: { k1: { token: "tok-owner" } } },
      admin1: { role: "admin", fcmTokens: { k2: { token: "tok-admin" } } },
      op1: { role: "operator", fcmTokens: { k3: { token: "tok-op" } } },
      tech1: { role: "technician", fcmTokens: { k4: { token: "tok-tech" } } },
      other: { role: "client", fcmTokens: { k5: { token: "tok-other" } } },
    },
  });
  const messaging = fakeMessaging();

  const result = await dispatchSecurityNotification({
    db,
    messaging,
    deviceId: "GPS-1",
    notification: { type: "panicButtonPressed", title: "Botón de pánico presionado", body: "..." },
    source: "device",
  });

  assert.equal(result.recipients, 3);
  assert.deepEqual([...messaging.sent[0].tokens].sort(), ["tok-admin", "tok-op", "tok-owner"]);
  assert.equal(messaging.sent[0].notification.title, "Botón de pánico presionado · Auto (AB-CD-12)");
  assert.equal(messaging.sent[0].android.notification.channelId, "security_alerts");
  const log = Object.values(db.data.notifications_log["GPS-1"]);
  assert.equal(log.length, 1);
  assert.equal(log[0].successCount, 3);
});

test("dispatchSecurityNotification: sin tokens igual deja log con 0 destinatarios", async () => {
  const db = fakeDb({ vehicles_meta: { "GPS-2": { idPropietario: "owner" } }, usuarios: { owner: { role: "client" } } });
  const messaging = fakeMessaging();

  const result = await dispatchSecurityNotification({
    db,
    messaging,
    deviceId: "GPS-2",
    notification: { type: "gpsLost", title: "Señal GPS perdida", body: "..." },
    source: "device",
  });

  assert.equal(result.recipients, 0);
  assert.equal(messaging.sent.length, 0);
  assert.equal(Object.values(db.data.notifications_log["GPS-2"])[0].recipients, 0);
});

test("dispatchSecurityNotification: borra tokens que FCM reporta como no registrados", async () => {
  const db = fakeDb({
    vehicles_meta: { "GPS-3": { idPropietario: "owner" } },
    usuarios: { owner: { role: "client", fcmTokens: { vivo: { token: "tok-ok" }, muerto: { token: "tok-dead" } } } },
  });
  const messaging = fakeMessaging({ "tok-dead": "messaging/registration-token-not-registered" });

  await dispatchSecurityNotification({
    db,
    messaging,
    deviceId: "GPS-3",
    notification: { type: "gpsLost", title: "t", body: "b" },
    source: "device",
  });

  assert.deepEqual(Object.keys(db.data.usuarios.owner.fcmTokens), ["vivo"]);
});
