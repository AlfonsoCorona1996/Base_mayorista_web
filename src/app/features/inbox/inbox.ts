import { Component, signal, ChangeDetectionStrategy } from "@angular/core";
import { Router } from "@angular/router";
import { AuthService } from "../../core/auth.service";
import { NormalizedListingsService } from "../../core/normalized-listings.service";
import type { NormalizedListingDoc } from "../../core/firestore-contracts";


@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  selector: 'app-inbox',
  imports: [],
  templateUrl: './inbox.html',
  styleUrl: './inbox.css',
})
export default class Inbox {
  rows = signal<NormalizedListingDoc[]>([]);
  loading = signal(false);
  loadingMore = signal(false);
  error = signal<string | null>(null);
  hasMore = signal(true);

  private cursor?: import("firebase/firestore/lite").QueryDocumentSnapshot;

  constructor(
    private auth: AuthService,
    private router: Router,
    private svc: NormalizedListingsService
  ) {
    this.reload();
  }

  shortId(id: string) {
    if (!id) return "";
    return id.length > 12 ? `${id.slice(0, 6)}â€¦${id.slice(-4)}` : id;
  }

  private toDate(ts: any): Date | null {
    return ts?.toDate?.() ? ts.toDate() : ts instanceof Date ? ts : null;
  }

  private ageMinutes(ts: any): number | null {
    const d = this.toDate(ts);
    if (!d) return null;
    return Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
  }

  reviewPriority(ts: any): "urgent" | "recent" | "normal" {
    const age = this.ageMinutes(ts);
    if (age === null) return "normal";
    if (age >= 180) return "urgent";
    if (age >= 45) return "recent";
    return "normal";
  }

  reviewPriorityLabel(ts: any): string {
    const p = this.reviewPriority(ts);
    if (p === "urgent") return "Atencion";
    if (p === "recent") return "Hoy";
    return "Pendiente";
  }

  private async readPage(cursor?: import("firebase/firestore/lite").QueryDocumentSnapshot) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const request = cursor ? this.svc.listNeedsReview(25, cursor) : this.svc.listNeedsReview(25);
      return await Promise.race([request, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("La consulta tardó demasiado. Vuelve a intentar.")), 15000);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }

  async reload() {
    if (this.loading() || this.loadingMore()) return;
    this.error.set(null);
    this.loading.set(true);

    try {
      const { docs, nextCursor } = await this.readPage();
      this.rows.set(docs);
      this.cursor = nextCursor;
      this.hasMore.set(Boolean(nextCursor));
    } catch (e: any) {
      this.error.set(e?.message || "Error cargando validacion");
    } finally {
      this.loading.set(false);
    }
  }

  async loadMore() {
    if (this.loading() || this.loadingMore()) return;
    if (!this.cursor) {
      this.hasMore.set(false);
      return;
    }

    this.error.set(null);
    this.loadingMore.set(true);
    try {
      // âœ… FIX: Pasar el cursor actual para continuar la paginaciÃ³n
      const { docs, nextCursor } = await this.readPage(this.cursor);

      this.rows.set([...this.rows(), ...docs]);
      this.cursor = nextCursor;
      this.hasMore.set(Boolean(nextCursor));
    } catch (e: any) {
      this.error.set(e?.message || "Error cargando mÃ¡s");
    } finally {
      this.loadingMore.set(false);
    }
  }

  async open(id: string) {
    await this.router.navigateByUrl(`/main/review/${id}`);
  }

  async logout() {
    await this.auth.logout();
    await this.router.navigateByUrl("/login");
  }

  timeAgo(ts: any): string {
    const d = this.toDate(ts);

    if (!d) return "sin fecha";

    const diffMs = Date.now() - d.getTime();
    const sec = Math.max(0, Math.floor(diffMs / 1000));
    if (sec < 60) return `hace ${sec}s`;

    const min = Math.floor(sec / 60);
    if (min < 60) return `hace ${min} min`;

    const hr = Math.floor(min / 60);
    if (hr < 24) return `hace ${hr} h`;

    const days = Math.floor(hr / 24);
    return `hace ${days} d`;
  }

}

