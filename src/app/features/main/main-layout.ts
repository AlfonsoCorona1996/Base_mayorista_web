import { Component, HostListener, computed, inject, signal, ChangeDetectionStrategy, DestroyRef } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from "@angular/router";
import { filter } from "rxjs";
import { ObserverAccess } from "../../core/observer-access";
import { AuthService } from "../../core/auth.service";
import { AccessService, AppPermission } from "../../core/access.service";
import { AuditService } from "../../core/audit.service";
import { ImpersonationService } from "../../core/impersonation.service";
import { AuthzService } from "../../core/authz.service";
import { BusinessScopeService } from "../../core/business-scope.service";
import { BusinessScope } from "../../core/rbac.constants";
import { CatalogImportJobsService } from "../../core/catalog-import-jobs.service";
import { AppVersionService } from "../../core/app-version.service";

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  selector: "app-main-layout",
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: "./main-layout.html",
  styleUrl: "./main-layout.css",
})
export default class MainLayoutPage {
  menuOpen = signal(false);
  openGroups = signal<Record<string, boolean>>(this.loadGroupState());
  currentUrl = signal("");

  readonly observerAccess = inject(ObserverAccess);
  private auth = inject(AuthService);
  private router = inject(Router);
  access = inject(AccessService);
  private audit = inject(AuditService);
  private authz = inject(AuthzService);
  businessScope = inject(BusinessScopeService);
  importJobs = inject(CatalogImportJobsService);
  versionInfo = inject(AppVersionService);
  private impersonation = inject(ImpersonationService);
  private destroyRef = inject(DestroyRef);

  isImpersonating = computed(() => this.authz.isRealSuperAdmin() && this.impersonation.snapshotSig() !== null);
  impersonatedName = computed(() => this.impersonation.snapshotSig()?.displayName || "Usuario");
  allowsCombinedBusinessScope = computed(() => !this.currentUrl().includes("/administracion"));

  ngOnInit() {
    this.currentUrl.set(this.router.url);
    this.ensureSingleAdministrationBusiness();
    this.syncMenuForViewport();
    this.versionInfo.load();
    this.access
      .refreshProfile()
      .finally(() => {
        this.ensureSingleAdministrationBusiness();
        this.importJobs.watch();
      })
      .catch(() => null);
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((event) => {
        const nav = event as NavigationEnd;
        this.currentUrl.set(nav.urlAfterRedirects);
        this.ensureSingleAdministrationBusiness();
        this.audit.log("VIEW_ROUTE", { url: nav.urlAfterRedirects }).catch(() => null);
      });
  }

  @HostListener("window:resize")
  onResize() {
    this.syncMenuForViewport();
  }

  toggleMenu() {
    this.menuOpen.set(!this.menuOpen());
  }

  toggleGroup(groupId: string) {
    this.openGroups.update((current) => ({
      ...current,
      [groupId]: !current[groupId],
    }));
    this.persistGroupState();
  }

  isGroupOpen(groupId: string): boolean {
    return Boolean(this.openGroups()[groupId]);
  }

  closeMenu() {
    if (!this.isDesktopViewport()) {
      this.menuOpen.set(false);
    }
  }

  async logout() {
    await this.auth.logout();
    this.impersonation.stop();
    this.menuOpen.set(false);
    await this.router.navigateByUrl("/login");
  }

  exitImpersonation() {
    this.impersonation.stop();
  }

  can(permission: AppPermission): boolean {
    return this.access.can(permission);
  }

  userInitials(): string {
    const raw = this.access.displayName().trim();
    if (!raw) return "US";
    const parts = raw.split(/\s+/).filter(Boolean).slice(0, 2);
    return parts.map((part) => part[0]?.toUpperCase() ?? "").join("") || "US";
  }

  roleLabel(): string {
    const role = this.access.profile()?.role;
    if (!role) return "Sin rol";
    if (role === "super_admin") return "Super admin";
    if (role === "administrativo") return "Administrativo";
    if (role === "operativo") return "Operativo";
    if (role === "repartidor") return "Repartidor";
    if (role === "durango_operativo") return "Durango operativo";
    return "Administrador";
  }

  setBusinessScope(scope: BusinessScope): void {
    if (scope === "both" && !this.allowsCombinedBusinessScope()) return;
    this.businessScope.setScope(scope);
  }

  private ensureSingleAdministrationBusiness(): void {
    if (this.allowsCombinedBusinessScope() || this.businessScope.scope() !== "both") return;
    this.businessScope.setScope(this.businessScope.availableBusinessIds()[0] || "bm");
  }

  private desktopLayout?: boolean;

  private syncMenuForViewport() {
    // Teclado y barras del navegador cambian el alto sin cambiar de diseño.
    const desktop = this.isDesktopViewport();
    if (desktop === this.desktopLayout) return;
    this.desktopLayout = desktop;
    this.menuOpen.set(desktop);
  }

  private isDesktopViewport(): boolean {
    if (typeof window === "undefined") return true;
    return window.matchMedia("(min-width: 960px)").matches;
  }

  private loadGroupState(): Record<string, boolean> {
    const fallback = { operaciones: true, logistica: true, catalogo: true, finanzas: true, configuracion: true };
    if (typeof window === "undefined") {
      return fallback;
    }

    try {
      const raw = window.localStorage.getItem("panel.menu.groups");
      if (!raw) return fallback;
      const parsed = JSON.parse(raw) as Record<string, boolean>;
      return {
        operaciones: Boolean(parsed["operaciones"] ?? parsed["operacion"]),
        logistica: Boolean(parsed["logistica"] ?? parsed["clientes"]),
        catalogo: Boolean(parsed["catalogo"]),
        finanzas: Boolean(parsed["finanzas"] ?? parsed["administracion"]),
        configuracion: Boolean(parsed["configuracion"] ?? parsed["seguridad"]),
      };
    } catch {
      return fallback;
    }
  }

  private persistGroupState() {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("panel.menu.groups", JSON.stringify(this.openGroups()));
  }
}
