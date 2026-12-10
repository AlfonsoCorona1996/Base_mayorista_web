import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { OpsApi, failure, newKey } from './ops-api';
import { Decision, Line } from './ops-models';
import { OpsFeedback, OpsPulse } from './ops-runtime';
import { pieces } from './ops-format';

// Shared write flows. A row is locked while its write is in flight (no double taps), the same Idempotency-Key is
// reused if the person retries the same intent, nothing is shown as saved until the server answers, and every
// decision offers "Deshacer", which is itself an audited decision.
@Injectable({ providedIn: 'root' })
export class OpsActions {
  private readonly api = inject(OpsApi);
  private readonly feedback = inject(OpsFeedback);
  private readonly pulse = inject(OpsPulse);
  readonly busy = signal<ReadonlyMap<string, 'confirm' | 'deny' | 'other'>>(new Map());
  private readonly keys = new Map<string, string>();

  private keyFor(intent: unknown) {
    const id = JSON.stringify(intent);
    if (!this.keys.has(id)) this.keys.set(id, newKey());
    return { key: this.keys.get(id)!, done: () => this.keys.delete(id) };
  }
  private lock(ids: string[], kind: 'confirm' | 'deny' | 'other') {
    const map = new Map(this.busy());
    ids.forEach(id => map.set(id, kind));
    this.busy.set(map);
    return () => { const next = new Map(this.busy()); ids.forEach(id => next.delete(id)); this.busy.set(next); };
  }

  /** Records absolute piece results. Returns true when the server confirmed the write. */
  async decide(lines: { line: Line; confirmed: number; denied: number }[], opts: { kind?: 'confirm' | 'deny' | 'other';
    note?: string | null; reload: () => void; undo?: boolean }): Promise<boolean> {
    const fresh = lines.filter(x => !this.busy().has(x.line.id));
    if (!fresh.length) return false;
    const decisions: Decision[] = fresh.map(x => ({ request: x.line.id, confirmed: x.confirmed, denied: x.denied, version: x.line.version }));
    const intent = this.keyFor(['decide', decisions]);
    const unlock = this.lock(fresh.map(x => x.line.id), opts.kind ?? 'other');
    try {
      await firstValueFrom(this.api.decide(decisions, intent.key, opts.note ?? null));
      intent.done();
      if (!opts.undo) {
        const confirmed = fresh.reduce((n, x) => n + x.confirmed - x.line.confirmed, 0);
        const denied = fresh.reduce((n, x) => n + x.denied - x.line.denied, 0);
        const text = [confirmed > 0 ? `${pieces(confirmed)} confirmada${confirmed === 1 ? '' : 's'}` : '',
          denied > 0 ? `${pieces(denied)} negada${denied === 1 ? '' : 's'}` : ''].filter(Boolean).join(' y ') || 'Resultado actualizado';
        const previous = fresh.map(x => ({ line: { ...x.line, version: x.line.version + 1 }, confirmed: x.line.confirmed, denied: x.line.denied }));
        this.feedback.show(text + '. El aviso a la vendedora quedó listo.', 'ok', { label: 'Deshacer', run: () =>
          void this.decide(previous, { reload: opts.reload, undo: true, note: 'Deshecho desde la confirmación' }) });
      } else this.feedback.show('Se restauró el resultado anterior.', 'info');
      return true;
    } catch (error) {
      const f = failure(error);
      if (f.conflict || f.status === 422) intent.done();
      this.feedback.show(f.message, 'error');
      if (f.conflict) this.pulse.check();
      return false;
    } finally {
      unlock();
      opts.reload();
    }
  }

  /** Runs any other audited write with the same guarantees. */
  async run<T>(id: string, intent: unknown, call: (key: string) => Promise<T>, ok: string | null, reload: () => void): Promise<T | null> {
    if (this.busy().has(id)) return null;
    const k = this.keyFor(intent);
    const unlock = this.lock([id], 'other');
    try {
      const result = await call(k.key);
      k.done();
      if (ok) this.feedback.show(ok, 'ok');
      return result;
    } catch (error) {
      const f = failure(error);
      if (f.status >= 400 && f.status < 500) k.done();
      this.feedback.show(f.message, 'error');
      throw f;
    } finally {
      unlock();
      reload();
    }
  }
}
