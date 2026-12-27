import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { ObserverAccess } from "../../core/observer-access";
import { AuthService } from "../../core/auth.service";
import { AccessService } from "../../core/access.service";
import { AuditService } from "../../core/audit.service";
import { ImpersonationService } from "../../core/impersonation.service";
import { AuthzService } from "../../core/authz.service";
import { BusinessScopeService } from "../../core/business-scope.service";
import { CatalogImportJobsService } from "../../core/catalog-import-jobs.service";
import { AppVersionService } from "../../core/app-version.service";
import MainLayoutPage from "./main-layout";

describe("Menú durante cambios del área visible", () => {
  it("respeta la elección del usuario mientras no se cruce el límite de escritorio", () => {
    TestBed.configureTestingModule({
      providers: [Router, ObserverAccess, AuthService, AccessService, AuditService,
        ImpersonationService, AuthzService, BusinessScopeService, CatalogImportJobsService,
        AppVersionService].map(provide => ({ provide, useValue: {} })),
    });
    let width = 390;
    spyOn(window, "matchMedia").and.callFake(() => ({ matches: width >= 960 } as MediaQueryList));
    const page = TestBed.runInInjectionContext(() => new MainLayoutPage());
    page.onResize();
    page.toggleMenu();
    for (width of [390, 360, 768]) {
      page.onResize();
      expect(page.menuOpen()).withContext(String(width)).toBeTrue();
    }
    width = 1024;
    page.onResize();
    expect(page.menuOpen()).toBeTrue();
    page.toggleMenu();
    width = 1440;
    page.onResize();
    expect(page.menuOpen()).toBeFalse();
    width = 390;
    page.onResize();
    expect(page.menuOpen()).toBeFalse();
  });
});
