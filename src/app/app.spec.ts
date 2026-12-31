import { SwUpdate } from "@angular/service-worker";
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { App } from './app';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  it("al volver comprueba actualizaciones sin recargar y libera el listener", async () => {
    const checkForUpdate = jasmine.createSpy("checkForUpdate").and.resolveTo(true);
    TestBed.overrideProvider(SwUpdate, { useValue: { isEnabled: true, checkForUpdate } });
    const visibility = spyOnProperty(document, "visibilityState", "get").and.returnValue("hidden");
    const fixture = TestBed.createComponent(App);
    const change = () => document.dispatchEvent(new Event("visibilitychange"));
    change();
    expect(checkForUpdate).not.toHaveBeenCalled();
    visibility.and.returnValue("visible");
    change();
    await Promise.resolve();
    change();
    expect(checkForUpdate).toHaveBeenCalledTimes(1);
    fixture.destroy();
    change();
    expect(checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('monta el router-outlet donde se dibujan las páginas', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    // La raíz solo enruta: no tiene contenido propio que verificar.
    expect(compiled.querySelector('router-outlet')).not.toBeNull();
  });
});

describe("FIX 19 · recuperación al iniciar", () => {
  let shell: HTMLElement;
  let notice: HTMLElement;
  beforeEach(() => {
    shell = document.createElement("div");
    shell.id = "app-shell-skeleton";
    notice = document.createElement("section");
    notice.id = "boot-recovery";
    notice.hidden = true;
    notice.append(document.createElement("p"));
    document.body.append(shell, notice);
  });
  afterEach(() => { shell.remove(); notice.remove(); });

  it("mantiene el reintento visible cuando falla el guard inicial", async () => {
    TestBed.configureTestingModule({providers: [provideRouter([
      { path: "fail", component: App, canActivate: [() => { throw new Error("simulado"); }] },
    ])]});
    TestBed.createComponent(App);
    await expectAsync(TestBed.inject(Router).navigateByUrl("/fail")).toBeRejected();
    expect(notice.hidden).toBeFalse();
    expect(notice.textContent).toContain("No se pudo abrir");
    expect(shell.classList.contains("is-leaving")).toBeFalse();
  });

  it("retira el aviso cuando termina una navegación con redirección", async () => {
    TestBed.configureTestingModule({providers: [provideRouter([
      { path: "start", component: App, canActivate: [() => TestBed.inject(Router).parseUrl("/ok")] },
      { path: "ok", children: [] },
    ])]});
    TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl("/start");
    expect(notice.isConnected).toBeFalse();
    expect(shell.classList.contains("is-leaving")).toBeTrue();
  });
});
