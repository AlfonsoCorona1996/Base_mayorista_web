import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { firstValueFrom, timeout } from 'rxjs';
import { OpsApi } from '../data/ops-api';
import { OpsChrome } from '../data/ops-chrome';
import { OpsPhotos } from '../data/ops-runtime';
import { Line } from '../data/ops-models';
import { display, group, Group, lastDays, Mode, prepare, readLines } from '../data/preparation';
import { BmGallery } from '../ui/gallery';
import { BmPhoto } from '../ui/photo';

@Component({
  standalone: true, selector: 'bm-preparation', changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BmPhoto, BmGallery],
  templateUrl: './preparation.html', styleUrls: ['../ui/bm-base.css', './preparation.css']
})
export class PreparationPage {
  private readonly api = inject(OpsApi);
  private readonly destroy = inject(DestroyRef);
  private readonly photos = inject(OpsPhotos);
  readonly range = signal(lastDays(7));
  readonly valid = computed(() => {
    const {start, end} = this.range();
    return !!start && !!end && start <= end;
  });
  readonly lines = signal<Line[] | null>(null);
  readonly mode = signal<Mode>('client');
  readonly gallery = signal<string[] | null>(null);
  readonly loading = signal('');
  readonly exporting = signal(false);
  readonly message = signal('');
  readonly limit = signal(25);
  readonly query = signal('');
  readonly display = display;
  readonly report = computed(() => prepare(this.lines() ?? [], this.range().start, this.range().end));
  readonly clients = computed(() => group(this.report().rows, 'client'));
  readonly labels = computed(() => this.clients().filter(c => c.label));
  readonly products = computed(() => group(this.report().rows, 'product'));
  readonly groups = computed(() => this.mode() === 'client' ? this.clients() : this.products());
  readonly visible = computed(() => {
    const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const q = fold(this.query().trim());
    return this.groups().filter(g => fold(g.title).includes(q));
  });

  constructor() {
    inject(OpsChrome).set({title:'Preparación', subtitle:'Solicitudes por fecha', icon:'inventory_2', contextOnPhone:false});
  }

  reset() { this.query.set(''); this.limit.set(25); this.message.set(''); }
  quick(n: number) { this.range.set(lastDays(n)); this.reset(); }
  change(field: 'start' | 'end', value: string) {
    this.range.update(r => ({ ...r, [field]: value }));
    this.reset();
  }

  async load() {
    if (!this.valid() || this.loading()) return;
    this.reset();
    this.lines.set(null);
    try {
      this.lines.set(await readLines(offset => {
        this.loading.set(offset ? 'Leyendo solicitudes… ' + offset : 'Leyendo solicitudes…');
        return firstValueFrom(this.api.lines({state:'all', offset, limit:100}).pipe(
          timeout(20000), takeUntilDestroyed(this.destroy)));
      }));
    } catch {
      this.message.set('No se pudo obtener una lista completa y estable. Vuelve a generar el reporte.');
    } finally { this.loading.set(''); }
  }

  async download(kind: Mode | 'labels', single?: Group) {
    if (!this.valid() || this.exporting()) return;
    const groups = single ? [single] : kind === 'labels' ? this.labels() : this.groups();
    const {start, end} = this.range();
    this.exporting.set(true);
    this.message.set('Generando PDF…');
    try {
      const { makePdf } = await import('../data/preparation-pdf');
      const result = await makePdf(kind, groups, display(start) + ' al ' + display(end), sha => this.photos.url(sha));
      if (this.destroy.destroyed) return;
      const a = document.createElement('a');
      const url = URL.createObjectURL(new Blob([new Uint8Array(result.bytes)], {type:'application/pdf'}));
      a.href = url;
      const name = {client:'clientas', product:'prendas', labels:'etiquetas'}[kind];
      a.download = 'BM-' + name + '-' + start + '-' + end + (single ? '-' + single.ref : '') + '.pdf';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      this.message.set(result.missing ? 'PDF generado con ' + result.missing + ' renglones sin foto.' : 'PDF generado.');
    } catch {
      this.message.set('No se pudo generar el PDF. Intenta de nuevo o selecciona menos días.');
    } finally { this.exporting.set(false); }
  }
}
