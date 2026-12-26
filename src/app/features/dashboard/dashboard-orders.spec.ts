import { dashboardSource } from "./dashboard-orders";
import type { OrdersSnapshotEvent, OrdersSnapshotSource } from "../../core/orders.service";

describe("Inicio y cobertura de pedidos", () => {
  const snap = (size: number, fromCache = false): OrdersSnapshotEvent =>
    ({ docs: () => [], size, fromCache, hasPendingWrites: false, changes: [] });

  function setup(count: () => Promise<{total: number; active: number}>) {
    const streams: Array<{
      next: (e: OrdersSnapshotEvent) => void;
      error: (e: unknown) => void;
      stop: jasmine.Spy;
      filtered: boolean;
      cap?: number;
    }> = [];
    const source: OrdersSnapshotSource = {
      listen: (_ids, next, error, filtered = false, cap) => {
        const stop = jasmine.createSpy("stop");
        streams.push({ next, error, stop, filtered, cap });
        return stop;
      },
    };
    const publish = jasmine.createSpy("publish");
    const error = jasmine.createSpy("error");
    const stop = dashboardSource(source, count).listen(["bm"], publish, error);
    return { stop, publish, streams, error };
  }

  const totals = async () => ({total: 2000, active: 400});
  const legacy = async () => ({total: 12, active: 4});

  it("espera confirmación y conserva cambios posteriores", async () => {
    const { stop, publish, streams } = setup(totals);
    streams[0].next(snap(1, true));
    await Promise.resolve();
    expect(publish).not.toHaveBeenCalled();
    streams[0].next(snap(400));
    streams[0].next(snap(401));
    expect(publish.calls.allArgs().map(a => a[0].size)).toEqual([400, 401]);
    expect(streams.length).toBe(1);
    stop();
    expect(streams[0].stop).toHaveBeenCalledTimes(1);
  });

  it("recuenta una vez si hubo una venta concurrente", async () => {
    let calls = 0;
    const { streams, publish, stop } = setup(async () => ({total: 2000, active: ++calls === 1 ? 400 : 401}));
    streams[0].next(snap(401));
    await Promise.resolve();
    await Promise.resolve();
    expect(publish).toHaveBeenCalledTimes(1);
    expect(calls).toBe(2);
    expect(streams.length).toBe(1);
    stop();
  });

  it("un error del conteo no abre el historial ni publica ceros", async () => {
    const { streams, error, publish } = setup(async () => { throw new Error("index"); });
    streams[0].next(snap(0));
    await Promise.resolve();
    expect(error).toHaveBeenCalledTimes(1);
    expect(streams.length).toBe(1);
    expect(streams[0].stop).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
  });

  it("un error del índice cancela el listener y descarta respuestas tardías", async () => {
    const { streams, error, publish } = setup(totals);
    streams[0].error(new Error("index"));
    await Promise.resolve();
    streams[0].next(snap(400));
    expect(error).toHaveBeenCalledTimes(1);
    expect(streams.length).toBe(1);
    expect(publish).not.toHaveBeenCalled();
  });

  it("a los ocho segundos cancela en vez de descargar todos los pedidos", async () => {
    jasmine.clock().install();
    try {
      const { streams, error, publish } = setup(totals);
      await Promise.resolve();
      jasmine.clock().tick(8000);
      streams[0].next(snap(400));
      expect(error).toHaveBeenCalledTimes(1);
      expect(streams.length).toBe(1);
      expect(streams[0].stop).toHaveBeenCalledTimes(1);
      expect(publish).not.toHaveBeenCalled();
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it("no publica datos incompletos si faltan estados en un historial grande", async () => {
    const { streams, error, publish } = setup(totals);
    streams[0].next(snap(399));
    await Promise.resolve();
    await Promise.resolve();
    expect(streams.length).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
  });

  it("recupera los pedidos antiguos con límite y rechaza un desbordamiento", async () => {
    const { streams, publish, error } = setup(legacy);
    streams[0].next(snap(3));
    await Promise.resolve();
    await Promise.resolve();
    expect(streams.map(s => s.filtered)).toEqual([true, false]);
    expect(streams[1].cap).toBe(301);
    streams[0].next(snap(4));
    streams[1].next(snap(3, true));
    expect(publish).not.toHaveBeenCalled();
    streams[1].next(snap(12));
    streams[1].next(snap(301));
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.calls.mostRecent().args[0].size).toBe(12);
    expect(error).toHaveBeenCalledTimes(1);
    expect(streams[1].stop).toHaveBeenCalledTimes(1);
  });

  it("salir de Inicio detiene la consulta sin reabrir la escucha", async () => {
    const { stop, streams, error } = setup(async () => { throw new Error("offline"); });
    stop();
    await Promise.resolve();
    expect(streams.length).toBe(1);
    expect(streams[0].stop).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
  });
});
