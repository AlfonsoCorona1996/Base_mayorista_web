import { SwUpdate } from "@angular/service-worker";
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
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
