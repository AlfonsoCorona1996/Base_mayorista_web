import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { Router, RouterOutlet, provideRouter, withHashLocation } from '@angular/router';
import { Meta, StoryObj, applicationConfig, moduleMetadata } from '@storybook/angular';
import { ObserverAccess } from '../../core/observer-access';
import { OpsApi } from './data/ops-api';
import { BM_AI_ROUTES } from './bm-ai.routes';
import { LINES, Scenario, mockOpsApi } from './testing/ops-fixtures';
import { BmPieces } from './ui/pieces';
import { BmRequestRow } from './ui/request-row';

// Screens of Base Mayorista AI V1 with synthetic data (SVG garments, invented names). Each story mounts the real
// shell and routes over a mocked API, so navigation, sheets and states behave as in the app.
@Component({
  selector: 'bm-story-host', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, imports: [RouterOutlet],
  template: `<router-outlet />`,
  styles: [':host { display: block; min-height: 100vh; background: #f3f5fa; }'],
})
class StoryHost implements OnInit {
  readonly url = input('/main/ai');
  private readonly router = inject(Router);
  ngOnInit() { void this.router.navigateByUrl(this.url()); }
}

const access = { state: signal('ready'), showInMenu: computed(() => true) };
const setup = (scenario: Scenario = 'data') => applicationConfig({ providers: [
  provideRouter([{ path: 'main/ai', children: BM_AI_ROUTES }], withHashLocation()),
  { provide: OpsApi, useValue: mockOpsApi(scenario) },
  { provide: ObserverAccess, useValue: access },
] });

const meta: Meta<StoryHost> = {
  title: 'Base Mayorista AI/V1 operativa', component: StoryHost,
  parameters: { layout: 'fullscreen' },
  decorators: [setup()],
};
export default meta;
type Story = StoryObj<StoryHost>;

export const Inicio: Story = { args: { url: '/main/ai' } };
export const InicioSinCiclo: Story = { args: { url: '/main/ai' }, decorators: [setup('empty')] };
export const Mercancia: Story = { args: { url: '/main/ai/mercancia' } };
export const MercanciaDetalle: Story = { args: { url: '/main/ai/mercancia?producto=pub_a1' } };
export const MercanciaVacia: Story = { args: { url: '/main/ai/mercancia' }, decorators: [setup('empty')] };
export const SolicitudesEnEspera: Story = { args: { url: '/main/ai/solicitudes?estado=todas' } };
export const SolicitudesPorProveedor: Story = { args: { url: '/main/ai/solicitudes?vista=proveedor' } };
export const SolicitudesPorClienta: Story = { args: { url: '/main/ai/solicitudes?vista=clienta&estado=todas' } };
export const SolicitudDetalle: Story = { args: { url: '/main/ai/solicitudes?solicitud=r1' } };
export const SolicitudesSinConexion: Story = { args: { url: '/main/ai/solicitudes' }, decorators: [setup('error')] };
export const SolicitudesCargando: Story = { args: { url: '/main/ai/solicitudes' }, decorators: [setup('slow')] };
export const Cierres: Story = { args: { url: '/main/ai/cierres' } };
export const CierreDetalle: Story = { args: { url: '/main/ai/cierres/cyc_1' } };
export const Avisos: Story = { args: { url: '/main/ai/seguimiento' } };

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
