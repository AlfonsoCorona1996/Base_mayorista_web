import { TestBed } from "@angular/core/testing";
import { BusinessScopeService } from "./business-scope.service";
import { NormalizedListingsService, type NormalizedListingDoc } from "./normalized-listings.service";

describe("Caché de fichas validadas", () => {
  const page = (id: string) => ({
    docs: [{ normalized_id: id } as NormalizedListingDoc],
    nextCursor: null,
  });

  for (const scope of ["bm", undefined] as const) {
    it("una consulta anterior no sobrescribe fichas tras invalidar " + (scope ?? "todos los negocios"), async () => {
      TestBed.configureTestingModule({ providers: [
        { provide: BusinessScopeService, useValue: { availableBusinessIds: () => ["bm"] } },
      ] });
      const service = TestBed.inject(NormalizedListingsService);
      let finish!: (result: ReturnType<typeof page>) => void;
      const pending = new Promise<ReturnType<typeof page>>(resolve => { finish = resolve; });
      const read = spyOn<any>(service, "listValidatedForBusiness").and.returnValues(
        pending, Promise.resolve(page("vigente")),
      );
      const first = service.loadAllValidated("bm");
      const parallel = service.loadAllValidated("bm");
      expect(read).toHaveBeenCalledTimes(1);
      service.invalidateAllValidated(scope);
      const current = await service.loadAllValidated("bm");
      finish(page("anterior"));
      expect(current[0].normalized_id).toBe("vigente");
      expect(await first).toBe(current);
      expect(await parallel).toBe(current);
      expect(await service.loadAllValidated("bm")).toBe(current);
      expect(read).toHaveBeenCalledTimes(2);
    });
  }
});
