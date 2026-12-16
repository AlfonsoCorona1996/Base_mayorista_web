import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { OpsApi, failure } from '../data/ops-api';
import { Intake, IntakeRequest } from '../data/ops-models';
import { BmPhoto } from './photo';

// Processing trays (pilot recovery). What the agent captured but has not turned into merchandise or demand yet:
// candidate publications with their photos and request candidates waiting for interpretation. Kept visible for
// review, never counted as products or requests.
const STAGE: Record<string, string> = {
  candidate: 'Candidato sin interpretar', interpreted: 'Interpretado · falta reconocimiento', review: 'Requiere revisión',
};
const REVIEW: Record<string, string> = {
  client_unknown: 'Sin clienta', client_unclear: 'Clienta dudosa', client_from_forwarded_text: 'Clienta tomada del texto reenviado',
  product_unlinked: 'Producto sin identificar', product_proposed: 'Producto propuesto', product_ambiguous: 'Producto ambiguo',
  detail_conflict: 'Detalles contradictorios', team_reply: 'Respuesta del equipo', late_detail: 'Detalle posterior',
  several_products_in_request: 'Varios productos', cancellation_signal: 'Posible cancelación', unparsed_text: 'Texto por interpretar',
};

@Component({
  selector: 'bm-intake-tray', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmPhoto], styleUrls: ['./bm-base.css'],
  template: `
    @if (data(); as d) {
      @if (count()) {
        <section class="tray" [attr.aria-label]="heading()">
          <button type="button" class="head" [attr.aria-expanded]="open()" (click)="open.set(!open())">
            <span class="icon" aria-hidden="true">{{ kind() === 'publications' ? 'pending' : 'move_to_inbox' }}</span>
            <span class="h-text"><strong>{{ heading() }}</strong> <span class="num badge">{{ count() }}</span>
              <span class="sub">{{ subtitle() }}</span></span>
            <span class="icon" aria-hidden="true">{{ open() ? 'expand_less' : 'expand_more' }}</span>
          </button>
          @if (open()) {
            <ul class="items">
              @if (kind() === 'publications') {
                @for (p of d.publications; track p.id) {
                  <li class="item">
                    <div class="ph"><bm-photo [sha]="p.photos[0] ?? null" shape="square" [more]="p.photos.length - 1" [alt]="p.text ?? 'Publicación'" /></div>
                    <div class="body">
                      <span class="chip">{{ stageLabel(p.stage) }}</span>
                      <p class="text">{{ p.text ?? '(sin texto)' }}</p>
                      <p class="meta">{{ p.photos.length }} foto{{ p.photos.length === 1 ? '' : 's' }}
                        @if (p.photoProposals) { · {{ p.photoProposals }} asociada{{ p.photoProposals === 1 ? '' : 's' }} por proximidad, pendiente{{ p.photoProposals === 1 ? '' : 's' }} de confirmar }
                        @for (pr of p.announcedPrices; track $index) { · \${{ pr.amount }} anunciado }</p>
                      @for (c of p.context; track $index) { <p class="meta ctx">{{ c.role === 'rule' ? 'Regla' : 'Disponibilidad' }}: {{ c.text }}</p> }
                    </div>
                  </li>
                }
              } @else {
                @for (r of d.requests; track r.id) {
                  <li class="item">
                    <div class="ph"><bm-photo [sha]="r.photos[0] ?? null" shape="square" kind="request" [more]="r.photos.length - 1" [alt]="r.client ?? 'Solicitud'" /></div>
                    <div class="body">
                      <p class="who"><strong>{{ r.client ?? 'Clienta sin identificar' }}</strong>
                        @if (r.seller) { <span class="meta"> · {{ r.seller.name }}</span> }</p>
                      <p class="meta">
                        @if (r.size) { Talla {{ r.size }} · } @if (r.color) { {{ r.color }} · }
                        @if (r.quantity != null) { {{ r.quantity }} pz · } @else { Cantidad por aclarar · }
                        {{ r.productId ? 'Producto propuesto' : 'Producto sin identificar' }}</p>
                      @if (r.text) { <p class="text quote">{{ r.text }}</p> }
                      <p class="chips">@for (code of reviewLabels(r); track code) { <span class="chip">{{ code }}</span> }</p>
                    </div>
                  </li>
                }
              }
            </ul>
          }
        </section>
      }
    } @else if (error()) {
      <p class="meta err">No se pudo cargar la bandeja de procesamiento. <button type="button" class="btn ghost" (click)="load()">Reintentar</button></p>
    }`,
  styles: [`
    .tray { border: 1px dashed var(--bm-line-strong); border-radius: var(--ui-radius-md); background: var(--bm-surface-2); margin: var(--ui-space-12, 12px) 0; }
    .head { display: flex; align-items: center; gap: 10px; width: 100%; padding: 12px 14px; background: none; border: 0; font: inherit; color: inherit; cursor: pointer; text-align: left; }
    .h-text { flex: 1; min-width: 0; }
    .badge { display: inline-grid; place-items: center; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 999px; background: var(--bm-wait-tint); color: var(--bm-wait); font-size: 0.75rem; }
    .sub { display: block; color: var(--bm-muted); font-size: var(--bm-t-meta); }
    .items { list-style: none; margin: 0; padding: 0 14px 14px; display: grid; gap: 10px; }
    .item { display: grid; grid-template-columns: 72px 1fr; gap: 12px; padding: 10px; background: var(--bm-surface); border: 1px solid var(--bm-line); border-radius: var(--ui-radius-sm); }
    .body { min-width: 0; display: grid; gap: 4px; align-content: start; }
    .text { margin: 0; overflow-wrap: anywhere; }
    .quote { color: var(--bm-ink-2); font-size: var(--bm-t-meta); font-style: italic; }
    .who { margin: 0; }
    .meta { margin: 0; color: var(--bm-muted); font-size: var(--bm-t-meta); }
    .ctx { color: var(--bm-warn); }
    .chips { margin: 0; display: flex; flex-wrap: wrap; gap: 4px; }
    .chip { justify-self: start; padding: 2px 8px; border-radius: 999px; background: var(--bm-wait-tint); color: var(--bm-wait); font-size: 0.75rem; font-weight: 600; }
    .err { margin: 8px 0; }
  `],
})
export class BmIntakeTray {
  private readonly api = inject(OpsApi);
  private readonly destroy = inject(DestroyRef);
  readonly kind = input<'publications' | 'requests'>('publications');
  readonly data = signal<Intake | null>(null);
  readonly error = signal<string | null>(null);
  readonly open = signal(false);
  readonly count = computed(() => { const d = this.data(); return !d ? 0 : this.kind() === 'publications' ? d.publications.length : d.requests.length; });
  readonly heading = computed(() => this.kind() === 'publications' ? 'En procesamiento' : 'Por interpretar');
  readonly subtitle = computed(() => this.kind() === 'publications' ?
    'Publicaciones capturadas que todavía no son mercancía: el agente aún no las reconoce o requieren revisión.' :
    'Posibles solicitudes del grupo de pedidos pendientes de interpretación. No cuentan como demanda confirmada.');

  constructor() { this.load(); }

  load() {
    this.error.set(null);
    this.api.intake().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: d => this.data.set(d), error: e => this.error.set(failure(e).message),
    });
  }
  stageLabel(stage: string) { return STAGE[stage] ?? stage; }
  reviewLabels(r: IntakeRequest) {
    return [...new Set(r.review.filter(c => c !== 'awaiting_semantic_interpretation').map(c => REVIEW[c]).filter(Boolean))];
  }
}
