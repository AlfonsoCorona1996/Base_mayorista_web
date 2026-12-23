import { dashboardSource } from "./dashboard-orders";
import type { OrdersSnapshotEvent, OrdersSnapshotSource } from "../../core/orders.service";

describe("Inicio y el historial de pedidos", () => {
  const snap = (size: number, fromCache = false): OrdersSnapshotEvent =>
    ({ docs: () => [], size, fromCache, hasPendingWrites: false, changes: [] });
  const setup = (count: () => Promise<number>) => {
    const streams: Array<{ next: (e: OrdersSnapshotEvent) => void; stop: jasmine.Spy; filtered: boolean }> = [];
    const source: OrdersSnapshotSource = {
      listen: (_ids, next, _error, filtered = false) => {
        const stop = jasmine.createSpy("stop");
        streams.push({ next, stop, filtered });
        return stop;
      },
    };
    const publish = jasmine.createSpy("publish");
    const stop = dashboardSource(source, count).listen(["bm"], publish, fail);
    return { stop, publish, streams };
  };

  it("no publica una caché parcial antes de comprobar los totales", async () => {
    const { stop, publish, streams } = setup(async () => 2);
    streams[0].next(snap(1, true));
    await Promise.resolve();
    expect(publish).not.toHaveBeenCalled();
    streams[0].next(snap(2));
    streams[0].next(snap(3));
    expect(publish.calls.allArgs().map(a => a[0].size)).toEqual([2, 3]);
    expect(streams.length).toBe(1);
    stop();
    expect(streams[0].stop).toHaveBeenCalledTimes(1);
  });

  it("admite pedidos sin estado mediante la consulta completa y descarta la anterior", async () => {
    const { stop, publish, streams } = setup(async () => 4);
    streams[0].next(snap(3));
    await Promise.resolve();
    expect(streams.map(s => s.filtered)).toEqual([true, false]);
    expect(streams[0].stop).toHaveBeenCalled();
    streams[0].next(snap(4));
    expect(publish).not.toHaveBeenCalled();
    streams[1].next(snap(3, true));
    expect(publish).not.toHaveBeenCalled();
    streams[1].next(snap(5));
    expect(publish.calls.mostRecent().args[0].size).toBe(5);
    stop();
  });

  it("sin índice o sin agregación vuelve a la lectura anterior", async () => {
    const { stop, streams } = setup(async () => { throw new Error("index"); });
    await Promise.resolve();
    expect(streams.map(s => s.filtered)).toEqual([true, false]);
    stop();
  });

  it("salir de Inicio cancela la espera sin reabrir la escucha", async () => {
    const { stop, streams } = setup(async () => { throw new Error("offline"); });
    stop();
    await Promise.resolve();
    expect(streams.length).toBe(1);
    expect(streams[0].stop).toHaveBeenCalledTimes(1);
  });
});
