import { salesNoteLogoUrl, salesNoteOrderDate } from "./sales-note-render.service";

describe("salesNoteLogoUrl", () => {
  it("uses the Catalogo logo for Catalogo sales notes", () => {
    expect(salesNoteLogoUrl("catalogo")).toBe("/logo%20catalogo.png");
  });

  it("keeps the Base Mayorista logo for BM and legacy notes", () => {
    expect(salesNoteLogoUrl("bm")).toBe("/BaseMayoristaLogo.png");
    expect(salesNoteLogoUrl(undefined)).toBe("/BaseMayoristaLogo.png");
  });
});

describe("salesNoteOrderDate", () => {
  it("uses the creation day in Guadalajara even after UTC midnight", () => {
    expect(salesNoteOrderDate({ created_at: "2026-12-25T03:30:00Z" })).toBe("24 de diciembre de 2026");
  });

  it("preserves calendar dates without a time", () => {
    expect(salesNoteOrderDate({ created_at: "2026-12-25" })).toBe("25 de diciembre de 2026");
  });

  it("does not print a synthetic timestamp or an invalid date", () => {
    expect(salesNoteOrderDate({ created_at: "2026-12-25", audit_created_at: null })).toBe("Fecha no disponible");
    expect(salesNoteOrderDate({ created_at: "invalid" })).toBe("Fecha no disponible");
  });
});
