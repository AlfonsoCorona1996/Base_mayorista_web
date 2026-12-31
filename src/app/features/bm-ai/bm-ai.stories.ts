import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { Router, RouterOutlet, provideRouter, withHashLocation } from '@angular/router';
import { Meta, StoryObj, applicationConfig, moduleMetadata } from '@storybook/angular';
import { ObserverAccess } from '../../core/observer-access';
import { AuthService } from '../../core/auth.service';
import { AccessService } from '../../core/access.service';
import { AuditService } from '../../core/audit.service';
import { ImpersonationService } from '../../core/impersonation.service';
import { AuthzService } from '../../core/authz.service';
import { BusinessScopeService } from '../../core/business-scope.service';
import { CatalogImportJobsService } from '../../core/catalog-import-jobs.service';
import { AppVersionService } from '../../core/app-version.service';
import MainLayout from '../main/main-layout';
import { OPS_SESSION_KEY } from './data/ops-runtime';
import { OpsApi } from './data/ops-api';
import { ObserverApi } from '../observer-ai/observer-api';
import { of } from 'rxjs';
import { BM_AI_ROUTES } from './bm-ai.routes';
import { LINES, Scenario, mockOpsApi } from './testing/ops-fixtures';
import { BmPieces } from './ui/pieces';
import { BmRequestRow } from './ui/request-row';
import { BmClientPicker } from './ui/client-picker';
import { BmAliasReview } from './ui/alias-review';

// Screens of Base Mayorista AI V1 with synthetic data (SVG garments, invented names). Each story mounts the real
// shell and routes over a mocked API, so navigation, sheets and states behave as in the app.
@Component({
  selector: 'bm-story-host', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, imports: [RouterOutlet],
  template: `<router-outlet />`,
  styles: [':host { display: block; min-height: 100vh; background: #f3f5fa; }'],
})
class StoryHost implements OnInit {
  readonly url = input('/main/ai');
  /** Only for the real layout: closes the side menu after rendering, as the person would. */
  readonly menu = input<'open' | 'closed'>('open');
  private readonly router = inject(Router);
  ngOnInit() {
    void this.router.navigateByUrl(this.url()).then(() => {
      if (this.menu() === 'closed') setTimeout(() => document.querySelector<HTMLButtonElement>('.menu-toggle')?.click(), 300);
    });
  }
}

const access = { state: signal('ready'), showInMenu: computed(() => true) };
const observer = { dashboard: () => of({ observer: null, publications: [], requests: [], awaiting: 0, purchases: [] }),
  detail: () => of({ current: null, revision: '1', events: [], fields: null, provisional: null, contradictions: [],
    evidence: [{ id: 'm1', text: '', time: 1798650000, photo: true, anchor: false, include: null, reason: '' },
      { id: 'm2', text: 'Lupe talla M blanco', time: 1798650060, photo: false, anchor: false, include: null, reason: '' }] }) };
const setup = (scenario: Scenario = 'data') => applicationConfig({ providers: [
  provideRouter([{ path: 'main/ai', children: BM_AI_ROUTES }], withHashLocation()),
  { provide: OpsApi, useValue: mockOpsApi(scenario) },
  { provide: ObserverApi, useValue: observer },
  { provide: ObserverAccess, useValue: access },
  { provide: OPS_SESSION_KEY, useValue: () => 'storybook' },
] });

// The real application layout (dark side menu, "Administración" top bar, business selector) with its services
// replaced by inert stand-ins: no Firebase, no network.
const scopeSignal = signal<'bm' | 'catalogo' | 'both'>('bm');
const layoutServices = [
  { provide: AuthService, useValue: { logout: async () => undefined, uid: () => 'storybook' } },
  { provide: AccessService, useValue: { refreshProfile: async () => undefined, can: () => true, displayName: () => 'Usuario',
    profile: () => ({ role: 'super_admin' }) } },
  { provide: AuditService, useValue: { log: async () => undefined } },
  { provide: ImpersonationService, useValue: { snapshotSig: signal(null), stop: () => undefined } },
  { provide: AuthzService, useValue: { isRealSuperAdmin: () => true, isSuperAdmin: () => true, canSection: () => true,
    isImpersonatingSig: () => false, refresh: async () => undefined } },
  { provide: BusinessScopeService, useValue: { scope: scopeSignal, setScope: (s: 'bm' | 'catalogo' | 'both') => scopeSignal.set(s),
    availableBusinessIds: () => ['bm', 'catalogo'], activeBusinessIds: () => ['bm'], isScopeLocked: () => false, scopeLock: () => null,
    showSwitcher: () => true, memberships: () => ({ bm: { enabled: true } }) } },
  { provide: CatalogImportJobsService, useValue: { watch: () => undefined, dismissToast: () => undefined, jobStatusLabel: () => '',
    visibleToastJob: () => null } },
  { provide: AppVersionService, useValue: { load: () => undefined, backend: () => null, backendState: () => 'ok', frontend: () => '2.5.0',
    shortCommit: () => '', summary: () => '' } },
];
const inLayout = (scenario: Scenario = 'data') => applicationConfig({ providers: [
  provideRouter([{ path: 'main', component: MainLayout, children: [{ path: 'ai', children: BM_AI_ROUTES }] }], withHashLocation()),
  { provide: OpsApi, useValue: mockOpsApi(scenario) },
  { provide: ObserverApi, useValue: observer },
  { provide: ObserverAccess, useValue: access },
  { provide: OPS_SESSION_KEY, useValue: () => 'storybook' },
  ...layoutServices,
] });

const meta: Meta<StoryHost> = {
  title: 'Base Mayorista AI/V1 operativa', component: StoryHost,
  parameters: { layout: 'fullscreen' },
};
export default meta;
type Story = StoryObj<StoryHost>;

export const Inicio: Story = { args: { url: '/main/ai' }, decorators: [setup()] };
export const InicioSinCiclo: Story = { args: { url: '/main/ai' }, decorators: [setup('empty')] };
export const Mercancia: Story = { args: { url: '/main/ai/mercancia' }, decorators: [setup()] };
export const MercanciaDetalle: Story = { args: { url: '/main/ai/mercancia?producto=pub_a1' }, decorators: [setup()] };
export const MercanciaVacia: Story = { args: { url: '/main/ai/mercancia' }, decorators: [setup('empty')] };
export const SolicitudesEnEspera: Story = { args: { url: '/main/ai/solicitudes?estado=todas' }, decorators: [setup()] };
export const SolicitudesPorProveedor: Story = { args: { url: '/main/ai/solicitudes?vista=proveedor' }, decorators: [setup()] };
export const SolicitudesPorClienta: Story = { args: { url: '/main/ai/solicitudes?vista=clienta&estado=todas' }, decorators: [setup()] };
export const SolicitudDetalle: Story = { args: { url: '/main/ai/solicitudes?solicitud=r1' }, decorators: [setup()] };
export const SolicitudesSinConexion: Story = { args: { url: '/main/ai/solicitudes' }, decorators: [setup('error')] };
export const SolicitudesCargando: Story = { args: { url: '/main/ai/solicitudes' }, decorators: [setup('slow')] };
export const Cierres: Story = { args: { url: '/main/ai/cierres' }, decorators: [setup()] };
export const CierreDetalle: Story = { args: { url: '/main/ai/cierres/cyc_1' }, decorators: [setup()] };
export const Preparacion: Story = { args: { url: '/main/ai/cierres/preparacion?desde=2000-01-01&hasta=2099-12-31' }, decorators: [setup()] };
export const PreparacionNombres: Story = { args: { url: '/main/ai/cierres/preparacion?desde=2000-01-01&hasta=2099-12-31&paso=identificar' }, decorators: [setup()] };
export const PreparacionIdentificar: Story = { args: { url: '/main/ai/cierres/preparacion?desde=2000-01-01&hasta=2099-12-31&paso=identificar&solicitud=r9' }, decorators: [setup()] };
export const Avisos: Story = { args: { url: '/main/ai/seguimiento' }, decorators: [setup()] };
export const LayoutSolicitudes: Story = { args: { url: '/main/ai/solicitudes?estado=todas' }, decorators: [inLayout()] };
export const LayoutSolicitudesMenuCerrado: Story = { args: { url: '/main/ai/solicitudes?estado=todas', menu: 'closed' }, decorators: [inLayout()] };
export const LayoutMercancia: Story = { args: { url: '/main/ai/mercancia' }, decorators: [inLayout()] };
export const LayoutCierre: Story = { args: { url: '/main/ai/cierres/cyc_1' }, decorators: [inLayout()] };

// Isolated components.
@Component({
  selector: 'bm-story-rows', standalone: true, imports: [BmRequestRow, BmPieces], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div style="display:grid;gap:8px;padding:16px;background:#f3f5fa">
    @for (l of lines; track l.id) { <bm-request-row [line]="l" [busy]="l.id === 'r2' ? 'confirm' : null" /> }
    <div style="display:flex;gap:16px;flex-wrap:wrap;padding:8px;background:#fff">
      <bm-pieces [quantity]="5" [confirmed]="3" [denied]="1" /><bm-pieces [quantity]="20" [confirmed]="8" [denied]="4" /><bm-pieces [quantity]="null" />
    </div></div>`,
})
class RowsGallery { readonly lines = LINES; }

export const FilasDeSolicitud: StoryObj<RowsGallery> = {
  render: () => ({ template: '<bm-story-rows />' }),
  decorators: [moduleMetadata({ imports: [RowsGallery] }), setup()],
};

// Client identification and supervised alias learning (synthetic directory).
@Component({
  selector: 'bm-story-client', standalone: true, imports: [BmClientPicker], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<bm-client-picker [line]="line" />`,
})
class ClientPickerStory { readonly line = LINES.find(l => l.id === 'r9')!; }
export const ElegirClienta: StoryObj<ClientPickerStory> = {
  render: () => ({ template: '<bm-story-client />' }),
  decorators: [moduleMetadata({ imports: [ClientPickerStory] }), setup()],
};

@Component({
  selector: 'bm-story-aliases', standalone: true, imports: [BmAliasReview], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div style="padding:16px;background:#f3f5fa;min-height:100vh"><bm-alias-review /></div>`,
})
class AliasStory {}
export const NombresPorAprender: StoryObj<AliasStory> = {
  render: () => ({ template: '<bm-story-aliases />' }),
  decorators: [moduleMetadata({ imports: [AliasStory] }), setup()],
};
