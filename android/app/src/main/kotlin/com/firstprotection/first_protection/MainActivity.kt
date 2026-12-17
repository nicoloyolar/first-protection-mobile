package com.firstprotection.first_protection

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        createSecurityAlertsChannel()
    }

    // Canal de alta prioridad para las alertas de seguridad (robo, movimiento
    // estando armado, sin senal...). El backend lo pide por nombre
    // (`channelId: "security_alerts"` en functions/notifications.js); sin
    // crearlo, Android usa un canal generico de prioridad normal, sin
    // aviso emergente.
    private fun createSecurityAlertsChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            "security_alerts",
            "Alertas de seguridad",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Avisos de seguridad de tus vehiculos"
            enableVibration(true)
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }
}
