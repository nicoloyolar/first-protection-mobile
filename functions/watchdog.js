"use strict";

// Revisiones periodicas de seguridad (docs/plan-de-trabajo.md, seccion 10
// punto 0, checklist items 1 y 12): cosas que se detectan porque algo NO
// llego, asi que ningun evento las dispara. Las corre la funcion
// programada `securityWatchdog` (index.js) cada minuto.
//
// 1. Dispositivo armado sin reportar (security.js:checkSilentDevices).
// 2. Comando que el dispositivo nunca confirmo antes de expirar: hoy nadie
//    marcaba `expired`, el comando quedaba "Pendiente" para siempre.
//
// Para no leer todo `device_commands/` cada minuto (crece sin limite con el
// historial), cada comando nuevo se anota en `command_watch/` via trigger
// (`watchNewCommand` en index.js) y el watchdog solo revisa ese indice. Es
// un nodo solo del backend: sin reglas, ningun cliente lo lee ni escribe.

const { checkSilentDevices, pushSystemEvents } = require("./security");

/// Un comando `received` (el dispositivo ya lo tomo) tiene este margen extra
/// sobre `expiresAt` para mandar su ACK: puede estar ejecutandolo.
const COMMAND_ACK_GRACE_MS = 60 * 1000;

const OPEN_COMMAND_STATUSES = new Set(["pending", "received"]);

function isOpenCommand(command) {
  return Boolean(command && OPEN_COMMAND_STATUSES.has(command.status));
}

function commandDeadline(command) {
  const expiresAt = Number(command.expiresAt);
  if (!Number.isFinite(expiresAt)) return null;
  return command.status === "received" ? expiresAt + COMMAND_ACK_GRACE_MS : expiresAt;
}

function shouldExpireCommand(command, now) {
  if (!isOpenCommand(command)) return false;
  const deadline = commandDeadline(command);
  return deadline !== null && now > deadline;
}

function watchKey(deviceId, commandId) {
  return `${deviceId}__${commandId}`;
}

/// Lo llama el trigger de comandos nuevos. `expiresAt` queda en el indice
/// para poder filtrar sin leer el comando completo.
async function watchCommand(db, deviceId, commandId, command) {
  if (!isOpenCommand(command)) return;
  await db.ref(`command_watch/${watchKey(deviceId, commandId)}`).set({
    deviceId,
    commandId,
    expiresAt: Number(command.expiresAt) || 0,
  });
}

/// Marca `expired` los comandos vencidos sin ACK y lo registra en
/// `eventos/`. La transaccion evita pisar un ACK que llegue en el mismo
/// instante; si el ACK llega despues de expirar, `ackCommand` lo aplica
/// igual (el dispositivo es la fuente de verdad del actuador).
async function expireStaleCommands(db, now = Date.now()) {
  const snapshot = await db.ref("command_watch").orderByChild("expiresAt").endAt(now).get();
  const watched = snapshot.val() || {};
  const expired = [];

  for (const [key, entry] of Object.entries(watched)) {
    const { deviceId, commandId } = entry || {};
    if (!deviceId || !commandId) {
      await db.ref(`command_watch/${key}`).remove();
      continue;
    }

    let expiredCommand = null;
    let finished = false;
    const result = await db.ref(`device_commands/${deviceId}/${commandId}`).transaction((command) => {
      expiredCommand = null;
      finished = false;
      // La 1a llamada puede traer null de la cache local aunque en el
      // servidor exista: devolver undefined abortaria sin consultarlo.
      // Devolver null fuerza la comparacion con el servidor (si hay datos,
      // se reintenta con el valor real; si no, es un no-op).
      if (command === null) {
        finished = true;
        return null;
      }
      if (!isOpenCommand(command)) {
        finished = true;
        return undefined;
      }
      if (!shouldExpireCommand(command, now)) return undefined;
      expiredCommand = command;
      return { ...command, status: "expired", expiredAt: now };
    });

    // Un `received` dentro del margen de ACK sigue vigilado; lo demas
    // (expirado ahora, o ya terminado/borrado) sale del indice.
    if (result.committed && expiredCommand) {
      await pushSystemEvents(db, deviceId, [
        {
          tipo: "comandoExpirado",
          commandId,
          target: expiredCommand.target || null,
          valor: expiredCommand.value === undefined ? null : expiredCommand.value,
          estadoPrevio: expiredCommand.status,
        },
      ], now);
      expired.push(`${deviceId}/${commandId}`);
      await db.ref(`command_watch/${key}`).remove();
    } else if (finished) {
      await db.ref(`command_watch/${key}`).remove();
    }
  }
  return expired;
}

/// Una pasada completa. Cada revision aislada: si una falla, la otra corre
/// igual, y el error queda en los logs de la funcion.
async function runSecurityWatchdog(db, now = Date.now()) {
  const summary = { silent: [], expiredCommands: [] };
  try {
    summary.silent = await checkSilentDevices(db, now);
  } catch (error) {
    console.error("Watchdog: fallo la revision de dispositivos en silencio", error);
  }
  try {
    summary.expiredCommands = await expireStaleCommands(db, now);
  } catch (error) {
    console.error("Watchdog: fallo la revision de comandos expirados", error);
  }
  return summary;
}

module.exports = {
  COMMAND_ACK_GRACE_MS,
  shouldExpireCommand,
  watchCommand,
  expireStaleCommands,
  runSecurityWatchdog,
};
