import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { AuthService } from "../../core/auth.service";
import { NormalizedListingsService } from "../../core/normalized-listings.service";
import Inbox from "./inbox";

describe("Inbox", () => {
  let component: Inbox;
  let fixture: ComponentFixture<Inbox>;

  // El constructor llama reload(), así que el servicio tiene que responder algo
  // antes de crear el componente.
  const listingsMock = {
    listNeedsReview: jasmine.createSpy("listNeedsReview").and.resolveTo({ docs: [], nextCursor: undefined }),
  };

  const authMock = {
    logout: jasmine.createSpy("logout").and.resolveTo(undefined),
  };

  const routerMock = {
    navigateByUrl: jasmine.createSpy("navigateByUrl").and.resolveTo(true),
  };

  beforeEach(async () => {
    listingsMock.listNeedsReview.calls.reset();
    authMock.logout.calls.reset();
    routerMock.navigateByUrl.calls.reset();

    await TestBed.configureTestingModule({
      imports: [Inbox],
      providers: [
        { provide: AuthService, useValue: authMock },
        { provide: Router, useValue: routerMock },
        { provide: NormalizedListingsService, useValue: listingsMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(Inbox);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it("should create", () => {
    expect(component).toBeTruthy();
  });

  it("pide la primera página de pendientes al abrirse", () => {
    expect(listingsMock.listNeedsReview).toHaveBeenCalledWith(25);
  });

  it("libera una carga atascada, permite reintentar e ignora la respuesta tardía", async () => {
    await fixture.whenStable();
    let finish!: (value: unknown) => void;
    listingsMock.listNeedsReview.and.returnValue(new Promise(resolve => { finish = resolve; }));
    jasmine.clock().install();
    try {
      const first = component.reload();
      await component.reload();
      expect(listingsMock.listNeedsReview).toHaveBeenCalledTimes(2);
      jasmine.clock().tick(15001);
      await first;
      expect(component.loading()).toBeFalse();
      expect(component.error()).toContain("tardó");
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).not.toContain("No hay pendientes");
      expect(fixture.nativeElement.textContent).toContain("Reintentar");
      listingsMock.listNeedsReview.and.resolveTo({ docs: [], nextCursor: undefined });
      await component.reload();
      finish({ docs: [{ id: "obsoleto" }] });
      await Promise.resolve();
      expect(component.rows()).toEqual([]);
      expect(component.error()).toBeNull();
    } finally {
      jasmine.clock().uninstall();
      listingsMock.listNeedsReview.and.resolveTo({ docs: [], nextCursor: undefined });
    }
  });
});
