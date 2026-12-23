import { BusinessScopeService } from "./business-scope.service";
import { LatestLoadGate, LoadTicket } from "./latest-load-gate";
import { Injectable, inject, signal } from "@angular/core";
import { FIRESTORE } from "./firebase.providers";
import { collection, doc, getDocs, orderBy, query, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { PerfMetricsService, firebaseErrorCode } from "./perf-metrics.service";

export interface RouteExpenseTemplate {
  template_id: string;
  label: string;
  amount: number;
  category: string;
  active: boolean;
  notes?: string | null;
}

export interface RoutePlan {
  route_id: string;
  name: string;
  locality_ids: string[];
  active: boolean;
  estimated_run_expense?: number | null;
  estimated_run_expense_notes?: string | null;
  expense_templates?: RouteExpenseTemplate[];
  notes?: string;
  created_at?: any;
  updated_at?: any;
}

@Injectable({ providedIn: "root" })
export class RoutesService {
  private colRef = collection(FIRESTORE, "routes");
  routes = signal<RoutePlan[]>([]);
  private perf = inject(PerfMetricsService);
  private readonly scope = inject(BusinessScopeService);
  private readonly gate = new LatestLoadGate();
  private session = "";
  private confirmedAt = 0;

  loadFromFirestore(options: { reuseRecent?: boolean; force?: boolean } = {}): Promise<void> {
    const key = this.scope.readSession?.() ?? this.scope.availableBusinessIds().join("|");
    if (key !== this.session) {
      this.session = key;
      this.confirmedAt = 0;
      this.routes.set([]);
    }
    const age = Date.now() - this.confirmedAt;
    if (key && options.reuseRecent && !options.force && this.confirmedAt && age >= 0 && age < 15_000) {
      return this.gate.latest() ?? Promise.resolve();
    }
    return this.gate.run(key, !!options.force, ticket => this.fetchRoutes(ticket));
  }

  private async fetchRoutes(ticket: LoadTicket): Promise<void> {
    this.confirmedAt = 0;
    const q = query(this.colRef, orderBy("name", "asc"));
    const startedAt = this.perf.now();
    let snap;
    try {
      snap = await getDocs(q);
    } catch (error) {
      this.perf.record("routes_query_ms", startedAt, { result: "error", error_code: firebaseErrorCode(error) });
      throw error;
    }
    this.perf.record("routes_query_ms", startedAt, {
      result: "success", source: snap.metadata.fromCache ? "cache" : "server", docs: snap.docs.length,
    });

    if (!ticket.claimPublish()) return this.gate.latest() ?? undefined;
    this.confirmedAt = snap.metadata.fromCache ? 0 : Date.now();
    const rows = snap.docs.map((entry) => {
      const data = entry.data() as Partial<RoutePlan>;
      return this.normalizeRoute(data, entry.id);
    });

    this.routes.set(rows);
  }

  getActive(): RoutePlan[] {
    return this.routes().filter((route) => route.active);
  }

  getById(id: string): RoutePlan | null {
    return this.routes().find((route) => route.route_id === id) || null;
  }

  async save(route: RoutePlan): Promise<void> {
    const routeId = (route.route_id || "").trim();
    if (!routeId) throw new Error("route_id requerido");

    const now = serverTimestamp();
    const payload: RoutePlan = {
      ...route,
      route_id: routeId,
      name: (route.name || routeId).trim(),
      locality_ids: Array.isArray(route.locality_ids) ? route.locality_ids.filter(Boolean) : [],
      active: route.active ?? true,
      estimated_run_expense: this.toSafeAmount(route.estimated_run_expense),
      estimated_run_expense_notes: this.toOptionalText(route.estimated_run_expense_notes),
      expense_templates: this.normalizeExpenseTemplates(route.expense_templates),
      created_at: route.created_at ?? now,
      updated_at: now,
      notes: route.notes || "",
    };

    await setDoc(doc(this.colRef, routeId), payload, { merge: true });
    // Tras escribir siempre se lee de nuevo: una lectura previa en curso no incluiría el cambio.
    await this.loadFromFirestore({ force: true });
  }

  async setActive(routeId: string, active: boolean): Promise<void> {
    await updateDoc(doc(this.colRef, routeId), {
      active,
      updated_at: serverTimestamp(),
    });
    await this.loadFromFirestore({ force: true });
  }

  private normalizeRoute(data: Partial<RoutePlan>, fallbackId: string): RoutePlan {
    const routeId = (data.route_id || fallbackId || "").trim();
    return {
      route_id: routeId,
      name: (data.name || routeId).trim(),
      locality_ids: Array.isArray(data.locality_ids) ? data.locality_ids.filter(Boolean) : [],
      active: data.active ?? true,
      estimated_run_expense: this.toSafeAmount(data.estimated_run_expense),
      estimated_run_expense_notes: this.toOptionalText(data.estimated_run_expense_notes),
      expense_templates: this.normalizeExpenseTemplates(data.expense_templates),
      notes: data.notes || "",
      created_at: data.created_at ?? null,
      updated_at: data.updated_at ?? null,
    };
  }

  private toSafeAmount(value: unknown): number | null {
    if (value === null || value === undefined || value === "") return null;
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return null;
    return Math.max(0, Number(parsed.toFixed(2)));
  }

  private toOptionalText(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    return text || null;
  }

  private normalizeExpenseTemplates(value: unknown): RouteExpenseTemplate[] {
    if (!Array.isArray(value)) return [];
    return value
      .map((entry, index): RouteExpenseTemplate | null => {
        const raw = (entry || {}) as Partial<RouteExpenseTemplate>;
        const label = String(raw.label || "").trim();
        const amount = this.toSafeAmount(raw.amount) || 0;
        if (!label || amount <= 0) return null;
        return {
          template_id: String(raw.template_id || `tpl_${index}_${label.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`).trim(),
          label,
          amount,
          category: String(raw.category || "paqueteria").trim() || "paqueteria",
          active: raw.active ?? true,
          notes: this.toOptionalText(raw.notes),
        };
      })
      .filter((entry): entry is RouteExpenseTemplate => Boolean(entry));
  }
}
