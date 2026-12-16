import { DestroyRef, Injectable, InjectionToken, NgZone, inject, signal } from '@angular/core';
import { AuthService } from '../../../core/auth.service';
import { BusinessScopeService } from '../../../core/business-scope.service';
import { firstValueFrom } from 'rxjs';
import { OpsApi } from './ops-api';
import { AgentStatus } from './ops-models';

/** Identity of the session that may see the photos: the user and the business. */
export const OPS_SESSION_KEY = new InjectionToken<() => string>('OPS_SESSION_KEY', { providedIn: 'root', factory: () => {
  const auth = inject(AuthService);
  const scope = inject(BusinessScopeService);
  return () => `${auth.uid() ?? ''}|${scope.scope()}`;
} });

// Photos are content-addressed (SHA-256) and served only to an authorized session, so they cannot be <img src>
// URLs: they are fetched with the session headers and kept as object URLs. At most four downloads run at once;
// the cache keeps the most recent 240 images and revokes the rest.
@Injectable({ providedIn: 'root' })
export class OpsPhotos {
  private readonly api = inject(OpsApi);
  private readonly session = inject(OPS_SESSION_KEY);
  private sessionKey: string | null = null;
  private readonly cache = new Map<string, Promise<string>>();
  private readonly queue: (() => void)[] = [];
  private active = 0;
  private readonly max = 240;

  url(sha: string, size: 'thumb' | 'full' = 'thumb'): Promise<string> {
    // Another user or business must never reuse images loaded for the previous session.
    const session = this.session();
    if (session !== this.sessionKey) { this.clear(); this.sessionKey = session; }
    const key = sha + ':' + size;
    const hit = this.cache.get(key);
    if (hit) { this.cache.delete(key); this.cache.set(key, hit); return hit; }
    const job = this.slot().then(() => firstValueFrom(this.api.photo(sha, size)))
      .then(blob => URL.createObjectURL(blob))
      .finally(() => this.release());
    job.catch(() => this.cache.delete(key));
    this.cache.set(key, job);
    this.trim();
    return job;
  }

  clear() {
    for (const job of this.cache.values()) job.then(url => URL.revokeObjectURL(url), () => undefined);
    this.cache.clear();
  }

  private slot(): Promise<void> {
    if (this.active < 4) { this.active++; return Promise.resolve(); }
    return new Promise(resolve => this.queue.push(() => { this.active++; resolve(); }));
  }
  private release() { this.active--; this.queue.shift()?.(); }
  private trim() {
    while (this.cache.size > this.max) {
      const [key, job] = this.cache.entries().next().value as [string, Promise<string>];
      this.cache.delete(key);
      job.then(url => URL.revokeObjectURL(url), () => undefined);
    }
  }
}

// Controlled polling of a tiny endpoint. Screens reload their own data only when the version changes, without
// skeletons and keeping filters and scroll. Polling pauses while the tab is hidden; nothing triggers inference.
@Injectable({ providedIn: 'root' })
export class OpsPulse {
  private readonly api = inject(OpsApi);
  private readonly zone = inject(NgZone);
  readonly version = signal<string | null>(null);
  readonly agent = signal<AgentStatus | null>(null);
  readonly online = signal(true);
  private timer: ReturnType<typeof setInterval> | null = null;
  private users = 0;

  start(destroy: DestroyRef, everyMs = 20_000) {
    this.users++;
    destroy.onDestroy(() => { if (--this.users === 0) this.stop(); });
    if (this.timer) return;
    const tick = () => { if (document.visibilityState === 'visible') this.check(); };
    this.zone.runOutsideAngular(() => { this.timer = setInterval(tick, everyMs); });
    document.addEventListener('visibilitychange', tick);
    this.check();
  }
  check() {
    this.api.pulse().subscribe({
      next: p => { this.online.set(true); this.agent.set(p.agent); if (p.version !== this.version()) this.version.set(p.version); },
      error: () => this.online.set(false),
    });
  }
  private stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}

// Last page of each list (per session and query), so returning to a section shows it at once while a silent
// refresh runs. Isolated per user and business like the photos; cleared when the session changes.
@Injectable({ providedIn: 'root' })
export class OpsCache {
  private readonly session = inject(OPS_SESSION_KEY);
  private sessionKey: string | null = null;
  private readonly entries = new Map<string, unknown>();
  get<T>(key: string): T | null { this.check(); return (this.entries.get(key) as T | undefined) ?? null; }
  set<T>(key: string, value: T) {
    this.check();
    this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > 40) this.entries.delete(this.entries.keys().next().value as string);
  }
  private check() {
    const session = this.session();
    if (session !== this.sessionKey) { this.entries.clear(); this.sessionKey = session; }
  }
}

export interface Toast { id: number; text: string; tone: 'ok' | 'error' | 'info'; action?: { label: string; run: () => void } }

// One polite live region for results; errors are assertive. A toast with an action (Deshacer) stays longer.
@Injectable({ providedIn: 'root' })
export class OpsFeedback {
  readonly toasts = signal<Toast[]>([]);
  private seq = 0;
  show(text: string, tone: Toast['tone'] = 'ok', action?: Toast['action']) {
    const toast: Toast = { id: ++this.seq, text, tone, action };
    this.toasts.update(list => [...list.slice(-2), toast]);
    setTimeout(() => this.dismiss(toast.id), action ? 8000 : tone === 'error' ? 7000 : 4000);
  }
  dismiss(id: number) { this.toasts.update(list => list.filter(t => t.id !== id)); }
}
