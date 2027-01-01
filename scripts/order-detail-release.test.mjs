import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTemplate } from "@angular/compiler";

test("Detalle conecta la bitácora con permisos, incidencias, errores y paginación", () => {
  const url = new URL("../src/app/features/pedidos/pedido-detalle.html", import.meta.url);
  const parsed = parseTemplate(readFileSync(url, "utf8"), url.pathname);
  assert.equal(parsed.errors, null);
  function findLog(nodes) {
    for (const node of nodes) {
      if (node.name === "app-activity-log") return node;
      const log = findLog(node.children ?? node.branches ?? node.cases ?? []);
      if (log) return log;
    }
  }
  const log = findLog(parsed.nodes);
  assert.ok(log, "Falta la bitácora en detalle");
  const inputs = new Map(log.inputs.map(input => [input.name, input.value.source]));
  for (const name of ["order", "incidents", "incidentRead", "failed", "events", "loading", "hasMore"]) {
    assert.ok(inputs.has(name), name);
  }
  assert.equal(inputs.get("payments"), "vm.canViewFinancialSummary");
  for (const name of ["refreshRequested", "loadMoreRequested"]) {
    assert.ok(log.outputs.some(output => output.name === name), name);
  }
});
