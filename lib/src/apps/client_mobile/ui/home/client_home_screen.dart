import 'package:first_protection/core/controllers/vehiculo_controller.dart';
import 'package:first_protection/core/models/device_command_model.dart';
import 'package:first_protection/core/models/estado_dispositivo_model.dart';
import 'package:first_protection/core/services/database_service.dart';
import 'package:first_protection/core/utils/device_command_status_ui.dart';
import 'package:first_protection/core/utils/distance_format.dart';
import 'package:first_protection/core/utils/time_ago.dart';
import 'package:first_protection/core/utils/vehicle_data.dart';
import 'package:first_protection/core/widgets/custom_notification.dart';
import 'package:first_protection/core/widgets/vehicle_marker.dart';
import 'package:first_protection/src/apps/client_mobile/ui/datos_propietario_screen.dart';
import 'package:first_protection/src/apps/client_mobile/ui/geocerca_screen.dart';
import 'package:first_protection/src/apps/client_mobile/ui/historial_eventos_screen.dart';
import 'package:first_protection/src/apps/client_mobile/ui/mobile_login_screen.dart';
import 'package:first_protection/src/apps/client_mobile/ui/vincular_vehiculo_screen.dart';
import 'package:first_protection/src/apps/client_mobile/ui/widgets/security_slider.dart';
import 'package:first_protection/core/services/auth_service.dart';
import 'package:first_protection/core/theme/app_colors.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';
import 'package:provider/provider.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:url_launcher/url_launcher_string.dart';

class ClientHomeScreen extends StatefulWidget {
  const ClientHomeScreen({super.key});

  @override
  State<ClientHomeScreen> createState() => _ClientHomeScreenState();
}

class _ClientHomeScreenState extends State<ClientHomeScreen> {
  GoogleMapController? _mapController;
  final DatabaseService _databaseService = DatabaseService();
  final VehicleMarkerIcons _markerIcons = VehicleMarkerIcons();

  final String _mapStyle =
      '[{"elementType":"geometry","stylers":[{"color":"#212121"}]},{"elementType":"labels.text.fill","stylers":[{"color":"#757575"}]},{"elementType":"labels.text.stroke","stylers":[{"color":"#212121"}]},{"featureType":"administrative","elementType":"geometry","stylers":[{"color":"#757575"}]},{"featureType":"poi","elementType":"labels.text.fill","stylers":[{"color":"#757575"}]},{"featureType":"road","elementType":"geometry.fill","stylers":[{"color":"#2c2c2c"}]},{"featureType":"water","elementType":"geometry","stylers":[{"color":"#000000"}]}]';

  @override
  void initState() {
    super.initState();
    _markerIcons.addListener(_handleMarkerIconsChanged);
  }

  @override
  void dispose() {
    _mapController?.dispose();
    _markerIcons
      ..removeListener(_handleMarkerIconsChanged)
      ..dispose();
    super.dispose();
  }

  void _handleMarkerIconsChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _abrirNavegacionExterna(double lat, double lng) async {
    final url = 'https://www.google.com/maps/search/?api=1&query=$lat,$lng';
    if (await canLaunchUrlString(url)) {
      await launchUrlString(url, mode: LaunchMode.externalApplication);
    }
  }

  void _handleLogout(BuildContext context) async {
    final navigator = Navigator.of(context);
    final authService = AuthService();
    await authService.logout();

    if (!mounted) return;
    navigator.pushAndRemoveUntil(
      MaterialPageRoute(builder: (_) => const LoginScreen()),
      (route) => false,
    );
  }

  @override
  Widget build(BuildContext context) {
    final vCtrl = Provider.of<VehiculoController>(context);
    final vehiculo = vCtrl.vehiculoSeleccionado;
    final estado = vCtrl.estadoActual;

    if (vehiculo == null || estado == null) {
      return const Scaffold(
        backgroundColor: AppColors.backgroundBlack,
        body: Center(
          child: CircularProgressIndicator(color: AppColors.primaryOrange),
        ),
      );
    }

    LatLng posicionVehiculo = LatLng(estado.latitud, estado.longitud);

    return Scaffold(
      backgroundColor: estado.protocoloActivo
          ? const Color(0xFF2A0505)
          : AppColors.backgroundBlack,
      drawer: _buildVehicleDrawer(context, vCtrl),
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        centerTitle: true,
        title: Column(
          children: [
            Text(
              vehiculo.alias.toUpperCase(),
              style: GoogleFonts.oswald(
                color: Colors.white,
                letterSpacing: 1.5,
                fontSize: 20,
              ),
            ),
            Text(
              vehiculo.patente,
              style: GoogleFonts.roboto(
                color: Colors.white54,
                fontSize: 12,
                letterSpacing: 1,
              ),
            ),
          ],
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.badge_outlined, color: Colors.white),
            tooltip: "Mis datos",
            onPressed: () => Navigator.push(
              context,
              MaterialPageRoute(
                builder: (context) => DatosPropietarioScreen(
                  idDispositivo: estado.idDispositivo,
                  alias: vehiculo.alias,
                ),
              ),
            ),
          ),
          IconButton(
            icon: const Icon(Icons.history_rounded, color: Colors.white),
            tooltip: "Historial de eventos",
            onPressed: () => Navigator.push(
              context,
              MaterialPageRoute(
                builder: (context) => HistorialEventosScreen(
                  idDispositivo: estado.idDispositivo,
                  alias: vehiculo.alias,
                ),
              ),
            ),
          ),
          IconButton(
            icon: const Icon(Icons.logout, color: Colors.white),
            onPressed: () => _handleLogout(context),
          ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            flex: 4,
            child: Stack(
              children: [
                Container(
                  margin: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                  clipBehavior: Clip.antiAlias,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(30),
                    border: Border.all(color: Colors.white10),
                    boxShadow: [
                      BoxShadow(
                        color: Colors.black.withValues(alpha:0.5),
                        blurRadius: 20,
                      ),
                    ],
                  ),
                  child: GoogleMap(
                    initialCameraPosition: CameraPosition(
                      target: posicionVehiculo,
                      zoom: 16,
                    ),
                    style: _mapStyle,
                    onMapCreated: (controller) => _mapController = controller,
                    myLocationEnabled: false,
                    myLocationButtonEnabled: false,
                    zoomControlsEnabled: false,
                    markers: {
                      Marker(
                        markerId: const MarkerId('vehiculo'),
                        position: posicionVehiculo,
                        icon: _markerIcons.iconFor(
                          VehicleMarkerStyle.from(
                            alert: estado.protocoloActivo || estado.humoActivo,
                            armed: estado.armado,
                            cutOff: estado.cortaCorriente,
                            gpsFix: estado.gpsFix,
                            headingDegrees: estado.heading,
                            speedKmh: estado.velocidad,
                          ),
                        ),
                        anchor: const Offset(0.5, 0.5),
                      ),
                      if (vCtrl.posicionUsuario != null)
                        Marker(
                          markerId: const MarkerId('usuario'),
                          position: LatLng(
                            vCtrl.posicionUsuario!.latitude,
                            vCtrl.posicionUsuario!.longitude,
                          ),
                          icon: BitmapDescriptor.defaultMarkerWithHue(
                            BitmapDescriptor.hueAzure,
                          ),
                          zIndexInt: 1,
                        ),
                    },
                  ),
                ),
                if (vCtrl.distanciaAlVehiculoMetros != null)
                  Positioned(
                    top: 16,
                    left: 32,
                    child: _buildDistanciaChip(
                      vCtrl.distanciaAlVehiculoMetros!,
                      vCtrl.alertaAlejamiento,
                    ),
                  ),
                Positioned(
                  bottom: 30,
                  right: 30,
                  child: FloatingActionButton.small(
                    heroTag: "gps_btn",
                    backgroundColor: AppColors.primaryOrange,
                    child: const Icon(
                      Icons.navigation_rounded,
                      color: Colors.black,
                    ),
                    onPressed: () => _abrirNavegacionExterna(
                      estado.latitud,
                      estado.longitud,
                    ),
                  ),
                ),
              ],
            ),
          ),

          if (vCtrl.alertaAlejamiento) _buildAlertaAlejamiento(),
          if (vCtrl.alertaMovimientoArmado) _buildAlertaMovimientoArmado(),
          if (vCtrl.alertaGeocerca) _buildAlertaGeocerca(),
          if (vCtrl.alertaSinSenal) _buildAlertaSinSenal(),

          Expanded(
            flex: 5,
            child: StreamBuilder<List<DeviceCommand>>(
              stream: _databaseService.escucharComandosDispositivo(
                estado.idDispositivo,
              ),
              builder: (context, snapshot) {
                return _buildControlPanel(
                  vCtrl,
                  estado,
                  snapshot.data ?? const [],
                );
              },
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildControlPanel(
    VehiculoController vCtrl,
    EstadoDispositivo estado,
    List<DeviceCommand> comandos,
  ) {
    final comandoCorte = DeviceCommandStatusUi.latestFor(
      comandos,
      DeviceCommandTarget.cortaCorriente,
    );
    final comandoHumo = DeviceCommandStatusUi.latestFor(
      comandos,
      DeviceCommandTarget.humo,
    );
    final comandoProtocolo = DeviceCommandStatusUi.latestFor(
      comandos,
      DeviceCommandTarget.protocoloActivo,
    );
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 20),
      decoration: const BoxDecoration(
        color: Color(0xFF121212),
        borderRadius: BorderRadius.only(
          topLeft: Radius.circular(40),
          topRight: Radius.circular(40),
        ),
        boxShadow: [
          BoxShadow(color: Colors.black, blurRadius: 20, offset: Offset(0, -5)),
        ],
      ),
      child: SingleChildScrollView(
        physics: const BouncingScrollPhysics(),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            _buildStatusIndicator(
              estado.protocoloActivo,
              estado.cortaCorriente,
              estado.armado,
            ),

            if (vCtrl.permisoUbicacionDenegado) ...[
              const SizedBox(height: 10),
              Text(
                "Activa la ubicación para ver la cercanía con tu vehículo",
                textAlign: TextAlign.center,
                style: GoogleFonts.roboto(color: Colors.white38, fontSize: 11),
              ),
            ],

            const SizedBox(height: 15),

            Row(
              children: [
                _buildTelemetriaCard(
                  Icons.bolt,
                  "${estado.voltaje}V",
                  "BATERÍA",
                ),
                const SizedBox(width: 15),
                _buildTelemetriaCard(
                  Icons.speed,
                  "${estado.velocidad.toInt()}",
                  "KM/H",
                ),
              ],
            ),

            const SizedBox(height: 15),

            SecuritySlider(
              isActive: estado.cortaCorriente,
              text: estado.cortaCorriente
                  ? "DESLIZA PARA HABILITAR MOTOR"
                  : "DESLIZA PARA CORTAR CORRIENTE",
              onFinished: () async => await vCtrl.cambiarEstadoCortaCorriente(
                !estado.cortaCorriente,
              ),
            ),
            _buildComandoEstado(comandoCorte),

            const SizedBox(height: 15),

            Row(
              children: [
                Expanded(
                  child: _buildSubsystemButton(
                    icon: estado.humoActivo
                        ? Icons.cloud
                        : Icons.cloud_outlined,
                    label: "HUMO",
                    activeColor: Colors.blueAccent,
                    isActive: estado.humoActivo,
                    comando: comandoHumo,
                    onTap: () {
                      HapticFeedback.mediumImpact();
                      vCtrl.cambiarEstadoHumo(!estado.humoActivo);
                    },
                  ),
                ),
                const SizedBox(width: 15),
                Expanded(
                  child: _buildSubsystemButton(
                    icon: estado.protocoloActivo
                        ? Icons.notifications_active
                        : Icons.notifications_none,
                    label: "SIRENA",
                    activeColor: Colors.redAccent,
                    isActive: estado.protocoloActivo,
                    comando: comandoProtocolo,
                    onTap: () {
                      HapticFeedback.heavyImpact();
                      vCtrl.cambiarEstadoProtocolo(!estado.protocoloActivo);
                    },
                  ),
                ),
              ],
            ),

            const SizedBox(height: 15),

            _buildModoArmadoControl(vCtrl, estado),

            const SizedBox(height: 20),

            Text(
              "ID SEGURO: ${estado.idDispositivo}",
              style: GoogleFonts.poppins(
                color: Colors.white10,
                fontSize: 10,
                letterSpacing: 2,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildTelemetriaCard(IconData icon, String value, String label) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.all(15),
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha:0.03),
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: Colors.white.withValues(alpha:0.05)),
        ),
        child: Column(
          children: [
            Icon(icon, color: AppColors.primaryOrange, size: 24),
            const SizedBox(height: 8),
            Text(
              value,
              style: GoogleFonts.oswald(
                color: Colors.white,
                fontSize: 24,
                fontWeight: FontWeight.bold,
              ),
            ),
            Text(
              label,
              style: GoogleFonts.poppins(
                color: Colors.white38,
                fontSize: 10,
                fontWeight: FontWeight.w500,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildSubsystemButton({
    required IconData icon,
    required String label,
    required Color activeColor,
    required bool isActive,
    required VoidCallback onTap,
    DeviceCommand? comando,
  }) {
    final estadoComando = comando != null
        ? DeviceCommandStatusUi.forStatus(comando.status)
        : null;

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(20),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 300),
        height: 88,
        decoration: BoxDecoration(
          color: isActive
              ? activeColor.withValues(alpha:0.15)
              : Colors.white.withValues(alpha:0.03),
          borderRadius: BorderRadius.circular(20),
          border: Border.all(
            color: isActive ? activeColor : Colors.white.withValues(alpha:0.05),
          ),
        ),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              icon,
              color: isActive ? activeColor : Colors.white38,
              size: 28,
            ),
            const SizedBox(height: 4),
            Text(
              label,
              style: GoogleFonts.oswald(
                color: isActive ? activeColor : Colors.white38,
                fontSize: 11,
                letterSpacing: 1,
              ),
            ),
            const SizedBox(height: 3),
            Text(
              estadoComando?.label ?? "Sin comandos aún",
              style: GoogleFonts.roboto(
                color: estadoComando?.color ?? Colors.white12,
                fontSize: 8,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Estado del último comando aplicado a un actuador (pendiente, recibido,
  /// ejecutado, fallido o expirado). Todavía no hay ACK real de un
  /// dispositivo físico, así que "pendiente" es el estado normal por ahora
  /// — pero deja la UI lista para cuando exista hardware respondiendo.
  Widget _buildComandoEstado(DeviceCommand? comando) {
    if (comando == null) return const SizedBox.shrink();
    final estadoUi = DeviceCommandStatusUi.forStatus(comando.status);

    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Container(
            width: 6,
            height: 6,
            decoration: BoxDecoration(
              color: estadoUi.color,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 6),
          Text(
            "Corte de corriente: ${estadoUi.label} · ${formatTimeAgo(comando.createdAt)}",
            style: GoogleFonts.roboto(color: Colors.white38, fontSize: 10),
          ),
        ],
      ),
    );
  }

  Widget _buildDistanciaChip(double distanciaMetros, bool alerta) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      decoration: BoxDecoration(
        color: (alerta ? Colors.red : Colors.black).withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(
          color: alerta ? Colors.redAccent : Colors.white24,
        ),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            Icons.social_distance_rounded,
            color: alerta ? Colors.redAccent : Colors.white70,
            size: 14,
          ),
          const SizedBox(width: 6),
          Text(
            "A ${formatDistanceMeters(distanciaMetros)} de ti",
            style: GoogleFonts.roboto(
              color: alerta ? Colors.redAccent : Colors.white70,
              fontSize: 11,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }

  /// Aviso de la heurística básica de cercanía (ver
  /// docs/physical-device-integration.md): el vehículo se aleja del usuario
  /// mientras está en movimiento. No implica que `protocoloActivo` esté
  /// encendido — es solo una señal para que el usuario revise y decida si
  /// activa el protocolo de robo manualmente.
  Widget _buildAlertaAlejamiento() {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      decoration: BoxDecoration(
        color: Colors.red.withValues(alpha: 0.15),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.redAccent.withValues(alpha: 0.4)),
      ),
      child: Row(
        children: [
          const Icon(Icons.warning_amber_rounded, color: Colors.redAccent, size: 18),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              "Tu vehículo se está alejando de ti en movimiento",
              style: GoogleFonts.roboto(
                color: Colors.redAccent,
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Aviso de la heurística "vehiculoSeMovioEstandoArmado" (ver
  /// docs/physical-device-integration.md): el vehículo se alejó del punto
  /// donde se armó sin que el dueño lo autorizara — puede ser robo o
  /// remolque de un vehículo estacionado.
  Widget _buildAlertaMovimientoArmado() {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      decoration: BoxDecoration(
        color: Colors.red.withValues(alpha: 0.2),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.redAccent.withValues(alpha: 0.5)),
      ),
      child: Row(
        children: [
          const Icon(Icons.local_parking_rounded, color: Colors.redAccent, size: 18),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              "Tu vehículo se movió estando armado — revisa qué pasó",
              style: GoogleFonts.roboto(
                color: Colors.redAccent,
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Control de "modo estacionado/armado" (ver docs/physical-device-
  /// integration.md, "Modos Del Sistema"). Armar guarda la posición actual
  /// del vehículo como ancla; si luego se mueve más de lo esperado, dispara
  /// la alerta de `_buildAlertaMovimientoArmado`. No requiere ACK del
  /// dispositivo: es una bandera de monitoreo, no un actuador físico.
  Widget _buildModoArmadoControl(VehiculoController vCtrl, EstadoDispositivo estado) {
    final armado = estado.armado;

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      decoration: BoxDecoration(
        color: armado
            ? Colors.lightBlueAccent.withValues(alpha: 0.1)
            : Colors.white.withValues(alpha: 0.03),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(
          color: armado
              ? Colors.lightBlueAccent.withValues(alpha: 0.4)
              : Colors.white.withValues(alpha: 0.05),
        ),
      ),
      child: Row(
        children: [
          Icon(
            Icons.local_parking_rounded,
            color: armado ? Colors.lightBlueAccent : Colors.white38,
            size: 22,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  "MODO ESTACIONADO",
                  style: GoogleFonts.oswald(
                    color: armado ? Colors.lightBlueAccent : Colors.white70,
                    fontSize: 13,
                    letterSpacing: 1,
                  ),
                ),
                Text(
                  armado
                      ? "Avisamos si se mueve sin ti"
                      : "Actívalo al dejar el auto estacionado",
                  style: GoogleFonts.roboto(color: Colors.white38, fontSize: 10),
                ),
              ],
            ),
          ),
          Switch(
            value: armado,
            activeThumbColor: Colors.lightBlueAccent,
            onChanged: (nuevoValor) async {
              HapticFeedback.selectionClick();
              final error = await vCtrl.alternarModoArmado(nuevoValor);
              if (!mounted) return;
              if (error != null) {
                FirstProtectionNotification.show(
                  context: context,
                  message: error,
                  type: NotificationType.error,
                );
              } else {
                FirstProtectionNotification.show(
                  context: context,
                  message: nuevoValor
                      ? "Modo estacionado activado"
                      : "Modo estacionado desactivado",
                  type: NotificationType.success,
                );
              }
            },
          ),
        ],
      ),
    );
  }

  /// Aviso de geocerca (ver docs/plan-de-trabajo.md Pista A): el vehículo
  /// salió de la zona fija configurada por el usuario, sin importar si el
  /// modo estacionado está activo o no.
  Widget _buildAlertaGeocerca() {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      decoration: BoxDecoration(
        color: Colors.red.withValues(alpha: 0.2),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.redAccent.withValues(alpha: 0.5)),
      ),
      child: Row(
        children: [
          const Icon(Icons.share_location, color: Colors.redAccent, size: 18),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              "Tu vehículo salió de la geocerca que configuraste",
              style: GoogleFonts.roboto(
                color: Colors.redAccent,
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Aviso del watchdog del backend (functions/watchdog.js): el vehículo
  /// está armado y el dispositivo dejó de reportar — puede ser solo falta de
  /// cobertura, pero también desconexión o sabotaje del equipo.
  Widget _buildAlertaSinSenal() {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      decoration: BoxDecoration(
        color: Colors.red.withValues(alpha: 0.2),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.redAccent.withValues(alpha: 0.5)),
      ),
      child: Row(
        children: [
          const Icon(Icons.signal_cellular_off_rounded, color: Colors.redAccent, size: 18),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              "Sin señal del vehículo estando armado — posible desconexión",
              style: GoogleFonts.roboto(
                color: Colors.redAccent,
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildStatusIndicator(bool isAlert, bool isCut, bool isArmado) {
    Color color;
    String text;
    IconData icon;

    if (isAlert) {
      color = Colors.red;
      text = "PROTOCOLO DE ROBO";
      icon = Icons.warning_amber_rounded;
    } else if (isCut) {
      color = AppColors.primaryOrange;
      text = "MOTOR BLOQUEADO";
      icon = Icons.lock;
    } else if (isArmado) {
      color = Colors.lightBlueAccent;
      text = "ESTACIONADO Y ARMADO";
      icon = Icons.local_parking_rounded;
    } else {
      color = Colors.green;
      text = "SISTEMA SEGURO";
      icon = Icons.shield;
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
      decoration: BoxDecoration(
        color: color.withValues(alpha:0.1),
        borderRadius: BorderRadius.circular(30),
        border: Border.all(color: color.withValues(alpha:0.2)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, color: color, size: 18),
          const SizedBox(width: 10),
          Text(
            text,
            style: GoogleFonts.oswald(
              color: color,
              fontSize: 18,
              letterSpacing: 1,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildVehicleDrawer(BuildContext context, VehiculoController vCtrl) {
    return Drawer(
      backgroundColor: const Color(0xFF0D0D0D),
      child: Column(
        children: [
          Container(
            width: double.infinity,
            padding: const EdgeInsets.only(top: 60, bottom: 30),
            decoration: const BoxDecoration(color: Color(0xFF080808)),
            child: Column(
              children: [
                Container(
                  height: 110,
                  width: 110,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: AppColors.backgroundBlack,
                    boxShadow: [
                      BoxShadow(
                        color: AppColors.primaryOrange.withValues(alpha:0.15),
                        blurRadius: 20,
                        spreadRadius: 2,
                      ),
                    ],
                    border: Border.all(
                      color: AppColors.primaryOrange.withValues(alpha:0.4),
                      width: 1.5,
                    ),
                  ),
                  child: ClipOval(
                    child: Padding(
                      padding: const EdgeInsets.all(12.0),
                      child: Image.asset(
                        'assets/images/logo-first-protection.png',
                        fit: BoxFit.contain,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 15),
                Text(
                  "CENTRAL DE MANDO",
                  style: GoogleFonts.oswald(
                    color: Colors.white,
                    letterSpacing: 2,
                    fontSize: 16,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ],
            ),
          ),

          Expanded(
            child: Container(
              decoration: const BoxDecoration(
                color: Color(0xFF0D0D0D),
                borderRadius: BorderRadius.only(
                  topLeft: Radius.circular(30),
                  topRight: Radius.circular(30),
                ),
              ),
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 20),
                    child: Text(
                      "SELECCIONAR DISPOSITIVO",
                      style: GoogleFonts.poppins(
                        color: Colors.white24,
                        fontSize: 10,
                        fontWeight: FontWeight.bold,
                        letterSpacing: 1.5,
                      ),
                    ),
                  ),
                  Expanded(
                    child: ListView.builder(
                      padding: const EdgeInsets.symmetric(horizontal: 15),
                      itemCount: vCtrl.listaVehiculos.length,
                      itemBuilder: (context, index) {
                        final v = vCtrl.listaVehiculos[index];
                        final esSeleccionado =
                            v.idDispositivo ==
                            vCtrl.vehiculoSeleccionado?.idDispositivo;
                        final esOnline = vCtrl.vehiculoEstaOnline(
                          v.idDispositivo,
                        );

                        return AnimatedContainer(
                          duration: const Duration(milliseconds: 300),
                          margin: const EdgeInsets.only(bottom: 10),
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(20),
                            color: esSeleccionado
                                ? AppColors.primaryOrange.withValues(alpha:0.08)
                                : Colors.white.withValues(alpha:0.02),
                            border: Border.all(
                              color: esSeleccionado
                                  ? AppColors.primaryOrange.withValues(alpha:0.5)
                                  : Colors.white10,
                              width: 1,
                            ),
                          ),
                          child: ListTile(
                            onTap: () {
                              vCtrl.seleccionarVehiculo(v);
                              Navigator.pop(context);
                            },
                            leading: Stack(
                              children: [
                                Icon(
                                  Icons.radar_rounded,
                                  color: esSeleccionado
                                      ? AppColors.primaryOrange
                                      : Colors.white24,
                                  size: 28,
                                ),
                                Positioned(
                                  right: 0,
                                  bottom: 0,
                                  child: Container(
                                    width: 10,
                                    height: 10,
                                    decoration: BoxDecoration(
                                      color: esOnline
                                          ? Colors.greenAccent
                                          : Colors.white24,
                                      shape: BoxShape.circle,
                                      border: Border.all(
                                        color: const Color(0xFF0D0D0D),
                                        width: 2,
                                      ),
                                      boxShadow: [
                                        BoxShadow(
                                          color: esOnline
                                              ? Colors.greenAccent.withValues(alpha:0.5)
                                              : Colors.transparent,
                                          blurRadius: 4,
                                          spreadRadius: 1,
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            title: Text(
                              v.alias.toUpperCase(),
                              style: GoogleFonts.oswald(
                                color: Colors.white,
                                fontSize: 15,
                              ),
                            ),
                            subtitle: Row(
                              children: [
                                Icon(
                                  Icons.circle,
                                  size: 6,
                                  color: esOnline
                                      ? Colors.greenAccent.withValues(alpha:0.5)
                                      : Colors.white24,
                                ),
                                const SizedBox(width: 5),
                                Text(
                                  esOnline ? "EN LÍNEA" : "SIN SEÑAL",
                                  style: GoogleFonts.roboto(
                                    color: esOnline
                                        ? Colors.greenAccent.withValues(alpha:0.5)
                                        : Colors.white24,
                                    fontSize: 10,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                                if (v.color.isNotEmpty) ...[
                                  const SizedBox(width: 8),
                                  Container(
                                    width: 8,
                                    height: 8,
                                    decoration: BoxDecoration(
                                      color: VehicleData.colorFor(v.color),
                                      shape: BoxShape.circle,
                                      border: Border.all(
                                        color: Colors.white24,
                                        width: 0.5,
                                      ),
                                    ),
                                  ),
                                ],
                              ],
                            ),
                            trailing: esSeleccionado
                                ? const Icon(
                                    Icons.check_circle,
                                    color: AppColors.primaryOrange,
                                    size: 18,
                                  )
                                : null,
                          ),
                        );
                      },
                    ),
                  ),
                ],
              ),
            ),
          ),

          Container(
            padding: const EdgeInsets.all(20),
            decoration: const BoxDecoration(
              border: Border(top: BorderSide(color: Colors.white10)),
            ),
            child: Column(
              children: [
                SizedBox(
                  width: double.infinity,
                  height: 50,
                  child: ElevatedButton.icon(
                    onPressed: () {
                      Navigator.pop(context);
                      Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (context) => const VincularVehiculoScreen(),
                        ),
                      );
                    },
                    icon: const Icon(Icons.add_moderator_rounded, size: 20),
                    label: Text(
                      "VINCULAR NUEVO",
                      style: GoogleFonts.oswald(fontWeight: FontWeight.bold),
                    ),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.primaryOrange,
                      foregroundColor: Colors.black,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(15),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                if (vCtrl.vehiculoSeleccionado != null)
                  TextButton.icon(
                    onPressed: () {
                      Navigator.pop(context);
                      Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (context) => GeocercaScreen(
                            idDispositivo:
                                vCtrl.vehiculoSeleccionado!.idDispositivo,
                            alias: vCtrl.vehiculoSeleccionado!.alias,
                          ),
                        ),
                      );
                    },
                    icon: const Icon(
                      Icons.share_location,
                      color: Colors.white38,
                      size: 18,
                    ),
                    label: Text(
                      "GEOCERCA",
                      style: GoogleFonts.roboto(
                        color: Colors.white38,
                        fontSize: 12,
                      ),
                    ),
                  ),
                TextButton.icon(
                  onPressed: () => _handleLogout(context),
                  icon: const Icon(
                    Icons.logout_rounded,
                    color: Colors.white38,
                    size: 18,
                  ),
                  label: Text(
                    "CERRAR SESIÓN",
                    style: GoogleFonts.roboto(
                      color: Colors.white38,
                      fontSize: 12,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
