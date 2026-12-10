declare const BM_OBSERVER_LOCAL: boolean;

export const environment = {
  production: false,
  // URL base del backend que expone /admin/users/*
  // Ejemplo: "https://api.tudominio.com"
  adminApiBaseUrl: "https://api.base-mayorista.com",
  // Base Mayorista AI en desarrollo: mismo origen, el proxy local lo envía a 127.0.0.1:4317.
  aiApiBaseUrl: "",
  featureFlags: { observerAi: typeof BM_OBSERVER_LOCAL !== "undefined" && BM_OBSERVER_LOCAL, returnsV2: true, inventoryProductsV2: true, customerCrmV2: true },
  // Mediciones de carga solo en memoria del navegador. Tambien se activan con ?perf=1.
  perfMetrics: false,
  // adminApiBaseUrl: "http://localhost:3000",
  firebase:{
      apiKey: "AIzaSyBZhmiBbnywXaTW32VTaZFPPPzGNLJCXDo",
      authDomain: "base-mayorista.firebaseapp.com",
      projectId: "base-mayorista",
      storageBucket: "base-mayorista.firebasestorage.app",
      messagingSenderId: "299602232641",
      appId: "1:299602232641:web:a7472915811c88cb290dc0",
      measurementId: "G-0HS12FGNM3"
  }
};

