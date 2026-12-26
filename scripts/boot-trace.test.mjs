import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const html = readFileSync(new URL("../src/index.html", import.meta.url), "utf8");
const source = html.match(/<script id="bm-boot-trace">([\s\S]*?)<\/script>/)[1];

function openTab(storage = new Map(), pathname = "/main/dashboard") {
  const window = new EventTarget(), document = new EventTarget();
  let now = 0, slow;
  runInNewContext(source, {
    window, document, location: { pathname },
    sessionStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
    performance: { now: () => ++now, getEntriesByType: () => [{ type: "reload" }] },
    setTimeout: fn => { slow = fn; }, clearTimeout: () => { slow = null; },
  });
  return { window, document, trace: window.bmBoot, tick: () => slow?.() };
}

test("la primera marca precede a CSS y no se activa en páginas públicas", () => {
  assert.ok(html.indexOf('id="bm-boot-trace"') < html.indexOf('rel="stylesheet"'));
  for (const path of ["/", "/login", "/aniversario", "/mainland"]) {
    assert.equal(openTab(new Map(), path).trace, undefined);
  }
});

test("interrupción sin salida, aviso de espera y recuperación en la misma pestaña", () => {
  const store = new Map();
  const first = openTab(store);
  first.trace.mark("guard");
  first.tick();
  first.trace.mark("session");
  const second = openTab(store).trace.report();
  assert.equal(second.previousOutcome, "incomplete");
  assert.equal(second.previous.session, 4);
  assert.equal(second.previous.slow, 3);
  assert.equal(second.current.session, undefined);
  assert.equal(openTab().trace.report().previousOutcome, "unknown");
});

test("ocultar la pestaña no termina el registro, salir sí", () => {
  const store = new Map();
  const tab = openTab(store);
  tab.document.hidden = true;
  tab.document.dispatchEvent(new Event("visibilitychange"));
  tab.trace.mark("allowed");
  tab.window.dispatchEvent(new Event("pagehide"));
  tab.trace.mark("ready");
  const {previous, previousOutcome} = openTab(store).trace.report();
  assert.equal(previousOutcome, "left");
  assert.ok(previous.hidden < previous.allowed);
  assert.equal(previous.ready, undefined);
});

test("las marcas finales son estables, acotadas y no guardan el contenido de los errores", () => {
  for (const end of ["update_reload", "ready", "navigation_error", "bootstrap_error", "data_error"]) {
    const store = new Map();
    const tab = openTab(store, "/main/pedidos/privado");
    tab.window.dispatchEvent(Object.assign(new Event("error"), { message: "privado" }));
    tab.trace.mark("privado");
    tab.trace.mark(end);
    tab.trace.mark("customers");
    tab.tick();
    assert.equal(store.size, 1);
    assert.ok(!store.get("bm.boot.v1").includes("privado"));
    const {previous, previousOutcome} = openTab(store).trace.report();
    assert.equal(previousOutcome, end);
    assert.ok(previous.js_error);
    assert.equal(previous.customers, undefined);
    assert.equal(previous.slow, undefined);
  }
});

test("tolera almacenamiento bloqueado, corrupto o con campos extra", () => {
  const blocked = openTab({get() { throw Error(); }, set() { throw Error(); }}).trace;
  blocked.mark("ready");
  assert.equal(blocked.report().stored, false);
  for (const raw of ["{", "x".repeat(2100), '{"html":1,"name":"privado","orders":"privado"}']) {
    const { previous } = openTab(new Map([["bm.boot.v1", raw]])).trace.report();
    assert.ok(!JSON.stringify(previous).includes("privado"));
  }
});
