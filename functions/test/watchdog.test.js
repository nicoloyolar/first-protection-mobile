"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  COMMAND_ACK_GRACE_MS,
  shouldExpireCommand,
  watchCommand,
  expireStaleCommands,
  runSecurityWatchdog,
} = require("../watchdog");
const { classifyClientEvent } = require("../notifications");
const { fakeDb } = require("./helpers/fake-db");

const T0 = 1_700_000_000_000;
const command = (overrides = {}) => ({
  type: "setActuator",
  target: "cortaCorriente",
  value: true,
  status: "pending",
  createdAt: T0,
  expiresAt: T0 + 60_000,
  ...overrides,
});

test("shouldExpireCommand: pendiente vence en expiresAt; recibido tiene margen para el ACK", () => {
  assert.equal(shouldExpireCommand(command(), T0 + 60_000), false);
  assert.equal(shouldExpireCommand(command(), T0 + 60_001), true);
  const received = command({ status: "received" });
  assert.equal(shouldExpireCommand(received, T0 + 60_001), false);
  assert.equal(shouldExpireCommand(received, T0 + 60_001 + COMMAND_ACK_GRACE_MS), true);
});

test("shouldExpireCommand: comandos terminados o sin expiresAt nunca expiran", () => {
  for (const status of ["executed", "failed", "rejected", "expired"]) {
    assert.equal(shouldExpireCommand(command({ status }), T0 + 3_600_000), false);
  }
  assert.equal(shouldExpireCommand(command({ expiresAt: undefined }), T0 + 3_600_000), false);
});

test("watchCommand: solo vigila comandos abiertos", async () => {
  const db = fakeDb();
  await watchCommand(db, "GPS-1", "cmd1", command());
  await watchCommand(db, "GPS-1", "cmd2", command({ status: "executed" }));
  assert.deepEqual(db.data.command_watch, {
    "GPS-1__cmd1": { deviceId: "GPS-1", commandId: "cmd1", expiresAt: T0 + 60_000 },
  });
});

async function seededDb(commands) {
  const db = fakeDb({ device_commands: { "GPS-1": commands } });
  for (const [id, value] of Object.entries(commands)) await watchCommand(db, "GPS-1", id, value);
  return db;
}

test("expireStaleCommands: marca expired, registra el evento y saca el comando del indice", async () => {
  const db = await seededDb({ cmd1: command(), cmdFuturo: command({ expiresAt: T0 + 10 * 60_000 }) });

  assert.deepEqual(await expireStaleCommands(db, T0 + 2 * 60_000), ["GPS-1/cmd1"]);

  const expired = db.data.device_commands["GPS-1"].cmd1;
  assert.equal(expired.status, "expired");
  assert.equal(expired.expiredAt, T0 + 2 * 60_000);
  assert.equal(expired.target, "cortaCorriente");

  const [evento] = Object.values(db.data.eventos["GPS-1"]);
  assert.deepEqual(evento, {
    tipo: "comandoExpirado",
    commandId: "cmd1",
    target: "cortaCorriente",
    valor: true,
    estadoPrevio: "pending",
    actorUid: "deviceApi",
    actorRole: "system",
    timestamp: T0 + 2 * 60_000,
  });
  assert.deepEqual(Object.keys(db.data.command_watch), ["GPS-1__cmdFuturo"]);
  assert.equal(db.data.device_commands["GPS-1"].cmdFuturo.status, "pending");
});

test("expireStaleCommands: un recibido dentro del margen sigue vigilado y expira despues", async () => {
  const db = await seededDb({ cmd1: command({ status: "received" }) });
  assert.deepEqual(await expireStaleCommands(db, T0 + 90_000), []);
  assert.ok(db.data.command_watch["GPS-1__cmd1"]);
  assert.deepEqual(await expireStaleCommands(db, T0 + 60_000 + COMMAND_ACK_GRACE_MS + 1), ["GPS-1/cmd1"]);
  assert.equal(Object.values(db.data.eventos["GPS-1"])[0].estadoPrevio, "received");
});

test("expireStaleCommands: un comando ya confirmado o borrado solo sale del indice", async () => {
  const db = await seededDb({ cmdOk: command(), cmdBorrado: command() });
  db.data.device_commands["GPS-1"].cmdOk.status = "executed";
  delete db.data.device_commands["GPS-1"].cmdBorrado;

  assert.deepEqual(await expireStaleCommands(db, T0 + 2 * 60_000), []);
  assert.equal(db.data.command_watch, undefined);
  assert.equal(db.data.eventos, undefined);
  assert.equal(db.data.device_commands["GPS-1"].cmdOk.status, "executed");
});

test("expireStaleCommands: no vuelve a registrar un comando ya expirado", async () => {
  const db = await seededDb({ cmd1: command() });
  await expireStaleCommands(db, T0 + 2 * 60_000);
  await watchCommand(db, "GPS-1", "cmd1", command()); // reentrada del indice por error
  assert.deepEqual(await expireStaleCommands(db, T0 + 3 * 60_000), []);
  assert.equal(Object.keys(db.data.eventos["GPS-1"]).length, 1);
});

test("runSecurityWatchdog: una revision que falla no impide la otra", async () => {
  const db = await seededDb({ cmd1: command() });
  const brokenQueries = {
    ...db,
    ref(path) {
      if (path === "dispositivos") throw new Error("boom");
      return db.ref(path);
    },
  };
  const originalError = console.error;
  console.error = () => {};
  try {
    const summary = await runSecurityWatchdog(brokenQueries, T0 + 2 * 60_000);
    assert.deepEqual(summary, { silent: [], expiredCommands: ["GPS-1/cmd1"] });
  } finally {
    console.error = originalError;
  }
});

test("notificaciones: sin senal estando armado incluye minutos y ultima ubicacion", () => {
  const notification = classifyClientEvent({
    tipo: "dispositivoSinSenalArmado",
    minutosSinSenal: 4,
    lat: -36.826991,
    lng: -73.049771,
  });
  assert.equal(notification.title, "Sin señal del vehículo estando armado");
  assert.equal(
    notification.body,
    "El dispositivo dejó de reportar hace 4 minutos. Posible desconexión o sabotaje. Última ubicación conocida: -36.82699, -73.04977.",
  );
  assert.equal(
    classifyClientEvent({ tipo: "dispositivoSinSenalArmado", minutosSinSenal: 1 }).body,
    "El dispositivo dejó de reportar hace 1 minuto. Posible desconexión o sabotaje.",
  );
});

test("notificaciones: volvio a reportar y comando expirado (solo actuadores)", () => {
  assert.equal(
    classifyClientEvent({ tipo: "dispositivoVolvioAReportar", minutosSinSenal: 9 }).body,
    "Se recuperó la señal tras 9 minutos sin reportes",
  );
  assert.deepEqual(
    classifyClientEvent({ tipo: "comandoExpirado", target: "cortaCorriente", valor: true, estadoPrevio: "pending" }),
    {
      type: "comandoExpirado",
      title: "Corte de corriente: comando sin confirmar",
      body: "El dispositivo no lo recibió a tiempo (activar).",
    },
  );
  assert.equal(
    classifyClientEvent({ tipo: "comandoExpirado", target: "sirena", valor: false, estadoPrevio: "received" }).body,
    "El dispositivo lo recibió pero no confirmó si lo ejecutó (desactivar).",
  );
  assert.equal(classifyClientEvent({ tipo: "comandoExpirado", target: "telemetry", valor: true }), null);
});
