import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { inRange, RequestRange } from '../data/request-range';
import { OpsApi, failure } from '../data/ops-api';
import { OpsActions } from '../data/ops-actions';
import { EXCEPTION, recognitionIssue } from '../data/ops-format';
import { BatchReviewResult, Intake, IntakePublication, IntakeRequest } from '../data/ops-models';
import { OpsCache, OpsFeedback, OpsPulse } from '../data/ops-runtime';
import { BmPhoto } from './photo';

// Exceptions, not supervision (pilot intervention, 2026-12-16). Only what needs a person is listed, grouped by reason
// with batch actions; the agent's queued work is a single line. Every action goes through the audited review.
const REVIEW: Record<string, string> = {
  client_unknown: 'Sin clienta', client_unclear: 'Clienta dudosa', client_from_forwarded_text: 'Clienta tomada del texto reenviado',
  product_unlinked: 'Producto sin identificar', product_proposed: 'Producto propuesto', product_ambiguous: 'Producto ambiguo',
  detail_conflict: 'Detalles contradictorios', late_detail: 'Detalle posterior', several_products_in_request: 'Varios productos',
  cancellation_signal: 'Posible cancelación', unparsed_text: 'Texto por interpretar',
};
const ISSUE: Record<string, string> = {
  forwarded_association: 'Foto reenviada sin coincidencia de la regla', semantic_ambiguity: 'Foto ambigua entre productos',
  association_alternatives: 'Otras publicaciones posibles', contradicts_quote: 'Contradice el mensaje citado',
  new_product_signal: 'Parece otro producto', offer_text_weak: 'Descripción débil', price_claims_differ: 'Precios distintos',
  availability_claims_differ: 'Disponibilidad contradictoria', conflicting_codes: 'Códigos distintos', conflicting_types: 'Tipos distintos',
};
type Item = IntakePublication | IntakeRequest;

@Component({
  selector: 'bm-intake-tray', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmPhoto], styleUrls: ['./bm-base.css'],
  template: `
    @if (data(); as d) {
      @if (actionable().length || queued()) {
        <section class="tray" [attr.aria-label]="heading()">
          <div class="head">
            <span class="icon" aria-hidden="true">{{ actionable().length ? 'rule' : 'hourglass_top' }}</span>
            <div class="h-text">
              <strong>{{ actionable().length ? heading() : 'El agente está trabajando' }}</strong>
              @if (actionable().length) { <span class="num badge">{{ actionable().length }}</span> }
              @if (queued()) { <span class="sub">{{ queuedText() }}</span> }
            </div>
            @if (actionable().length) {
              <button type="button" class="btn ghost" [attr.aria-expanded]="open()" (click)="open.set(!open())">{{ open() ? 'Ocultar' : 'Revisar' }}</button>
            }
          </div>
          @if (open() && actionable().length) {
            @for (g of groups(); track g.kind) {
              <div class="group">
                <div class="g-head">
                  <div><strong>{{ title(g.kind) }}</strong> <span class="meta">· {{ g.items.length }}</span>
                    <p class="meta">{{ hint(g.kind) }}</p></div>
                  @if (g.kind === 'association_review') {
                    <button type="button" class="btn primary" [disabled]="busy()" (click)="confirmAll(g.items)">Confirmar {{ g.items.length === 1 ? 'la asociación' : 'las ' + g.items.length }}</button>
                  }
                </div>
                <ul class="items">
                  @for (p of asPublications(g.items); track p.id) {
                    <li class="item">
                      <div class="ph"><bm-photo [sha]="p.photos.length ? p.photos[0] : null" shape="square" [more]="p.photos.length - 1" [alt]="p.text ?? 'Publicación'" /></div>
                      <div class="body">
                        @if (p.rejectedTitle) { <p class="text"><strong>«{{ p.rejectedTitle }}»</strong> <span class="meta">propuesto por el agente</span></p> }
                        <p class="text quote">{{ p.text ?? '(sin texto)' }}</p>
                        <p class="chips">
                          @for (code of p.openIssues; track code) { <span class="chip">{{ issueLabel(code) }}</span> }
                          @for (code of p.recognitionIssues ?? []; track code) { <span class="chip">{{ recognition(code) }}</span> }
                        </p>
                        <p class="meta">{{ p.photos.length }} foto{{ p.photos.length === 1 ? '' : 's' }}
                          @if (p.autoConfirmed) { · {{ p.autoConfirmed }} confirmada{{ p.autoConfirmed === 1 ? '' : 's' }} por el agente y la regla }</p>
                        <div class="acts">
                          @if (g.kind === 'association_review') {
                            <button type="button" class="btn" [disabled]="busy()" (click)="review([p.id], 'confirm')">Confirmar</button>
                          }
                          <button type="button" class="btn ghost" [disabled]="busy()" (click)="review([p.id], 'reject')">No es mercancía</button>
                        </div>
                      </div>
                    </li>
                  }
                  @for (r of asRequests(g.items); track r.id) {
                    <li class="item">
                      <div class="ph"><bm-photo [sha]="r.photos.length ? r.photos[0] : null" shape="square" kind="request" [more]="r.photos.length - 1" [alt]="r.client ?? 'Solicitud'" /></div>
                      <div class="body">
                        <p class="who"><strong>{{ r.client ?? 'Clienta sin identificar' }}</strong>
                          @if (r.seller) { <span class="meta"> · {{ r.seller.name }}</span> }</p>
                        <p class="meta">@if (r.size) { Talla {{ r.size }} · } @if (r.color) { {{ r.color }} · }
                          {{ r.productId ? 'Producto propuesto' : 'Producto sin identificar' }}</p>
                        @if (r.text) { <p class="text quote">{{ r.text }}</p> }
                        <p class="chips">@for (code of reviewLabels(r); track code) { <span class="chip">{{ code }}</span> }</p>
                        <p class="meta">Si es un pedido, regístralo con «Agregar solicitud».</p>
                      </div>
                    </li>
                  }
                </ul>
              </div>
            }
          }
        </section>
      }
    } @else if (error()) {
      <p class="meta err">No se pudo cargar la bandeja. <button type="button" class="btn ghost" (click)="load()">Reintentar</button></p>
    }`,
  styles: [`
    .tray { border: 1px solid var(--bm-line); border-radius: var(--ui-radius-md); background: var(--bm-surface-2); margin: var(--ui-space-12, 12px) 0; }
    .head { display: flex; align-items: center; gap: 10px; padding: 12px 14px; }
    .h-text { flex: 1; min-width: 0; }
    .badge { display: inline-grid; place-items: center; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 999px; background: var(--bm-wait-tint); color: var(--bm-wait); font-size: 0.75rem; }
    .sub { display: block; color: var(--bm-muted); font-size: var(--bm-t-meta); }
    .group { padding: 0 14px 14px; }
    .g-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 8px 0; border-top: 1px solid var(--bm-line); }
    .g-head p { margin: 2px 0 0; }
    .items { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
    .item { display: grid; grid-template-columns: 72px 1fr; gap: 12px; padding: 10px; background: var(--bm-surface); border: 1px solid var(--bm-line); border-radius: var(--ui-radius-sm); }
    .body { min-width: 0; display: grid; gap: 4px; align-content: start; }
    .text { margin: 0; overflow-wrap: anywhere; }
    .quote { color: var(--bm-ink-2); font-size: var(--bm-t-meta); font-style: italic; }
    .who { margin: 0; }
    .meta { margin: 0; color: var(--bm-muted); font-size: var(--bm-t-meta); }
    .chips { margin: 0; display: flex; flex-wrap: wrap; gap: 4px; }
    .chip { justify-self: start; padding: 2px 8px; border-radius: 999px; background: var(--bm-wait-tint); color: var(--bm-wait); font-size: 0.75rem; font-weight: 600; }
    .acts { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
    .err { margin: 8px 0; }
  `],
})
export class BmIntakeTray {
  private readonly api = inject(OpsApi);
  private readonly actions = inject(OpsActions);
  private readonly feedback = inject(OpsFeedback);
  private readonly pulse = inject(OpsPulse);
  private readonly cache = inject(OpsCache);
  private readonly destroy = inject(DestroyRef);
  readonly range = input<RequestRange | null>(null);
  readonly kind = input<'publications' | 'requests'>('publications');
  readonly changed = output<void>();
  readonly data = signal<Intake | null>(null);
  readonly error = signal<string | null>(null);
  readonly open = signal(false);
  readonly busy = signal(false);
  private readonly items = computed<Item[]>(() => {
    const d = this.data();
    if (!d || this.kind() === 'publications') return d?.publications ?? [];
    const range = this.range();
    return range ? d.requests.filter(r => inRange(r.createdAt, range)) : d.requests;
  });
  readonly actionable = computed(() => this.items().filter(i => i.exception?.actionable));
  readonly queued = computed(() => this.items().length - this.actionable().length);
  readonly groups = computed(() => {
    const by = new Map<string, Item[]>();
    for (const i of this.actionable()) by.set(i.exception.kind, [...(by.get(i.exception.kind) ?? []), i]);
    return [...by].map(([kind, items]) => ({ kind, items }));
  });
  readonly heading = computed(() => this.kind() === 'publications' ? 'Requiere tu revisión' : 'Fotos de pedido por revisar');
  readonly queuedText = computed(() => {
    const n = this.queued();
    return this.kind() === 'publications' ?
      `${n} publicaci${n === 1 ? 'ón' : 'ones'} en cola del agente (reconocimiento o interpretación). No necesitas hacer nada.` :
      `${n} posible${n === 1 ? '' : 's'} solicitud${n === 1 ? '' : 'es'} en cola de interpretación. No cuentan como demanda.`;
  });

  constructor() { this.load(); }

  load() {
    this.error.set(null);
    const cached = this.cache.get<Intake>('intake');
    if (cached) this.data.set(cached);
    this.api.intake().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: d => { this.data.set(d); this.cache.set('intake', d); }, error: e => { if (!cached) this.error.set(failure(e).message); },
    });
  }
  title(kind: string) { return EXCEPTION[kind]?.title ?? kind; }
  hint(kind: string) { return EXCEPTION[kind]?.hint ?? ''; }
  issueLabel(code: string) { return ISSUE[code] ?? code.replaceAll('_', ' '); }
  recognition(code: string) { return 'Título: ' + recognitionIssue(code); }
  asPublications(items: Item[]) { return this.kind() === 'publications' ? items as IntakePublication[] : []; }
  asRequests(items: Item[]) { return this.kind() === 'requests' ? items as IntakeRequest[] : []; }
  reviewLabels(r: IntakeRequest) {
    return [...new Set(r.review.filter(c => !['awaiting_semantic_interpretation', 'model_omitted_photo'].includes(c)).map(c => REVIEW[c]).filter(Boolean))];
  }
  confirmAll(items: Item[]) { void this.review(items.map(i => i.id), 'confirm'); }

  async review(ids: string[], decision: 'confirm' | 'reject') {
    if (this.busy() || !ids.length) return;
    this.busy.set(true);
    let result: BatchReviewResult | null = null;
    try {
      result = await this.actions.run(`intake:${decision}:${ids.join(',')}`, ['intake', decision, ids],
        key => firstValueFrom(this.api.reviewBatch('publications', ids, decision, key)), null, () => undefined);
    } catch { result = null; } finally { this.busy.set(false); }
    if (!result) return;
    const verb = decision === 'confirm' ? 'confirmada' : 'descartada';
    const skipped = result.results.filter(r => r.status !== 'done').length;
    this.feedback.show(`${result.done} publicaci${result.done === 1 ? 'ón' : 'ones'} ${verb}${result.done === 1 ? '' : 's'}` +
      (skipped ? `; ${skipped} requiere${skipped === 1 ? '' : 'n'} revisión individual.` : '.'), skipped ? 'info' : 'ok');
    this.load();
    this.pulse.check();
    this.changed.emit();
  }
}
