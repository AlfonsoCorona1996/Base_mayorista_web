import { Meta, StoryObj, applicationConfig } from '@storybook/angular';
import { of, throwError } from 'rxjs';
import { Dashboard, Detail, ObserverApi } from './observer-api';
import { ObserverConsole } from './observer-page';

const sample: Dashboard = {
  observer: { mode: 'dry-run', checked: '2026-12-08T18:00:00Z', generated: '2026-12-08T18:00:00Z',
    halt: null, failed: false, calls: 0, tokens: 0, errors: 0, ready: 2 },
  publications: [{ id: 'example', label: 'Camisa de muestra con descripción larga y dos variantes de temporada',
    status: 'review', photos: 0, recognition: 'not_ready', sizes: ['M', 'G'], prices: [], reasons: [] }],
  requests: [{ id: 'sample', label: 'Clienta de ejemplo', status: 'pending', link: 'proposed', product: 'example',
    quantity: 2, quantityState: 'explicit', size: 'M', color: null, reasons: ['link_not_exact'] }],
  purchases: [{ id: 'example', label: 'Camisa de muestra', confirmed: [], complete: [],
    pending: [{ size: 'M', color: null, pieces: 2, inferred: 0, unknown: 0 }] }], awaiting: 1,
};
const detail: Detail = { revision: 'example', current: null, fields: null, events: [], provisional: null, contradictions: [],
  evidence: [{ id: 'sample-text', text: 'Descripción de muestra con contenido largo para revisar la lectura en móvil.',
    time: 1796752800, photo: false, anchor: true, include: true, reason: '' }] };
function provider(data: Dashboard | null) {
  return applicationConfig({ providers: [{ provide: ObserverApi, useValue: {
    dashboard: () => data ? of(data) : throwError(() => new Error('sin conexión')),
    detail: (kind: string) => of(kind === 'requests' ? { ...detail,
      fields: { client: null, client_id: null, quantity: null, size: null, color: null, product: null } } : detail),
    review: () => of({ reviewId: 1 }),
  } }] });
}
export default { title: 'Base Mayorista AI/Observador', component: ObserverConsole } satisfies Meta<ObserverConsole>;
type Story = StoryObj<ObserverConsole>;
export const Resultados: Story = { decorators: [provider(sample)] };
export const Vacio: Story = { decorators: [provider({ observer: null, publications: [], requests: [], purchases: [], awaiting: 0 })] };
export const ErrorDeCarga: Story = { decorators: [provider(null)] };
