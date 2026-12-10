import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { OpsApi, failure } from '../data/ops-api';
import { OpsActions } from '../data/ops-actions';
import { AgePipe, variantText } from '../data/ops-format';
import { OpsHome } from '../data/ops-home';
import { OpsChrome } from '../data/ops-chrome';
import { NoticeItem, Notices, SellerRef } from '../data/ops-models';
import { OpsFeedback, OpsPulse } from '../data/ops-runtime';
import { BmPhoto } from '../ui/photo';
import { BmSheet } from '../ui/sheet';
import { BmEmpty, BmSkeletonRows } from '../ui/states';

const STATUS: Record<string, { label: string; tone: string; icon: string }> = {
  pending_authorization: { label: 'Por comunicar', tone: 'warn', icon: 'schedule_send' },
  sent_manual: { label: 'Enviado a mano', tone: 'accent', icon: 'send' },
  client_informed: { label: 'Clienta informada', tone: 'ok', icon: 'mark_chat_read' },
  superseded: { label: 'Reemplazado', tone: 'muted', icon: 'history' },
};

@Component({
  selector: 'bm-followup', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmPhoto, BmSheet, BmEmpty, BmSkeletonRows, AgePipe], styleUrls: ['../ui/bm-base.css'],
  template: `
    <p class="sim" role="note"><span class="icon" aria-hidden="true">science</span>
      <span><strong>Modo simulación.</strong> Nada se envía solo. Copia el mensaje a WhatsApp y registra que lo enviaste.</span></p>

    @if (error() && !data()) {
      <bm-empty tone="error" icon="cloud_off" heading="No se pudieron cargar los avisos" [text]="error()" action="Reintentar" (act)="load()" />
    } @else if (data(); as d) {
      @if (d.withoutRecipient) {
        <p class="no-recipient" role="note"><span class="icon" aria-hidden="true">person_off</span>
          {{ d.withoutRecipient }} solicitud{{ d.withoutRecipient === 1 ? '' : 'es' }} decidida{{ d.withoutRecipient === 1 ? '' : 's' }} sin vendedora: no generan aviso.</p>
      }
      <section aria-labelledby="pending-title" class="block">
        <h2 id="pending-title" class="section-title">Por comunicar</h2>
        @for (b of d.batches; track b.seller.id) {
          <article class="batch" [attr.aria-label]="'Avisos para ' + b.seller.name">
            <header class="bh">
              <span class="avatar" aria-hidden="true">{{ b.seller.name.replace('Vendedora ', '').slice(0, 2) }}</span>
              <div class="who"><strong>{{ b.seller.name }}</strong><span class="meta">{{ b.items.length }} resultado{{ b.items.length === 1 ? '' : 's' }}</span></div>
              @if (b.seller.name.startsWith('Vendedora ')) {
                <button type="button" class="btn ghost" (click)="naming.set({ seller: b.seller, name: '' })">Poner nombre</button>
              }
            </header>
            <ul class="items">
              @for (i of b.items; track i.id) {
                <li>
                  <div class="ph"><bm-photo [sha]="i.photo" [alt]="i.product ?? 'Producto'" shape="square" /></div>
                  <div class="im"><strong>{{ i.client ?? 'Clienta sin nombre' }}</strong>
                    <span class="meta">{{ i.product ?? 'Producto' }}, {{ variant(i.size, i.color) }}</span></div>
                  <span class="tag" [class]="'tag ' + outcomeTone(i)">{{ outcome(i) }}</span>
                </li>
              }
            </ul>
            <details class="msg">
              <summary>Ver mensaje</summary>
              <pre>{{ b.message }}</pre>
            </details>
            <div class="actions">
              <button type="button" class="btn" (click)="copy(b.message)"><span class="icon" aria-hidden="true">content_copy</span>Copiar mensaje</button>
              <button type="button" class="btn primary" [disabled]="busy('sent:' + b.seller.id)" (click)="markSent(b.seller.id, b.items)">
                <span class="icon" aria-hidden="true">done</span>Marcar como enviado</button>
            </div>
          </article>
        } @empty {
          <bm-empty icon="mark_chat_read" heading="No hay avisos pendientes" text="Cuando confirmes o niegues mercancía, aquí aparecerá el mensaje para cada vendedora." />
        }
      </section>

      <section aria-labelledby="hist-title" class="block">
        <h2 id="hist-title" class="section-title">Seguimiento</h2>
        @if (d.awaitingClient) { <p class="meta">{{ d.awaitingClient }} aviso{{ d.awaitingClient === 1 ? '' : 's' }} de agotado esperan confirmar que la clienta fue informada.</p> }
        <ul class="history">
          @for (h of d.history; track h.id) {
            <li>
              <div class="im"><strong>{{ h.client ?? 'Clienta sin nombre' }}</strong>
                <span class="meta">{{ h.product ?? 'Producto' }}. {{ outcome(h) }}. {{ h.sellerName }}</span>
                <span class="meta">{{ (h.informed?.at ?? h.sent?.at) | bmAge }}</span></div>
              <span class="tag" [class]="'tag ' + status(h).tone"><span class="icon" aria-hidden="true">{{ status(h).icon }}</span>{{ status(h).label }}</span>
              @if (h.status === 'sent_manual') {
                <button type="button" class="btn ghost" [disabled]="busy('informed:' + h.id)" (click)="markInformed(h)">Clienta informada</button>
              }
            </li>
          } @empty { <li class="meta">Todavía no hay avisos enviados.</li> }
        </ul>
      </section>
    } @else { <bm-skeleton-rows [count]="3" /> }

    @if (naming(); as n) {
      <bm-sheet heading="Nombre de la vendedora" [subheading]="n.seller.name" (closed)="naming.set(null)">
        <form id="seller-name" (submit)="$event.preventDefault(); saveName()">
          <label class="field"><span>Nombre que verá el equipo</span>
            <input class="input" maxlength="40" [value]="n.name" (input)="naming.set({ seller: n.seller, name: $any($event.target).value })" /></label>
        </form>
        <div sheet-actions class="footer"><button type="button" class="btn" (click)="naming.set(null)">Cancelar</button>
          <button type="submit" form="seller-name" class="btn primary lg grow" [disabled]="!n.name.trim()">Guardar nombre</button></div>
      </bm-sheet>
    }`,
  styles: [`
    .page-title { font-size: var(--bm-t-title); font-weight: 700; letter-spacing: -0.02em; margin-bottom: var(--ui-space-12); }
    .sim { display: flex; gap: 10px; align-items: flex-start; padding: var(--ui-space-12) var(--ui-space-16); border-radius: var(--ui-radius-md);
      background: var(--bm-accent-tint); color: #0a4fa6; }
    .block { margin-top: var(--ui-space-24); display: grid; gap: var(--ui-space-12); }
    .no-recipient { display: flex; gap: 8px; align-items: center; margin-top: var(--ui-space-12); padding: 10px 14px; border-radius: var(--ui-radius-md);
      background: var(--bm-warn-tint); color: var(--bm-warn); font-weight: 600; }
    .batch { display: grid; gap: var(--ui-space-12); padding: var(--ui-space-16); background: var(--bm-surface); border: 1px solid var(--bm-line); border-radius: var(--ui-radius-xl); }
    .bh { display: flex; align-items: center; gap: var(--ui-space-12); }
    .avatar { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: var(--bm-wait-tint); font-weight: 700; color: var(--bm-ink-2); flex: none; }
    .who { flex: 1; min-width: 0; display: grid; }
    .items { display: grid; gap: 8px; }
    .items li { display: grid; grid-template-columns: 44px minmax(0, 1fr) auto; gap: var(--ui-space-12); align-items: center; }
    .im { display: grid; gap: 2px; min-width: 0; }
    .im strong, .im .meta { overflow-wrap: anywhere; }
    .msg summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; font-weight: 600; color: var(--bm-accent); }
    .msg pre { white-space: pre-wrap; font: inherit; padding: var(--ui-space-12); border-radius: var(--ui-radius-md); background: #e7f8ee;
      border: 1px solid #c9ecd7; overflow-wrap: anywhere; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .actions .btn { flex: 1 1 auto; }
    .history { display: grid; gap: 1px; background: var(--bm-line); border: 1px solid var(--bm-line); border-radius: var(--ui-radius-lg); overflow: hidden; }
    .history li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: var(--ui-space-12) var(--ui-space-16); background: var(--bm-surface); }
    .history .im { flex: 1 1 200px; }
    .history li.meta { display: block; }
    .footer { display: flex; gap: 8px; width: 100%; } .grow { flex: 1; }
    @media (min-width: 1024px) {
      :host { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); column-gap: var(--ui-space-32); align-items: start; }
      .sim { grid-column: 1 / -1; }
      .actions .btn { flex: 0 0 auto; }
    }
  `],
})
export class FollowupPage {
  private readonly api = inject(OpsApi);
  private readonly actions = inject(OpsActions);
  private readonly feedback = inject(OpsFeedback);
  private readonly pulse = inject(OpsPulse);
  private readonly home = inject(OpsHome);
  private readonly destroy = inject(DestroyRef);
  readonly data = signal<Notices | null>(null);
  readonly error = signal('');
  readonly naming = signal<{ seller: SellerRef; name: string } | null>(null);
  readonly variant = variantText;
  readonly pendingCount = computed(() => this.data()?.batches.reduce((n, b) => n + b.items.length, 0) ?? 0);

  constructor() {
    inject(OpsChrome).set({ title: 'Seguimiento', subtitle: 'Avisos a vendedoras y clientas informadas', icon: 'notifications', contextOnPhone: false });
    this.load();
    let first = true;
    effect(() => { this.pulse.version(); if (first) { first = false; return; } untracked(() => this.load()); });
  }
  busy(id: string) { return this.actions.busy().has(id); }
  status(i: NoticeItem) { return STATUS[i.status]; }
  outcome(i: NoticeItem) {
    if (i.withdrawn) return 'Ya no le corresponde';
    if (i.confirmed && i.denied) return `${i.confirmed} conseguidas, ${i.denied} agotadas`;
    if (i.confirmed) return i.confirmed === i.quantity ? 'Confirmado' : `${i.confirmed} de ${i.quantity} confirmadas`;
    if (i.denied) return i.denied === i.quantity ? 'Agotado' : `${i.denied} de ${i.quantity} agotadas`;
    return 'En revisión';
  }
  outcomeTone(i: NoticeItem) { return i.withdrawn ? 'muted' : i.denied && !i.confirmed ? 'no' : i.confirmed && !i.denied ? 'ok' : 'warn'; }

  load() {
    this.api.notices().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: d => { this.data.set(d); this.error.set(''); }, error: e => this.error.set(failure(e).message),
    });
  }
  async copy(text: string) {
    try { await navigator.clipboard.writeText(text); this.feedback.show('Mensaje copiado. Pégalo en WhatsApp.', 'info'); }
    catch { this.feedback.show('No se pudo copiar. Abre «Ver mensaje» y selecciónalo.', 'error'); }
  }
  async markSent(seller: string, items: NoticeItem[]) {
    const ids = items.map(i => i.id);
    try {
      await this.actions.run('sent:' + seller, ['sent', ids], key => firstValueFrom(this.api.markNotices(ids, 'sent', key)),
        'Aviso registrado como enviado.', () => { this.load(); this.home.load(); });
    } catch { /* shown */ }
  }
  async markInformed(i: NoticeItem) {
    try {
      await this.actions.run('informed:' + i.id, ['informed', i.id], key => firstValueFrom(this.api.markNotices([i.id], 'informed', key)),
        'Registrado: la clienta fue informada.', () => this.load());
    } catch { /* shown */ }
  }
  async saveName() {
    const n = this.naming();
    if (!n?.name.trim()) return;
    try {
      await this.actions.run('name:' + n.seller.id, ['name', n.seller.id, n.name.trim()],
        key => firstValueFrom(this.api.nameSeller(n.seller.id, n.name.trim(), key)), 'Nombre guardado.', () => this.load());
      this.naming.set(null);
    } catch { /* shown */ }
  }
}
