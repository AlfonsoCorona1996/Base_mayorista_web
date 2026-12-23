import { scheduleDetailWarmup } from "./detail-warmup";

describe("Preparación de detalle", () => {
  it("no descarga código en segundo plano", () => {
    spyOnProperty(document, "visibilityState", "get").and.returnValue("hidden");
    const schedule = spyOn(window, "requestIdleCallback");
    scheduleDetailWarmup();
    expect(schedule).not.toHaveBeenCalled();
  });

  it("cancela el trabajo pendiente al salir de Pedidos", () => {
    spyOnProperty(document, "visibilityState", "get").and.returnValue("visible");
    spyOnProperty(navigator, "onLine", "get").and.returnValue(true);
    spyOnProperty(navigator, "connection" as any, "get").and.returnValue({ effectiveType: "4g" });
    spyOn(window, "requestIdleCallback").and.returnValue(42);
    const cancel = spyOn(window, "cancelIdleCallback");
    scheduleDetailWarmup()();
    expect(cancel).toHaveBeenCalledWith(42);
  });
});
