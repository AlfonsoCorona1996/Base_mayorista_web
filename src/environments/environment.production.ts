export const environment = {
  production: true,
  // URL base del backend que expone /admin/users/*
  // En produccion debe ser HTTPS para evitar Mixed Content en navegador.
  adminApiBaseUrl: "https://api.base-mayorista.com",
  // API experimental de Base Mayorista AI (servicio aislado detrás de la misma API). Vacío = mismo origen (proxy local).
  aiApiBaseUrl: "https://api.base-mayorista.com",
  // observerAi: interruptor de publicación de Base Mayorista AI. En producción solo lo cambia un despliegue (no se
  // puede activar desde el navegador); el servidor tiene además su propio apagado inmediato.
  featureFlags: { observerAi: false, returnsV2: true, inventoryProductsV2: true, customerCrmV2: true },
  // Mediciones de carga solo en memoria del navegador. Tambien se activan con ?perf=1.
  perfMetrics: false,
  firebase: {
    apiKey: "AIzaSyBZhmiBbnywXaTW32VTaZFPPPzGNLJCXDo",
    authDomain: "base-mayorista.firebaseapp.com",
    projectId: "base-mayorista",
    storageBucket: "base-mayorista.firebasestorage.app",
    messagingSenderId: "299602232641",
    appId: "1:299602232641:web:a7472915811c88cb290dc0",
    measurementId: "G-0HS12FGNM3",
  },
};
