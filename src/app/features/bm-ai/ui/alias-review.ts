import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { OpsApi, failure } from '../data/ops-api';
import { OpsActions } from '../data/ops-actions';
import { AgePipe } from '../data/ops-format';
import { AliasProposal } from '../data/ops-models';
import { BmEmpty } from './states';

// Supervised learning of how each seller writes her clients' names. Every identification that used a different
// name proposes an alias for that seller; nothing is learned until a person approves it.
@Component({
  selector: 'bm-alias-review', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BmEmpty, AgePipe], styleUrls: ['./bm-base.css'],
  template: `
    <section class="aliases" aria-labelledby="alias-title">
      <header>
        <h2 id="alias-title" class="section-title">Nombres por aprender</h2>
        <p class="meta">Así escribió la vendedora el nombre de una clienta del directorio. Al aprobarlo, la próxima vez se reconocerá sola.</p>
      </header>
      @if (error()) {
        <bm-empty tone="error" icon="cloud_off" heading="No se pudieron cargar los nombres" [text]="error()" action="Reintentar" (act)="load()" />
      } @else if (items(); as list) {
        <ul class="list">
          @for (a of list; track a.id) {
            <li class="item">
              <div class="who">
                <p class="pair"><strong>«{{ a.alias }}»</strong> es <strong>{{ a.official ?? 'Clienta del directorio' }}</strong></p>
                <p class="meta">Escrito por {{ a.seller.name }}@if (a.recorded) { · {{ a.recorded | bmAge }} }</p>
              </div>
              <div class="actions">
                <button type="button" class="btn ok" [disabled]="busy().has(a.id)" (click)="decide(a, 'approve')"
                  [attr.aria-label]="'Aprobar «' + a.alias + '» para ' + a.seller.name">
                  <span class="icon" aria-hidden="true">check</span>Aprobar</button>
                <button type="button" class="btn ghost" [disabled]="busy().has(a.id)" (click)="decide(a, 'reject')"
                  [attr.aria-label]="'Descartar «' + a.alias + '»'">Descartar</button>
              </div>
            </li>
          } @empty {
            <li><bm-empty icon="task_alt" heading="Nada por aprender" text="Cuando identifiques una clienta escrita de otra forma, el nombre aparecerá aquí para aprobarlo." /></li>
          }
        </ul>
      } @else {
        <div class="skeleton" style="height: 120px" role="status" aria-label="Cargando nombres por aprender"></div>
      }
    </section>`,
  styles: [`
    .aliases { display: grid; gap: var(--ui-space-12); padding: var(--ui-space-16); background: var(--bm-surface);
      border: 1px solid var(--bm-line); border-radius: var(--ui-radius-lg); }
    header { display: grid; gap: 4px; }
    .list { display: grid; gap: var(--ui-space-8); }
    .item { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ui-space-8) var(--ui-space-16); padding: var(--ui-space-12);
      border: 1px solid var(--bm-line); border-radius: var(--ui-radius-md); }
    .pair { color: var(--bm-muted); }
    .pair strong { color: var(--bm-ink); }
    .who { flex: 1 1 240px; min-width: 0; display: grid; gap: 2px; overflow-wrap: anywhere; }
    .actions { display: flex; gap: var(--ui-space-8); flex: 1 1 auto; justify-content: flex-end; }
    .actions .btn { flex: 1 0 auto; }
    @media (min-width: 640px) { .actions .btn { flex: none; } }
  `],
})
export class BmAliasReview implements OnInit {
  readonly items = signal<AliasProposal[] | null>(null);
  readonly error = signal('');
  readonly busy = signal<ReadonlySet<string>>(new Set());
  private readonly api = inject(OpsApi);
  private readonly actions = inject(OpsActions);
  private readonly destroy = inject(DestroyRef);

  ngOnInit() { this.load(); }
  load() {
    this.error.set('');
    this.api.aliases().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: d => this.items.set(d.items), error: e => this.error.set(failure(e).message),
    });
  }
  async decide(a: AliasProposal, decision: 'approve' | 'reject') {
    const body = { proposal: a.id, decision };
    this.busy.set(new Set([...this.busy(), a.id]));
    try {
      await this.actions.run('alias:' + a.id, ['alias', body], key => firstValueFrom(this.api.decideAlias(body, key)),
        decision === 'approve' ? `Aprendido: «${a.alias}» es ${a.official ?? 'la clienta elegida'} para ${a.seller.name}.` : 'Nombre descartado.',
        () => this.load());
    } catch { /* The error was already shown. */ }
    finally { const next = new Set(this.busy()); next.delete(a.id); this.busy.set(next); }
  }
}
