// Service worker de Firebase Cloud Messaging para el panel web: muestra las
// alertas de seguridad (functions/notifications.js) con la pestana cerrada o
// en segundo plano. firebase_messaging lo busca con este nombre exacto en la
// raiz del sitio. Version del SDK: la que usa firebase_core_web.
importScripts("https://www.gstatic.com/firebasejs/11.9.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/11.9.1/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyCX2yzvc1AfNQu_szT6DZpRYeIWlQ56stc",
  appId: "1:508596165428:web:735566b9a8b9188ccda361",
  messagingSenderId: "508596165428",
  projectId: "first-protection",
  authDomain: "first-protection.firebaseapp.com",
  databaseURL: "https://first-protection-default-rtdb.firebaseio.com",
  storageBucket: "first-protection.firebasestorage.app",
});

// Los mensajes traen `notification`, asi que el SDK los muestra solo en
// segundo plano; no hace falta onBackgroundMessage.
firebase.messaging();
