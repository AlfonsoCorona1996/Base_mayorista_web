import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { OpsChrome } from './data/ops-chrome';
import { Routes } from '@angular/router';
import { ObserverConsole } from '../observer-ai/observer-page';
import { BmAiShell } from './pages/shell';

// Technical details of the observer stay available, out of the daily navigation.
@Component({
  selector: 'bm-advanced', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, imports: [ObserverConsole],
  styleUrls: ['./ui/bm-base.css'],
  template: `
    <app-observer-console />`,
})
export class AdvancedPage {
  constructor() {
    inject(OpsChrome).set({ title: 'Configuración avanzada', icon: 'settings',
      subtitle: 'Estado técnico del observador y revisión de evidencia. La operación diaria no necesita esta vista.' });
  }
}

export const BM_AI_ROUTES: Routes = [{
  path: '', component: BmAiShell,
  children: [
    { path: '', title: 'Inicio · Base Mayorista AI', loadComponent: () => import('./pages/home').then(m => m.HomePage) },
    { path: 'mercancia', title: 'Mercancía · Base Mayorista AI', loadComponent: () => import('./pages/merchandise').then(m => m.MerchandisePage) },
    { path: 'solicitudes', title: 'Solicitudes · Base Mayorista AI', loadComponent: () => import('./pages/requests').then(m => m.RequestsPage) },
    { path: 'cierres', title: 'Cierres · Base Mayorista AI', loadComponent: () => import('./pages/closures').then(m => m.ClosuresPage) },
    { path: 'cierres/:id', title: 'Cierre · Base Mayorista AI', loadComponent: () => import('./pages/closures').then(m => m.ClosuresPage) },
    { path: 'seguimiento', title: 'Avisos · Base Mayorista AI', loadComponent: () => import('./pages/followup').then(m => m.FollowupPage) },
    { path: 'configuracion', title: 'Configuración avanzada · Base Mayorista AI', component: AdvancedPage },
    { path: '**', redirectTo: '' },
  ],
}];
