"use strict";

// Pruebas de database.rules.json contra el emulador de RTDB (no corre con
// `npm test` porque necesita el emulador levantado):
//
//   firebase emulators:start --only database   (en la raiz del repo)
//   npm run test:rules-emulator                (en functions/)
//
// Usa un namespace propio y le carga las reglas del repo, para no depender
// de que namespace aplique firebase.json. El ID token de usuario va en
// `?auth=` (token sin firma, el emulador lo acepta); `Authorization: Bearer
// owner` es credencial de admin y salta las reglas — solo se usa para
// sembrar datos.

const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const HOST = process.env.RTDB_EMULATOR_HOST || "127.0.0.1:9000";
const NS = "rules-test";
const RULES = fs.readFileSync(path.join(__dirname, "..", "..", "database.rules.json"), "utf8");

function unsignedToken(uid) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return `${encode({ alg: "none", typ: "JWT" })}.${encode({
    iss: `https://securetoken.google.com/${NS}`,
    aud: NS,
    sub: uid,
    user_id: uid,
    iat: now,
    exp: now + 3600,
    auth_time: now,
    firebase: { sign_in_provider: "custom", identities: {} },
  })}.`;
}

async function request(method, dbPath, body, uid) {
  const url = new URL(`http://${HOST}/${dbPath}.json`);
  url.searchParams.set("ns", NS);
  const headers = { "Content-Type": "application/json" };
  if (uid) url.searchParams.set("auth", unsignedToken(uid));
  else headers.Authorization = "Bearer owner";
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const asAdminSdk = (method, dbPath, body) => request(method, dbPath, body, null);

// Mismo update multi-ruta que DatabaseService.vincularNuevoVehiculo.
function linkUpdate(uid, deviceId) {
  return {
    [`vehicles_meta/${deviceId}`]: {
      idDispositivo: deviceId,
      idPropietario: uid,
      idDueno: uid,
      organizationId: "default",
      alias: "Auto",
      patente: "AB1234",
      marca: "Marca",
      modelo: "Modelo",
      color: "",
    },
    [`usuarios/${uid}/mis_vehiculos/${deviceId}`]: true,
    [`dispositivos/${deviceId}/alias`]: "Auto",
    [`dispositivos/${deviceId}/patente`]: "AB1234",
    [`dispositivos/${deviceId}/color`]: "",
    [`dispositivos/${deviceId}/id`]: deviceId,
    [`dispositivos/${deviceId}/idVehiculo`]: deviceId,
    [`dispositivos/${deviceId}/idPropietario`]: uid,
    [`dispositivos/${deviceId}/organizationId`]: "default",
    [`dispositivos/${deviceId}/ultimaVinculacion`]: { ".sv": "timestamp" },
  };
}

async function seed() {
  let res = await asAdminSdk("PUT", ".settings/rules", JSON.parse(RULES));
  assert.equal(res.status, 200, `no se pudieron cargar las reglas: ${JSON.stringify(res.body)}`);
  res = await asAdminSdk("PUT", "", {
    usuarios: {
      admin: { role: "admin" },
      alice: { role: "client" },
      mallory: { role: "client" },
    },
    vehicles_meta: {
      "GPS-A": { idDispositivo: "GPS-A", idPropietario: "alice" },
      // Caso real de produccion antes del backfill del 2026-09-23: el
      // dueño esta en vehicles_meta pero se perdio dispositivos/.../idPropietario.
      "GPS-HUERFANO": { idDispositivo: "GPS-HUERFANO", idPropietario: "alice" },
    },
    dispositivos: {
      "GPS-A": { id: "GPS-A", idPropietario: "alice", alias: "Auto de Alice" },
      "GPS-HUERFANO": { id: "GPS-HUERFANO", latitud: -33.4, longitud: -70.6 },
      // Dispositivo que ya reporto telemetria pero nadie ha vinculado.
      "GPS-NUEVO": { id: "GPS-NUEVO", latitud: -33.4, longitud: -70.6 },
    },
  });
  assert.equal(res.status, 200, "no se pudieron sembrar los datos");
}

const cases = [
  // --- Flujos legitimos ---
  ["dueño re-vincula su propio vehiculo", "alice", "PATCH", "", linkUpdate("alice", "GPS-A"), true],
  ["dueño edita geocerca y datos de contacto", "alice", "PATCH", "dispositivos/GPS-A", {
    geofence: { enabled: true, radiusMeters: 500, centerLat: -33.4, centerLng: -70.6 },
    nombrePropietario: "Alice",
  }, true],
  ["dueño restaura su idPropietario perdido", "alice", "PUT", "dispositivos/GPS-HUERFANO/idPropietario", "alice", true],
  ["admin da de alta desde inventario con otro dueño", "admin", "PATCH", "", {
    "vehicles_meta/GPS-INV": { idDispositivo: "GPS-INV", idPropietario: "alice" },
    "dispositivos/GPS-INV/idPropietario": "alice",
  }, true],

  // --- Intentos de secuestro ---
  ["ajeno vincula vehiculo ya vinculado (update completo)", "mallory", "PATCH", "", linkUpdate("mallory", "GPS-A"), false],
  ["ajeno reescribe vehicles_meta de otro", "mallory", "PUT", "vehicles_meta/GPS-A", {
    idDispositivo: "GPS-A", idPropietario: "mallory",
  }, false],
  ["ajeno se pone idPropietario en dispositivo de otro", "mallory", "PUT", "dispositivos/GPS-A/idPropietario", "mallory", false],
  ["ajeno toma dispositivo con idPropietario perdido", "mallory", "PATCH", "dispositivos/GPS-HUERFANO", {
    idPropietario: "mallory",
    geofence: { enabled: false, radiusMeters: 1 },
  }, false],
  ["ajeno toma dispositivo huerfano junto con vehicles_meta", "mallory", "PATCH", "", {
    "vehicles_meta/GPS-HUERFANO": { idDispositivo: "GPS-HUERFANO", idPropietario: "mallory" },
    "dispositivos/GPS-HUERFANO/idPropietario": "mallory",
  }, false],
  ["idPropietario sin vehicles_meta propio", "mallory", "PUT", "dispositivos/GPS-NUEVO/idPropietario", "mallory", false],

  // --- Primer vinculo gana ---
  ["cliente vincula dispositivo nuevo sin dueño", "alice", "PATCH", "", linkUpdate("alice", "GPS-NUEVO"), true],
  ["segundo cliente intenta vincular el mismo dispositivo", "mallory", "PATCH", "", linkUpdate("mallory", "GPS-NUEVO"), false],
];

async function main() {
  await seed();
  let failures = 0;
  for (const [name, uid, method, dbPath, body, shouldAllow] of cases) {
    const res = await request(method, dbPath, body, uid);
    const allowed = res.status === 200;
    const ok = allowed === shouldAllow;
    if (!ok) failures++;
    console.log(`${ok ? "OK  " : "FAIL"} ${name} -> ${res.status} (esperado ${shouldAllow ? "permitido" : "denegado"})`);
  }

  const owners = {};
  for (const id of ["GPS-A", "GPS-HUERFANO", "GPS-NUEVO"]) {
    const meta = await asAdminSdk("GET", `vehicles_meta/${id}/idPropietario`);
    const device = await asAdminSdk("GET", `dispositivos/${id}/idPropietario`);
    owners[id] = [meta.body, device.body];
  }
  const expected = { "GPS-A": ["alice", "alice"], "GPS-HUERFANO": ["alice", "alice"], "GPS-NUEVO": ["alice", "alice"] };
  const ownersOk = JSON.stringify(owners) === JSON.stringify(expected);
  if (!ownersOk) failures++;
  console.log(`${ownersOk ? "OK  " : "FAIL"} dueños finales intactos ${JSON.stringify(owners)}`);

  console.log(failures === 0 ? `\n${cases.length + 1} pruebas OK` : `\n${failures} fallaron`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
