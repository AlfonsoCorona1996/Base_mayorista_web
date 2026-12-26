import type { DestroyRef } from "@angular/core";
import { ViewListener } from "./view-listener";

function view() {
  let destroyed = false;
  const callbacks = new Set<() => void>();
  return {
    get destroyed() { return destroyed; },
    onDestroy(fn: () => void) {
      callbacks.add(fn);
      return () => callbacks.delete(fn);
    },
    destroy() {
      destroyed = true;
      callbacks.forEach(fn => fn());
      callbacks.clear();
    },
  } satisfies DestroyRef & { destroy(): void };
}

describe("ViewListener", () => {
  const clear = jasmine.createSpy("clear");
  const close = jasmine.createSpy("close");
  const open = jasmine.createSpy("open").and.returnValue(close);
  let listener: ViewListener;

  beforeEach(() => {
    jasmine.clock().install();
    [clear, close, open].forEach(spy => spy.calls.reset());
    listener = new ViewListener(clear);
  });
  afterEach(() => jasmine.clock().uninstall());

  it("shares a query across refreshes and releases it after the last view", () => {
    const a = view(), b = view();
    listener.watch(a, "bm", open);
    listener.watch(a, "bm", open);
    listener.watch(b, "bm", open);
    a.destroy();
    jasmine.clock().tick(6000);
    expect(close).not.toHaveBeenCalled();
    b.destroy();
    jasmine.clock().tick(5000);
    expect(open).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("reuses a query on rapid navigation and restarts after idle", () => {
    const a = view(), b = view();
    listener.watch(a, "bm", open);
    a.destroy();
    jasmine.clock().tick(4999);
    listener.watch(b, "bm", open);
    jasmine.clock().tick(5001);
    expect(open).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    b.destroy();
    jasmine.clock().tick(5000);
    listener.watch(view(), "bm", open);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("ignores late initialization after leaving the screen", () => {
    const a = view();
    a.destroy();
    listener.watch(a, "bm", open);
    expect(open).not.toHaveBeenCalled();
  });

  it("isolates sessions and ignores stale callbacks", () => {
    const a = view();
    listener.watch(a, "first", open);
    const [current, failed] = open.calls.mostRecent().args;
    listener.watch(view(), "second", open);
    a.destroy();
    failed();
    jasmine.clock().tick(6000);
    expect(current()).toBeFalse();
    expect(open.calls.mostRecent().args[0]()).toBeTrue();
    expect(close).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("allows retry after a terminal Firestore error", () => {
    const a = view();
    listener.watch(a, "bm", open);
    open.calls.mostRecent().args[1]();
    listener.watch(a, "bm", open);
    expect(open).toHaveBeenCalledTimes(2);
    listener.stop();
    expect(open.calls.mostRecent().args[0]()).toBeFalse();
  });
});
