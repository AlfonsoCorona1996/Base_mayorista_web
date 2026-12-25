import { HistoryPager } from "./bm-history";
import type { NormalizedListingDoc } from "../../core/normalized-listings.service";

const filters = { year: "", supplier: "", category: "", stock: "" };
const doc = async (id: string) => ({
  normalized_id: id, business_id: id === "other" ? "catalogo" : "bm",
  workflow: { status: id === "draft" ? "draft" : "validated" }, listing: { items: [] },
} as unknown as NormalizedListingDoc);
const reply = (ids: string[], next: string | null = null) => new Response(JSON.stringify({
  ids, next, facets: { suppliers: [], years: [], categories: [] },
}));

describe("HistoryPager de BM", () => {
  it("usa las fichas recibidas sin releerlas y respeta el orden del índice", async () => {
    const ids = ["b", "draft", "missing", "other", "a"];
    const docs = await Promise.all(["a", "other", "draft", "b"].map(doc));
    const pager = new HistoryPager(async id => { fail("lectura redundante"); return doc(id); },
      async url => {
        expect(String(url)).toContain("include=docs");
        return new Response(JSON.stringify({ ...await reply(ids).json(), docs }));
      });
    await pager.load("abrigo", filters);
    expect(pager.page()?.docs.map(d => d.normalized_id)).toEqual(["b", "a"]);
    expect(pager.message()).toContain("omitieron");
  });
  it("rechaza fichas duplicadas o que no pertenecen a la página", async () => {
    for (const keys of [["a", "a"], ["c"]]) {
      const docs = await Promise.all(keys.map(doc));
      const pager = new HistoryPager(doc, async () => new Response(JSON.stringify({
        ...await reply(["a", "b"]).json(), docs,
      })));
      await pager.load("abrigo", filters);
      expect(pager.page()).toBeNull();
      expect(pager.fallback()).toEqual([]);
    }
  });
  it("descarta cambios de negocio y validación", async () => {
    const pager = new HistoryPager(doc, async () => reply(["good", "draft", "other"]));
    await pager.load("abrigo", filters);
    expect(pager.page()?.docs.map(d => d.normalized_id)).toEqual(["good"]);
    expect(pager.message()).toContain("omitieron");
  });
  it("conserva la página si caduca el cursor", async () => {
    const pager = new HistoryPager(doc, async url => String(url).includes("cursor=abc")
      ? new Response(null, {status: 400}) : reply(["good"], "abc"));
    await pager.load("abrigo", filters);
    await pager.load("abrigo", filters, 1);
    expect(pager.number()).toBe(1);
    expect(pager.page()?.docs.length).toBe(1);
    expect(pager.fallback()).toBeNull();
  });
  it("comparte la consulta de respaldo si el servidor falla", async () => {
    let reads = 0;
    const pager = new HistoryPager(doc, async () => new Response(null, {status: 503}),
      async () => { reads++; return []; });
    await pager.load("blusa", filters);
    await pager.load("falda", filters);
    expect(reads).toBe(1);
    await pager.load("abrigo", filters);
    expect(pager.fallback()).toEqual([]);
  });
  it("no usa búsqueda local ante una denegación", async () => {
    for (const status of [401, 403]) {
      const pager = new HistoryPager(doc, async () => new Response(null, {status}));
      await pager.load("abrigo", filters);
      expect(pager.fallback()).toBeNull();
    }
    const denied = new HistoryPager(async () => { throw {code: "permission-denied"}; }, async () => reply(["a"]));
    await denied.load("abrigo", filters);
    expect(denied.fallback()).toBeNull();
  });
  it("ignora respuestas que llegan después de cambiar la consulta", async () => {
    let finish!: (r: Response) => void;
    const slow = new Promise<Response>(resolve => finish = resolve);
    const pager = new HistoryPager(doc, async url => String(url).includes("vieja") ? slow : reply(["b"]));
    const first = pager.load("vieja", filters);
    await pager.load("nueva", filters);
    finish(reply(["a"]));
    await first;
    expect(pager.page()?.docs[0].normalized_id).toBe("b");
  });
  it("rechaza páginas excesivas antes de leer Firestore", async () => {
    let reads = 0;
    const pager = new HistoryPager(id => { reads++; return doc(id); },
      async () => reply(Array.from({length: 21}, (_, i) => String(i))));
    await pager.load("abrigo", filters);
    expect(reads).toBe(0);
  });
});
