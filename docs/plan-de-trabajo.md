# Plan De Trabajo First Protection

Documento vivo para ordenar el trabajo pendiente en todos los frentes (app móvil, panel web, backend/seguridad y hardware). Base para la conversación con el cliente. Se actualiza a medida que se sume documentación adicional o cambien prioridades.

Última actualización: 2026-12-17 (traspaso al otro equipo; ver "Próxima Sesión").

### Próxima Sesión (desde el otro equipo, 2026-12-18)

**Al empezar**: `git pull`; `cd functions && npm install`; `flutter pub get`.

**Probar lo desplegado** (este equipo no tiene SDK de Android, el otro sí):
1. Compilar e instalar la app Android, entrar con la cuenta cliente de prueba y aceptar el permiso de notificaciones (registra el token FCM).
2. Abrir el panel web (https://first-protection.web.app) con la cuenta admin y aceptar el permiso del navegador.
3. Con `scripts/stm_serial_bridge.py` corriendo, apretar el botón azul de la placa (pánico): debe llegar notificación al teléfono y al panel. Revisar `notifications_log/GPS-NUCLEO01`.

**CI**: el 2026-12-17 se fijó Java 25 (lo exige firebase-tools 16) y Flutter 3.44.7 (con `stable` a secas, Flutter 3.50 rompía `flutter analyze`). Si se actualiza Flutter en local, actualizar `flutter-version` en `.github/workflows/ci.yml` y arreglar los lints nuevos.

**Desarrollo posible sin hardware nuevo** (orden sugerido):
1. **Aviso duplicado de movimiento estando armado**: hoy llega un aviso por el evento del firmware y otro por la detección del servidor (`functions/security.js`). Dejar uno solo (deduplicar en `notifications.js` por dispositivo + tipo + armado).
2. **Historial de alertas en la app y el panel**: `notifications_log/{deviceId}` ya existe y las reglas dejan leerlo al dueño y al staff; falta la pantalla.
3. **Secreto por dispositivo**: hoy todas las placas firman con `DEVICE_SIM_SECRET`. Pasar a un secreto por `deviceId` (alta desde el panel, guardado solo en backend) y ajustar el firmware/puente para leerlo de configuración.
4. **Driver del módem A7670 en el firmware** (comandos AT, HTTP POST firmado) escrito contra la hoja de datos, con el mismo contrato que usa hoy el puente serial; se prueba cuando llegue el módulo.
5. **Restringir las claves de Google Maps** (consola de Google Cloud: por app Android/SHA-1 y por dominio del panel).
6. **Actualizar `firebase-functions` a v7** (el emulador avisa que la v6 está desactualizada) con los tests como red.
7. **iOS**: subir la clave APNs a Firebase si va a haber clientes con iPhone.

**Antes de clientes reales**: eliminar las cuentas de prueba (admin `nicolas.iloyolar@…` y `cliente.prueba@first-protection.cl`) y cerrar con el cliente la política de corte de corriente y los mensajes de voz.

### Actualización 2026-12-16 — Notificaciones De Seguridad Recuperadas

- **Qué pasó**: el 2026-09-23 se implementó y desplegó a producción, desde otra máquina, el sistema de notificaciones de la sección 10 (punto 0), pero nunca se commiteó. En producción quedaron 3 funciones sin código en el repo (`notifyClientSecurityEvent`, `watchNewCommand`, `securityWatchdog`) y unas reglas de RTDB más nuevas que las del repo. El 2026-11-26 se redesplegó `deviceApi` desde el repo y se pisó la versión que llamaba a esa lógica: desde entonces no se evaluaban alertas en el servidor ni se notificaban eventos del dispositivo ni ACKs.
- **Recuperado al repo**: el código se descargó desde Cloud Functions y se fusionó con 3 vías contra el ancestro común (`1ea7072`), conservando las mejoras posteriores del repo (`desiredSystemMode`, posición sin fix, `protocoloActivo`). Nuevos `functions/notifications.js`, `security.js` y `watchdog.js` con sus tests (82 tests de functions en verde). Las reglas se copiaron desde producción (ver `docs/database-rules.md`, incluye un arreglo de seguridad: un cliente podía adueñarse del vehículo de otro).
- **App (reescrita, el código Flutter de septiembre se perdió)**: registra el token FCM en `usuarios/{uid}/fcmTokens` (móvil y panel web), lo borra al cerrar sesión, muestra las alertas con la app abierta, crea el canal Android `security_alerts` y agrega `web/firebase-messaging-sw.js`. Movimiento estando armado y geocerca ya no los calcula la app: los decide el backend (`securityAlerts`) y la app solo los muestra, con un aviso nuevo de "sin señal estando armado". El alejamiento usuario-vehículo sigue en la app (depende del GPS del teléfono).
- **Qué se notifica**: posible robo por alejamiento, movimiento estando armado, salida de geocerca, sin señal estando armado (3 min) y su recuperación, comandos de actuadores ejecutados/fallidos/expirados, botón de pánico, manipulación, GPS perdido, alimentación desconectada, ignición estando armado y cualquier evento `critical` del dispositivo. Destinatarios: dueño del vehículo + todo el staff admin/operator. Todo queda en `notifications_log/`.
- **Desplegado 2026-12-16** desde el repo: reglas, las 4 functions (nodejs22) y el panel web. Producción = repo.
- **Pendiente**: compilar e instalar la nueva app Android (registra el token FCM al iniciar sesión); iOS necesita configurar la clave APNs en Firebase; el firmware y el backend pueden notificar dos veces el mismo movimiento estando armado (evento del dispositivo + detección del servidor).

Actualización anterior: 2026-09-07 (preparación para llamada de conversación con el cliente, sin demo: se verificó que los cambios de `functions/index.js` del 19-ago sí estaban commiteados — la nota de "pendiente" había quedado desactualizada; se registró la decisión de dejar de depender de material externo (PDF de mayo, función huérfana `enviarAlerta`) y trabajar solo desde este repo; se dejó redactada una propuesta detallada de política de corte de corriente, ver sección 9, pendiente de confirmar con el cliente en la llamada).

Actualización anterior: 2026-08-19 (Pista C ítem 2 resuelto: cuenta de facturación Blaze vinculada, `deviceApi` desplegado de verdad en producción, primer usuario admin sembrado — y, al probarlo por primera vez de punta a punta, se encontró y corrigió un bug crítico: los comandos reales creados por la app nunca le llegaban al dispositivo. Ver detalle abajo. Pista A y B completas salvo lo pausado; sigue pendiente la decisión de política de corte de corriente).

### Actualización 2026-08-19 — Deploy Real De Cloud Functions

- Cuenta de facturación Blaze vinculada al proyecto `first-protection` (el bloqueo de la sección "Para Retomar" del 12-ago). `npm install` corrido en `functions/` (`node_modules` no estaba instalado).
- **Hallazgo antes de deployar**: no existía `DEVICE_SIM_SECRET` configurado en ningún lado. Sin él, producción habría caído en el fallback del código (`DEFAULT_DEVICE_SECRET = process.env.DEVICE_SIM_SECRET || "dev-secret"`) — un secreto público y predecible para firmar HMAC, justo la superficie más sensible (comandos hacia el actuador). Se generó un secreto de 256 bits y se cargó en Secret Manager vía `firebase functions:secrets:set DEVICE_SIM_SECRET`.
- **Bug encontrado y corregido de paso**: `exports.deviceApi` (`functions/index.js`) no declaraba `secrets: ["DEVICE_SIM_SECRET"]` en sus opciones — en Cloud Functions 2ª gen, un secreto guardado en Secret Manager no llega como variable de entorno a menos que la función lo declare explícito. Sin este fix, el secreto recién creado nunca le habría llegado a la función igual.
- **Hallazgo tipo "documentación vs. código real" otra vez, pero al revés**: al deployar, Firebase reportó una función `enviarAlerta` (callable, 2ª gen, nodejs22) ya existente en producción, **que no está en ningún commit de este repo** y que la app Flutter no llama (sin `cloud_functions`/`httpsCallable` en `lib/`) ni tiene logs de ejecución. Muy probablemente un experimento de notificaciones (brecha 🟠 de Pista A, "Sin notificaciones") deployado directo desde otra máquina o la consola, nunca commiteado. Se confirmó con el usuario y se borró (`firebase functions:delete enviarAlerta --region us-central1`) para poder continuar el deploy.
- **Deploy exitoso**: `deviceApi` corriendo en `https://us-central1-first-protection.cloudfunctions.net/deviceApi`. Verificado con una petición GET no destructiva (404 controlado, sin escribir en la base).
- Aviso de la CLI a atender más adelante (no bloqueante): runtime Node.js 20 deprecado desde 2026-04-30, se decomisiona 2026-10-30 — hay que migrar a una versión soportada antes de esa fecha. `firebase-functions` también quedó marcado como desactualizado.
- Cambio de código (`secrets: [...]` en `functions/index.js`) queda sin commitear todavía.

### ⚠️ Bug Crítico Encontrado Y Corregido (2026-08-19): Comandos Reales Nunca Le Llegaban Al Dispositivo

El hallazgo más importante del día, encontrado al hacer el primer smoke test end-to-end contra `deviceApi` ya desplegado (nunca antes probado así):

- **La causa**: `nextCommand`/`ackCommand` en `functions/index.js` solo leían/escribían un `Map` en memoria del proceso (`memoryStore`), poblado únicamente cuando un comando se crea a través del propio endpoint HTTP `POST /commands` de ese mismo archivo. Pero la app y el panel **nunca llaman ese endpoint** — escriben el comando directo en `device_commands/{deviceId}` vía el SDK de Firebase (`database_service.dart:crearComandoDispositivo`, `.push()`). Resultado: en producción, cuando la app/panel creaba un comando real, la función que atiende al dispositivo (`GET /commands/next`) nunca se enteraba — su memoria seguía vacía. Y aunque coincidiera por casualidad, Cloud Functions 2ª gen escala con instancias efímeras sin memoria compartida (`minInstances: 0`), así que tampoco habría funcionado de forma confiable en la nube real.
- **Por qué nadie lo había detectado**: los 22 tests automatizados y las pruebas manuales anteriores contra el emulador siempre crearon el comando a través del mismo endpoint HTTP (mismo proceso, misma memoria) antes de pedirlo — nunca se probó "la app escribe directo en RTDB → el dispositivo pregunta por HTTP", que es el flujo real. El primer smoke test de hoy contra la función ya desplegada, con un comando escrito directo en la base (igual que lo hace la app), lo expuso de inmediato: el simulador nunca recibió el comando.
- **Bug adicional encontrado de paso en el mismo código**: `ackCommand`, cuando no encontraba el comando en memoria, escribía el objeto `ack` completo pisando el nodo entero en `device_commands/{deviceId}/{commandId}` — perdiendo `type`/`target`/`requestedBy`/etc. del comando original.
- **Fix aplicado**: `nextCommand`/`ackCommand`/el contador `pendingCommands` ahora leen y escriben contra Realtime Database directamente cuando hay DB real disponible (nueva función pura `pickPendingCommand`, exportada y testeada), usando `memoryStore` solo como fallback para desarrollo local/tests sin Firebase (comportamiento sin cambios ahí — los 22 tests originales siguen pasando tal cual). El ACK ahora hace un `update()` dirigido solo a los campos del ACK, nunca un overwrite completo, así que no puede volver a perder los campos originales del comando.
- **4 tests nuevos** para `pickPendingCommand` (sin comandos, comando encontrado con la forma real de datos sin campo `commandId` embebido, comandos expirados/no-pendientes ignorados, orden FIFO con varios pendientes) — total 26 tests, todos verdes.
- **Verificado contra producción real**: se repitió el mismo escenario que expuso el bug (comando escrito directo en `device_commands/` simulando la app, sin campo `commandId` en el value — igual que `DeviceCommand.toMap()` en Dart) contra la función ya redeployada — el simulador esta vez sí recibió el comando, lo ejecutó, y `dispositivos/{id}/humo` se actualizó a `true` solo después del ACK. Datos de prueba limpiados después.
- **Corrección 2026-09-07**: este cambio (y el de `secrets:[...]`) sí quedaron commiteados — se verificó `git log -- functions/index.js` y aparecen en `c87ab24` ("sube mejoras desde mac", 19-ago). La nota de "sin commitear todavía" que seguía en la sección 8 estaba desactualizada; ya se corrigió ahí también.

## Cómo Leer Este Documento

- Cada frente tiene una lista de brechas (`falta`) verificadas contra el código actual, no solo contra la documentación.
- Prioridad: 🔴 alta (bloquea demo/producción o es riesgo de seguridad), 🟠 media (mejora funcional esperada por el cliente), 🟡 baja (pulido/optimización).
- "Evidencia" indica dónde se verificó el estado (archivo o doc).

## Fuentes Revisadas

**En el repositorio** (código y docs versionados):

- Código en `lib/`, `functions/`, `scripts/`, `test/`.
- `README.md`, `apuntes.txt`, `docs/device-api-contract.md`, `docs/hardware-roadmap.md`, `docs/integration-checklist.md`, `docs/physical-device-integration.md`, historial de commits (`git log`).

**Documentos externos aportados por el cliente/usuario** (PDF, fechados 27 de mayo de 2026, no versionados en este repo):

1. *Contrato API dispositivo First Protection* — v1, integración STM32/SIM7600/nube.
2. *Manual interno de uso y pruebas First Protection* — v1.0, guía de QA y demo.
3. *Estado del proyecto First Protection* — informe ejecutivo de cierre MVP.
4. *GY-NEO-M8N GPS MODULE* — datasheet del módulo GPS.
5. *Guía de desarrollo y entornos First Protection* — v1.0.
6. *Arquitectura técnica del sistema First Protection* — v1.0.

---

## ⚠️ Hallazgo Crítico: Documentación vs. Código Real

Los 6 documentos aportados (fechados **27-may-2026**) describen un estado del proyecto más avanzado y prolijo que lo que existe hoy en el repositorio (verificado el 11-ago-2026, con el último commit real del 01-jul-2026). Esto hay que resolverlo **antes** de repetirle estas afirmaciones al cliente como si fueran el estado actual.

| Lo que dicen los documentos de mayo | Lo que hay realmente en el repo (verificado en código) |
|---|---|
| "Flujo de comandos: **Cerrado para MVP** — la app crea comandos pendientes y espera ACK para estado real." | `admin_dashboard_web.dart` y `client_home_screen.dart` siguen escribiendo el actuador **directo** vía `actualizarComandoDispositivo`. No está cerrado. |
| "Reglas Firebase: **Base versionada** (archivo incluido); falta prueba formal en emulador." | No existe `database.rules.json` en el repo, y `firebase.json` no referencia ningún archivo de reglas. No hay reglas versionadas todavía. |
| Referencian `docs/development-guide.md`, `docs/internal-user-manual.md`, `docs/project-decisions-and-risks.md`, `docs/delivery-log.md` como documentación disponible. | Ninguno de esos 4 archivos existe en `docs/`. Solo existen los 5 archivos ya listados en "Fuentes Revisadas". |
| Arquitectura de hardware da por **elegido** el módem SIM7600 (LTE/4G), con nota "por confirmar modelo exacto y bandas". | `docs/hardware-roadmap.md` e `docs/integration-checklist.md` (commit **01-jul-2026**, más reciente que los PDF) dicen explícitamente: *"no hay módulo SIM/celular todavía"* y marcan esto como el bloqueo crítico de la Fase 3. |
| Coinciden ✅: script `functions/package.json` con script `test:smoke`, y `scripts/stm_simulator.py` con escenarios `parked/drive/carjacking/offline` — esto sí existe tal cual en el repo. | Confirmado en código. |

**Lectura más probable:** los documentos de mayo parecen redactados como cierre/entrega de una etapa (o por otra persona/rol) sin que el código correspondiente se haya terminado de mergear, o esos archivos y ese avance quedaron en otro lugar (otra máquina, otra rama, otro repo) y nunca llegaron a este repositorio. En particular, la contradicción sobre el **SIM7600** es la más importante: mayo dice "ya elegimos módem", julio dice "no hay módem definido". Esto necesita una respuesta directa de la persona a cargo de hardware antes de la reunión — no se puede asumir ninguna de las dos versiones.

**Recomendación para la reunión con el cliente:**
- No presentar "flujo de comandos cerrado" ni "reglas Firebase versionadas" como completado — decir que está en curso (ya está en este plan).
- Preguntar si existen los 4 documentos referenciados (`development-guide`, `internal-user-manual`, `project-decisions-and-risks`, `delivery-log`) en algún otro lugar — tienen contenido valioso (guía de entornos, plan de pruebas) que conviene recuperar en vez de rehacer.

### Decisión 2026-09-07 — Dejar De Depender De Material Externo

El usuario decidió explícitamente no seguir dependiendo de estos documentos externos perdidos (los PDF de mayo, los 4 archivos `docs/*` que referencian y nunca existieron en el repo) ni de la función huérfana `enviarAlerta` (borrada el 19-ago, nunca versionada acá). El repo es la única fuente de verdad de ahora en adelante — se deja de preguntar por ese material o de tratar de recuperarlo; lo que no está en este repo, se construye de nuevo aquí si hace falta. Las filas de la tabla de arriba y los puntos de la sección 9 que piden "confirmar/recuperar" ese material quedan como registro histórico, no como tarea pendiente activa.

### Actualización 2026-08-12 — Contradicción Del SIM7600 Resuelta

Se tomó una decisión explícita en dos etapas en vez de forzar una sola respuesta a "¿sigue vigente el SIM7600 o no?":

- **Prototipo actual:** módem **SIMCom A7670C/A7670SA** (LTE Cat-1). Mismo fabricante y set de comandos AT que el SIM7600, así que el firmware que se escriba ahora no se pierde si más adelante se sube a Cat-4. Costo muy inferior (USD 10-25 importado vs. ~CLP 90.490 del SIM7600 con stock en Chile) — coherente con que esta etapa es un prototipo/MVP, no producción en volumen.
- **Version profesional/producción futura:** el SIM7600 queda como upgrade evaluado y no descartado, para cuando el proyecto pase de "dar la vuelta" con un vehículo de prueba a un producto más robusto.
- Se descarta explícitamente cualquier módulo 2G (tipo SIM800L): Entel ya completó su apagón de 2G (2024) y Movistar/Claro tienen confirmado el cierre de 2G y 3G en Chile para 2025-2026 — comprar un módulo 2G hoy sería comprar algo que puede quedar sin red durante el piloto.
- Detalle completo en `docs/hardware-roadmap.md` (sección "Decisión De Modem"), `docs/integration-checklist.md` y `docs/avance-hardware-dispositivo.md`.
- Sigue pendiente (no bloqueante): confirmar la variante de bandas exacta del A7670 contra el operador que se use en el piloto.

---

## 1. Brechas — App Móvil (Cliente)

| Prioridad | Brecha | Evidencia | Nota |
|---|---|---|---|
| 🟢 **Resuelto (2026-08-12)** | Los comandos ya no modifican el actuador de inmediato: pasan por `device_commands/` y esperan ACK. | `database_service.dart:actualizarComandoDispositivo` ya no escribe `dispositivos/{id}/{campo}`; `functions/index.js:ackCommand` es el único que lo hace, y solo cuando `status: executed`. | Era el hito de sincronización del Sprint 2. El simulador STM sigue siendo quien responde el ACK mientras no exista hardware real. |
| 🟢 **Resuelto (2026-08-12)** | Estado del comando (pendiente / recibido / ejecutado / fallido / expirado) visible en la UI. | `client_home_screen.dart` (badge en slider y botones de humo/sirena) y `admin_dashboard_web.dart` (pestaña "COMANDOS"), ambos sobre `DatabaseService.escucharComandosDispositivo`. | Hoy va a mostrar casi siempre "Pendiente" porque el punto anterior (actuador directo) sigue sin resolverse — es exactamente lo que esta vista deja visible, en vez de ocultarlo. |
| 🟢 **Resuelto (2026-08-12)** | Se registra `usuarios/{uid}/liveLocation` y existe una heurística básica de cercanía usuario-vehículo. | `LiveLocationService` (geolocator) + `VehiculoController.iniciarSeguimientoUsuario`/`_evaluarCercania`; `DatabaseService.actualizarUbicacionUsuario` y `registrarAlertaProximidad`. UI en `client_home_screen.dart` (marcador de usuario, chip de distancia, banner de alerta). | Heurística cliente: si el vehículo está a ≥80 m y con velocidad ≥8 km/h, se crea un evento `posibleAlejamientoVehiculo` en `eventos/{deviceId}` (el cliente ya tiene permiso de escritura ahí). **No** cambia `systemMode` ni activa protocolo automáticamente — eso sigue pendiente de una decisión server-side (ver Pista C y "Modos Del Sistema" en `physical-device-integration.md`). Requiere el permiso de ubicación del teléfono; si se niega, la UI lo indica pero no bloquea el resto de la app. |
| 🟢 **Resuelto (2026-08-12), parcial** | Modo estacionado/armado (`systemMode`: `normal`/`armed`). Switch en la app, guarda la posición del vehículo al armar (`armedAt`) y alerta si se mueve más de 100 m estando armado (`vehicleMovedWhileArmed`). | `VehiculoController.alternarModoArmado`/`_evaluarModoArmado`, `DatabaseService.actualizarModoArmado`/`registrarAlertaModoArmado`, control en `client_home_screen.dart`. | Solo implementa 2 de los 8 estados que sugiere `physical-device-integration.md` (`normal`/`armed`) — `proximityWatch`, `suspiciousMovement`, `carjackingSuspected`, `theftConfirmed`, `service`, `offline` quedan para más adelante si se necesitan. No permite armar si el vehículo reporta velocidad > 5 km/h (evita armar "por error" en marcha). |
| 🟠 | Sin notificaciones (SMS, correo, llamada a central). | Pendiente explícito en `apuntes.txt`. | Depende de definir proveedor (Twilio/Firebase Cloud Messaging/central telefónica). |
| 🟢 **Resuelto (2026-08-12)** | Registro de datos del propietario desde la app móvil (nombre, RUT, email, teléfono, domicilio, contacto de emergencia). | Nueva pantalla `DatosPropietarioScreen`, accesible desde el ícono junto al historial en el AppBar. `DatabaseService.obtenerDatosPropietario`/`actualizarDatosPropietario`. | Mismo esquema de datos que ya usaba el panel web (campos planos en `dispositivos/{idDispositivo}`, no en `usuarios/{uid}` — se mantuvo así por consistencia, aunque signifique que si un dueño tiene 2 vehículos edita sus propios datos 2 veces). Se eliminó `usuario_propietario_model.dart`: era código muerto con una forma de datos que no coincidía con la real (sugería `usuarios/{uid}` y `misVehiculos`). No incluye marca/modelo/color/patente ni campos operativos (fecha instalación, mantenimiento, estado suscripción) — esos siguen siendo edición exclusiva del panel admin. |
| 🟢 **Resuelto (2026-08-12)** | Historial de eventos visible para el cliente. | Nueva pantalla `HistorialEventosScreen`, accesible desde el ícono de historial en el AppBar del dashboard móvil. Reutiliza `DatabaseService.escucharEventosDispositivo`. | Mismo dato y stream que la pestaña "Eventos" del panel admin; se factorizó el formateo de mensajes en `DeviceEventFormatter` para no duplicar lógica entre app y panel. |
| 🟢 **Resuelto (2026-08-12)** | Geocerca: zona fija (centro + radio) configurable por el usuario, independiente del modo armado y de la ubicación del teléfono. Alerta si el vehículo sale de la zona en cualquier momento. | Nueva pantalla `GeocercaScreen` (acceso desde el drawer), `EstadoDispositivo.geofence*`, `DatabaseService.actualizarGeocerca`/`obtenerGeocerca`/`registrarAlertaGeocerca`, `VehiculoController._evaluarGeocerca`. | Se decidió explícitamente con el usuario que esto fuera distinto de la heurística de modo armado (que solo compara contra el punto donde se armó) — la geocerca usa un centro fijo definido a mano y queda activa siempre, no solo mientras el sistema está armado. Radio configurable 200 m–20 km vía slider; sin `.validate` de forma en las reglas más allá de tipos/rango de `radiusMeters` (> 0). |
| 🟢 **Resuelto (2026-08-12)** | Color del vehículo integrado en el flujo móvil. | `vincular_vehiculo_screen.dart` (selector de color al vincular), `VehicleData.colorFor`, punto de color visible en la lista de vehículos del drawer. | Se fija una sola vez al vincular (igual que marca/modelo/patente hoy) — no hay pantalla en la app para cambiarlo después, solo el panel admin puede editarlo. Se guarda en `vehicles_meta/{id}.color` y `dispositivos/{id}.color` para que ambas superficies (app y panel) lo vean. |
| 🟢 **Resuelto (2026-08-12)** | Slider de corte de corriente optimizado. | `security_slider.dart` reescrito: gesto controlado en vez de `Slider` de Material. | Se encontró y corrigió un problema real, no solo estético: el `Slider` original movía el valor al punto exacto donde se tocaba el track, así que un tap accidental cerca del borde derecho podía superar el umbral (90%) y disparar el corte de corriente **sin arrastre real**. Ahora el gesto solo responde si empieza sobre el thumb. De paso se agregó una barra de progreso (antes no había ninguna señal visual de cuánto faltaba) y una animación de regreso más suave al soltar antes del umbral. |
| 🟢 **Resuelto (2026-08-12)** | ~~Bug~~ Feature: "comentario random (tiene un foco malo)" — en realidad era una nota sobre poder anotar señas particulares del vehículo (rayones, foco quemado, etc.) para identificarlo en caso de robo, no un bug. | Nueva sección "SEÑAS PARTICULARES" en `DatosPropietarioScreen`. `DatabaseService.obtenerDatosPropietario`/`actualizarDatosPropietario` ahora incluyen `comentario`. | El campo `comentario` ya existía en `dispositivos/{id}` — el panel admin lo tenía (`device_inventory_screen.dart`), pero el cliente no podía editarlo desde su celular. Aclarado directamente con el usuario que el ítem original de `apuntes.txt` no era un bug reproducible. |

## 2. Brechas — Panel Web (Admin)

| Prioridad | Brecha | Evidencia | Nota |
|---|---|---|---|
| 🟢 **Resuelto (2026-08-12)** | Mismo fix de comandos directos sin cola/ACK, ya que panel y app comparten `actualizarComandoDispositivo`. | `admin_dashboard_web.dart:_confirmCommand` → `updateDeviceCommand` → método ya corregido. | Un solo cambio en `database_service.dart` resolvió ambos frontends a la vez. |
| 🟢 **Resuelto (2026-08-12)** | Vista de comandos y su estado/ACK. | Pestaña "COMANDOS" en `admin_dashboard_web.dart`, sobre `device_commands/`. | El estado hoy es casi siempre "Pendiente" hasta que se resuelva el punto anterior (actuador directo). |
| 🟢 **Resuelto (2026-08-12)** | Vista de diagnóstico técnico: firmware/hardware version, señal GPS/red, batería de respaldo, último heartbeat. | Nueva pestaña "DIAGNÓSTICO" en `admin_dashboard_web.dart`, junto a CONTROL y DUEÑO. Lee directo del nodo `dispositivos/{id}` que ya escribe `registrarTelemetriaDispositivo`. | Sin trabajo de backend adicional — el dato ya existía, solo faltaba la pantalla. |
| 🟢 **Resuelto (2026-08-12)** | Vista de eventos críticos / auditoría, combinando `eventos/{deviceId}` (comandos remotos) y `device_events/{deviceId}` (heartbeat/tamper/panic/ack, sin contar heartbeat que es ruido rutinario). | Nueva pestaña "EVENTOS" en `admin_dashboard_web.dart`, alimentada por `DatabaseService.escucharEventosDispositivo`. | Sin trabajo de backend adicional — el dato ya existía, solo faltaba exponerlo. |
| 🟢 **Resuelto (2026-08-12)** | Filtro por organización/flota en el dashboard. | `AdminDeviceViewData.organizationId`/`matchesOrganization`, `AdminDashboardController.organizations`/`setOrganizationFilter`, chips nuevos en `admin_dashboard_web.dart`. | La UI del filtro solo se muestra si hay 2+ organizaciones distintas en la flota — con una sola (el caso de hoy) no aporta nada y se mantiene oculta. Empieza a funcionar solo el día que haya una segunda organización real. |
| 🟢 **Resuelto (2026-08-12)** | Doble confirmación para el comando más peligroso: activar corta corriente. | `admin_dashboard_web.dart:_confirmarCorteCorrienteReforzado`. | Se evaluó (según lo que pedía esta brecha) y se decidió reforzar solo **activar** corta corriente — desactivarlo (restaurar el motor) es la acción de recuperación, no necesita fricción extra. El admin debe escribir la patente de la unidad para habilitar el botón, y si el último dato de velocidad conocido es > 0 se muestra una advertencia de que el vehículo podría estar en movimiento. Humo y protocolo/sirena siguen con la confirmación simple de antes. Esto no decide la política de negocio de cuándo se permite cortar corriente en movimiento — eso sigue abierto (ver nota en Pista C). |

## 3. Brechas — Backend / API / Seguridad

| Prioridad | Brecha | Evidencia | Nota |
|---|---|---|---|
| 🟢 **Resuelto (2026-08-12)** | Reglas de Realtime Database publicadas: autenticación obligatoria, separación cliente/interno por rol, el cliente no puede tocar el actuador ni falsificar su propio ACK. | `database.rules.json` (raíz), referenciado desde `firebase.json`. Detalle y limitaciones conocidas en `docs/database-rules.md`. | **Acción manual pendiente antes de desplegar**: sembrar el primer usuario con `role: admin` a mano (Console o Admin SDK) — sin eso, nadie puede entrar al panel después del deploy. Verificado de forma manual (no automatizada) contra el emulador de RTDB el 2026-08-12: lectura sin autenticación devuelve "Permission denied", como corresponde. |
| 🟢 **Resuelto (2026-08-19)** | Decisión tomada: Cloud Functions (2ª gen), no servicio propio. Deployado de verdad en producción. | `.firebaserc` (proyecto `first-protection`), `functions/index.js:onRequestV2`, `deviceApi` corriendo en `https://us-central1-first-protection.cloudfunctions.net/deviceApi`. | Se eligió Cloud Functions porque el código ya estaba escrito pensando en eso (`exports.deviceApi`) y el proyecto ya está 100% en Firebase (Auth + RTDB) — es el camino de menor fricción para un prototipo de bajo volumen. `minInstances: 0` (sin costo fijo, acepta cold start ocasional). |
| 🟢 **Resuelto (2026-08-12)** | 2 bugs reales encontrados y corregidos al verificar contra el emulador de Functions (nunca se había probado así antes de hoy). | `functions/index.js`. | **(1)** `exports.deviceApi` se asignaba **antes** de `module.exports = {...}`, que reemplaza el objeto de exports entero — la Cloud Function nunca se registraba, en ninguna versión anterior de este archivo. **(2)** `parseJsonBody` releía el stream del request con `req.on('data'/'end')`, pero bajo el Functions Framework el body ya viene leído (`req.rawBody`) — reintentar leerlo rompía la conexión (`ECONNRESET`) en cualquier POST real. Ninguno de los 22 tests automatizados detectaba esto porque corren contra `handleApiRequest` directo, sin pasar por el wrapper real de Cloud Functions — quedó anotado como brecha de cobertura. |
| 🟢 **Resuelto (2026-08-12)** | Bug adicional: `saveTelemetry` escribía `undefined` en `device_events/.../metadata` cuando la telemetría no traía `power` o `location.speedKmh` (ambos opcionales en el contrato) — el Admin SDK real rechaza cualquier `undefined` y la escritura fallaba con 500. `memoryStore` nunca lo detectaba porque no valida forma de datos como Firebase real. | `functions/index.js:buildHeartbeatMetadata`, con test dedicado. | Se encontró recién al probar contra la RTDB real (por accidente, ver nota abajo) y se confirmó el fix contra el emulador de RTDB. |
| 🟢 **Resuelto (2026-08-12)** | Tests automatizados de la API de dispositivo (telemetría/comandos/ACK). | `functions/test/device-api.test.js` (Node `--test`, 16 casos), corre contra el servidor real vía `npm test` en `functions/`. Cubre firma HMAC válida/inválida/expirada, rangos de lat/lng/velocidad/voltaje, ciclo comando pendiente→recibido→ACK, comando expirado, y `DEVICE_API_SKIP_SIGNATURE`. | De paso se cerraron 2 brechas que el propio contrato marcaba como pendientes: "ignorar sequence repetidos" (antes no existía) y validar rango de `speedKmh`/`vehicleVoltage` (antes solo se validaba lat/lng). Sigue sin existir un chequeo de `deviceId` desconocido (hoy cualquier `deviceId` nuevo se crea implícitamente en el primer POST) — ver `docs/device-api-contract.md`. |
| 🟠 | API keys de Google Maps sin restringir por dominio/paquete/SHA-1/APIs permitidas. | `README.md` pendientes. | Tarea de configuración (no de código), rápida de resolver. |
| 🟢 **Resuelto (2026-08-12), parcial** | Rate limiting en creación de comandos: máximo 5 comandos por dispositivo cada 10 segundos, devuelve 429 si se supera. | `functions/index.js:commandRateLimited`, cubierto en `functions/test/device-api.test.js`. | **No** cubre rotación de `deviceSecret` (sigue pendiente, ver nota abajo) ni rate limit de telemetría/eventos — el foco fue la superficie más sensible (comandos de actuador). |
| 🟢 **Resuelto (2026-08-12)** | Validación server-side de comandos peligrosos: `type`/`target` deben ser enums conocidos, y `setActuator` exige `target` de tipo actuador con `value` booleano. | `functions/index.js:validateCommandPayload`, cubierto en `functions/test/device-api.test.js`. | Antes cualquier payload llegaba a `device_commands/` sin validar forma — la única barrera era la UI. Esto **no** decide política de negocio (ej. bloquear corta corriente en movimiento sigue abierto, es decisión de negocio/legal, ver Pista A nota y `physical-device-integration.md`). |
| 🟠 | Rotación de `deviceSecret` sin implementar. Hoy además no hay secreto por dispositivo: todos comparten un único `DEVICE_SIM_SECRET`. | `functions/index.js:DEFAULT_DEVICE_SECRET`. | Requiere primero un flujo de aprovisionamiento de dispositivo (generar y guardar un secreto por `deviceId`) que hoy no existe — no es solo agregar rotación, es una brecha más grande que la nota original sugería. **Actualización 2026-08-19**: al menos ya no es el fallback débil `"dev-secret"` — se generó un secreto real de 256 bits y quedó en Secret Manager (`firebase functions:secrets:set DEVICE_SIM_SECRET`, declarado en `secrets:[...]` de `deviceApi`), pero sigue siendo un único secreto compartido, no por dispositivo. |
| 🟢 **Resuelto (2026-08-19)** | `DEVICE_API_SKIP_SIGNATURE` existe como variable para saltar la firma HMAC — riesgo si queda activa fuera de desarrollo. | `Guía de desarrollo y entornos` (PDF), sección "Variables y secretos". | Confirmado en el deploy real del 2026-08-19: no se configuró (ni se configuró ninguna otra variable) más allá del secreto `DEVICE_SIM_SECRET`, así que en producción `process.env.DEVICE_API_SKIP_SIGNATURE` es `undefined` y la firma HMAC queda obligatoria. No hay un chequeo automático que lo bloquee si alguien la agrega después — sigue siendo una responsabilidad manual. |
| 🟠 | Falta probar los endpoints con el hardware real (SIM7600) y validar el payload armado desde STM32 + NEO-M8N. | *Contrato API dispositivo* (PDF), sección "Pendientes de cierre". | Depende de que exista hardware — mientras tanto se puede seguir validando contra el simulador. |
| 🟡 | Sin proceso formal para crear usuarios admin y asignar roles. | `README.md` pendientes. | |
| 🟡 | Falta definir la política operacional exacta de cuándo se puede activar corta corriente/humo/sirena (¿solo confirmación humana? ¿reglas automáticas?). | `docs/physical-device-integration.md` y *Contrato API dispositivo* (PDF) coinciden en dejarlo abierto. | Es una decisión de negocio/legal, no solo técnica — conviene resolverla con el cliente. **Ver propuesta detallada en la sección "Propuesta — Política De Corte De Corriente" más abajo**, pendiente de confirmar con el cliente en llamada del 2026-09-07. |
| 🟡 | Los 22 tests automatizados de la API prueban `handleApiRequest` directo, nunca el wrapper real de Cloud Functions (`exports.deviceApi`). | `functions/test/device-api.test.js`. | Por eso los 2 bugs de arriba no los detectaban. Sería valioso un test de humo contra `firebase emulators:start --only functions` (lo que se hizo manualmente hoy) automatizado en CI, no solo manual. |

### ⚠️ Incidente Menor (2026-08-12): Escritura Accidental En Producción Durante Pruebas

Al verificar el wrapper de Cloud Functions contra el emulador (`firebase emulators:start --only functions`, **sin** `database`), una llamada de prueba escribió un comando real en `device_commands/GPS-EMUTEST2` de la base de datos de **producción** — el emulador de Functions por sí solo no aísla las llamadas a servicios no emulados; usa las credenciales reales (ADC) y avisa de esto en su propio log. Se detectó, se limpió (`firebase database:remove`) y se repitió la prueba con `--only functions,database` juntos (que sí redirige automáticamente vía `FIREBASE_DATABASE_EMULATOR_HOST`), confirmando que las reglas de `database.rules.json` también funcionan correctamente contra el emulador de RTDB (lectura sin auth devuelve "Permission denied", como debe ser). Lección para la próxima vez: nunca levantar el emulador de `functions` solo si el código puede tocar la base de datos — siempre junto con `database`.

## 4. Brechas — Hardware / Firmware (referencia, no depende de este repo)

| Prioridad | Brecha | Evidencia | Nota |
|---|---|---|---|
| 🟢 **Resuelto (2026-08-12)** | Módulo SIM/celular definido para el prototipo: **A7670C/A7670SA** (LTE Cat-1), con el SIM7600 (Cat-4) reservado como upgrade para una versión más profesional/productiva futura. | `docs/hardware-roadmap.md` sección "Decisión De Modem" (12-ago-2026). | Pendiente no bloqueante: confirmar bandas exactas del A7670 contra el operador del piloto. |
| 🟠 | Controlador principal STM32 — dado como definido en los PDF de mayo, no mencionado como decisión pendiente en los docs de julio (consistente, sin conflicto). | *Arquitectura técnica*, *Estado del proyecto* (PDF). | |
| 🟢 | GPS/GNSS: módulo NEO-M8N (familia u-blox NEO-M8N/GY-GPSV3-NEO) — coincide entre repo y PDF, con datasheet completo ya en mano (UART 9600–460800 baud, 3.3–6V, precisión ~2m). | `docs/hardware-roadmap.md` + datasheet *GY-NEO-M8N GPS MODULE* (PDF). | Sin conflicto — este componente está resuelto y documentado a nivel de specs. |
| 🟠 | Circuitos de sirena, humo y corta corriente sin definir (relés/MOSFETs optoaislados marcados como "requerido" pero sin circuito). | `docs/hardware-roadmap.md` Fase 0; *Estado del proyecto* (PDF) sección "Esquema de hardware definido para prototipo". | |
| 🟠 | Fuente DC-DC automotriz (12V → 5V/3.3V) sin validar con protecciones de ruido, fusible y transientes. | *Estado del proyecto* (PDF), "Pendientes de validación hardware". | No mencionado en los docs de julio — información nueva que suma al roadmap. |
| 🟠 | Antenas LTE y GNSS sin definir conector/tipo exacto según placa final. | *Estado del proyecto* / *Arquitectura técnica* (PDF). | |
| 🟡 | Pinout del STM32: **definido para el banco** (NUCLEO-F401RE, ver `firmware/README.md`, 2026-11-05) — UART GNSS, GPIO actuadores, ignición y pantalla. Falta UART del módem (reservado USART6) y ADC de voltaje. | *Arquitectura técnica* (PDF), "Pendientes técnicos"; `firmware/README.md`. | El pinout de la placa final puede cambiar según el modelo STM32 que se elija, pero el de banco ya permite avanzar con firmware real. |
| 🟠 | Botón físico y tipo de pulsaciones sin definir a nivel de hardware (el comportamiento lógico ya está especificado en `physical-device-integration.md`). | | |
| 🟡 | Lectura de voltaje/ignición (diagnóstico eléctrico) sin circuito ADC/divisor definido. | *Estado del proyecto* (PDF). | |
| 🟢 **Corregido (2026-11-05)** | Pantalla de diagnóstico: LCD monocromática 128x64 **GM12864-03A** (controlador ST7567, SPI). | Módulo físico (pines CS/RST/A0/SCK/SDA/GND/VDD/BA/BK); `firmware/src/display.c`. | Los docs decían "OLED 1.3" I2C", pero el componente comprado es esta LCD. Driver reescrito para ST7567; contraste y orientación ajustables en vivo por serial (`contraste N`, `girar`). |
| 🟡 **En curso (desde 2026-10-20)** | Firmware MVP (Fase 3) sobre NUCLEO-F401RE en banco: LEDs simulan humo/sirena/corte/protocolo/armado, botón oculto, ignición, GPS NEO-M8N y pantalla LCD. Habla con la `deviceApi` real vía `scripts/stm_serial_bridge.py`, que cumple el rol del módem A7670 por USB hasta tenerlo. | `firmware/`, `firmware/README.md`. | Falta validar GPS y LCD con los módulos físicos conectados, y reemplazar el puente USB por el A7670. |

---

## 5. Plan De Trabajo Por Frentes

Se organiza en **4 pistas paralelas** (para "atacar todos los frentes" a la vez) más un hito de sincronización que las cruza. Dentro de cada pista, el orden importa (de arriba hacia abajo); entre pistas, pueden avanzar simultáneamente con distintas personas/tiempos.

### Hito de sincronización (cruza Móvil + Web + Backend) — ✅ Resuelto 2026-08-12

Era el cambio más importante porque hasta el 11-ago la app y el panel alteraban el actuador directamente, lo cual es incompatible con tener un dispositivo físico real:

1. ✅ Backend: `device_commands` ahora es el único camino — **todo comando pasa por cola pendiente → ACK**, sin tocar el campo del actuador hasta que el dispositivo confirme (`functions/index.js:ackCommand`).
2. ✅ Panel web: vista de comando pendiente/estado (pestaña "COMANDOS", Sprint 1) y ya no escribe el actuador directo.
3. ✅ App móvil: mismo cambio + estado visual (pendiente/ejecutado/fallido/expirado) en el slider y botones de humo/sirena (Sprint 1).
4. ✅ El simulador (`scripts/stm_simulator.py`) sigue respondiendo el ACK; el backend ahora usa ese ACK para actualizar el actuador real, en vez de que la app lo adivine.

Efecto práctico: al presionar un botón, el estado va a mostrar "Pendiente" hasta que el simulador (corriendo con `npm run serve:device-api` + `python scripts/stm_simulator.py`) haga el siguiente poll y confirme — recién ahí el botón/slider refleja el cambio real. Esto es esperado y correcto; antes era instantáneo pero falso.

⚠️ **Corrección 2026-08-19**: lo anterior describía el diseño correctamente, pero el punto 4 (backend usa el ACK del simulador para actualizar el actuador real) **nunca se había probado con el backend desplegado de verdad hasta hoy** — y al probarlo se encontró que no funcionaba: la función servía los comandos desde memoria del proceso, no desde la base real donde la app los escribe. Ver "⚠️ Bug Crítico Encontrado Y Corregido (2026-08-19)" más abajo para el detalle completo y la corrección ya verificada contra producción.

### Pista A — App Móvil

1. ✅ ~~Migrar comandos de escritura directa a modelo pendiente/ACK~~ — resuelto 2026-08-12 (ver hito de sincronización).
2. ✅ ~~Mostrar estado de comando en UI~~ — resuelto 2026-08-12.
3. ✅ ~~Registrar `liveLocation` del usuario + lógica básica de cercanía usuario-vehículo~~ — resuelto 2026-08-12.
4. ✅ ~~Modo estacionado/armado~~ — resuelto 2026-08-12, parcial (solo `normal`/`armed`, ver brecha arriba).
5. ✅ ~~Formulario de datos del propietario (nombre, RUT, email, teléfono, domicilio, contacto de emergencia)~~ — resuelto 2026-08-12.
6. ✅ ~~Historial de eventos para el cliente~~ — resuelto 2026-08-12.
7. 🟠 Notificaciones (definir proveedor primero: push / SMS / correo / llamada). **Pausado a pedido del cliente — es config/decisión, se retoma junto con la restricción de API keys de Maps (Pista C ítem 4).**
8. ✅ ~~Geocerca~~ — resuelto 2026-08-12.
9. ✅ ~~Color de vehículo~~, ✅ ~~optimización de slider~~ y ✅ ~~"señas particulares" del vehículo~~ (era un feature, no un bug) — resueltos 2026-08-12.

### Pista B — Panel Web

1. ✅ ~~Migrar comandos al modelo pendiente/ACK~~ — resuelto 2026-08-12 (ver hito de sincronización).
2. ✅ ~~Vista de comandos pendientes y su estado~~ — resuelto 2026-08-12.
3. ✅ ~~Vista de diagnóstico técnico (firmware/hardware version, señal, batería, `lastSeenAt`)~~ — resuelto 2026-08-12.
4. ✅ ~~Vista de eventos críticos / auditoría~~ — resuelto 2026-08-12.
5. ✅ ~~Filtro por organización/flota~~ — resuelto 2026-08-12 (oculto hasta que exista una 2ª organización real).
6. ✅ ~~Reforzar confirmación de comandos peligrosos~~ — resuelto 2026-08-12 (doble confirmación al activar corta corriente).

### Pista C — Backend / Seguridad

1. ✅ ~~Redactar y publicar reglas de Realtime Database por rol~~ — resuelto 2026-08-12 (sin filtro por organización todavía, ver `docs/database-rules.md`). Pendiente operativo: sembrar el primer admin antes de desplegar.
2. ✅ ~~Decidido 2026-08-12: Cloud Functions, código listo y verificado contra el emulador~~ — **deployado de verdad en producción el 2026-08-19** tras vincular la cuenta de facturación Blaze. `deviceApi` corriendo en `https://us-central1-first-protection.cloudfunctions.net/deviceApi` (ver "Actualización 2026-08-19" arriba para el detalle: secreto HMAC generado y declarado en `secrets:[...]`, función huérfana `enviarAlerta` encontrada y borrada).
3. ✅ ~~Tests automatizados de la API de dispositivo (payloads válidos/inválidos, firma HMAC, expiración)~~ — resuelto 2026-08-12.
4. 🟠 Restringir API keys de Google Maps. **Pausado a pedido del cliente — retomar más adelante.**
5. ✅ ~~Rate limiting por dispositivo (creación de comandos)~~ — resuelto 2026-08-12. 🟠 Rotación de secretos por dispositivo sigue pendiente (requiere aprovisionamiento por `deviceId` primero, ver brecha arriba).
6. ✅ ~~Validación server-side de comandos peligrosos~~ — resuelto 2026-08-12.
7. 🟡 Proceso formal de alta de usuarios admin/roles.

### Pista D — Hardware / Firmware (seguimiento, ejecución fuera de este repo)

0. ✅ ~~Aclarar la contradicción SIM7600 vs. "sin módem definido"~~ — resuelto 2026-08-12 (ver Actualización en Hallazgo Crítico arriba).
1. 🟠 Confirmar bandas exactas del módem A7670 (prototipo) contra el operador del piloto. Ya no bloquea el inicio de Fase 3, pero sí que el prototipo conecte en la práctica.
2. 🟠 Definir pinout del STM32 (UART GNSS, UART/USB módem, GPIO actuadores, ADC voltaje/ignición).
3. 🟠 Definir circuitos de sirena, humo y corta corriente (relés/MOSFETs optoaislados).
4. 🟠 Definir botón físico y pulsaciones a nivel de hardware.
5. 🟠 Validar fuente DC-DC automotriz (ruido, fusible, transientes) y tipo de antenas LTE/GNSS.
6. Luego: Fase 3 (Firmware MVP) → Fase 4 (banco de pruebas) → Fase 5 (vehículo controlado) → Fase 6 (MVP operativo), según `docs/hardware-roadmap.md`.

---

## 6. Mensaje Sugerido Para El Cliente

- Software (app + panel + backend) tiene un plan concreto y puede avanzar en paralelo en 3 pistas ya en marcha.
- El bloqueo de hardware que frenaba la Fase 3 (elegir el módem celular) ya se resolvió: se eligió un módem económico (A7670, LTE Cat-1) para esta etapa de prototipo, dejando un módem más rápido (SIM7600) anotado como upgrade para una versión más profesional más adelante. Esto es coherente con el alcance actual del proyecto: un prototipo/MVP para validar el sistema completo, no un producto para fabricar en volumen.
- El backend ya está desplegado de verdad en producción (2026-08-19), no solo verificado en el emulador — la API de dispositivo (`deviceApi`) está corriendo en Cloud Functions con firma HMAC obligatoria.
- Antes de cualquier demo con datos reales o usuarios externos, quedan 2 tareas: restricción de API keys de Google Maps (seguridad, no negociable) y sembrar el primer usuario admin en la base de datos (operativo, sin esto nadie entra al panel). Las reglas de Realtime Database y dejar de escribir actuadores directo desde la UI ya se resolvieron el 2026-08-12.
- Detalle no técnico interesante: al deployar apareció una función (`enviarAlerta`) que ya existía en producción de una sesión anterior fuera de este repo, sin código versionado — se eliminó porque no se usa en ningún lado hoy. Vale la pena preguntar de dónde salió, por si hay trabajo de notificaciones ya empezado que convenga recuperar en vez de rehacer.
- Existen documentos previos (mayo 2026) que hablan de un flujo de comandos "cerrado" y reglas Firebase "versionadas" que no coinciden con el código actual — vale la pena preguntar si ese trabajo se hizo en otro lugar y se perdió, antes de asumir que hay que rehacerlo desde cero.

## 7. Plan De Pruebas (QA) — Base Para Demo

Tomado del *Manual interno de uso y pruebas* (PDF, may-2026). Sigue siendo válido como checklist aunque el flujo de comandos todavía no esté cerrado — de hecho, sirve para detectar justamente ese tipo de brechas.

**Roles de prueba:**

| Rol | Debe poder | No debe poder |
|---|---|---|
| Cliente | Iniciar sesión, ver sus vehículos, revisar mapa/telemetría, solicitar comandos permitidos. | Acceder al panel admin, ver vehículos de otros clientes, modificar inventario global. |
| Admin | Acceder al command center, gestionar inventario, buscar dispositivos, solicitar comandos, revisar estados. | Omitir auditoría de comandos o ejecutar acciones sin registro. |
| Operador/Técnico | Monitorear flota, revisar diagnóstico, apoyar pruebas y operaciones autorizadas. | Cambiar permisos globales o saltar validaciones de seguridad. |

**Datos ficticios recomendados:** organización `first-protection`, cliente demo, admin demo, dispositivo `GPS-SIM001`, patente `TEST-01`. **Regla de privacidad:** nunca usar RUT, teléfono, dirección o datos personales reales en pruebas o evidencias compartidas — esto aplica también a cualquier captura que se muestre en la reunión con el cliente.

**Casos mínimos de prueba:**

| ID | Caso | Resultado esperado |
|---|---|---|
| TC-01 | Login cliente | Cliente accede solo a su experiencia móvil. |
| TC-02 | Login admin | Admin accede al command center. |
| TC-03 | Bloqueo cliente en admin | Cliente no autorizado vuelve al login admin con error. |
| TC-04 | Telemetría simulada | App/panel muestran datos del dispositivo simulado. |
| TC-05 | Comando humo | Se crea comando y queda auditado. |
| TC-06 | Corta corriente | Requiere acción explícita y muestra estado del comando. |
| TC-07 | Inventario | Alta/edición se refleja en tabla y datos del panel. |
| TC-08 | Evento crítico | Escenario `carjacking` registra evento y alerta. |

**Criterios para aprobar una demo:** login cliente y admin funcionan; cliente no accede al panel admin; admin ve dispositivos e inventario; cliente ve su vehículo; se puede crear al menos un comando y queda auditado; **el estado del comando se muestra en la UI** (hoy no se cumple — ver brechas de sección 1 y 2); no se usan datos personales reales.

Pendiente: este plan de pruebas no está formalizado en el repo (`test/` solo tiene `models_test.dart`). Vale la pena convertirlo en un checklist repetible (manual o automatizado) antes de la próxima demo.

## 8. Para Retomar La Próxima Sesión

- ~~**Acción inmediata pendiente**: vincular cuenta de facturación (plan Blaze)~~ — resuelto 2026-08-19, ver "Actualización 2026-08-19 — Deploy Real De Cloud Functions" arriba.
- ~~**Acción inmediata pendiente**: sembrar el primer usuario con `role: admin`~~ — resuelto 2026-08-19. Se confirmó primero que las reglas ya estaban desplegadas en producción (lectura sin auth vía REST directo a la RTDB devuelve `401 Permission denied`). Se creó la cuenta `admin@first-protection.cl` en Firebase Auth (vía Identity Toolkit REST, password generado y entregado solo en el chat, no queda en ningún archivo) y se sembró `usuarios/{uid}` con `role: admin` vía `firebase database:set` (la CLI tiene acceso administrativo y por eso puede escribir ese nodo aunque las reglas normales no lo permitirían todavía a nadie). Verificado leyendo el nodo de vuelta. Pendiente: cambiar el password desde el panel al primer login y guardar credenciales en el gestor de contraseñas del equipo.
- ~~Commitear los cambios de código pendientes en `functions/index.js`~~ — ya estaba resuelto, solo esta nota había quedado desactualizada. Verificado 2026-09-07 (`git status` limpio, `git log -- functions/index.js` confirma ambos cambios en el commit `c87ab24` del 19-ago): (1) declaración de `secrets: ["DEVICE_SIM_SECRET"]` en `deviceApi`, (2) fix del bug crítico de comandos (`pickPendingCommand`, `nextCommand`/`ackCommand`/`countPendingCommands` leyendo de RTDB real en vez de solo memoria) + 4 tests nuevos en `functions/test/device-api.test.js`, ver "⚠️ Bug Crítico Encontrado Y Corregido (2026-08-19)" arriba.
- Decisiones del usuario aún abiertas: política de corte de corriente automático (Pista C), proveedor de notificaciones (Pista A, pausado), restringir API keys de Maps (Pista C, pausado).
- Ver sección "⚠️ Incidente Menor" arriba antes de volver a levantar el emulador de Functions — siempre junto con `database`, nunca solo.

## 9. Propuesta — Política De Corte De Corriente (Preparada Para Llamada Con Cliente 2026-09-07)

Preparado antes de una llamada de conversación con el cliente (sin demo) para discutir la política de negocio de cuándo se permite cortar corriente remotamente. **Es una recomendación, no una decisión tomada** — queda pendiente de que el cliente la confirme o la ajuste en la llamada, y de una revisión legal si el cliente lo estima necesario. Responder acá lo que haya quedado acordado.

### Regla propuesta

Nunca cortar corriente con el vehículo en movimiento — como **bloqueo técnico server-side**, no solo una advertencia de UI que se puede ignorar (que es lo único que existe hoy, ver `admin_dashboard_web.dart` diálogo reforzado de corte de corriente).

1. **Bloqueo duro en `validateCommandPayload` (`functions/index.js`)**: rechazar el comando de corte de corriente si el vehículo no está "confirmado detenido" (ver definición abajo). Mismo umbral (5 km/h) que ya usa `vehiculo_controller.dart` para no permitir "armar" en movimiento — consistente con una decisión que el propio sistema ya tomó en otro lado.
2. **"Cortar en el próximo stop"** en vez de solo rechazar: si no está confirmado detenido, el comando queda en la cola existente (`device_commands/`) y se ejecuta automáticamente en cuanto la telemetría confirme el estado detenido, en vez de obligar al admin a reintentar a mano.
3. **Corte de corriente nunca 100% automático**, ni siquiera si en el futuro se automatiza la detección de robo (`carjackingSuspected`/`theftConfirmed`, ver `physical-device-integration.md`) — el sistema puede armar la sospecha y notificar, pero la ejecución del corte siempre la confirma una persona.

### Definición de "confirmado detenido" — el punto que hay que resolver primero

El problema de fondo: `speedKmh` es un campo **opcional**, y hoy si no llega se trata como `0` (`functions/index.js:294`, `compatibilityDeviceState`) — es decir, "sin dato" se confunde con "detenido". Para una acción irreversible y peligrosa eso está al revés: **ante cualquier incertidumbre hay que asumir que el vehículo podría estar en movimiento, nunca lo contrario.**

"Confirmado detenido" debería exigir las **tres condiciones juntas**, no solo `velocidad == 0`:

| Condición | Por qué |
|---|---|
| `gpsFix: true` en la última lectura | El simulador ya lo manda (`stm_simulator.py`), pero hoy no se guarda/valida en el backend. Sin fix, el GPS no tiene forma de saber si hay movimiento. |
| `speedKmh` reportado explícitamente (no ausente) y `== 0` (o bajo un umbral chico por ruido normal) | Evita que "no llegó el dato" se lea como "está detenido". |
| Esa lectura es **reciente** (comparada contra `lastSeenAt`, que ya existe y se usa en la pestaña "Diagnóstico") | Evita usar una velocidad vieja de antes de perder señal (túnel, subterráneo) como si fuera el estado actual. |

Si cualquiera de las tres falla → estado "no se puede confirmar que esté detenido" → el comando queda en cola (punto 2 arriba), nunca se ejecuta a ciegas.

**Casos concretos:**

| Situación | Comportamiento hoy | Comportamiento propuesto |
|---|---|---|
| GPS sin fix (túnel, subterráneo) | Se guarda como `velocidad: 0`, parece detenido | Tratado como "desconocido", no se ejecuta el corte |
| Última lectura vieja (perdió señal hace rato) | Se sigue mostrando esa velocidad como si fuera actual | Dato viejo = desconocido, no se ejecuta |
| Dispositivo offline (sin telemetría) | Panel no muestra advertencia si no hay dato | Mismo criterio: sin señal reciente = no se ejecuta |
| Realmente detenido, `gpsFix: true`, lectura fresca en 0 | Se permite (con advertencia ignorable) | Único caso donde se permite ejecutar |

### UI: reemplazar la advertencia ignorable

El diálogo reforzado del panel admin (`admin_dashboard_web.dart`, líneas ~1191-1253) hoy solo advierte si `velocidad > 0`, pero el botón queda habilitado igual. Propuesta: si no está "confirmado detenido", el botón se deshabilita o exige un override explícito y auditado ("no puedo confirmar que esté detenido, igual quiero intentarlo") en vez de un check silencioso.

### Nota para hardware (no bloqueante para esta decisión)

El GPS solo nunca va a ser 100% confiable para esto. Si el STM32 termina teniendo lectura de voltaje/ignición (ya listada como pendiente 🟡 en la Pista D), esa señal serviría de respaldo para corroborar "motor apagado" sin depender solo del GPS — vale la pena que el equipo de hardware lo tenga en mente al definir el pinout, sin que esto bloquee el MVP.

### Respuesta del cliente (completar después de la llamada)

*(pendiente — anotar acá lo que se acuerde: ¿se confirma esta regla tal cual, se ajusta el umbral/tiempos, se pide revisión legal, se descarta el "cortar en el próximo stop", etc.?)*

## 10. Otras Preguntas De Lógica De Negocio Preparadas Para La Llamada (2026-09-07)

Mismo criterio que la sección 9: son recomendaciones para discutir en la llamada de conversación con el cliente (sin demo), no decisiones tomadas. El hardware queda explícitamente fuera de esta ronda — se retoma en otra sesión. Responder acá lo que quede acordado.

### 0. Principio general acordado con el usuario: notificaciones activas en todo evento de seguridad

El usuario planteó que, al ser una aplicación de urgencia/emergencia, **las notificaciones deben estar presentes en todo momento y evento** — una alerta que solo queda registrada en un log y nadie ve en el momento es una falla del propósito central del producto, sin importar qué tan bien esté construido el resto. Esto reordena la prioridad: notificaciones deja de ser un ítem pausado y pasa a ser la pieza de la que dependen casi todas las preguntas de abajo (1 y 5 en particular no tienen sentido sin esto resuelto primero).

**Decidido por el usuario (2026-09-07):** se notifica **exclusivamente lo de seguridad, pero absolutamente todo dentro de esa categoría** — cero telemetría rutinaria (heartbeat normal, posición sin alerta se queda solo visible en la UI, no como push), y cero eventos de seguridad silenciosos, sin excepción. Ya no es una pregunta abierta, es principio de diseño a implementar.

**Checklist de "todo lo de seguridad"** — armado cruzando lo ya implementado en código con el catálogo de eventos esperados de `docs/physical-device-integration.md`, para que la implementación de notificaciones no se quede corta silenciosamente:

Ya implementados hoy (falta conectarles notificación activa):
1. Comando peligroso ejecutado/fallido/expirado (corte de corriente, humo, sirena).
2. `vehicleMovedWhileArmed` — vehículo se movió estando armado.
3. `posibleAlejamientoVehiculo` — alejamiento sospechoso usuario-vehículo.
4. Salida de geocerca.

Documentados como esperados del dispositivo físico, aún sin implementar (catálogo de `physical-device-integration.md`, sección "Modos Del Sistema" y "Boton Fisico Bajo El Volante" — se resuelven junto con el hardware, pero quedan anotados acá porque la regla de notificación ya aplica desde ya):
5. `panicButtonPressed` (botón físico, pulsación corta).
6. Protocolo activado (pulsación larga del botón físico).
7. Cancelación de protocolo (doble pulsación).
8. Manipulación/tamper del dispositivo.
9. Batería de respaldo baja.
10. Pérdida de GPS.
11. Ignición inesperada estando armado.
12. Dispositivo sin heartbeat reciente estando armado — resuelve la pregunta 5 de abajo; el propio doc ya sugiere el parámetro `heartbeatTimeoutSeconds` (60-180s).
13. Cambio de `systemMode` hacia estados de riesgo (`suspiciousMovement`, `carjackingSuspected`, `theftConfirmed`).

### 1. Alertas que hoy quedan registradas pero no notifican a nadie

- **Alejamiento sospechoso** (usuario lejos del vehículo + vehículo en movimiento, `vehiculo_controller.dart`): hoy solo escribe el evento `posibleAlejamientoVehiculo`, no notifica ni cambia `systemMode`. **Ya resuelto por el punto 0**: pasa a requerir notificación activa, sin excepción (es el ítem 3 del checklist).
- **Salida de geocerca**: mismo caso, hoy solo `registrarAlertaGeocerca` pasivo. **Ya resuelto por el punto 0** (ítem 4 del checklist).
- **Pregunta que sigue abierta:** además de notificar (ya decidido), ¿alguno de estos dos debería escalar el `systemMode` automáticamente (ver punto 2), o se mantiene solo como alerta informativa?

### 2. Estados del sistema — hoy solo 2 de 8

El modo armado hoy solo implementa `normal`/`armed`. `docs/physical-device-integration.md` sugiere 6 estados más: `proximityWatch`, `suspiciousMovement`, `carjackingSuspected`, `theftConfirmed`, `service`, `offline`. **Pregunta:** ¿priorizar la implementación de alguno ahora (probablemente `carjackingSuspected`/`theftConfirmed` son los de mayor valor percibido por el cliente), o mantenerlo simple por ahora?

### 3. Nivel de fricción por comando peligroso

Ya se reforzó la confirmación solo para **corte de corriente** (doble confirmación, patente + advertencia de velocidad). **Pregunta:** ¿humo y sirena/protocolo deberían tener el mismo nivel de confirmación reforzada, o son de menor riesgo y basta la confirmación simple actual?

### 4. Qué puede pedir un cliente vs. solo un admin

El plan de pruebas (sección 7) dice que el cliente puede "solicitar comandos permitidos", pero esa distinción no está escrita como regla explícita en ningún lado, solo implícita en la UI actual. **Pregunta:** ¿cuáles comandos exactamente debería poder accionar un cliente desde su celular sin pasar por un admin? (ej. ¿sirena sí, corte de corriente no?).

### 5. Dispositivo que deja de reportar mientras está armado (silencio ≠ "sin señal de red")

Si el vehículo está armado y el dispositivo deja de enviar telemetría por completo, hoy no hay ninguna regla que distinga "perdió cobertura normal" de "alguien lo desconectó/saboteó a propósito". **Ya resuelto por el punto 0** (ítem 12 del checklist): sí, debe generar alerta y notificar activamente. **Pregunta que sigue abierta:** el valor exacto de `heartbeatTimeoutSeconds` — el doc sugiere 60-180s, falta que el cliente confirme o ajuste ese rango según qué tan tolerante quiere ser a falsos positivos por cobertura débil.

### 6. Proceso de alta de administradores

Ya anotado como pendiente 🟡 en la sección 3. Hoy no hay proceso formal de quién puede crear un usuario admin ni con qué criterio (el primero se creó manualmente vía consola/CLI). **Pregunta:** ¿tiene el cliente una preferencia (solo él aprueba altas, un formulario, seguir haciéndolo manual por ahora dado el volumen bajo)?

### 7. Cancelar un protocolo de emergencia ya activo — hoy sin ninguna fricción

`protocoloActivo` (sirena/humo según reglas locales del firmware) es un solo booleano toggle, **con el mismo botón/comando en ambas direcciones** — no existe una acción separada para "activar" vs. "cancelar":

- **App cliente** (`client_home_screen.dart:361`): un solo tap llama `vCtrl.cambiarEstadoProtocolo(!estado.protocoloActivo)` — **sin ningún diálogo de confirmación**. Un tap activa, otro tap idéntico lo cancela.
- **Panel admin** (`admin_dashboard_web.dart:504-509`): mismo patrón, pero pasa por `_confirmCommand`, el diálogo **simple** (igual que "humo"), no el reforzado que sí tiene corte de corriente (patente + advertencia de velocidad).
- No hay ninguna regla de rol: cualquier cliente dueño o cualquier admin puede tanto activarlo como cancelarlo, sin distinción de contexto.

**Por qué es un problema real:** si alguien roba el vehículo con el teléfono del dueño adentro, o **obliga al dueño bajo coacción** a cancelar la alerta, hoy basta un tap sin fricción para apagar toda la respuesta de seguridad recién activada — justo lo opuesto de lo que se espera de un sistema antirrobo (activar fácil y rápido está bien; cancelar una emergencia ya confirmada debería ser difícil de hacer bajo presión o por error). `docs/physical-device-integration.md:88` ya anticipaba esto como pregunta abierta ("cancelar protocolo, **si el negocio lo permite**"), pero nunca se resolvió en código — hoy "lo permite" por default, sin que nadie lo haya decidido a propósito.

**Preguntas para el cliente:**
1. ¿Quién debería poder cancelar un protocolo ya activo — solo un admin desde el panel (nunca el dueño desde su celular, justo por el escenario de coacción), o el dueño también pero con más fricción?
2. ¿Cancelar debería tener el mismo nivel de confirmación reforzada que corte de corriente, o incluso más (revertir una alerta real de robo es más grave que activarla)?
3. ¿Tiene sentido un pequeño período de espera obligatorio antes de permitir cancelar (para que no sea instantáneo bajo presión), o eso generaría más problemas que soluciones en un caso legítimo de falsa alarma?

### 8. `estadoSuscripcion` no restringe nada hoy

Existe el campo `estadoSuscripcion` (ACTIVO/otro) en el inventario del panel admin (`device_inventory_screen.dart`), pero es puramente informativo — no hay ningún punto en `functions/index.js` ni en los controladores que lo lea para bloquear algo. Un dispositivo marcado como suspendido/vencido sigue recibiendo telemetría y ejecutando comandos exactamente igual que uno activo. **Pregunta:** ¿debería la suscripción realmente restringir el servicio (bloquear comandos, dejar de procesar al dispositivo) cuando no está activa, o por ahora es solo un dato administrativo sin efecto?

### 9. ¿Existe (o debería existir) una central de monitoreo humana?

`apuntes.txt` menciona notificaciones por "SMS, correo, **llamada a central**" — sugiere que en algún momento se pensó en algo más que solo avisarle al dueño desde su celular. **Pregunta:** ¿la responsabilidad de reaccionar a una alerta de seguridad recae solo en el dueño/admin vía notificación push, o el cliente tiene (o planea tener) una central de monitoreo 24/7 que también debería recibir estas alertas? Esto cambia el diseño de "a quién se notifica cada evento" (ver punto 0).

### 10. Retención y privacidad de datos personales

El sistema ya guarda RUT, domicilio y contacto de emergencia reales de clientes en producción (no solo en pruebas, ver regla de privacidad de la sección 7). No hay ninguna política definida de cuánto tiempo se retiene el historial de ubicación/eventos ni quién puede acceder a él. **Pregunta:** ¿el cliente tiene o necesita una política de retención/borrado de datos? Vale la pena tenerlo presente por la ley de protección de datos personales en Chile, sobre todo por el domicilio y patrón de movimiento de los usuarios.

### Respuestas del cliente (completar después de la llamada)

*(pendiente)*

## 11. Propuesta — Mensajes De Voz Y Sirena (Preparada Para Llamada Con Cliente 2026-11-10)

El dispositivo debe tener, además de la sirena, **mensajes de voz grabados para cada acción**. Hasta ahora la documentación solo decía "`sirena`: alerta sonora", así que esta sección propone cómo integrarlo y qué decidir con el cliente.

### Hardware propuesto

- **Mensajes de voz:** módulo **DFPlayer Mini** (reproductor MP3 con microSD y amplificador de 3 W integrado) más un parlante de 3 W en la cabina. Los audios van en la microSD (`/mp3/0001.mp3`, `0002.mp3`…) y el STM le pide por serial que reproduzca el número N. Bajo costo (pocos dólares) y muy usado.
- **Sirena:** sirena de 12 V de auto, activada por relé o MOSFET. Ya existe en el sistema como `sirena`; no cambia.
- **Quién decide qué suena:** el **propio dispositivo**, al cambiar de estado. Así funciona aunque no haya señal celular y no requiere cambios en backend ni app. Más adelante se puede sumar un comando remoto "reproducir mensaje N".
- **Estado en banco:** integración lista en el firmware; mientras no llegue el módulo, el mensaje que sonaría se muestra en la pantalla y en el log (`firmware/src/audio.c`).

### Mensajes propuestos

| # | Evento | Texto propuesto | ¿Suena por defecto? |
|---|---|---|---|
| 1 | Se arma el sistema | "Sistema de seguridad armado." | Sí |
| 2 | Se desarma el sistema | "Sistema de seguridad desarmado." | Sí |
| 3 | Se activa el protocolo de emergencia | "Atención: este vehículo está bajo protocolo de seguridad First Protection. Su ubicación está siendo informada." | Sí |
| 4 | Se desactiva el protocolo | "Protocolo de seguridad desactivado." | Sí |
| 5 | Movimiento estando armado | "Vehículo en movimiento no autorizado. Detenga el vehículo." | Sí |
| 6 | Se activa el corte de corriente | "Corte de energía activado." | Sí |
| 7 | Se activa el humo | "Atención: sistema de humo disuasivo activado." | Sí |
| 8 | Botón de pánico (pulsación corta) | — (silencioso) | **No** |

### Preguntas para el cliente

1. **¿La lista y los textos son los correctos?** ¿Falta algún evento (por ejemplo, salida de geocerca o pérdida de GPS) o sobra alguno?
2. **Botón de pánico: ¿silencioso o con mensaje?** Se propone silencioso: en un portonazo con la víctima todavía cerca, un mensaje audible podría ponerla en riesgo. El aviso igual llega a la central, al dueño y al panel.
3. **Protocolo activado con el conductor adentro:** el mensaje 3 busca disuadir, pero también puede provocar una reacción violenta. ¿Suena siempre, solo si el vehículo está detenido, o con un retardo?
4. **¿Dónde se escucha?** ¿Solo dentro de la cabina (parlante), o también afuera?
5. **Humo:** ¿debería permitirse solo con el vehículo detenido, como el corte de corriente? Activarlo en marcha afecta la visibilidad de quien conduce.
6. **Voces:** ¿locución profesional, o texto a voz generado? ¿Solo en español?
7. **Volumen:** ¿fijo, o configurable por cliente/vehículo?

### Respuestas del cliente (completar después de la llamada)

*(pendiente)*

## 12. Pendiente De Este Documento

- ~~Resolver la contradicción sobre el SIM7600 con el equipo de hardware~~ — resuelto 2026-08-12.
- Confirmar bandas exactas del módem A7670 elegido contra el operador del piloto.
- ~~Confirmar si existen en algún lado los 4 documentos referenciados por los PDF...~~ — descartado 2026-09-07, ver "Decisión — Dejar De Depender De Material Externo" arriba: se trabaja solo con este repo de ahora en adelante.
- Falta incorporar más documentación adicional si el cliente/equipo aporta más.
- Falta estimar tiempos/esfuerzo por tarea una vez se prioricen con el cliente.
- Falta definir dueño responsable por tarea/pista.
