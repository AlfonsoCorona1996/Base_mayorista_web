import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { OpsApi, failure } from '../data/ops-api';
import { PilotMetrics } from '../data/ops-models';

// Automatic metrics of the running pilot (accuracy where a person decided, coverage, errors, latency, spend). Loaded on
// its own after the summary, so it never delays the screen; a failure here only hides the panel's numbers.
@Component({
  selector: 'bm-pilot-panel', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./bm-base.css'],
  template: `
    @if (m(); as x) {
      <section class="pilot" aria-labelledby="pilot-title">
        <div class="head">
          <h2 id="pilot-title" class="section-title">{{ x.pilot?.label ?? 'Piloto' }}</h2>
          @if (x.pilot; as p) {
            <span class="meta">Día {{ p.day }}{{ p.days ? ' de ' + p.days : '' }} · desde {{ since() }}</span>
          }
        </div>
        <div class="grid">
          <div class="tile">
            <span class="label">Precisión evaluable</span>
            @if (x.accuracy.requests.client.n) {
              <strong class="num">{{ x.accuracy.requests.client.pct }}%</strong>
              <span class="meta">clienta correcta en {{ x.accuracy.requests.client.n }} decisiones tuyas</span>
            } @else {
              <strong class="num muted">—</strong>
              <span class="meta">Aún sin decisiones tuyas. Concordancia agente–reglas: {{ pct(x.agreement?.client?.pct) }}</span>
            }
          </div>
          <div class="tile">
            <span class="label">Cobertura</span>
            <strong class="num">{{ pct(x.coverage.order_photos.pct) }}</strong>
            <span class="meta">fotos de pedido con solicitud ({{ x.coverage.order_photos.with_request }}/{{ x.coverage.order_photos.total }})</span>
            <span class="meta">Clienta escrita {{ pct(x.coverage.requests.pct_client) }} · Títulos profesionales {{ pct(x.coverage.products.pct) }}</span>
          </div>
          <div class="tile">
            <span class="label">Errores</span>
            <strong class="num">{{ x.errors.failed }}</strong>
            <span class="meta">llamadas fallidas · {{ x.errors.auto_retries.done }}/{{ x.errors.auto_retries.sent }} reintentos resueltos</span>
            <span class="meta">{{ x.errors.exceptions_for_review }} por revisar en procesamiento</span>
          </div>
          <div class="tile">
            <span class="label">Latencia</span>
            <strong class="num">{{ minutes(x.latency.orders_seconds.p50) }}</strong>
            <span class="meta">del último mensaje a la solicitud interpretada (mediana)</span>
            <span class="meta">Pantallas: {{ api()?.p95_ms != null ? api()!.p95_ms + ' ms (p95)' : 'sin medir' }}</span>
          </div>
          <div class="tile">
            <span class="label">Consumo</span>
            <strong class="num">{{ usd(x.consumption.usd_estimated) }}</strong>
            <span class="meta">{{ x.consumption.calls }} llamadas · {{ usd(x.consumption.usd_per_day) }} por día (estimado)</span>
            @if (x.consumption.budget?.pct_used != null) {
              <span class="meta">Presupuesto del piloto usado: {{ x.consumption.budget!.pct_used }}%</span>
            }
          </div>
        </div>
      </section>
    }`,
  styles: [`
    .pilot { margin-top: var(--ui-space-32); display: grid; gap: var(--ui-space-12); grid-column: 1 / -1; }
    .head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--ui-space-8); flex-wrap: wrap; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ui-space-8); }
    .tile { display: grid; gap: 2px; align-content: start; padding: var(--ui-space-12) var(--ui-space-16); border-radius: var(--ui-radius-lg);
      background: var(--bm-surface); border: 1px solid var(--bm-line); min-height: 96px; }
    .label { font-size: var(--bm-t-meta); font-weight: 600; color: var(--bm-ink-2); }
    .tile strong { font-size: 1.5rem; font-weight: 700; letter-spacing: -0.02em; line-height: 1.15; }
    .muted { color: var(--bm-muted); }
    @media (min-width: 768px) { .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    @media (min-width: 1200px) { .grid { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
  `],
})
export class BmPilotPanel {
  private readonly api$ = inject(OpsApi);
  private readonly data = signal<PilotMetrics | null>(null);
  readonly m = computed(() => this.data()?.current ?? null);
  readonly api = computed(() => this.data()?.api ?? null);
  readonly since = computed(() => {
    const at = this.m()?.pilot?.started_at;
    return at ? new Date(at).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  });

  constructor() {
    const sub = this.api$.metrics().subscribe({ next: v => this.data.set(v), error: e => { void failure(e); } });
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
  }

  pct(v: number | null | undefined) { return v == null ? '—' : v + '%'; }
  usd(v: number | null | undefined) { return v == null ? '—' : 'US$' + v.toFixed(2); }
  minutes(s: number | null | undefined) {
    if (s == null) return '—';
    return s < 90 ? Math.round(s) + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : Math.round(s / 3600) + ' h';
  }
}
