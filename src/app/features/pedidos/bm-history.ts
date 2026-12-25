import { InjectionToken, signal } from "@angular/core";
import type { NormalizedListingDoc } from "../../core/normalized-listings.service";

// Solo se proporciona en el laboratorio. El arranque normal no consulta este endpoint.
export const BM_HISTORY_LAB = new InjectionToken<boolean>("BM_HISTORY_LAB");
export interface SearchFilters { supplier: string; category: string; year: string; stock: string; }
interface Facets { suppliers: [string, string][]; years: string[]; categories: string[]; }
interface Page { docs: NormalizedListingDoc[]; next: string | null; facets: Facets; }

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(v => typeof v === "string");
}

export class HistoryPager {
  readonly page = signal<Page | null>(null);
  readonly fallback = signal<NormalizedListingDoc[] | null>(null);
  private recent?: Promise<NormalizedListingDoc[]>;
  private recentUntil = 0;
  readonly busy = signal(false);
  readonly message = signal("");
  readonly number = signal(1);
  private cursors = [""];
  private pending?: AbortController;

  constructor(private read: (id: string) => Promise<NormalizedListingDoc>,
              private request: typeof fetch = window.fetch.bind(window),
              private readRecent: () => Promise<NormalizedListingDoc[]> = async () => []) {}

  reset(): void {
    this.pending?.abort();
    this.pending = undefined;
    this.busy.set(false);
    this.message.set("");
    this.fallback.set(null);
    this.page.set(null);
    this.cursors = [""];
    this.number.set(1);
  }

  async load(q: string, filters: SearchFilters, direction: -1 | 0 | 1 = 0): Promise<void> {
    if (!direction) this.reset();
    const number = this.number() + direction;
    const cursor = direction === 1 ? this.page()?.next : this.cursors[number - 1];
    if (cursor == null || this.busy()) return;
    const controller = new AbortController();
    this.pending = controller;
    this.busy.set(true);
    this.message.set("");
    const timeout = setTimeout(() => controller.abort(), 5000);
    let forbidden = false;
    try {
      const params = new URLSearchParams({ q, ...filters, cursor, include: "docs" });
      const response = await this.request("/__lab/bm-history?" + params, { signal: controller.signal, cache: "no-store" });
      forbidden = response.status === 401 || response.status === 403;
      if (!response.ok) throw new Error("history");
      const {ids, next, facets, docs: included} = await response.json();
      if (!strings(ids) || ids.length > 20 || ids.some(id => !id || id.includes("/")) ||
          new Set(ids).size !== ids.length || !(next === null || (typeof next === "string" && next.length)) ||
          !strings(facets?.years) || !strings(facets.categories) || !Array.isArray(facets.suppliers) ||
          !facets.suppliers.every((v: unknown) => strings(v) && v.length === 2)) throw new Error("page");
      if (this.pending !== controller) return;
      // El adaptador 18G ya verificó las fichas contra el emulador.
      // Aceptar también la respuesta de solo identificadores de 18E.
      let docs: NormalizedListingDoc[];
      if (included !== undefined) {
        if (!Array.isArray(included) || included.length > ids.length) throw new Error("docs");
        const byId = new Map<string, NormalizedListingDoc>();
        for (const d of included) {
          if (!ids.includes(d?.normalized_id) || byId.has(d.normalized_id)) throw new Error("id");
          byId.set(d.normalized_id, d);
        }
        docs = ids.flatMap(id => {
          const d = byId.get(id);
          return d ? [d] : [];
        });
      } else {
        docs = await Promise.race([
          Promise.all(ids.map(this.read)).then(rows => rows.filter((d, i) => d.normalized_id === ids[i])),
          new Promise<never>((_, reject) => {
            if (controller.signal.aborted) reject(new Error("timeout"));
            else controller.signal.addEventListener("abort", () => reject(new Error("timeout")), {once: true});
          }),
        ]);
      }
      if (this.pending !== controller) return;
      const valid = docs.filter(d => d.business_id === "bm"
        && d.workflow?.status === "validated" && Array.isArray(d.listing?.items));
      if (valid.length !== ids.length) this.message.set("Se omitieron fichas que ya no están validadas para BM.");
      this.cursors[number - 1] = cursor;
      this.number.set(number);
      this.page.set({docs: valid, next, facets});
    } catch (err) {
      if (this.pending !== controller) return;
      if (forbidden || (err as {code?: string})?.code === "permission-denied") {
        this.recent = undefined;
        this.page.set(null);
        this.message.set("Sin permiso para consultar estas fichas.");
      } else if (direction) {
        this.message.set("No se pudo cambiar de página. Conservamos los resultados anteriores.");
      } else {
        try {
          if (!this.recent || Date.now() >= this.recentUntil) {
            this.recent = this.readRecent();
            this.recentUntil = Date.now() + 30000;
          }
          const docs = await this.recent;
          if (this.pending !== controller) return;
          this.fallback.set(docs.filter(d => d.business_id === "bm" && d.workflow?.status === "validated"));
          this.message.set("Historial no disponible. Búsqueda limitada a las 100 fichas más recientes.");
        } catch {
          if (this.pending !== controller) return;
          this.recent = undefined;
          this.message.set("No se pudo consultar el historial ni las fichas recientes.");
        }
      }
    } finally {
      clearTimeout(timeout);
      if (this.pending === controller) {
        this.pending = undefined;
        this.busy.set(false);
      }
    }
    return;
  }
}
