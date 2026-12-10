import { Injectable, computed, inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthzService } from './authz.service';
import { BusinessScopeService } from './business-scope.service';
import { FeatureFlagsService } from './feature-flags.service';
import { environment } from '../../environments/environment';

@Injectable({ providedIn: 'root' })
export class ObserverAccess {
  private readonly auth = inject(AuthzService);
  private readonly scope = inject(BusinessScopeService);
  private readonly flags = inject(FeatureFlagsService);
  readonly state = computed(() => {
    // Production: published only by the build flag (a deploy turns it on or off; the browser cannot enable it).
    if (environment.production && environment.featureFlags.observerAi !== true) return 'unavailable';
    if (this.auth.isImpersonatingSig()) return 'impersonating';
    if (!this.auth.isSuperAdmin() || !this.auth.canSection('sections.validacion')) return 'account';
    if (this.scope.memberships().bm?.enabled !== true) return 'membership';
    if (!this.flags.enabled('observerAi')) return environment.production ? 'unavailable' : environment.featureFlags.observerAi ? 'localFlag' : 'unavailable';
    if (this.scope.scope() !== 'bm') return this.scope.isScopeLocked() ? 'lockedScope' : 'chooseBusiness';
    return 'ready';
  });
  readonly showInMenu = computed(() => ['chooseBusiness', 'ready'].includes(this.state()));

  selectBusiness(): void {
    if (this.state() === 'chooseBusiness') this.scope.setScope('bm');
  }

  enableLocalFlag(): void {
    if (this.state() === 'localFlag') this.flags.set('observerAi', true);
  }
}

// Only super administrators with an active account, without impersonation and with the BM business enabled; the
// server checks the same again on every request. Other states show their explanation inside the module.
export const observerGuard: CanActivateFn = async () => {
  const router = inject(Router);
  if (environment.production && environment.featureFlags.observerAi !== true) return router.createUrlTree(['/main/dashboard']);
  await inject(AuthzService).refresh();
  return true;
};
