import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { OpsChrome } from './data/ops-chrome';
import { Routes } from '@angular/router';
import { ObserverConsole } from '../observer-ai/observer-page';
import { BmAiShell } from './pages/shell';
import { BmAliasReview } from './ui/alias-review';

// Technical details of the observer stay available, out of the daily navigation.
@Component({
  selector: 'bm-advanced', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, imports: [ObserverConsole, BmAliasReview],
  styleUrls: ['./ui/bm-base.css'],
  template: `
    <div class="advanced">
      <bm-alias-review />
      <app-observer-console />
    </div>`,
  styles: [`.advanced { display: grid; gap: var(--ui-space-16); }`],
})
export class AdvancedPage {
  constructor() {
    inject(OpsChrome).set({ title: 'Configuración avanzada', icon: 'settings',
      subtitle: 'Nombres de clientas por aprender, estado técnico del observador y revisión de evidencia.' });
  }
}

export const BM_AI_ROUTES: Routes = [{
  path: '', component: BmAiShell,
  children: [
    { path: '', title: 'Inicio · Base Mayorista AI', loadComponent: () => import('./pages/home').then(m => m.HomePage) },
    { path: 'mercancia', title: 'Mercancía · Base Mayorista AI', loadComponent: () => import('./pages/merchandise').then(m => m.MerchandisePage) },
    { path: 'solicitudes', title: 'Solicitudes · Base Mayorista AI', loadComponent: () => import('./pages/requests').then(m => m.RequestsPage) },
    { path: 'cierres', title: 'Cierres · Base Mayorista AI', loadComponent: () => import('./pages/closures').then(m => m.ClosuresPage) },
    { path: 'cierres/preparacion', title: 'Preparación · Base Mayorista AI', loadComponent: () => import('./pages/preparation').then(m => m.PreparationPage) },
    { path: 'cierres/:id', title: 'Cierre · Base Mayorista AI', loadComponent: () => import('./pages/closures').then(m => m.ClosuresPage) },
    { path: 'seguimiento', title: 'Avisos · Base Mayorista AI', loadComponent: () => import('./pages/followup').then(m => m.FollowupPage) },
    { path: 'configuracion', title: 'Configuración avanzada · Base Mayorista AI', component: AdvancedPage },
    { path: '**', redirectTo: '' },
  ],
}];
