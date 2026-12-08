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
  readonly allowed = computed(() => !environment.production && this.flags.enabled('observerAi') &&
    this.auth.isSuperAdmin() && !this.auth.isImpersonatingSig() && this.auth.canSection('validacion') &&
    this.scope.scope() === 'bm' && this.scope.memberships().bm?.enabled === true);
}

export const observerGuard: CanActivateFn = async () => {
  const access = inject(ObserverAccess);
  const router = inject(Router);
  await inject(AuthzService).refresh();
  return access.allowed() || router.createUrlTree(['/main/dashboard']);
};
