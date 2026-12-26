// El registro arranca en index.html. No hay registro en páginas públicas o pruebas sin shell.
type BootStep = "main" | "angular" | "guard" | "session" | "session_ok" | "session_error"
  | "allowed" | "redirect" | "navigation" | "dashboard" | "orders" | "customers" | "routes" | "insights" | "update_reload"
  | "bootstrap_error" | "navigation_error" | "data_error" | "ready";

declare global {
  interface Window {
    bmBoot?: { mark(step: BootStep): void; report(): unknown };
  }
}

export function markBoot(step: BootStep): void {
  if (typeof window !== "undefined") window.bmBoot?.mark(step);
}
