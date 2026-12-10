import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, firstValueFrom } from 'rxjs';
import { OpsApi, failure } from '../data/ops-api';
import { OpsActions } from '../data/ops-actions';
import { matchLabel } from '../data/ops-format';
import { ClientCandidate, ClientSearch, Line } from '../data/ops-models';
import { OpsFeedback } from '../data/ops-runtime';
import { BmSheet } from './sheet';

// Quick identification of the client of one request. The server suggests the matching clients of the official
// directory (never the whole directory); the person picks one, or keeps the name as written when she is not there.
// The written name is always kept next to the official one, and nothing is created in the directory.
@Component({
  selector: 'bm-client-picker', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmSheet], styleUrls: ['./bm-base.css'],
  template: `
    <bm-sheet heading="Identificar clienta" [subheading]="line().product?.title ?? null" (closed)="closed.emit()">
      <div class="picker">
        <p class="written">
          <span class="meta">Escrito en el chat{{ line().seller ? ' por ' + line().seller!.name : '' }}</span>
          <strong>{{ written() ? '«' + written() + '»' : 'Sin nombre escrito' }}</strong>
        </p>
        @if (data()?.current?.official; as official) {
          <p class="current"><span class="icon fill" aria-hidden="true">verified</span>Identificada como <strong>{{ official }}</strong></p>
        }
        <label class="field">
          <span>Buscar en el directorio de clientas</span>
          <input class="input" type="search" autocomplete="off" enterkeyhint="search" [value]="query()"
            (input)="search($any($event.target).value)" placeholder="Nombre, apellido o apodo" />
        </label>
        @if (error()) { <p class="error-text" role="alert">{{ error() }}</p> }
        @if (data(); as d) {
          @if (!d.available) {
            <p class="hint">El directorio de clientas no está disponible por ahora. Puedes conservar el nombre escrito y elegirla después.</p>
          } @else {
            <section class="group" aria-labelledby="cand-title" [attr.aria-busy]="loading()">
              <h3 id="cand-title" class="meta">{{ query().trim() ? 'Resultados' : 'Coincidencias sugeridas' }}</h3>
              <ul class="list">
                @for (c of d.items; track c.id) {
                  <li>
                    <button type="button" class="row" [disabled]="saving()" (click)="pick(c)" [attr.aria-current]="c.id === d.current?.id ? 'true' : null">
                      <span class="avatar" aria-hidden="true">{{ c.label.slice(0, 1) }}</span>
                      <span class="who"><span class="name">{{ c.label }}</span>
                        <span class="why">{{ reason(c.reason) }}</span></span>
                      @if (c.id === d.current?.id) { <span class="icon fill check" aria-label="Actual">check_circle</span> }
                      @else if (c.strong) { <span class="tag ok">Muy probable</span> }
                    </button>
                  </li>
                } @empty {
                  <li class="none">{{ query().trim() ? 'Ninguna clienta del directorio coincide.' : 'Sin coincidencias. Busca por nombre o apellido.' }}</li>
                }
              </ul>
            </section>
          }
          @if (keepName()) {
            <button type="button" class="btn block keep" [disabled]="saving()" (click)="keep()">
              <span class="icon" aria-hidden="true">person_off</span>No está en el directorio
            </button>
            <p class="hint">La solicitud conserva «{{ keepName() }}», sin ficha oficial. No se da de alta ninguna clienta.</p>
          }
        } @else if (!error()) {
          <div class="loading" role="status" aria-label="Buscando clientas">
            @for (i of [1, 2, 3]; track i) { <div class="skeleton bar"></div> }
          </div>
        }
      </div>
    </bm-sheet>`,
  styles: [`
    .picker { display: grid; gap: var(--ui-space-16); }
    .written { display: grid; gap: 2px; padding: var(--ui-space-12); border-radius: var(--ui-radius-md); background: var(--bm-surface-2); }
    .written strong { font-size: 1.0625rem; overflow-wrap: anywhere; }
    .current { display: flex; align-items: center; gap: 6px; color: var(--bm-ink-2); }
    .current .icon { color: var(--bm-accent); font-size: 20px; }
    .group { display: grid; gap: var(--ui-space-8); }
    .group[aria-busy="true"] .list { opacity: .6; }
    .list { display: grid; border: 1px solid var(--bm-line); border-radius: var(--ui-radius-md); overflow: hidden; }
    .list li + li { border-top: 1px solid var(--bm-line); }
    .row { width: 100%; display: flex; align-items: center; gap: var(--ui-space-12); min-height: 56px; padding: 6px var(--ui-space-12);
      border: 0; background: var(--bm-surface); font: inherit; color: inherit; text-align: left; cursor: pointer; }
    .row:hover:not(:disabled) { background: var(--bm-surface-2); }
    .row[aria-current] { background: var(--bm-accent-tint); }
    .avatar { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; background: var(--bm-wait-tint);
      color: var(--bm-ink-2); font-weight: 700; text-transform: uppercase; flex: none; }
    .who { flex: 1; min-width: 0; display: grid; }
    .name { font-weight: 600; overflow-wrap: anywhere; }
    .why { font-size: var(--bm-t-meta); color: var(--bm-muted); }
    .check { color: var(--bm-accent); }
    .none { padding: var(--ui-space-16); color: var(--bm-muted); }
        .loading { display: grid; gap: var(--ui-space-8); }
    .bar { height: 56px; }
  `],
})
export class BmClientPicker implements OnInit {
  readonly line = input.required<Line>();
  readonly closed = output<void>();
  readonly done = output<void>();
  readonly query = signal('');
  readonly data = signal<ClientSearch | null>(null);
  readonly error = signal('');
  readonly loading = signal(false);
  readonly saving = signal(false);
  private readonly api = inject(OpsApi);
  private readonly actions = inject(OpsActions);
  private readonly feedback = inject(OpsFeedback);
  private readonly destroy = inject(DestroyRef);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sub: Subscription | null = null;
  readonly reason = matchLabel;
  readonly written = computed(() => this.data()?.written ?? this.line().client ?? null);
  /** Name kept when she is not in the directory: what was written, or what the person typed if nothing was written. */
  readonly keepName = computed(() => (this.written() ?? this.query().trim()) || null);

  constructor() { this.destroy.onDestroy(() => { if (this.timer) clearTimeout(this.timer); }); }
  ngOnInit() { this.load(''); }

  search(value: string) {
    this.query.set(value);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(value.trim()), 250);
  }
  private load(q: string) {
    this.sub?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.sub = this.api.clients({ request: this.line().id, q }).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: d => { this.data.set(d); this.loading.set(false); },
      error: e => { this.error.set(failure(e).message); this.loading.set(false); },
    });
  }

  pick(c: ClientCandidate) { void this.save(c.label, c.id, `Clienta identificada: ${c.label}.`); }
  keep() {
    const name = this.keepName();
    if (name) void this.save(name, null, 'Se conservó el nombre escrito, sin ficha en el directorio.');
  }
  private async save(client: string, clientId: string | null, ok: string) {
    const l = this.line();
    const revision = this.data()?.revision ?? l.revision ?? null;
    const body = { revision, client, client_id: clientId };
    this.saving.set(true);
    try {
      const result = await this.actions.run(l.id, ['client', l.id, body],
        key => firstValueFrom(this.api.identifyClient(l.id, body, key)), null, () => undefined);
      if (result) { this.feedback.show(ok, 'ok'); this.done.emit(); }
    } catch { /* The error was already shown; the sheet stays open to retry. */ }
    finally { this.saving.set(false); }
  }
}
