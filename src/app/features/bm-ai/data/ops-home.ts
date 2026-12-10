import { Injectable, inject, signal, untracked } from '@angular/core';
import { OpsApi, failure } from './ops-api';
import { Home } from './ops-models';

// Operational summary shared by the shell (tab badges, cycle) and the home screen.
@Injectable({ providedIn: 'root' })
export class OpsHome {
  private readonly api = inject(OpsApi);
  readonly data = signal<Home | null>(null);
  readonly error = signal('');
  readonly loading = signal(false);
  private inflight = false;

  /** Safe to call from an effect: it never makes the caller depend on the summary it writes. */
  load() {
    if (this.inflight) return;
    this.inflight = true;
    this.loading.set(!untracked(this.data));
    this.api.home().subscribe({
      next: h => { this.data.set(h); this.error.set(''); this.loading.set(false); this.inflight = false; },
      error: e => { this.error.set(failure(e).message); this.loading.set(false); this.inflight = false; },
    });
  }
}
