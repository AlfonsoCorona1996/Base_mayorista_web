// Solo tras abrir Pedidos. No descargar la ficha al arrancar Inicio.
export function scheduleDetailWarmup(
  load: () => Promise<unknown> = () => import("./pedido-detalle"),
): () => void {
  if (typeof window === "undefined") return () => {};
  const allowed = () => {
    const network = (navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    return document.visibilityState === "visible" && navigator.onLine &&
      !network?.saveData && !["slow-2g", "2g", "3g"].includes(network?.effectiveType ?? "");
  };
  if (!allowed()) return () => {};
  const run = () => {
    if (allowed()) void load().catch(() => undefined);
  };
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(run);
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(run, 150);
  return () => window.clearTimeout(id);
}
