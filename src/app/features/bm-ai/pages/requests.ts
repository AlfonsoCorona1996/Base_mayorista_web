import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, linkedSignal, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription, firstValueFrom, from, timeout, Observable, map } from 'rxjs';
import { readLines, display } from '../data/preparation';
import { rangePage } from '../data/request-range';
import { OpsApi, failure } from '../data/ops-api';
import { OpsActions } from '../data/ops-actions';
import { OpsChrome } from '../data/ops-chrome';
import { MoneyPipe, pieces, variantText } from '../data/ops-format';
import { OpsHome } from '../data/ops-home';
import { Line, LinePage, Purchases, SupplierGroup } from '../data/ops-models';
import { OpsCache, OpsFeedback, OpsPulse } from '../data/ops-runtime';
import { BmAssignSupplier, SupplierTarget } from '../ui/assign-supplier';
import { BmGallery } from '../ui/gallery';
import { BmLineDetail, BmReviewSheet } from '../ui/line-detail';
import { BmClientPicker } from '../ui/client-picker';
import { BmManualSheet } from '../ui/manual-sheet';
import { BmPartialSheet } from '../ui/partial-sheet';
import { BmPhoto } from '../ui/photo';
import { BmRequestRow, DecisionIntent } from '../ui/request-row';
import { BmIntakeTray } from '../ui/intake-tray';
import { BmEmpty, BmSkeletonRows } from '../ui/states';

const STATES = [
  { id: 'espera', api: 'waiting', label: 'En espera', icon: 'schedule', tone: 'warn' },
  { id: 'atencion', api: 'attention', label: 'Atención', icon: 'priority_high', tone: 'attn' },
  { id: 'confirmadas', api: 'confirmed', label: 'Confirmadas', icon: 'check', tone: 'ok' },
  { id: 'negadas', api: 'denied', label: 'Negadas', icon: 'close', tone: 'no' },
  { id: 'todas', api: 'open', label: 'Total', icon: 'stacks', tone: 'accent' },
  { id: 'parciales', api: 'partial', label: 'Parciales', icon: 'contrast', tone: 'warn' },
] as const;
const VIEWS = [
  { id: 'lista', label: 'Sin agrupar' }, { id: 'proveedor', label: 'Proveedor' }, { id: 'producto', label: 'Producto' },
  { id: 'clienta', label: 'Clienta' }, { id: 'vendedora', label: 'Vendedora' },
] as const;
type ViewId = typeof VIEWS[number]['id'];
type CountKey = 'waiting' | 'attention' | 'confirmed' | 'denied' | 'open' | 'partial';
const SIZES = [10, 25, 50];

const REVIEWABLE = new Set(['model_uncertain', 'link_not_exact', 'product_link_unconfirmed', 'client_from_rules_review',
  'product_alternatives', 'client_alternatives', 'publication_not_ready', 'contradicts_visual_match', 'needs_review']);

@Component({
  selector: 'bm-requests', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmRequestRow, BmPhoto, BmEmpty, BmSkeletonRows, BmPartialSheet, BmAssignSupplier, BmLineDetail, BmReviewSheet, BmClientPicker, BmGallery,
    BmManualSheet, MoneyPipe, BmIntakeTray],
  styleUrls: ['../ui/bm-base.css'],
  template: `
    <div class="kpis" role="group" aria-label="Filtrar por estado">
      @for (s of tiles; track s.id) {
        <button type="button" class="kpi" [class]="'kpi ' + s.tone" [attr.aria-pressed]="state() === s.id" (click)="setState(s.id)">
          <span class="kpi-icon" aria-hidden="true"><span class="icon">{{ s.icon }}</span></span>
          <span class="kpi-copy"><span class="kpi-label">{{ s.label }}</span><strong class="num">{{ count(s.api) }}</strong></span>
          <span class="icon chev" aria-hidden="true">chevron_right</span>
        </button>
      }
    </div>

    <div class="filters" role="search">
      <div class="search-row">
        <label class="search"><span class="icon" aria-hidden="true">search</span><span class="sr-only">Buscar solicitudes</span>
          <input type="search" class="input" placeholder="Buscar por clienta, producto o vendedora…" [value]="q()" (input)="search($any($event.target).value)" /></label>
        <button type="button" class="btn toggle" [attr.aria-expanded]="filtersOpen()" aria-controls="req-filters" (click)="filtersOpen.set(!filtersOpen())">
          <span class="icon" aria-hidden="true">filter_list</span>Filtros@if (activeCount()) { <span class="count num">{{ activeCount() }}</span> }</button>
      </div>
      <div class="extra" id="req-filters" [class.open]="filtersOpen()">
      <label><span class="sr-only">Proveedor</span>
        <select class="input" (change)="setParam('proveedor', $any($event.target).value)">
          <option value="">Proveedor</option><option value="none" [selected]="filters().supplier === 'none'">Sin proveedor</option>
          @for (s of page()?.suppliers ?? []; track s.id) { <option [value]="s.id" [selected]="s.id === filters().supplier">{{ s.name }}</option> }
        </select></label>
      <label><span class="sr-only">Vendedora</span>
        <select class="input" (change)="setParam('vendedora', $any($event.target).value)">
          <option value="">Vendedora</option>
          @for (s of page()?.sellers ?? []; track s.id) { <option [value]="s.id" [selected]="s.id === filters().seller">{{ s.name }}</option> }
        </select></label>
      <label><span class="sr-only">Estado</span>
        <select class="input" (change)="setState($any($event.target).value)">
          @for (s of states; track s.id) { <option [value]="s.id" [selected]="s.id === state()">{{ s.id === 'todas' ? 'Todos los estados' : s.label }}</option> }
        </select></label>
      <label class="group-by"><span class="icon" aria-hidden="true">tune</span><span class="sr-only">Agrupar por</span>
        <select class="input" (change)="setView($any($event.target).value)">
          @for (v of views; track v.id) { <option [disabled]="!!range() && v.id === 'proveedor'" [value]="v.id" [selected]="v.id === view()">{{ v.id === 'lista' ? 'Agrupar: no' : 'Agrupar: ' + v.label.toLowerCase() }}</option> }
        </select></label>
      </div>
    </div>
    <div class="dates" [class.open]="filtersOpen() || !!range()">
        <label>Desde<input #start class="input" type="date" (input)="startDate.set(start.value)" [value]="startDate()" /></label>
        <label>Hasta<input #end class="input" type="date" (input)="endDate.set(end.value)" [value]="endDate()" /></label>
        <button type="button" class="btn" [disabled]="!startDate() || !endDate() || startDate() > endDate()"
          (click)="setRange(start.value, end.value)">Aplicar fechas</button>
        @if (range()) {
          <button class="btn ghost" type="button" (click)="setRange(null, null)">Quitar fechas</button>
        }
        @if (startDate() && endDate() && startDate() > endDate()) { <span role="alert">Revisa el orden de las fechas.</span> }
    </div>
    @if (range(); as r) {
      <p class="meta scope">Del {{ display(r.start) }} al {{ display(r.end) }} · Total incluye cerradas. Las fotos pendientes se muestran aparte.</p>
    }
    @if (activeFilters().length) {
      <p class="active">
        @for (f of activeFilters(); track f.key) {
          <button type="button" class="tag accent chip-x" (click)="setParam(f.key, '')">{{ f.label }}<span class="icon" aria-hidden="true">close</span><span class="sr-only">Quitar filtro</span></button>
        }
      </p>
    }

    @if (view() === 'proveedor') {
      @if (purchasesError() && !purchases()) {
        <bm-empty tone="error" icon="cloud_off" heading="No se pudo cargar el consolidado" [text]="purchasesError()" action="Reintentar" (act)="loadPurchases()" />
      } @else if (purchases(); as pu) {
        <p class="meta scope">{{ pu.cycle ? pu.cycle.label : 'Todas las solicitudes abiertas' }}</p>
        @for (g of pu.groups; track g.supplier?.id ?? 'none') {
          <section class="supplier" [attr.aria-label]="g.supplier?.name ?? 'Sin proveedor'">
            <header class="sup-head">
              <div class="sup-name">
                <h2>{{ g.supplier?.name ?? 'Sin proveedor' }}</h2>
                @if (g.closed) { <span class="tag ok"><span class="icon" aria-hidden="true">lock</span>Cerrado en este ciclo</span> }
              </div>
              <dl class="sums num">
                <div><dt>Pedidas</dt><dd>{{ g.pieces.requested }}</dd></div>
                <div class="ok"><dt>Confirmadas</dt><dd>{{ g.pieces.confirmed }}</dd></div>
                <div class="no"><dt>Negadas</dt><dd>{{ g.pieces.denied }}</dd></div>
                <div class="wait"><dt>En espera</dt><dd>{{ g.pieces.waiting }}</dd></div>
                <div class="money"><dt>Compra estimada</dt><dd>{{ g.amount.cents | bmMoney }}@if (!g.amount.complete) {<span class="inc">*</span>}</dd></div>
              </dl>
              @if (!g.amount.complete) { <p class="meta">* Incompleta: {{ pieces(g.amount.unknownPieces) }} sin costo conocido.</p> }
            </header>
            <ul class="prods">
              @for (p of g.products; track p.product?.id ?? $index) {
                <li class="prod">
                  <div class="ph"><bm-photo [sha]="p.product?.photo ?? null" [alt]="p.product?.title ?? 'Producto'" [more]="(p.product?.photos ?? 1) - 1" /></div>
                  <div class="prod-main">
                    <button type="button" class="prod-title" (click)="filterProduct(p.product?.id)">{{ p.product?.title ?? 'Producto por identificar' }}</button>
                    <table class="variants">
                      <caption class="sr-only">Piezas por variante</caption>
                      <thead><tr><th scope="col">Variante</th><th scope="col">Pedidas</th><th scope="col" class="ok">Conf.</th><th scope="col" class="no">Neg.</th><th scope="col">Espera</th></tr></thead>
                      <tbody>
                        @for (v of p.variants; track $index) {
                          <tr><th scope="row">{{ variant(v.size, v.color) }}</th><td class="num">{{ v.requested }}</td><td class="num ok">{{ v.confirmed }}</td>
                            <td class="num no">{{ v.denied }}</td><td class="num">{{ v.waiting }}@if (v.blocked) { <span class="meta"> +{{ v.blocked }} bloq.</span> }</td></tr>
                        }
                      </tbody>
                    </table>
                    @if (p.actionable.length && g.supplier && !g.closed) {
                      <div class="prod-actions">
                        <button type="button" class="btn ok" [disabled]="groupBusy(p.actionable)" (click)="decideGroup(p.actionable, 'confirm')">
                          <span class="icon" aria-hidden="true">done_all</span>Confirmar {{ p.waiting }}</button>
                        <button type="button" class="btn no" [disabled]="groupBusy(p.actionable)" (click)="decideGroup(p.actionable, 'deny')">Negar {{ p.waiting }}</button>
                        <button type="button" class="btn ghost" (click)="filterProduct(p.product?.id)">Por clienta</button>
                      </div>
                    } @else if (!g.supplier && p.product) {
                      <button type="button" class="btn primary" (click)="assignProduct(p.product.id, p.product.title, p.product.photo)">Asignar proveedor</button>
                    }
                  </div>
                </li>
              }
            </ul>
          </section>
        } @empty {
          <bm-empty icon="storefront" heading="Sin demanda consolidada" text="Cuando lleguen solicitudes con producto identificado, se agruparán aquí por proveedor." />
        }
      } @else { <bm-skeleton-rows [count]="3" /> }
    } @else {
      @if (error() && !page()) {
        <bm-empty tone="error" icon="cloud_off" heading="No se pudieron cargar las solicitudes" [text]="error()" action="Reintentar" (act)="load()" />
      } @else if (page(); as p) {
        <bm-intake-tray kind="requests" [range]="range()" (changed)="refresh()" />
        @if (reviewable().length) {
          <div class="batch-review" role="region" aria-label="Revisión por lote">
            <span class="icon" aria-hidden="true">fact_check</span>
            <p><strong>{{ reviewable().length }}</strong> solicitud{{ reviewable().length === 1 ? '' : 'es' }} de esta página solo
              necesita{{ reviewable().length === 1 ? '' : 'n' }} que confirmes la interpretación del agente (producto propuesto o duda).</p>
            <button type="button" class="btn" [disabled]="reviewBusy()" (click)="confirmReviewable()">Confirmar interpretación</button>
          </div>
        }
        @if (p.items.length) {
          <div class="bulkbar">
            <label class="all"><input type="checkbox" [checked]="allSelected()" [indeterminate]="someSelected()" [disabled]="!selectableIds().length" (change)="selectAll()" />
              <span><strong class="num">{{ selectedLines().length }}</strong> solicitud{{ selectedLines().length === 1 ? '' : 'es' }} seleccionada{{ selectedLines().length === 1 ? '' : 's' }}</span></label>
            <button type="button" class="soft ok" [disabled]="!selectedLines().length || bulkBusy()" (click)="decideSelected('confirm')">
              <span class="icon" aria-hidden="true">check</span>Confirmar seleccionadas</button>
            <button type="button" class="soft no" [disabled]="!selectedLines().length || bulkBusy()" (click)="decideSelected('deny')">
              <span class="icon" aria-hidden="true">close</span>Negar seleccionadas</button>
          </div>
        }
        @for (group of groups(); track group.key) {
          <section class="group" [attr.aria-label]="group.title || 'Solicitudes'">
            @if (group.title) {
              <header class="group-head"><h2>{{ group.title }}</h2><span class="meta num">{{ group.summary }}</span>
                <button type="button" class="btn ghost" (click)="selectGroup(group.lines)">Seleccionar grupo</button></header>
            }
            <ul class="rows">
              @for (l of group.lines; track l.id) {
                <li><bm-request-row [showDate]="!!range()" [line]="l" [busy]="actions.busy().get(l.id) ?? null" [selectable]="true" [selected]="selected().has(l.id)"
                  (decided)="decide($event)" (partial)="partial.set(l)" (assign)="assignLine(l)" (review)="reviewLine.set(l)"
                  (identify)="clientLine.set(l)" (open)="openLine(l.id)" (photos)="photosOf(l)" (toggle)="toggle(l.id)" /></li>
              }
            </ul>
          </section>
        } @empty {
          @if (q() || range() || activeFilters().length) {
            <bm-empty icon="search_off" heading="Sin resultados" text="Ninguna solicitud coincide con los filtros." action="Quitar filtros" (act)="clearFilters()" />
          } @else if (state() === 'espera') {
            <bm-empty icon="task_alt" heading="No hay solicitudes interpretadas en espera" text="Las solicitudes que el agente interprete aparecerán aquí listas para confirmar o negar. Las posibles solicitudes todavía sin interpretar están en «Por interpretar»." />
          } @else { <bm-empty icon="inbox" heading="No hay solicitudes en este estado" /> }
        }
        @if (p.total) {
          <nav class="pager" aria-label="Páginas de solicitudes">
            <p class="meta num">Mostrando {{ p.total ? offset() + 1 : 0 }}–{{ offset() + p.items.length }} de {{ p.total }} solicitudes</p>
            <div class="pages">
              <button type="button" class="pg" [disabled]="pageNo() === 1" (click)="goPage(pageNo() - 1)" aria-label="Página anterior"><span class="icon" aria-hidden="true">chevron_left</span></button>
              @for (n of pageList(); track $index) {
                @if (n === 0) { <span class="gap" aria-hidden="true">…</span> }
                @else { <button type="button" class="pg num" [attr.aria-current]="n === pageNo() ? 'page' : null" (click)="goPage(n)">{{ n }}</button> }
              }
              <button type="button" class="pg" [disabled]="pageNo() >= pages()" (click)="goPage(pageNo() + 1)" aria-label="Página siguiente"><span class="icon" aria-hidden="true">chevron_right</span></button>
            </div>
            <label class="per"><span class="sr-only">Solicitudes por página</span>
              <select class="input" (change)="setParam('por_pagina', $any($event.target).value)">
                @for (n of sizes; track n) { <option [value]="n" [selected]="n === size()">{{ n }} por página</option> }
              </select></label>
          </nav>
        }
      } @else { <bm-skeleton-rows [count]="4" /> }
    }

    @if (selectedLines().length) {
      <div class="bulk" role="region" aria-label="Acciones de la selección">
        <span class="num"><strong>{{ selectedLines().length }}</strong> sel.</span>
        <button type="button" class="btn ok" [disabled]="bulkBusy()" (click)="decideSelected('confirm')"><span class="icon" aria-hidden="true">done_all</span>Confirmar</button>
        <button type="button" class="btn no" [disabled]="bulkBusy()" (click)="decideSelected('deny')">Negar</button>
      </div>
    }

    @if (partial(); as l) {
      <bm-partial-sheet [line]="l" [saving]="actions.busy().has(l.id)" (closed)="partial.set(null)" (saved)="savePartial(l, $event)" />
    }
    @if (assign(); as t) { <bm-assign-supplier [products]="t" (closed)="assign.set(null)" (done)="assign.set(null); refresh()" /> }
    @if (lineId(); as id) { <bm-line-detail [lineId]="id" [refresh]="tick()" (closed)="closeLine()" (review)="reviewLine.set($event)" (identify)="clientLine.set($event)" /> }
    @if (clientLine(); as l) { <bm-client-picker [line]="l" (closed)="clientLine.set(null)" (done)="clientLine.set(null); refresh()" /> }
    @if (reviewLine(); as l) { <bm-review-sheet [line]="l" (closed)="reviewLine.set(null)" (saved)="reviewLine.set(null); refresh()" /> }
    @if (gallery(); as g) { <bm-gallery [photos]="g" (closed)="gallery.set(null)" /> }
    @if (manual()) { <bm-manual-sheet heading="Agregar solicitud" defaultDecided="waiting" (closed)="manual.set(false)" (done)="manual.set(false); refresh()" /> }`,
  styles: [`
    :host { display: block; container-type: inline-size; }
    .kpis { display: grid; grid-auto-flow: column; grid-auto-columns: max-content; gap: var(--ui-space-8); overflow-x: auto; scrollbar-width: none;
      margin: 0 calc(-1 * var(--ui-page-padding-inline)) var(--ui-space-12); padding: 2px var(--ui-page-padding-inline); scroll-snap-type: x proximity; }
    .kpi { scroll-snap-align: start; display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 6px 12px 6px 8px; border-radius: var(--ui-radius-lg);
      border: 1px solid var(--bm-line); background: var(--bm-surface); font: inherit; color: inherit; text-align: left; cursor: pointer;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04); }
    .kpi[aria-pressed='true'] { border-color: var(--bm-accent); box-shadow: 0 0 0 1px var(--bm-accent) inset; }
    .kpi-icon { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; flex: none; }
    .kpi.warn .kpi-icon { background: #fef3c7; color: #b45309; }
    .kpi.attn .kpi-icon { background: #ffedd5; color: #c2410c; }
    .kpi.ok .kpi-icon { background: var(--bm-ok-tint); color: var(--bm-ok); }
    .kpi.no .kpi-icon { background: var(--bm-no-tint); color: var(--bm-no); }
    .kpi.accent .kpi-icon { background: var(--bm-accent-tint); color: var(--bm-accent); }
    .kpi-copy { flex: 1; display: grid; min-width: 0; }
    .kpi-label { font-size: 0.875rem; font-weight: 600; color: var(--bm-ink-2); white-space: nowrap; }
    .kpi strong { font-size: 1.375rem; font-weight: 800; letter-spacing: -0.02em; line-height: 1.1; }
    .chev { display: none; color: var(--bm-muted); }
    .dates { display: none; gap: 8px; grid-template-columns: repeat(2,minmax(0,1fr)); align-items: end; margin-bottom: 12px; }
    .dates.open { display: grid; }
    @container (min-width: 700px) { .dates { display: grid; } }
    .dates label { min-width: 0; font-size: var(--bm-t-meta); }
    .dates input { display: block; width: 100%; min-width: 0; box-sizing: border-box; padding-inline: 6px; font-size: 16px; }
    @media (min-width: 760px) { .dates { grid-template-columns: repeat(4,minmax(0,1fr)); } }
    .filters { display: grid; gap: var(--ui-space-8); margin-bottom: var(--ui-space-12); }
    .search-row { display: flex; gap: var(--ui-space-8); }
    .toggle { flex: none; gap: 6px; }
    .toggle[aria-expanded='true'] { background: var(--bm-accent-tint); border-color: var(--bm-accent); color: var(--bm-accent); }
    .count { min-width: 20px; height: 20px; border-radius: 999px; background: var(--bm-accent); color: #fff; font-size: 0.75rem; display: grid; place-items: center; }
    .extra { display: none; grid-template-columns: 1fr 1fr; gap: var(--ui-space-8); }
    .extra.open { display: grid; }
    .extra > label { display: block; min-width: 0; }
    .search { flex: 1; min-width: 0; position: relative; display: block; }
    .search > .icon { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); color: var(--bm-muted); }
    .search .input { padding-left: 44px; }
    .group-by { position: relative; }
    .group-by > .icon { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--bm-accent); pointer-events: none; }
    .group-by .input { padding-left: 40px; color: var(--bm-accent); font-weight: 600; }
    .active { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: var(--ui-space-12); }
    .chip-x { border: 0; cursor: pointer; min-height: 32px; font: inherit; font-size: var(--bm-t-meta); font-weight: 600; }
    .batch-review { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 12px; margin: 0 0 var(--ui-space-12);
      border: 1px solid var(--bm-line); border-radius: var(--ui-radius-sm); background: var(--bm-surface-2); }
    .batch-review p { margin: 0; flex: 1; min-width: 220px; }
    .bulkbar { display: none; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: var(--ui-space-8) 0 var(--ui-space-12); border-bottom: 1px solid var(--bm-line); margin-bottom: var(--ui-space-12); }
    .all { display: inline-flex; align-items: center; gap: 10px; min-height: var(--ui-touch-target-min); margin-right: auto; cursor: pointer; }
    .all input { width: 22px; height: 22px; accent-color: var(--bm-accent); }
    .soft { display: inline-flex; align-items: center; gap: 6px; min-height: var(--ui-touch-target-min); padding: 0 14px; border-radius: var(--ui-radius-pill);
      border: 1px solid transparent; font: inherit; font-weight: 600; cursor: pointer; }
    .soft.ok { background: var(--bm-ok-tint); color: var(--bm-ok); }
    .soft.no { background: var(--bm-no-tint); color: var(--bm-no); }
    .soft:disabled { opacity: .55; cursor: not-allowed; }
    .scope { margin-bottom: var(--ui-space-8); }
    .group { display: grid; gap: var(--ui-space-8); margin-bottom: var(--ui-space-24); }
    .group-head { display: flex; align-items: center; gap: 4px 12px; flex-wrap: wrap; }
    .group-head h2 { font-size: var(--bm-t-section); font-weight: 700; overflow-wrap: anywhere; }
    .rows { display: grid; gap: var(--ui-space-8); }
    .pager { display: grid; gap: var(--ui-space-12); justify-items: center; margin-top: var(--ui-space-24); }
    .pages { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; }
    .pg { min-width: var(--ui-touch-target-min); height: var(--ui-touch-target-min); border-radius: 12px; border: 1px solid var(--bm-line-strong);
      background: var(--bm-surface); font: inherit; font-weight: 600; color: var(--bm-ink); cursor: pointer; display: inline-grid; place-items: center; }
    .pg[aria-current] { background: var(--bm-accent); border-color: var(--bm-accent); color: #fff; }
    .pg:disabled { opacity: .4; cursor: not-allowed; }
    .gap { align-self: center; padding: 0 4px; color: var(--bm-muted); }
    .per .input { min-height: var(--ui-touch-target-min); }
    .supplier { margin-bottom: var(--ui-space-24); background: var(--bm-surface); border: 1px solid var(--bm-line); border-radius: var(--ui-radius-xl); overflow: hidden; }
    .sup-head { display: grid; gap: var(--ui-space-12); padding: var(--ui-space-16); border-bottom: 1px solid var(--bm-line); background: var(--bm-surface-2); }
    .sup-name { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .sup-name h2 { font-size: var(--bm-t-section); font-weight: 700; overflow-wrap: anywhere; }
    .sums { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
    .sums dt { font-size: 0.75rem; color: var(--bm-muted); font-weight: 600; }
    .sums dd { font-size: 1.25rem; font-weight: 700; }
    .sums .ok dd { color: var(--bm-ok); } .sums .no dd { color: var(--bm-no); }
    .sums .money { grid-column: 1 / -1; }
    .inc { color: var(--bm-warn); }
    .prod { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: var(--ui-space-12); padding: var(--ui-space-16); }
    .prod + .prod { border-top: 1px solid var(--bm-line); }
    .prod-main { display: grid; gap: var(--ui-space-8); min-width: 0; }
    .prod-title { justify-self: start; padding: 0; border: 0; background: none; font: inherit; font-weight: 700; font-size: var(--bm-t-product);
      text-align: left; color: var(--bm-ink); cursor: pointer; overflow-wrap: anywhere; min-height: 32px; }
    .variants { width: 100%; border-collapse: collapse; font-size: var(--bm-t-meta); }
    .variants th, .variants td { padding: 6px 4px; text-align: right; border-bottom: 1px solid var(--bm-line); }
    .variants th:first-child { text-align: left; font-weight: 600; overflow-wrap: anywhere; }
    .variants thead th { color: var(--bm-muted); font-weight: 600; font-size: 0.75rem; }
    .variants .ok { color: var(--bm-ok); font-weight: 700; } .variants .no { color: var(--bm-no); font-weight: 700; }
    .prod-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .bulk { position: fixed; z-index: var(--ui-z-sticky); left: 12px; right: 12px; bottom: calc(76px + env(safe-area-inset-bottom, 0px));
      display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 16px; border-radius: var(--ui-radius-lg);
      background: var(--bm-surface); box-shadow: var(--bm-shadow-raised); border: 1px solid var(--bm-line); }
    .bulk > span { margin-right: auto; }
    /* Filters by available width: all selects in one row only when they fit without truncation. */
    @container (min-width: 1080px) {
      .filters { grid-template-columns: minmax(240px, 1.6fr) minmax(0, 4fr); }
      .search-row .toggle { display: none; }
      .extra, .extra.open { display: grid; grid-template-columns: repeat(4, minmax(150px, 1fr)); }
    }
    @container (min-width: 700px) and (max-width: 1079.98px) {
      .search-row .toggle { display: none; }
      .extra, .extra.open { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (min-width: 768px) { .sums { grid-template-columns: repeat(5, minmax(0, 1fr)); } .sums .money { grid-column: auto; } }
    @media (min-width: 1024px) {
      .kpis { grid-auto-flow: row; grid-template-columns: repeat(5, minmax(0, 1fr)); overflow: visible; margin: 0 0 var(--ui-space-16); padding: 0; }
      .kpi { min-height: 80px; padding: 12px; gap: 12px; }
      .kpi-icon { width: 44px; height: 44px; border-radius: 12px; }
      .kpi strong { font-size: 2rem; }
      .chev { display: inline-block; }
      .bulkbar { display: flex; }
      .pager { grid-template-columns: 1fr auto 1fr; align-items: center; justify-items: stretch; }
      .pager .meta { justify-self: start; } .per { justify-self: end; }
      .prod { grid-template-columns: 88px minmax(0, 1fr); }
      .bulk { display: none; }
    }
  `],
})
export class RequestsPage {
  private readonly api = inject(OpsApi);
  private readonly cache = inject(OpsCache);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly pulse = inject(OpsPulse);
  private readonly home = inject(OpsHome);
  private readonly destroy = inject(DestroyRef);
  readonly actions = inject(OpsActions);
  private readonly feedback = inject(OpsFeedback);
  readonly states = STATES;
  readonly tiles = STATES.filter(s => s.id !== 'parciales');
  readonly views = VIEWS;
  readonly sizes = SIZES;
  readonly pieces = pieces;
  readonly variant = variantText;
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  readonly q = computed(() => this.params().get('q') ?? '');
  readonly startDate = linkedSignal(() => this.range()?.start ?? '');
  readonly endDate = linkedSignal(() => this.range()?.end ?? '');
  readonly display = display;
  readonly range = computed(() => {
    const start = this.params().get('desde'), end = this.params().get('hasta');
    return start && end && start <= end ? { start, end } : null;
  }, { equal: (a,b) => a?.start === b?.start && a?.end === b?.end });
  setRange(desde: string | null, hasta: string | null) {
    this.nav({ desde, hasta, estado: 'todas', vista: null, pagina: null });
  }
  readonly state = computed(() => STATES.find(s => s.id === this.params().get('estado'))?.id ?? (this.range() ? 'todas' : 'espera'));
  readonly view = computed<ViewId>(() => VIEWS.find(v => v.id === this.params().get('vista') && !(this.range() && v.id === 'proveedor'))?.id ?? 'lista');
  readonly size = computed(() => SIZES.find(n => n === Number(this.params().get('por_pagina'))) ?? 10);
  readonly pageNo = computed(() => Math.max(1, Math.trunc(Number(this.params().get('pagina')) || 1)));
  readonly offset = computed(() => (this.pageNo() - 1) * this.size());
  readonly lineId = computed(() => this.params().get('solicitud'));
  // Compared by value: opening a request (?solicitud=) changes the URL but not the filters, so the list is not reloaded.
  readonly filters = computed(() => ({ supplier: this.params().get('proveedor'), seller: this.params().get('vendedora'),
    product: this.params().get('producto'), cycle: this.params().get('ciclo') }),
    { equal: (a, b) => a.supplier === b.supplier && a.seller === b.seller && a.product === b.product && a.cycle === b.cycle });
  readonly page = signal<LinePage | null>(null);
  readonly purchases = signal<Purchases | null>(null);
  readonly error = signal('');
  readonly purchasesError = signal('');
  readonly selected = signal<ReadonlySet<string>>(new Set());
  readonly partial = signal<Line | null>(null);
  readonly assign = signal<SupplierTarget[] | null>(null);
  readonly reviewLine = signal<Line | null>(null);
  readonly clientLine = signal<Line | null>(null);
  readonly gallery = signal<string[] | null>(null);
  readonly manual = signal(false);
  readonly filtersOpen = signal(false);
  readonly tick = signal(0);
  private sub: Subscription | null = null;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  readonly pages = computed(() => Math.max(1, Math.ceil((this.page()?.total ?? 0) / this.size())));
  readonly pageList = computed(() => {
    const total = this.pages(), cur = this.pageNo();
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const set = [1, total, cur - 1, cur, cur + 1].filter(n => n >= 1 && n <= total);
    const sorted = [...new Set(set)].sort((a, b) => a - b);
    return sorted.flatMap((n, i) => i && n - sorted[i - 1] > 1 ? [0, n] : [n]);
  });
  readonly activeFilters = computed(() => {
    const f = this.filters();
    const p = this.page();
    const out: { key: string; label: string }[] = [];
    if (f.supplier) out.push({ key: 'proveedor', label: f.supplier === 'none' ? 'Sin proveedor' : 'Proveedor: ' + (p?.suppliers.find(s => s.id === f.supplier)?.name ?? 'seleccionado') });
    if (f.seller) out.push({ key: 'vendedora', label: 'Vendedora: ' + (p?.sellers.find(s => s.id === f.seller)?.name ?? 'seleccionada') });
    if (f.product) out.push({ key: 'producto', label: 'Un producto' });
    if (f.cycle) out.push({ key: 'ciclo', label: 'Un ciclo' });
    return out;
  });
  readonly activeCount = computed(() => this.activeFilters().length + Number(!!this.range()) + (this.view() !== 'lista' ? 1 : 0));
  // Requests whose only open points are the agent's interpretation (a person settles them in one review) and,
  // possibly, the supplier assignment (a separate operational step). Missing indispensable data is never batched.
  readonly reviewable = computed(() => (this.page()?.items ?? []).filter(l => l.state !== 'closed' && l.missing.some(c => REVIEWABLE.has(c)) &&
    l.missing.every(c => REVIEWABLE.has(c) || c === 'supplier_missing')));
  readonly reviewBusy = signal(false);
  readonly selectableIds = computed(() => (this.page()?.items ?? []).filter(l => l.actionable && (l.waiting ?? 0) > 0).map(l => l.id));
  readonly selectedLines = computed(() => (this.page()?.items ?? []).filter(l => this.selected().has(l.id) && l.actionable && (l.waiting ?? 0) > 0));
  readonly allSelected = computed(() => this.selectableIds().length > 0 && this.selectableIds().every(id => this.selected().has(id)));
  readonly someSelected = computed(() => this.selectedLines().length > 0 && !this.allSelected());
  readonly bulkBusy = computed(() => this.selectedLines().some(l => this.actions.busy().has(l.id)));

  readonly groups = computed(() => {
    const items = this.page()?.items ?? [];
    const view = this.view();
    if (view === 'lista' || view === 'proveedor') return items.length ? [{ key: 'all', title: '', summary: '', lines: items }] : [];
    const keyOf = (l: Line) => view === 'producto' ? l.product?.id ?? '—' : view === 'clienta' ? (l.client ?? '—').toLocaleLowerCase('es') : l.seller?.id ?? '—';
    const titleOf = (l: Line) => view === 'producto' ? l.product?.title ?? 'Producto por identificar' :
      view === 'clienta' ? l.client ?? 'Clienta sin nombre' : l.seller?.name ?? 'Sin vendedora';
    const map = new Map<string, Line[]>();
    for (const l of items) map.set(keyOf(l), [...(map.get(keyOf(l)) ?? []), l]);
    return [...map.entries()].map(([key, lines]) => {
      const waiting = lines.reduce((n, l) => n + (l.waiting ?? 0), 0);
      const requested = lines.reduce((n, l) => n + (l.quantity ?? 0), 0);
      return { key, title: titleOf(lines[0]), lines, summary: `${pieces(requested)} pedidas, ${waiting} en espera` };
    }).sort((a, b) => a.title.localeCompare(b.title, 'es'));
  });

  constructor() {
    inject(OpsChrome).set({ title: 'Solicitudes', subtitle: 'Pedidos detectados en el grupo de pedidos', icon: 'shopping_cart', contextOnPhone: false,
      action: { label: 'Agregar solicitud', icon: 'add', run: () => this.manual.set(true) } });
    effect(() => {
      this.range(); this.q(); this.state(); this.filters(); this.size(); this.pageNo(); const view = this.view();
      untracked(() => {
        this.selected.set(new Set());
        // The list also feeds the state counts, so it loads in the supplier view too.
        if (view === 'proveedor') { this.purchases.set(null); this.loadPurchases(); }
        this.page.set(null); this.load();
      });
    });
    let first = true;
    effect(() => { this.pulse.version(); if (first) { first = false; return; } untracked(() => this.refresh()); });
    this.destroy.onDestroy(() => this.sub?.unsubscribe());
  }

  count(key: CountKey) { return this.page()?.counts[key] ?? 0; }
  private query() {
    const f = this.filters();
    return { q: this.q(), state: STATES.find(s => s.id === this.state())!.api, supplier: f.supplier, seller: f.seller,
      product: f.product, cycle: f.cycle, offset: this.offset(), limit: this.size() };
  }
  private snapshot?: { key: string; rows: Line[]; version: string };
  private fetchPage(): Observable<LinePage> {
    const range = this.range();
    const query = this.query();
    if (!range) { this.snapshot = undefined; return this.api.lines(query); }
    const { state, offset, limit, ...filters } = query;
    const key = JSON.stringify(filters);
    const project = (s: { rows: Line[]; version: string }) => rangePage(s.rows, range, state, offset, limit, s.version);
    if (this.snapshot?.key === key) return from([project(this.snapshot)]);
    let version = '';
    return from(readLines(async cursor => {
      const page = await firstValueFrom(this.api.lines({ ...filters, state: 'all', offset: cursor, limit: 100 })
        .pipe(timeout(20000), takeUntilDestroyed(this.destroy)));
      version = page.version;
      return page;
    })).pipe(map(rows => {
      this.snapshot = { key, rows, version };
      return project(this.snapshot);
    }));
  }
  load() {
    this.sub?.unsubscribe();
    this.error.set('');
    const key = 'lines:' + JSON.stringify([this.query(), this.range()]);
    const cached = this.range() ? undefined : this.cache.get<LinePage>(key);
    if (cached) this.page.set(cached);
    this.sub = this.fetchPage().subscribe({ next: p => { this.page.set(p); if (!this.range()) this.cache.set(key, p); },
      error: e => { if (!cached) this.error.set(failure(e).message); } });
  }
  loadPurchases() {
    this.purchasesError.set('');
    this.api.purchases({ cycle: this.filters().cycle ?? 'all' }).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: p => this.purchases.set(p), error: e => this.purchasesError.set(failure(e).message),
    });
  }
  /** Updates only the current view in place, keeping filters, page, scroll and selection. */
  refresh() {
    this.home.load();
    this.tick.update(n => n + 1);
    if (this.view() === 'proveedor') this.loadPurchases();
    this.snapshot = undefined;
    this.sub?.unsubscribe();
    this.sub = this.fetchPage().subscribe({ next: p => {
      this.page.set(p);
      const ids = new Set(p.items.map(l => l.id));
      this.selected.set(new Set([...this.selected()].filter(id => ids.has(id))));
    }, error: () => undefined });
  }

  private nav(params: Record<string, string | null>, replace = true) {
    void this.router.navigate([], { relativeTo: this.route, queryParams: params, queryParamsHandling: 'merge', replaceUrl: replace });
  }
  search(value: string) {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.nav({ q: value.trim() || null, pagina: null }), 250);
  }
  setState(id: string) { this.nav({ estado: id === 'espera' && !this.range() ? null : id, pagina: null, vista: this.view() === 'proveedor' ? null : this.params().get('vista') }); }
  setView(id: string) { this.nav({ vista: id === 'lista' ? null : id, pagina: null }); }
  setParam(key: string, value: string) { this.nav({ [key]: value || null, pagina: null }); }
  goPage(n: number) { this.nav({ pagina: n === 1 ? null : String(n) }, false); }
  clearFilters() { this.nav({ desde: null, hasta: null, q: null, proveedor: null, vendedora: null, producto: null, ciclo: null, pagina: null }); }
  filterProduct(id: string | undefined) { if (id) this.nav({ producto: id, vista: null, estado: 'todas', pagina: null }, false); }
  openLine(id: string) { this.nav({ solicitud: id }, false); }
  closeLine() { this.nav({ solicitud: null }); }

  toggle(id: string) { const next = new Set(this.selected()); if (!next.delete(id)) next.add(id); this.selected.set(next); }
  selectAll() { this.selected.set(this.allSelected() ? new Set() : new Set(this.selectableIds())); }
  selectGroup(lines: Line[]) {
    this.selected.set(new Set([...this.selected(), ...lines.filter(l => l.actionable && (l.waiting ?? 0) > 0).map(l => l.id)]));
  }

  async confirmReviewable() {
    const ids = this.reviewable().map(l => l.id);
    if (!ids.length || this.reviewBusy()) return;
    this.reviewBusy.set(true);
    try {
      const result = await this.actions.run('requests:review:' + ids.join(','), ['requests-review', ids],
        key => firstValueFrom(this.api.reviewBatch('requests', ids, 'confirm', key)), null, () => undefined);
      if (result) {
        const skipped = result.results.filter(r => r.status !== 'done').length;
        this.feedback.show(`${result.done} solicitud${result.done === 1 ? '' : 'es'} confirmada${result.done === 1 ? '' : 's'}` +
          (skipped ? `; ${skipped} necesita${skipped === 1 ? '' : 'n'} revisión individual.` : '.'), skipped ? 'info' : 'ok');
      }
    } catch { /* the action runner already reported the error */ } finally {
      this.reviewBusy.set(false);
      this.refresh();
    }
  }
  decide(intent: DecisionIntent) { void this.actions.decide([intent], { kind: intent.verb, reload: () => this.refresh() }); }
  savePartial(line: Line, r: { confirmed: number; denied: number; note: string | null }) {
    void this.actions.decide([{ line, confirmed: r.confirmed, denied: r.denied }], { note: r.note, reload: () => this.refresh() })
      .then(ok => { if (ok) this.partial.set(null); });
  }
  decideSelected(verb: 'confirm' | 'deny') {
    const lines = this.selectedLines().map(l => ({ line: l, confirmed: verb === 'confirm' ? l.confirmed + (l.waiting ?? 0) : l.confirmed,
      denied: verb === 'deny' ? l.denied + (l.waiting ?? 0) : l.denied }));
    void this.actions.decide(lines, { kind: verb, reload: () => this.refresh() }).then(ok => { if (ok) this.selected.set(new Set()); });
  }
  groupBusy(list: { id: string }[]) { return list.some(x => this.actions.busy().has(x.id)); }
  decideGroup(list: SupplierGroup['pieces']['actionable'], verb: 'confirm' | 'deny') {
    const lines = list.map(x => ({ line: { id: x.id, version: x.version, revision: x.revision, cycle: x.cycle,
        supplier: x.supplier ? { id: x.supplier, name: '', provisional: false } : null, confirmed: x.confirmed, denied: x.denied } as Line,
      confirmed: verb === 'confirm' ? x.confirmed + x.waiting : x.confirmed, denied: verb === 'deny' ? x.denied + x.waiting : x.denied }));
    void this.actions.decide(lines, { kind: verb, reload: () => this.refresh() });
  }
  assignLine(l: Line) { if (l.product) this.assignProduct(l.product.id, l.product.title, l.photo?.sha ?? null); }
  assignProduct(id: string, title: string | null, photo: string | null) {
    this.api.product(id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => this.assign.set([{ id, title, photo: r.product.photos[0]?.sha ?? photo, version: r.product.version, supplierId: r.product.supplier?.id ?? null }]),
      error: () => this.assign.set([{ id, title, photo, version: 0 }]),
    });
  }
  photosOf(l: Line) {
    const list = [...new Set([...(l.photo ? [l.photo.sha] : []), ...l.requestPhotos])];
    if (list.length) this.gallery.set(list);
  }
}
