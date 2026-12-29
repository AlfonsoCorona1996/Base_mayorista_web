import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, untracked } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ObserverAccess } from '../../../core/observer-access';
import { ObserverPage } from '../../observer-ai/observer-page';
import { DayPipe } from '../data/ops-format';
import { OpsChrome } from '../data/ops-chrome';
import { OpsHome } from '../data/ops-home';
import { OpsFeedback, OpsPulse } from '../data/ops-runtime';

interface Tab { path: string; label: string; icon: string; exact: boolean; badge: () => number }

// Module shell. Navigation follows the business tasks; technical observer details live in "Configuración avanzada".
@Component({
  selector: 'bm-ai-shell', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, ObserverPage, DayPipe], styleUrls: ['../ui/bm-base.css'],
  template: `
    @if (access.state() !== 'ready') {
      <app-observer-page />
    } @else {
      <div class="shell">
        <div class="panel">
          <header class="module-head">
            <span class="tile" aria-hidden="true"><span class="icon">{{ chrome.page()?.icon ?? 'deployed_code' }}</span></span>
            <div class="titles">
              <p class="brand">Base Mayorista AI</p>
              <h1>{{ chrome.page()?.title ?? 'Base Mayorista AI' }}
                <span class="pilot" title="Entorno experimental: no crea pedidos, pagos, inventario ni mensajes reales.">Piloto</span></h1>
              @if (chrome.page()?.subtitle; as s) { <p class="sub">{{ s }}</p> }
            </div>
            @if (chrome.page()?.action; as a) {
              <button type="button" class="btn primary lg head-action" (click)="a.run()"><span class="icon" aria-hidden="true">{{ a.icon }}</span><span class="lbl">{{ a.label }}</span></button>
            }
          </header>
          <div class="context" [class.phone-hidden]="chrome.page()?.contextOnPhone === false">
            <a routerLink="/main/ai/cierres" class="cycle" [class.none]="!home.data()?.cycle">
              <span class="icon" aria-hidden="true">event</span>
              @if (home.data()?.cycle; as c) {
                <span>Cierre <strong>{{ c.close | bmDay }}</strong>, recolección {{ c.pickup | bmDay }}</span>
              } @else if (home.data()) { <span>Sin ciclo abierto</span> } @else { <span class="meta">Cargando ciclo…</span> }
            </a>
            <span class="agent" [class]="'agent ' + agentState()" role="status" [attr.title]="pulse.agent()?.message ?? ''">
              <span class="dot" aria-hidden="true"></span><span class="agent-text">{{ agentLabel() }}</span>
            </span>
            <a class="btn ghost icon-only settings" routerLink="/main/ai/configuracion" routerLinkActive="on" aria-label="Configuración avanzada del agente">
              <span class="icon" aria-hidden="true">settings</span>
            </a>
          </div>
          <nav class="tabs" aria-label="Base Mayorista AI">
            @for (t of tabs; track t.path) {
              <a [routerLink]="t.path" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: t.exact }" #rla="routerLinkActive"
                [attr.aria-current]="rla.isActive ? 'page' : null">
                <span class="icon" aria-hidden="true">{{ t.icon }}</span>
                <span class="label">{{ t.label }}</span>
                @if (t.badge(); as n) { <span class="badge num" [attr.aria-label]="n + ' pendientes'">{{ n > 99 ? '99+' : n }}</span> }
              </a>
            }
          </nav>
          @if (!pulse.online()) {
            <p class="offline" role="alert"><span class="icon" aria-hidden="true">cloud_off</span>Sin conexión con el piloto. Los datos pueden no estar al día y no se guardará nada hasta reconectar.</p>
          }
          <main class="page"><router-outlet /></main>
        </div>
        <div class="toasts" aria-live="polite">
          @for (t of feedback.toasts(); track t.id) {
            <div class="toast" [class]="'toast ' + t.tone" [attr.role]="t.tone === 'error' ? 'alert' : null">
              <span class="icon" aria-hidden="true">{{ t.tone === 'error' ? 'error' : t.tone === 'ok' ? 'check_circle' : 'info' }}</span>
              <span class="text">{{ t.text }}</span>
              @if (t.action; as a) { <button type="button" class="undo" (click)="a.run(); feedback.dismiss(t.id)">{{ a.label }}</button> }
              <button type="button" class="x" (click)="feedback.dismiss(t.id)" aria-label="Cerrar aviso"><span class="icon" aria-hidden="true">close</span></button>
            </div>
          }
        </div>
      </div>
    }`,
  styles: [`
    :host { background: var(--bm-canvas); min-height: 100%; }
    .shell { --nav-h: 64px; max-width: var(--ui-content-max-width); margin: 0 auto; padding: var(--ui-space-16) var(--ui-page-padding-inline)
      calc(var(--nav-h) + env(safe-area-inset-bottom, 0px) + var(--ui-space-24)); }
    .module-head { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: var(--ui-space-12); align-items: center; }
    .tile { width: 44px; height: 44px; border-radius: 14px; display: grid; place-items: center; background: var(--bm-accent-tint); color: var(--bm-accent); }
    .tile .icon { font-size: 28px; }
    .titles { min-width: 0; }
    .pilot { display: inline-block; margin-left: 6px; padding: 1px 8px; border-radius: var(--ui-radius-pill); vertical-align: 3px;
      background: var(--bm-wait-tint); color: var(--bm-ink-2); font-size: 0.6875rem; font-weight: 600; letter-spacing: 0; }
    .brand { display: none; color: var(--bm-accent); font-weight: 700; font-size: 0.8125rem; }
    h1 { font-size: var(--bm-t-title); font-weight: 800; letter-spacing: -0.025em; line-height: 1.1; overflow-wrap: anywhere; }
    .sub { display: none; color: var(--bm-muted); margin-top: 2px; font-size: var(--bm-t-meta); }
    @media (max-width: 599.98px) { .context.phone-hidden { display: none; } .module-head { margin-bottom: var(--ui-space-12); } }
    /* On phones the primary action is a round button beside the title; its label stays available to assistive tech. */
    .head-action { width: var(--ui-control-height-comfortable); padding: 0; border-radius: 50%; }
    .head-action .lbl { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .context { display: flex; align-items: center; gap: var(--ui-space-8); min-width: 0; margin: var(--ui-space-12) 0; }
    .cycle { flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 8px; min-height: var(--ui-touch-target-min);
      padding: 0 12px; border-radius: var(--ui-radius-md); background: var(--bm-surface); border: 1px solid var(--bm-line);
      color: var(--bm-ink-2); text-decoration: none; font-size: 0.875rem; }
    .cycle > span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cycle strong { color: var(--bm-ink); }
    .cycle .icon { color: var(--bm-accent); font-size: 20px; }
    .cycle.none .icon { color: var(--bm-warn); }
    .agent { display: inline-flex; align-items: center; gap: 6px; min-height: var(--ui-touch-target-min); padding: 0 10px;
      border-radius: var(--ui-radius-pill); font-size: var(--bm-t-meta); font-weight: 600; color: var(--bm-ink-2); white-space: nowrap; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #94a3b8; }
    .agent.active .dot { background: var(--bm-ok); box-shadow: 0 0 0 3px var(--bm-ok-tint); }
    .agent.stale .dot, .agent.failed .dot { background: #d97706; }
    .agent.halted .dot { background: var(--bm-no); }
    .settings { color: var(--bm-ink-2); }
    .settings.on { background: var(--bm-accent-tint); color: var(--bm-accent); }
    .tabs { position: fixed; left: 0; right: 0; bottom: 0; z-index: var(--ui-z-navigation); display: grid; grid-template-columns: repeat(5, 1fr);
      height: calc(var(--nav-h) + env(safe-area-inset-bottom, 0px)); padding: 0 max(4px, env(safe-area-inset-right, 0px)) env(safe-area-inset-bottom, 0px) max(4px, env(safe-area-inset-left, 0px));
      background: var(--bm-surface); border-top: 1px solid var(--bm-line); }
    .tabs a { position: relative; display: grid; justify-items: center; align-content: center; gap: 2px; min-width: 0;
      color: var(--bm-muted); text-decoration: none; font-size: 0.6875rem; font-weight: 600; }
    .tabs a .icon { font-size: 24px; }
    .tabs a.active { color: var(--bm-accent); }
    .tabs .label { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .badge { position: absolute; top: 6px; left: calc(50% + 6px); min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px;
      background: var(--bm-no); color: #fff; font-size: 0.6875rem; font-weight: 700; display: grid; place-items: center; }
    .offline { display: flex; gap: 8px; align-items: flex-start; padding: var(--ui-space-12); margin-bottom: var(--ui-space-12);
      border-radius: var(--ui-radius-md); background: var(--bm-warn-tint); color: var(--bm-warn); font-weight: 600; }
    .toasts { position: fixed; z-index: var(--ui-z-toast); left: 50%; transform: translateX(-50%); width: min(520px, calc(100vw - 24px));
      bottom: calc(var(--nav-h) + env(safe-area-inset-bottom, 0px) + 12px); display: grid; gap: 8px; pointer-events: none; }
    .toast { pointer-events: auto; display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 14px; border-radius: var(--ui-radius-md);
      background: #0f172a; color: #fff; box-shadow: 0 10px 30px rgba(15, 23, 42, 0.3); font-size: 0.9375rem; }
    .toast .text { flex: 1; min-width: 0; }
    .toast.ok > .icon { color: #6ee7b7; } .toast.error > .icon { color: #fca5a5; } .toast.info > .icon { color: #93c5fd; }
    .undo { min-height: 40px; padding: 0 12px; border: 0; border-radius: 10px; background: rgba(255,255,255,.14); color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
    .x { width: 40px; height: 40px; border: 0; background: none; color: #cbd5e1; cursor: pointer; border-radius: 10px; }
    @media (max-width: 389px) { .agent-text { display: none; } }
    @media (min-width: 600px) {
      .head-action { width: auto; padding: 0 var(--ui-space-16); border-radius: var(--ui-radius-md); }
      .head-action .lbl { position: static; width: auto; height: auto; overflow: visible; clip: auto; }
      .sub { display: block; font-size: var(--bm-t-body); }
      .brand { display: block; }
    }
    @media (min-width: 1024px) {
      .shell { padding-bottom: var(--ui-space-48); }
      .panel { padding: var(--ui-space-24) var(--ui-space-24) var(--ui-space-32); background: var(--bm-surface); border: 1px solid var(--bm-line);
        border-radius: var(--ui-radius-xl); box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04); }
      .tile { width: 64px; height: 64px; border-radius: 18px; } .tile .icon { font-size: 34px; }
      .context { margin: var(--ui-space-16) 0 var(--ui-space-8); }
      h1 { font-size: 2rem; }
      .context { margin: var(--ui-space-16) 0 var(--ui-space-8); }
      .cycle { flex: 0 1 auto; }
      .agent { margin-left: auto; }
      .tabs { position: static; height: auto; display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 0; padding: 0;
        margin-bottom: var(--ui-space-24); background: none; backdrop-filter: none; border-top: 0; border-bottom: 1px solid var(--bm-line-strong); }
      .tabs a { grid-auto-flow: column; justify-content: center; gap: 10px; min-height: 56px; padding: 0 16px; font-size: 1rem; color: var(--bm-ink-2);
        border-radius: 14px 14px 0 0; border-bottom: 3px solid transparent; margin-bottom: -1px; }
      .tabs a .icon { font-size: 22px; }
      .tabs a:hover { background: var(--bm-surface-2); }
      .tabs a.active { background: var(--bm-accent-tint); color: var(--bm-accent); border-bottom-color: var(--bm-accent); }
      .badge { position: static; }
      .toasts { bottom: 24px; left: auto; right: 24px; transform: none; }
    }
  `],
})
export class BmAiShell {
  readonly access = inject(ObserverAccess);
  readonly home = inject(OpsHome);
  readonly pulse = inject(OpsPulse);
  readonly feedback = inject(OpsFeedback);
  readonly chrome = inject(OpsChrome);
  private readonly destroy = inject(DestroyRef);
  readonly tabs: Tab[] = [
    { path: '/main/ai', label: 'Inicio', icon: 'home', exact: true, badge: () => 0 },
    { path: '/main/ai/mercancia', label: 'Mercancía', icon: 'deployed_code', exact: false, badge: () => this.home.data()?.counts.productsWithoutSupplier ?? 0 },
    { path: '/main/ai/solicitudes', label: 'Solicitudes', icon: 'shopping_cart', exact: false, badge: () => this.home.data()?.counts.waiting ?? 0 },
    { path: '/main/ai/cierres', label: 'Cierres', icon: 'calendar_month', exact: false, badge: () => 0 },
    { path: '/main/ai/seguimiento', label: 'Seguimiento', icon: 'notifications', exact: false, badge: () => this.home.data()?.counts.sellersToNotify ?? 0 },
  ];
  readonly agentState = computed(() => this.pulse.online() ? this.pulse.agent()?.state ?? 'offline' : 'offline');
  readonly agentLabel = computed(() => ({ active: 'Agente activo', stale: 'Desactualizado', offline: 'Sin conexión',
    halted: 'Detenido', failed: 'Con fallas' })[this.agentState()]);

  constructor() {
    let started = false;
    let seen: string | null = null;
    effect(() => {
      if (this.access.state() !== 'ready') return;
      const version = this.pulse.version();
      // Only the access state and the pulse version trigger a reload; never the data the reload writes. The first
      // version reported after the initial load is the same data, so it does not load the summary twice.
      untracked(() => {
        if (!started) { started = true; this.pulse.start(this.destroy); this.home.load(); seen = version; return; }
        if (seen === null && version !== null) { seen = version; return; }
        if (version !== seen) { seen = version; this.home.load(); }
      });
    });
  }
}
