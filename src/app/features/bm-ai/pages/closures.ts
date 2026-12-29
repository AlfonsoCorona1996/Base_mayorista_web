import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { OpsApi, failure } from '../data/ops-api';
import { OpsActions } from '../data/ops-actions';
import { AgePipe, DayPipe, MoneyPipe, pieces, variantText } from '../data/ops-format';
import { OpsHome } from '../data/ops-home';
import { OpsChrome } from '../data/ops-chrome';
import { CycleDetail, CycleList, CycleSupplier, SnapshotLine } from '../data/ops-models';
import { OpsPulse } from '../data/ops-runtime';
import { toCents } from '../ui/cost-editor';
import { BmManualSheet } from '../ui/manual-sheet';
import { BmPhoto } from '../ui/photo';
import { BmSheet } from '../ui/sheet';
import { BmEmpty, BmSkeletonRows } from '../ui/states';

const addDays = (date: string, n: number) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
interface ProductGroup { key: string; title: string | null; photo: string | null; lines: SnapshotLine[]; confirmed: number; subtotal: number | null }

@Component({
  selector: 'bm-closures', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BmPhoto, BmSheet, BmEmpty, BmSkeletonRows, BmManualSheet, DayPipe, MoneyPipe, AgePipe], styleUrls: ['../ui/bm-base.css'],
  template: `
    <a class="btn prep-link" routerLink="/main/ai/cierres/preparacion"><span class="icon" aria-hidden="true">inventory_2</span>Preparar por fechas · Reportes y etiquetas</a>
    @if (!cycleId()) {
      @if (listError() && !list()) {
        <bm-empty tone="error" icon="cloud_off" heading="No se pudieron cargar los ciclos" [text]="listError()" action="Reintentar" (act)="loadList()" />
      } @else if (list(); as l) {
        <ul class="cycles">
          @for (c of l.cycles; track c.id) {
            <li><a class="cycle-card" [routerLink]="['/main/ai/cierres', c.id]">
              <span class="cal" aria-hidden="true"><span>{{ month(c.close) }}</span><strong class="num">{{ day(c.close) }}</strong></span>
              <span class="cc-main"><strong>{{ c.label }}</strong>
                <span class="meta">Recolección {{ c.pickup | bmDay }}. {{ c.suppliersClosed }} proveedor{{ c.suppliersClosed === 1 ? '' : 'es' }} cerrado{{ c.suppliersClosed === 1 ? '' : 's' }}</span></span>
              <span class="tag" [class]="'tag ' + (c.status === 'open' ? 'accent' : 'muted')">{{ c.status === 'open' ? 'Abierto' : 'Cerrado' }}</span>
            </a></li>
          } @empty {
            <li><bm-empty icon="event" heading="Todavía no hay ciclos" [text]="'Propuesta: cierre el ' + (l.proposed.close | bmDay) + ' y recolección el ' + (l.proposed.pickup | bmDay) + '.'" action="Abrir ciclo" (act)="openNew()" /></li>
          }
        </ul>
      } @else { <bm-skeleton-rows [count]="3" /> }
    } @else {
      <a class="back btn ghost" routerLink="/main/ai/cierres"><span class="icon" aria-hidden="true">arrow_back</span>Ciclos</a>
      @if (error() && !detail()) {
        <bm-empty tone="error" icon="cloud_off" heading="No se pudo cargar el cierre" [text]="error()" action="Reintentar" (act)="load()" />
      } @else if (detail(); as d) {
        <header class="cycle-head">
          <div>
            <h2 class="page-title">{{ d.cycle.label }}</h2>
            <p class="dates"><span><span class="icon" aria-hidden="true">payments</span>Cierre y pago <strong>{{ d.cycle.close | bmDay }}</strong></span>
              <span><span class="icon" aria-hidden="true">local_shipping</span>Recolección <strong>{{ d.cycle.pickup | bmDay }}</strong></span></p>
            @if (d.cycle.schedule.length > 1) {
              <details class="history">
                <summary>Fechas anteriores ({{ d.cycle.schedule.length - 1 }})</summary>
                <ol>
                  @for (s of d.cycle.schedule.slice(0, -1); track $index; let i = $index) {
                    <li>Cierre {{ s.close | bmDay }}, recolección {{ s.pickup | bmDay }}
                      @if (d.cycle.schedule[i + 1].reason; as r) { <span class="meta">· cambió: {{ r }}</span> }</li>
                  }
                </ol>
              </details>
            }
          </div>
          @if (d.cycle.status === 'open') {
            <div class="head-actions">
              <button type="button" class="btn" (click)="startReschedule(d)"><span class="icon" aria-hidden="true">edit_calendar</span>Cambiar fechas</button>
              <button type="button" class="btn" (click)="manual.set(true)"><span class="icon" aria-hidden="true">add</span>Agregar mercancía</button>
            </div>
          } @else { <span class="tag muted"><span class="icon" aria-hidden="true">lock</span>Ciclo cerrado</span> }
        </header>
        <div class="total">
          <span class="meta">Compra estimada del ciclo</span>
          <strong class="num">{{ d.total.cents | bmMoney }}</strong>
          @if (!d.total.complete) { <span class="tag warn"><span class="icon" aria-hidden="true">warning</span>Total incompleto: hay piezas sin costo</span> }
          <p class="hint">Registro experimental: no crea pagos ni movimientos financieros oficiales.</p>
        </div>

        @for (s of d.suppliers; track s.supplier.id) {
          <section class="sup" [class.focus]="s.supplier.id === focusSupplier()" [attr.aria-labelledby]="'s-' + s.supplier.id">
            <header class="sup-head">
              <h2 [id]="'s-' + s.supplier.id">{{ s.supplier.name }}</h2>
              @if (s.status === 'closed') {
                <span class="tag ok"><span class="icon fill" aria-hidden="true">lock</span>Cerrado {{ s.closedAt | bmAge }}</span>
              } @else { <span class="tag wait"><span class="icon" aria-hidden="true">lock_open</span>Abierto</span> }
            </header>
            @if (s.lines.length) {
              <ul class="prods">
                @for (g of group(s.lines); track g.key) {
                  <li class="prod">
                    <div class="ph"><bm-photo [sha]="g.photo" [alt]="g.title ?? 'Producto'" /></div>
                    <div class="pm">
                      <strong class="pt">{{ g.title ?? 'Producto sin nombre' }}</strong>
                      <ul class="clients">
                        @for (l of g.lines; track l.request) {
                          <li><span>{{ variant(l.size, l.color) }}</span><span class="who">{{ l.client ?? 'Sin clienta' }}</span>
                            <span class="num q">{{ l.confirmed }} × {{ l.unitCents | bmMoney:'sin costo' }}</span>
                            @if (l.denied) { <span class="tag no">{{ l.denied }} neg.</span> }</li>
                        }
                      </ul>
                    </div>
                    <span class="num sub" [class.unknown]="g.subtotal == null">{{ g.subtotal | bmMoney:'Sin costo' }}</span>
                  </li>
                }
              </ul>
            } @else { <p class="hint pad">Sin piezas decididas todavía.</p> }
            <dl class="foot num">
              <div><dt>{{ s.status === 'closed' ? 'Cierre' : 'Estimado' }}</dt><dd>{{ s.total.cents | bmMoney }}@if (!s.total.complete) { <span class="inc">incompleto</span> }</dd></div>
              @if (s.adjustments.length) {
                <div><dt>Ajustes</dt><dd>{{ s.adjustmentTotal.cents | bmMoney }}</dd></div>
                <div><dt>Total con ajustes</dt><dd>{{ s.totalWithAdjustments.cents | bmMoney }}@if (!s.totalWithAdjustments.complete) { <span class="inc">incompleto</span> }</dd></div>
              }
              @if (s.final; as f) {
                <div><dt>Pagado registrado</dt><dd>{{ f.cents | bmMoney }}</dd></div>
                <div><dt>Diferencia</dt><dd [class.bad]="(s.difference ?? 0) !== 0">{{ s.difference == null ? 'No calculable' : (s.difference | bmMoney) }}</dd></div>
              }
            </dl>
            @if (s.pending?.length) {
              <p class="pending"><span class="icon" aria-hidden="true">hourglass_top</span>{{ s.pending!.length }} solicitud{{ s.pending!.length === 1 ? '' : 'es' }} en espera
                <a routerLink="/main/ai/solicitudes" [queryParams]="{ proveedor: s.supplier.id, ciclo: d.cycle.id }">Resolver</a></p>
            }
            @if (s.moved?.length) { <p class="hint pad">{{ s.moved!.length }} solicitud{{ s.moved!.length === 1 ? '' : 'es' }} en espera pasaron a otro ciclo al cerrar.</p> }
            @if (s.adjustments.length) {
              <div class="adj">
                <h3 class="meta">Ajustes posteriores al cierre</h3>
                @for (a of s.adjustments; track a.id) {
                  <p><strong>{{ a.product?.title ?? 'Producto' }}</strong> {{ variant(a.size, a.color) }}, {{ pieces(a.confirmed) }}. {{ a.reason }}</p>
                }
              </div>
            }
            @if (d.cycle.status === 'open') {
              <div class="sup-actions">
                @if (s.status === 'open') {
                  <button type="button" class="btn primary" (click)="closing.set(s)"><span class="icon" aria-hidden="true">lock</span>Cerrar proveedor</button>
                } @else {
                  <button type="button" class="btn" (click)="startAmount(s)"><span class="icon" aria-hidden="true">receipt_long</span>{{ s.final ? 'Corregir importe pagado' : 'Registrar importe pagado' }}</button>
                }
              </div>
            }
          </section>
        } @empty {
          <bm-empty icon="inventory" heading="Este ciclo aún no tiene mercancía" text="Las solicitudes confirmadas se acumulan aquí por proveedor." />
        }
        @if (d.cycle.status === 'open' && d.suppliers.length) {
          <button type="button" class="btn block lg close-cycle" (click)="cycleClosing.set(true)">Cerrar el ciclo completo</button>
        }
      } @else { <bm-skeleton-rows [count]="3" /> }
    }

    @if (newCycle(); as n) {
      <bm-sheet heading="Abrir ciclo de compra" (closed)="newCycle.set(null)">
        <form id="new-cycle" class="form" (submit)="$event.preventDefault(); createCycle()">
          <label class="field"><span>Cierre y pago</span><input class="input" type="date" [value]="n.close" (input)="newCycle.set({ close: $any($event.target).value, pickup: n.pickup })" /></label>
          <label class="field"><span>Recolección</span><input class="input" type="date" [value]="n.pickup" [min]="n.close" (input)="newCycle.set({ close: n.close, pickup: $any($event.target).value })" /></label>
          <p class="hint">Habitualmente se cierra el martes y se recoge el miércoles. Cada proveedor puede cerrar antes o después.</p>
        </form>
        <div sheet-actions class="footer"><button type="button" class="btn" (click)="newCycle.set(null)">Cancelar</button>
          <button type="submit" form="new-cycle" class="btn primary lg grow" [disabled]="!n.close || !n.pickup || n.pickup < n.close || busy('cycle:new')">Abrir ciclo</button></div>
      </bm-sheet>
    }
    @if (resched(); as r) {
      <bm-sheet heading="Cambiar fechas" [subheading]="detail()?.cycle?.label ?? null" (closed)="resched.set(null)">
        <form id="resched" class="form" (submit)="$event.preventDefault(); saveReschedule()">
          <div class="quick">
            <button type="button" class="btn" (click)="shift(-1)">Adelantar un día</button>
            <button type="button" class="btn" (click)="shift(1)">Atrasar un día</button>
          </div>
          <label class="field"><span>Cierre y pago</span><input class="input" type="date" [value]="r.close" (input)="resched.set({ close: $any($event.target).value, pickup: r.pickup, reason: r.reason })" /></label>
          <label class="field"><span>Recolección</span><input class="input" type="date" [value]="r.pickup" [min]="r.close" (input)="resched.set({ close: r.close, pickup: $any($event.target).value, reason: r.reason })" /></label>
          <label class="field"><span>Motivo (opcional)</span><input class="input" maxlength="200" [value]="r.reason" (input)="resched.set({ close: r.close, pickup: r.pickup, reason: $any($event.target).value })" /></label>
        </form>
        <div sheet-actions class="footer"><button type="button" class="btn" (click)="resched.set(null)">Cancelar</button>
          <button type="submit" form="resched" class="btn primary lg grow" [disabled]="r.pickup < r.close || busy('resched')">Guardar fechas</button></div>
      </bm-sheet>
    }
    @if (closing(); as s) {
      <bm-sheet [heading]="'Cerrar ' + s.supplier.name" subheading="Se congela lo confirmado; los cambios posteriores serán ajustes" (closed)="closing.set(null)">
        <div class="form">
          <p class="big num">{{ pieces(confirmedOf(s)) }} confirmadas, {{ s.total.cents | bmMoney }}@if (!s.total.complete) { <span class="inc"> (incompleto)</span> }</p>
          @if (s.pending?.length) {
            <div class="warnbox" role="note">
              <p><strong>{{ s.pending!.length }} solicitud{{ s.pending!.length === 1 ? '' : 'es' }} siguen en espera.</strong> Resuélvelas o elige a qué ciclo pasan.</p>
              <a class="btn" routerLink="/main/ai/solicitudes" [queryParams]="{ proveedor: s.supplier.id, ciclo: detail()?.cycle?.id }" (click)="closing.set(null)">Resolver ahora</a>
            </div>
            <label class="field"><span>Pasar las pendientes a</span>
              <select class="input" (change)="moveTo.set($any($event.target).value)">
                <option value="">Elige un ciclo abierto</option>
                @for (o of detail()?.others ?? []; track o.id) { <option [value]="o.id">{{ o.label }}</option> }
              </select></label>
            @if (!(detail()?.others ?? []).length) { <p class="hint">No hay otro ciclo abierto. <button type="button" class="linkish" (click)="closing.set(null); openNew()">Abrir el siguiente ciclo</button></p> }
          }
        </div>
        <div sheet-actions class="footer"><button type="button" class="btn" (click)="closing.set(null)">Cancelar</button>
          <button type="button" class="btn primary lg grow" [disabled]="(s.pending?.length && !moveTo()) || busy('close:' + s.supplier.id)" (click)="closeSupplier(s)">Cerrar proveedor</button></div>
      </bm-sheet>
    }
    @if (amount(); as a) {
      <bm-sheet heading="Importe pagado" [subheading]="a.supplier.supplier.name" (closed)="amount.set(null)">
        <form id="amount" class="form" (submit)="$event.preventDefault(); saveAmount()">
          <p class="meta">Estimado: {{ a.supplier.total.cents | bmMoney }}{{ a.supplier.total.complete ? '' : ' (incompleto)' }}</p>
          <label class="field"><span>Importe pagado al proveedor (MXN)</span>
            <input class="input num" inputmode="decimal" [value]="a.text" (input)="amount.set({ supplier: a.supplier, text: $any($event.target).value, note: a.note })" /></label>
          <label class="field"><span>Nota (opcional)</span><input class="input" maxlength="200" [value]="a.note" (input)="amount.set({ supplier: a.supplier, text: a.text, note: $any($event.target).value })" /></label>
          <p class="hint">Solo se registra en el piloto para comparar contra lo estimado.</p>
        </form>
        <div sheet-actions class="footer"><button type="button" class="btn" (click)="amount.set(null)">Cancelar</button>
          <button type="submit" form="amount" class="btn primary lg grow" [disabled]="toCents(a.text) == null || busy('amount')">Guardar importe</button></div>
      </bm-sheet>
    }
    @if (cycleClosing()) {
      <bm-sheet heading="Cerrar el ciclo completo" (closed)="cycleClosing.set(false)">
        <div class="form">
          <p>Después de cerrar, el ciclo queda como histórico. Las solicitudes que aún no tengan cierre pasarán al ciclo que elijas.</p>
          <label class="field"><span>Pasar lo pendiente a</span>
            <select class="input" (change)="moveTo.set($any($event.target).value)"><option value="">Sin pendientes que pasar</option>
              @for (o of detail()?.others ?? []; track o.id) { <option [value]="o.id">{{ o.label }}</option> }
            </select></label>
        </div>
        <div sheet-actions class="footer"><button type="button" class="btn" (click)="cycleClosing.set(false)">Cancelar</button>
          <button type="button" class="btn primary lg grow" [disabled]="busy('cycle:close')" (click)="closeCycle()">Cerrar ciclo</button></div>
      </bm-sheet>
    }
    @if (manual()) { <bm-manual-sheet [cycleId]="cycleId()" (closed)="manual.set(false)" (done)="manual.set(false); refresh()" /> }`,
  styles: [`
    .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: var(--ui-space-16); }
    .page-title { font-size: var(--bm-t-title); font-weight: 700; letter-spacing: -0.02em; overflow-wrap: anywhere; }
    .cycles { display: grid; gap: var(--ui-space-8); }
    .cycle-card { display: flex; align-items: center; gap: var(--ui-space-12); padding: var(--ui-space-12) var(--ui-space-16); min-height: 76px;
      background: var(--bm-surface); border: 1px solid var(--bm-line); border-radius: var(--ui-radius-lg); color: inherit; text-decoration: none; }
    .cycle-card:hover { border-color: var(--bm-line-strong); }
    .cal { width: 52px; flex: none; display: grid; justify-items: center; border-radius: 12px; overflow: hidden; border: 1px solid var(--bm-line); }
    .cal span { width: 100%; text-align: center; background: var(--bm-no); color: #fff; font-size: 0.6875rem; font-weight: 700; padding: 2px 0; }
    .cal strong { font-size: 1.375rem; padding: 2px 0 4px; }
    .cc-main { flex: 1; min-width: 0; display: grid; gap: 2px; }
    .back { margin: 0 0 var(--ui-space-8) calc(-1 * var(--ui-space-12)); }
    .cycle-head { display: grid; gap: var(--ui-space-12); margin-bottom: var(--ui-space-16); }
    .dates { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 6px; color: var(--bm-ink-2); }
    .dates > span { display: inline-flex; align-items: center; gap: 6px; }
    .dates .icon { font-size: 18px; color: var(--bm-muted); }
    .head-actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .history { margin-top: 6px; font-size: var(--bm-t-meta); color: var(--bm-ink-2); }
    .history summary { min-height: 32px; display: inline-flex; align-items: center; cursor: pointer; color: var(--bm-accent); font-weight: 600; }
    .history ol { display: grid; gap: 4px; padding-left: 4px; }
    .total { display: grid; gap: 4px; justify-items: start; padding: var(--ui-space-16); margin-bottom: var(--ui-space-16); border-radius: var(--ui-radius-xl);
      background: var(--bm-ink); color: #fff; }
    .total .meta, .total .hint { color: #cbd5e1; }
    .total strong { font-size: 2rem; letter-spacing: -0.02em; }
    .sup { margin-bottom: var(--ui-space-16); background: var(--bm-surface); border: 1px solid var(--bm-line); border-radius: var(--ui-radius-xl); overflow: hidden; }
    .sup.focus { border-color: var(--bm-accent); box-shadow: 0 0 0 2px var(--bm-accent-tint); }
    .sup-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: var(--ui-space-16); border-bottom: 1px solid var(--bm-line); }
    .sup-head h2 { font-size: var(--bm-t-section); font-weight: 700; overflow-wrap: anywhere; }
    .prods { display: grid; }
    .prod { display: grid; grid-template-columns: 56px minmax(0, 1fr) auto; gap: var(--ui-space-12); padding: var(--ui-space-12) var(--ui-space-16); align-items: start; }
    .prod + .prod { border-top: 1px solid var(--bm-line); }
    .pm { display: grid; gap: 4px; min-width: 0; }
    .pt { overflow-wrap: anywhere; }
    .clients { display: grid; gap: 4px; font-size: var(--bm-t-meta); color: var(--bm-ink-2); }
    .clients li { display: flex; flex-wrap: wrap; gap: 2px 10px; align-items: center; }
    .who { font-weight: 600; color: var(--bm-ink); }
    .sub { font-weight: 700; white-space: nowrap; }
    .sub.unknown { color: var(--bm-warn); font-weight: 600; font-size: var(--bm-t-meta); }
    .foot { display: flex; flex-wrap: wrap; gap: var(--ui-space-8) var(--ui-space-24); padding: var(--ui-space-12) var(--ui-space-16); background: var(--bm-surface-2); border-top: 1px solid var(--bm-line); }
    .foot dt { font-size: 0.75rem; color: var(--bm-muted); font-weight: 600; }
    .foot dd { font-weight: 700; font-size: 1.0625rem; }
    .bad { color: var(--bm-no); }
    .inc { color: var(--bm-warn); font-size: var(--bm-t-meta); font-weight: 600; margin-left: 4px; }
    .pending { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: var(--ui-space-12) var(--ui-space-16); color: var(--bm-warn); font-weight: 600; }
    .pending a { color: var(--bm-accent); }
    .pad { padding: var(--ui-space-12) var(--ui-space-16); }
    .adj { display: grid; gap: 4px; padding: var(--ui-space-12) var(--ui-space-16); border-top: 1px dashed var(--bm-line-strong); font-size: var(--bm-t-meta); }
    .sup-actions { display: flex; justify-content: flex-end; gap: 8px; padding: var(--ui-space-12) var(--ui-space-16); border-top: 1px solid var(--bm-line); }
    .close-cycle { margin-top: var(--ui-space-8); }
    .form { display: grid; gap: var(--ui-space-16); }
    .quick { display: flex; gap: 8px; flex-wrap: wrap; }
    .big { font-size: 1.25rem; font-weight: 700; }
    .warnbox { display: grid; gap: 8px; justify-items: start; padding: var(--ui-space-12); border-radius: var(--ui-radius-md); background: var(--bm-warn-tint); color: var(--bm-warn); }
    .linkish { border: 0; background: none; color: var(--bm-accent); font: inherit; font-weight: 600; text-decoration: underline; cursor: pointer; min-height: 44px; }
    .footer { display: flex; gap: 8px; width: 100%; }
    .grow { flex: 1; }
    @media (min-width: 1024px) {
      .cycle-head { grid-template-columns: 1fr auto; align-items: end; }
      .cycles { grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); }
      .prod { grid-template-columns: 72px minmax(0, 1fr) auto; }
    }
  `],
})
export class ClosuresPage {
  private readonly api = inject(OpsApi);
  private readonly route = inject(ActivatedRoute);
  private readonly actions = inject(OpsActions);
  private readonly pulse = inject(OpsPulse);
  private readonly home = inject(OpsHome);
  private readonly destroy = inject(DestroyRef);
  private readonly paramMap = toSignal(this.route.paramMap, { requireSync: true });
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  readonly cycleId = computed(() => this.paramMap().get('id'));
  readonly focusSupplier = computed(() => this.query().get('proveedor'));
  readonly list = signal<CycleList | null>(null);
  readonly listError = signal('');
  readonly detail = signal<CycleDetail | null>(null);
  readonly error = signal('');
  readonly newCycle = signal<{ close: string; pickup: string } | null>(null);
  readonly resched = signal<{ close: string; pickup: string; reason: string } | null>(null);
  readonly closing = signal<CycleSupplier | null>(null);
  readonly amount = signal<{ supplier: CycleSupplier; text: string; note: string } | null>(null);
  readonly cycleClosing = signal(false);
  readonly manual = signal(false);
  readonly moveTo = signal('');
  readonly pieces = pieces;
  readonly variant = variantText;
  readonly toCents = toCents;

  constructor() {
    inject(OpsChrome).set({ title: 'Cierres', subtitle: 'Ciclos de compra y cierres por proveedor', icon: 'calendar_month',
      action: { label: 'Abrir ciclo', icon: 'event_available', run: () => this.openNew() } });
    effect(() => { const id = this.cycleId(); untracked(() => { this.detail.set(null); id ? this.load() : this.loadList(); }); });
    let first = true;
    effect(() => { this.pulse.version(); if (first) { first = false; return; } untracked(() => this.refresh()); });
  }
  busy(id: string) { return this.actions.busy().has(id); }
  month(d: string) { return ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'][Number(d.slice(5, 7)) - 1]; }
  day(d: string) { return Number(d.slice(8, 10)); }
  confirmedOf(s: CycleSupplier) { return s.lines.reduce((n, l) => n + l.confirmed, 0); }

  loadList() {
    this.listError.set('');
    this.api.cycles().pipe(takeUntilDestroyed(this.destroy)).subscribe({ next: l => this.list.set(l), error: e => this.listError.set(failure(e).message) });
  }
  load() {
    const id = this.cycleId();
    if (!id) return;
    this.error.set('');
    this.api.cycle(id).pipe(takeUntilDestroyed(this.destroy)).subscribe({ next: d => this.detail.set(d), error: e => this.error.set(failure(e).message) });
  }
  refresh() { this.home.load(); if (this.cycleId()) this.load(); else this.loadList(); }

  group(lines: SnapshotLine[]): ProductGroup[] {
    const map = new Map<string, SnapshotLine[]>();
    for (const l of lines) map.set(l.product ?? l.request, [...(map.get(l.product ?? l.request) ?? []), l]);
    return [...map.entries()].map(([key, ls]) => ({ key, title: ls[0].title, photo: ls[0].photo, lines: ls,
      confirmed: ls.reduce((n, l) => n + l.confirmed, 0),
      subtotal: ls.some(l => l.confirmed && l.unitCents == null) ? null : ls.reduce((n, l) => n + l.confirmed * (l.unitCents ?? 0), 0) }));
  }

  openNew() {
    const proposed = this.list()?.proposed;
    if (proposed) { this.newCycle.set({ ...proposed }); return; }
    this.api.cycles().subscribe({ next: l => this.newCycle.set({ ...l.proposed }) });
  }
  async createCycle() {
    const n = this.newCycle();
    if (!n) return;
    try {
      const r = await this.actions.run('cycle:new', ['cycle', n], key => firstValueFrom(this.api.openCycle(n, key)), 'Ciclo abierto.', () => this.refresh());
      if (r) this.newCycle.set(null);
    } catch { /* shown */ }
  }
  startReschedule(d: CycleDetail) { this.resched.set({ close: d.cycle.close, pickup: d.cycle.pickup, reason: '' }); }
  shift(days: number) {
    const r = this.resched();
    if (r) this.resched.set({ ...r, close: addDays(r.close, days), pickup: r.pickup < addDays(r.close, days) ? addDays(r.close, days) : r.pickup });
  }
  async saveReschedule() {
    const r = this.resched(), d = this.detail();
    if (!r || !d) return;
    const body = { version: d.cycle.version, close: r.close, pickup: r.pickup, reason: r.reason.trim() || null };
    try {
      await this.actions.run('resched', ['resched', d.cycle.id, body], key => firstValueFrom(this.api.reschedule(d.cycle.id, body, key)), 'Fechas actualizadas.', () => this.refresh());
      this.resched.set(null);
    } catch { /* shown */ }
  }
  async closeSupplier(s: CycleSupplier) {
    const d = this.detail();
    if (!d) return;
    const body = { moveTo: this.moveTo() || null };
    try {
      await this.actions.run('close:' + s.supplier.id, ['close', d.cycle.id, s.supplier.id, body],
        key => firstValueFrom(this.api.closeSupplier(d.cycle.id, s.supplier.id, body, key)), `Cierre de ${s.supplier.name} registrado.`, () => this.refresh());
      this.closing.set(null); this.moveTo.set('');
    } catch { /* shown */ }
  }
  startAmount(s: CycleSupplier) { this.amount.set({ supplier: s, text: s.final ? (s.final.cents / 100).toFixed(2) : '', note: '' }); }
  async saveAmount() {
    const a = this.amount(), d = this.detail();
    const cents = a ? toCents(a.text) : null;
    if (!a || !d || cents == null) return;
    const body = { cents, note: a.note.trim() || null };
    try {
      await this.actions.run('amount', ['amount', d.cycle.id, a.supplier.supplier.id, body],
        key => firstValueFrom(this.api.recordAmount(d.cycle.id, a.supplier.supplier.id, body, key)), 'Importe registrado.', () => this.refresh());
      this.amount.set(null);
    } catch { /* shown */ }
  }
  async closeCycle() {
    const d = this.detail();
    if (!d) return;
    const body = { moveTo: this.moveTo() || null };
    try {
      await this.actions.run('cycle:close', ['cycle-close', d.cycle.id, body], key => firstValueFrom(this.api.closeCycle(d.cycle.id, body, key)), 'Ciclo cerrado.', () => this.refresh());
      this.cycleClosing.set(false); this.moveTo.set('');
    } catch { /* shown */ }
  }
}
