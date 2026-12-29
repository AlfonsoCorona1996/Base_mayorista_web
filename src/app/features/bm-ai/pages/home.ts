import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { OpsApi } from '../data/ops-api';
import { OpsActions } from '../data/ops-actions';
import { DayPipe, MoneyPipe, pieces } from '../data/ops-format';
import { OpsHome } from '../data/ops-home';
import { OpsChrome } from '../data/ops-chrome';
import { Task } from '../data/ops-models';
import { BmEmpty } from '../ui/states';
import { BmPilotPanel } from '../ui/pilot-panel';

interface TaskView { icon: string; tone: string; title: string; detail: string; link: string[]; query?: Record<string, string> }

@Component({
  selector: 'bm-home', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DayPipe, MoneyPipe, BmEmpty, BmPilotPanel], styleUrls: ['../ui/bm-base.css'],
  template: `
    <a class="btn prep-link" routerLink="/main/ai/cierres/preparacion"><span class="icon" aria-hidden="true">inventory_2</span>Preparar por fechas · Reportes y etiquetas</a>
    @if (home.error() && !home.data()) {
      <bm-empty tone="error" icon="cloud_off" heading="No se pudo cargar el resumen" [text]="home.error()" action="Reintentar" (act)="home.load()" />
    } @else if (home.data(); as h) {
      <section class="cycle" aria-labelledby="cycle-title">
        @if (h.cycle; as c) {
          <div class="cycle-head">
            <h2 id="cycle-title" class="section-title">{{ c.label }}</h2>
            <a class="btn ghost" [routerLink]="['/main/ai/cierres', c.id]">Ver cierre</a>
          </div>
          <ol class="timeline">
            <li class="done"><span class="mark" aria-hidden="true"></span><span class="when">Hoy</span><span class="what">Compras abiertas</span></li>
            <li [class.soon]="c.daysToClose <= 1"><span class="mark" aria-hidden="true"></span>
              <span class="when">{{ c.close | bmDay }}</span>
              <span class="what">Cierre y pago · {{ days(c.daysToClose) }}</span></li>
            <li><span class="mark" aria-hidden="true"></span><span class="when">{{ c.pickup | bmDay }}</span>
              <span class="what">Recolección · {{ days(c.daysToPickup) }}</span></li>
          </ol>
        } @else {
          <h2 id="cycle-title" class="section-title">No hay un ciclo de compra abierto</h2>
          @if (h.proposedCycle; as p) {
            <p class="meta">Propuesta habitual: cierre el {{ p.close | bmDay }} y recolección el {{ p.pickup | bmDay }}. Podrás moverlas después.</p>
            <button type="button" class="btn primary lg" [disabled]="opening()" (click)="openCycle(p)">
              <span class="icon" aria-hidden="true">event_available</span>Abrir ciclo
            </button>
          }
        }
      </section>

      <section aria-labelledby="tasks-title" class="block">
        <h2 id="tasks-title" class="section-title">Requiere tu intervención</h2>
        @if (tasks().length) {
          <ul class="tasks">
            @for (t of tasks(); track $index) {
              <li>
                <a class="task" [routerLink]="t.link" [queryParams]="t.query ?? null">
                  <span class="task-icon" [class]="'task-icon ' + t.tone"><span class="icon" aria-hidden="true">{{ t.icon }}</span></span>
                  <span class="task-copy"><strong>{{ t.title }}</strong><span class="meta">{{ t.detail }}</span></span>
                  <span class="icon chevron" aria-hidden="true">chevron_right</span>
                </a>
              </li>
            }
          </ul>
        } @else {
          <bm-empty icon="task_alt" heading="Todo al día" text="No hay solicitudes ni avisos pendientes. El agente seguirá organizando lo que llegue al grupo." />
        }
      </section>

      <section aria-labelledby="numbers-title" class="block">
        <h2 id="numbers-title" class="section-title">Este ciclo</h2>
        <div class="numbers">
          <a class="stat" routerLink="/main/ai/solicitudes" [queryParams]="{ estado: 'espera' }">
            <span class="label">En espera</span><strong class="num">{{ h.counts.waitingPieces }}</strong>
            <span class="meta">{{ h.counts.waiting }} solicitudes por resolver</span></a>
          <a class="stat ok" routerLink="/main/ai/solicitudes" [queryParams]="{ estado: 'confirmadas' }">
            <span class="label"><span class="icon fill" aria-hidden="true">check_circle</span>Confirmadas</span>
            <strong class="num">{{ h.counts.confirmedPieces }}</strong><span class="meta">piezas apartadas</span></a>
          <a class="stat no" routerLink="/main/ai/solicitudes" [queryParams]="{ estado: 'negadas' }">
            <span class="label"><span class="icon fill" aria-hidden="true">block</span>Negadas</span>
            <strong class="num">{{ h.counts.deniedPieces }}</strong><span class="meta">piezas agotadas</span></a>
          <a class="stat" routerLink="/main/ai/mercancia" [queryParams]="{ filtro: 'sin_proveedor' }">
            <span class="label">Sin proveedor</span><strong class="num">{{ h.counts.productsWithoutSupplierTotal }}</strong>
            <span class="meta">productos</span></a>
          <a class="stat" routerLink="/main/ai/seguimiento">
            <span class="label">Avisos</span><strong class="num">{{ h.counts.pendingNotices }}</strong>
            <span class="meta">por comunicar</span></a>
          <a class="stat money" routerLink="/main/ai/solicitudes" [queryParams]="{ vista: 'proveedor' }">
            <span class="label">Compra estimada</span><strong class="num">{{ h.purchase.cents | bmMoney }}</strong>
            <span class="meta">{{ h.purchase.complete ? 'Piezas confirmadas × costo' : 'Incompleta: ' + pieces(h.purchase.unknownPieces) + ' sin costo' }}</span></a>
        </div>
        @if (h.counts.awaitingInterpretation) {
          <p class="meta note">{{ h.counts.awaitingInterpretation }} posible{{ h.counts.awaitingInterpretation === 1 ? '' : 's' }} solicitud{{ h.counts.awaitingInterpretation === 1 ? '' : 'es' }} del grupo de pedidos espera{{ h.counts.awaitingInterpretation === 1 ? '' : 'n' }} interpretación (Solicitudes › Por interpretar). Todavía no cuentan como demanda.</p>
        }
        @if (h.counts.processingPublications) {
          <p class="meta note">{{ h.counts.processingPublications }} publicaci{{ h.counts.processingPublications === 1 ? 'ón' : 'ones' }} del grupo general en procesamiento (Mercancía › En procesamiento). No son mercancía hasta que el agente las reconozca.</p>
        }
      </section>
      <bm-pilot-panel />
    } @else {
      <div class="loading" role="status" aria-label="Cargando resumen">
        <div class="skeleton" style="height: 132px"></div>
        <div class="skeleton" style="height: 64px"></div><div class="skeleton" style="height: 64px"></div>
      </div>
    }`,
  styles: [`
    .page-title { font-size: var(--bm-t-title); font-weight: 700; letter-spacing: -0.02em; margin-bottom: var(--ui-space-16); }
    .block { margin-top: var(--ui-space-32); display: grid; gap: var(--ui-space-12); }
    .cycle { display: grid; gap: var(--ui-space-16); padding: var(--ui-space-16); border-radius: var(--ui-radius-xl);
      background: var(--bm-surface); border: 1px solid var(--bm-line); }
    .cycle-head { display: flex; align-items: center; justify-content: space-between; gap: var(--ui-space-8); flex-wrap: wrap; }
    .timeline { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); position: relative; }
    .timeline::before { content: ''; position: absolute; top: 7px; left: 8px; right: 8px; height: 2px; background: var(--bm-line-strong); }
    .timeline li { position: relative; display: grid; gap: 2px; padding-right: 8px; }
    .mark { width: 16px; height: 16px; border-radius: 50%; background: var(--bm-surface); border: 3px solid #94a3b8; margin-bottom: 8px; }
    .done .mark { border-color: var(--bm-accent); background: var(--bm-accent); }
    .soon .mark { border-color: var(--bm-warn); }
    .when { font-weight: 700; font-size: var(--bm-t-product); }
    .what { font-size: var(--bm-t-meta); color: var(--bm-muted); }
    .soon .what { color: var(--bm-warn); font-weight: 600; }
    .tasks { display: grid; gap: 1px; border-radius: var(--ui-radius-lg); overflow: hidden; border: 1px solid var(--bm-line); background: var(--bm-line); }
    .task { display: flex; align-items: center; gap: var(--ui-space-12); min-height: 68px; padding: var(--ui-space-12) var(--ui-space-16);
      background: var(--bm-surface); color: inherit; text-decoration: none; }
    .task:hover { background: var(--bm-surface-2); }
    .task-icon { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; flex: none; }
    .task-icon.warn { background: var(--bm-warn-tint); color: var(--bm-warn); }
    .task-icon.wait { background: var(--bm-accent-tint); color: var(--bm-accent); }
    .task-icon.no { background: var(--bm-no-tint); color: var(--bm-no); }
    .task-icon.ok { background: var(--bm-ok-tint); color: var(--bm-ok); }
    .task-copy { flex: 1; min-width: 0; display: grid; gap: 2px; }
    .task-copy strong { font-size: var(--bm-t-product); font-weight: 600; overflow-wrap: anywhere; }
    .chevron { color: var(--bm-muted); }
    .numbers { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ui-space-8); }
    .stat { display: grid; gap: 2px; align-content: start; padding: var(--ui-space-12) var(--ui-space-16); min-height: 96px;
      border-radius: var(--ui-radius-lg); background: var(--bm-surface); border: 1px solid var(--bm-line); color: inherit; text-decoration: none; }
    .stat:hover { border-color: var(--bm-line-strong); }
    .stat .label { display: inline-flex; align-items: center; gap: 4px; font-size: var(--bm-t-meta); font-weight: 600; color: var(--bm-ink-2); }
    .stat .label .icon { font-size: 16px; }
    .stat strong { font-size: 1.75rem; font-weight: 700; letter-spacing: -0.02em; line-height: 1.15; }
    .stat.ok .label { color: var(--bm-ok); } .stat.no .label { color: var(--bm-no); }
    .stat.money { grid-column: 1 / -1; }
    .note { margin-top: var(--ui-space-4); }
    .loading { display: grid; gap: var(--ui-space-12); }
    @media (min-width: 768px) {
      .numbers { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .stat.money { grid-column: auto; }
    }
    @media (min-width: 1024px) {
      :host { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); column-gap: var(--ui-space-32); align-items: start; }
      .cycle { grid-column: 1 / -1; }
      .cycle { grid-template-columns: minmax(240px, 0.8fr) 2fr; align-items: center; padding: var(--ui-space-24); }
      .cycle-head { flex-direction: column; align-items: flex-start; }
    }
  `],
})
export class HomePage {
  readonly home = inject(OpsHome);
  private readonly api = inject(OpsApi);
  private readonly actions = inject(OpsActions);
  readonly pieces = pieces;
  constructor() { inject(OpsChrome).set({ title: 'Inicio', subtitle: 'Lo que requiere tu intervención en el ciclo', icon: 'home' }); }
  readonly opening = computed(() => this.actions.busy().has('cycle:new'));
  readonly tasks = computed(() => (this.home.data()?.tasks ?? []).map(t => this.view(t)).filter((t): t is TaskView => t !== null));

  days(n: number) { return n < 0 ? `hace ${-n} d` : n === 0 ? 'hoy' : n === 1 ? 'mañana' : `en ${n} días`; }

  private view(t: Task): TaskView | null {
    switch (t.kind) {
      case 'assign_supplier': return { icon: 'storefront', tone: 'warn', title: `Asignar proveedor a ${t.count} producto${t.count === 1 ? '' : 's'}`,
        detail: t.blocked ? `Desbloquea ${t.blocked} solicitud${t.blocked === 1 ? '' : 'es'}` : 'Tienen solicitudes vinculadas',
        link: ['/main/ai/mercancia'], query: { filtro: 'sin_proveedor' } };
      case 'resolve_requests': return { icon: 'hourglass_top', tone: 'wait', title: `Resolver ${t.count} solicitud${t.count === 1 ? '' : 'es'}`,
        detail: `${pieces(t.pieces)} esperan confirmación o negativa`, link: ['/main/ai/solicitudes'], query: { estado: 'espera' } };
      case 'review_ambiguous': return { icon: 'help', tone: 'warn', title: `Revisar ${t.count} solicitud${t.count === 1 ? '' : 'es'} con datos faltantes`,
        detail: 'Indican qué dato falta antes de decidir', link: ['/main/ai/solicitudes'], query: { estado: 'atencion' } };
      case 'send_notices': return { icon: 'campaign', tone: 'no', title: `Comunicar ${t.count} resultado${t.count === 1 ? '' : 's'}`,
        detail: `A ${t.sellers} vendedora${t.sellers === 1 ? '' : 's'}`, link: ['/main/ai/seguimiento'] };
      case 'prepare_closure': return { icon: 'inventory', tone: 'ok', title: `Preparar cierre de ${t.supplier.name}`,
        detail: t.waiting ? `${pieces(t.confirmed)} confirmadas, ${t.waiting} aún en espera` : `${pieces(t.confirmed)} confirmadas, sin pendientes`,
        link: ['/main/ai/cierres', t.cycle], query: { proveedor: t.supplier.id } };
      case 'open_cycle': return null;
    }
  }

  async openCycle(p: { close: string; pickup: string }) {
    try {
      await this.actions.run('cycle:new', ['cycle', p], key => firstValueFrom(this.api.openCycle(p, key)), 'Ciclo abierto.', () => this.home.load());
    } catch { /* shown by OpsActions */ }
  }
}
