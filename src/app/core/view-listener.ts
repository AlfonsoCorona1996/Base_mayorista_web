import type { DestroyRef } from "@angular/core";

// Permite pasar de lista a detalle sin volver a leer toda la colección.
const HANDOFF_MS = 5000;

export class ViewListener {
  private owners = new Set<DestroyRef>();
  private timer?: ReturnType<typeof setTimeout>;
  private unsubscribe?: () => void;
  private generation = 0;
  private session?: string;

  constructor(private readonly clearRows: () => void) {}

  watch(owner: DestroyRef, session: string, open: (
    current: () => boolean, failed: () => void,
  ) => () => void): void {
    if (owner.destroyed) return;
    if (this.session !== undefined && this.session !== session) this.stop();
    this.session = session;
    this.register(owner);
    if (this.unsubscribe) return;
    const token = ++this.generation;
    const current = () => this.generation === token;
    const unsubscribe = open(current, () => {
      if (!current()) return;
      // Firestore termina la escucha al informar un error. Permitir reintento.
      this.generation++;
      this.unsubscribe = undefined;
      this.clearRows();
    });
    if (current()) this.unsubscribe = unsubscribe;
    else unsubscribe();
  }

  // Mantener la referencia a la vista fuera de los callbacks de Firestore
  // y del temporizador, que pueden sobrevivir a la destrucción del componente.
  private register(owner: DestroyRef): void {
    clearTimeout(this.timer);
    if (this.owners.has(owner)) return;
    this.owners.add(owner);
    owner.onDestroy(() => this.release(owner));
  }

  private release(owner: DestroyRef): void {
    if (!this.owners.delete(owner) || this.owners.size) return;
    this.timer = setTimeout(() => this.stop(), HANDOFF_MS);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.generation++;
    this.owners.clear();
    this.session = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.clearRows();
  }
}
