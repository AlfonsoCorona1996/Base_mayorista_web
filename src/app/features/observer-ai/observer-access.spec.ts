import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AuthzService } from '../../core/authz.service';
import { BusinessScopeService } from '../../core/business-scope.service';
import { FeatureFlagsService } from '../../core/feature-flags.service';
import { ObserverAccess } from '../../core/observer-access';
import { BusinessScope, buildSectionsMap, SectionKey } from '../../core/rbac.constants';
import { ObserverApi } from './observer-api';
import { ObserverPage } from './observer-page';

describe('Acceso local al observador', () => {
  function setup() {
    const scope = signal<BusinessScope>('both');
    const membership = signal(true);
    const impersonating = signal(false);
    const flag = signal(true);
    const dashboard = jasmine.createSpy('dashboard').and.returnValue(of({
      observer: null, publications: [], requests: [], purchases: [], awaiting: 0,
    }));
    TestBed.configureTestingModule({ imports: [ObserverPage], providers: [
      { provide: AuthzService, useValue: { isSuperAdmin: () => true,
        canSection: (key: SectionKey) => buildSectionsMap(true)[key], isImpersonatingSig: impersonating } },
      { provide: BusinessScopeService, useValue: { scope, setScope: scope.set.bind(scope), isScopeLocked: () => false,
        memberships: () => ({ bm: { enabled: membership() } }) } },
      { provide: FeatureFlagsService, useValue: { enabled: flag } },
      { provide: ObserverApi, useValue: { dashboard } },
    ] });
    const fixture = TestBed.createComponent(ObserverPage);
    const root: HTMLElement = fixture.nativeElement;
    return { fixture, root, access: TestBed.inject(ObserverAccess), dashboard, membership, impersonating, flag, scope };
  }

  it('ofrece cambiar de Ambos a BM y solo entonces consulta el piloto', () => {
    const { fixture, root, access, dashboard, scope } = setup();
    fixture.detectChanges();
    expect(access.showInMenu()).toBeTrue();
    const select = root.querySelector('button')!;
    expect(select.textContent).toContain('Usar Base Mayorista');
    expect(dashboard).not.toHaveBeenCalled();
    select.click();
    fixture.detectChanges();
    expect(scope()).toBe('bm');
    expect(root.querySelector('app-observer-console')).not.toBeNull();
    expect(dashboard).toHaveBeenCalledTimes(1);
  });

  it('mantiene los datos protegidos con membresía deshabilitada, suplantación o flag apagado', () => {
    const { fixture, root, access, dashboard, membership, impersonating, flag } = setup();
    membership.set(false);
    fixture.detectChanges();
    expect(root.textContent).toContain('membresía');
    membership.set(true);
    impersonating.set(true);
    fixture.detectChanges();
    expect(root.textContent).toContain('suplantación');
    impersonating.set(false);
    flag.set(false);
    fixture.detectChanges();
    expect(access.showInMenu()).toBeFalse();
    expect(root.querySelector('app-observer-console')).toBeNull();
    expect(dashboard).not.toHaveBeenCalled();
  });

  it('permite leer el aviso y usar el selector de negocio en los cinco tamaños de pantalla', () => {
    const { fixture, root } = setup();
    fixture.detectChanges();
    const frame = document.createElement('iframe');
    frame.style.border = '0';
    document.body.appendChild(frame);
    try {
      const doc = frame.contentDocument!;
      for (const sheet of Array.from(document.styleSheets)) {
        if (sheet.href && new URL(sheet.href).origin !== location.origin) continue;
        const style = doc.createElement('style');
        style.textContent = Array.from(sheet.cssRules)
          .filter(rule => rule.type !== CSSRule.IMPORT_RULE).map(rule => rule.cssText).join('\n');
        doc.head.appendChild(style);
      }
      doc.body.appendChild(root.cloneNode(true));
      for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 800]]) {
        frame.style.width = width + 'px';
        frame.style.height = height + 'px';
        const button = doc.querySelector('button')!;
        const bounds = button.getBoundingClientRect();
        expect(doc.documentElement.scrollWidth).withContext(String(width)).toBeLessThanOrEqual(width);
        expect(bounds.height).toBeGreaterThanOrEqual(44);
        expect(bounds.width).toBeGreaterThanOrEqual(44);
        expect(bounds.bottom).toBeLessThanOrEqual(height);
        button.focus();
        expect(doc.activeElement).toBe(button);
      }
    } finally { frame.remove(); }
  });
});
