import 'dart:async';

import 'package:firebase_database/firebase_database.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../widgets/custom_notification.dart';

/// Notificaciones push de seguridad (FCM). El backend decide qué notificar y
/// a quién (functions/notifications.js: el dueño del vehículo y todo el
/// staff admin/operator); esta clase solo registra el token del dispositivo
/// en `usuarios/{uid}/fcmTokens/{token}` y muestra las que llegan con la app
/// abierta, que el sistema operativo no muestra solo.
///
/// Formato del token igual al que ya hay en producción desde 2026-09-23:
/// la clave es el propio token y el valor `{ token, platform, updatedAt }`
/// (validado en database.rules.json).
class NotificationService {
  NotificationService._();
  static final NotificationService instance = NotificationService._();

  /// Key del `MaterialApp` para mostrar avisos sin un `BuildContext` a mano.
  static final GlobalKey<NavigatorState> navigatorKey = GlobalKey<NavigatorState>();

  final DatabaseReference _db = FirebaseDatabase.instance.ref();

  String? _uid;
  String? _token;
  StreamSubscription<String>? _refreshSub;
  StreamSubscription<RemoteMessage>? _foregroundSub;

  /// Se llama al entrar a la app (cliente o panel). Pide permiso, registra
  /// el token y escucha cambios. Nunca lanza: sin notificaciones la app
  /// sigue funcionando igual.
  Future<void> registrar(String uid) async {
    if (_uid == uid && _token != null) return;
    _uid = uid;

    try {
      final messaging = FirebaseMessaging.instance;
      final settings = await messaging.requestPermission(alert: true, badge: true, sound: true);
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        debugPrint('Notificaciones: permiso denegado por el usuario');
        return;
      }

      final token = await messaging.getToken();
      if (token != null) await _guardarToken(token);

      await _refreshSub?.cancel();
      _refreshSub = messaging.onTokenRefresh.listen((nuevo) async {
        final anterior = _token;
        await _guardarToken(nuevo);
        if (anterior != null && anterior != nuevo) await _borrarToken(anterior);
      });

      await _foregroundSub?.cancel();
      _foregroundSub = FirebaseMessaging.onMessage.listen(_mostrarEnPrimerPlano);
    } catch (e) {
      debugPrint('Notificaciones: no se pudo registrar el token: $e');
    }
  }

  /// Se llama ANTES de cerrar sesión (las reglas exigen estar autenticado
  /// para borrar): un teléfono con la sesión cerrada no debe seguir
  /// recibiendo las alertas de esa cuenta.
  Future<void> desregistrar() async {
    await _refreshSub?.cancel();
    await _foregroundSub?.cancel();
    _refreshSub = null;
    _foregroundSub = null;

    final token = _token;
    if (token != null) {
      try {
        await _borrarToken(token);
      } catch (e) {
        debugPrint('Notificaciones: no se pudo borrar el token: $e');
      }
    }
    _uid = null;
    _token = null;
  }

  Future<void> _guardarToken(String token) async {
    final uid = _uid;
    if (uid == null) return;
    await _db.child('usuarios/$uid/fcmTokens/${_clave(token)}').set({
      'token': token,
      'platform': _plataforma(),
      'updatedAt': ServerValue.timestamp,
    });
    _token = token;
  }

  Future<void> _borrarToken(String token) async {
    final uid = _uid;
    if (uid == null) return;
    await _db.child('usuarios/$uid/fcmTokens/${_clave(token)}').remove();
  }

  /// Los tokens FCM usan solo `[A-Za-z0-9_:-]`, válidos como clave de RTDB;
  /// se filtra igual por si cambia el formato.
  static String _clave(String token) => token.replaceAll(RegExp(r'[.#$\[\]/]'), '_');

  static String _plataforma() {
    if (kIsWeb) return 'web';
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return 'android';
      case TargetPlatform.iOS:
        return 'ios';
      default:
        return defaultTargetPlatform.name;
    }
  }

  void _mostrarEnPrimerPlano(RemoteMessage message) {
    final notification = message.notification;
    final context = navigatorKey.currentState?.overlay?.context;
    if (notification == null || context == null) return;

    final titulo = notification.title ?? 'Alerta de seguridad';
    final cuerpo = notification.body;
    FirstProtectionNotification.show(
      context: context,
      message: cuerpo == null || cuerpo.isEmpty ? titulo : '$titulo\n$cuerpo',
      type: NotificationType.error,
      duration: const Duration(seconds: 8),
    );
  }
}
