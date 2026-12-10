import { Injectable, signal } from '@angular/core';

export interface PageChrome {
  title: string; subtitle: string; icon: string; action?: { label: string; icon: string; run: () => void };
  /** Cycle and agent row on phones; work lists hide it there to show more requests. */
  contextOnPhone?: boolean;
}

// The module header (title, subtitle and primary action) is drawn by the shell above the tabs; each page declares it.
@Injectable({ providedIn: 'root' })
export class OpsChrome {
  readonly page = signal<PageChrome | null>(null);
  set(page: PageChrome) { this.page.set(page); }
}
