import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ImageZoomViewerComponent } from '../../shared/components/image-zoom-viewer/image-zoom-viewer.component';
import { Detail, Fields, Item, Kind, ObserverApi, Publication, Review, errorText, label } from './observer-api';

@Component({
  selector: 'app-evidence-photo', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ImageZoomViewerComponent], styleUrl: './observer.css',
  template: `@if (url(); as src) {
    <button type="button" class="thumb" (click)="zoom.set(true)" [attr.aria-label]="'Ampliar fotografía de ' + name()">
      <img [src]="src" [alt]="'Fotografía de ' + name()" /></button>
    @if (zoom()) { <app-image-zoom-viewer [images]="[src]" [label]="name()" (closed)="zoom.set(false)" /> }
  } @else if (failed()) { <button type="button" (click)="load()">Reintentar fotografía</button> }
    @else { <p role="status">Cargando fotografía…</p> }`,
})
export class EvidencePhoto {
  readonly kind = input.required<Kind>();
  readonly item = input.required<string>();
  readonly message = input.required<string>();
  readonly name = input.required<string>();
  private readonly api = inject(ObserverApi);
  private readonly destroy = inject(DestroyRef);
  readonly url = signal('');
  readonly zoom = signal(false);
  readonly failed = signal(false);
  ngOnInit() { this.load(); }
  load() {
    this.failed.set(false);
    this.api.photo(this.kind(), this.item(), this.message()).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: blob => this.url.set(URL.createObjectURL(blob)), error: () => this.failed.set(true),
    });
  }
  ngOnDestroy() { if (this.url()) URL.revokeObjectURL(this.url()); }
}

@Component({
  selector: 'app-review-panel', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, FormsModule, EvidencePhoto], templateUrl: './review-panel.html', styleUrl: './observer.css',
})
export class ReviewPanel {
  readonly kind = input.required<Kind>();
  readonly item = input.required<Item>();
  readonly publications = input.required<Publication[]>();
  readonly saved = output<number>();
  private readonly api = inject(ObserverApi);
  private readonly destroy = inject(DestroyRef);
  readonly data = signal<Detail | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly stale = signal(false);
  readonly label = label;
  choices: Record<string, boolean | null> = {};
  acknowledged: Record<string, boolean> = {};
  fields: Fields | null = null;
  product = '';
  note = '';
  private lastAttempt?: { json: string; key: string };

  ngOnInit() { this.load(); }
  load() {
    this.busy.set(true);
    this.error.set('');
    this.api.detail(this.kind(), this.item().id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: d => {
        this.choices = Object.fromEntries([...d.evidence.map(e => [e.id, e.include]), ...d.events.map(e => [e.id, e.apply])]);
        this.acknowledged = {};
        this.fields = d.fields ? { ...d.fields } : null;
        const product = d.fields?.product;
        this.product = product ? ('publication_id' in product ? product.publication_id : product.provisional_id) : '';
        this.note = '';
        this.data.set(d); this.stale.set(false); this.busy.set(false);
      },
      error: err => { this.error.set(errorText(err)); this.busy.set(false); },
    });
  }
  save(decision: Review['decision']) {
    const d = this.data();
    if (!d || this.busy() || this.stale()) return;
    const fields = this.fields ? { ...this.fields, product: !this.product ? null : this.product === d.provisional ?
      { provisional_id: this.product } : { publication_id: this.product } } : null;
    if (fields) {
      fields.client = fields.client?.trim() || null;
      if (fields.client !== d.fields?.client) fields.client_id = null;
      fields.color = fields.color?.trim() || null;
      fields.size = fields.size?.trim() || null;
    }
    const body: Review = { revision: d.revision, decision, choices: this.choices, fields,
      acknowledged: Object.keys(this.acknowledged).filter(k => this.acknowledged[k]), note: this.note.trim() };
    const json = JSON.stringify(body);
    if (json !== this.lastAttempt?.json) this.lastAttempt = { json, key: crypto.randomUUID() };
    this.busy.set(true); this.error.set('');
    this.api.review(this.kind(), this.item().id, body, this.lastAttempt!.key).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: result => this.saved.emit(result.reviewId),
      error: err => {
        this.error.set(errorText(err));
        this.stale.set(err instanceof HttpErrorResponse && err.status === 409);
        const required: unknown = err instanceof HttpErrorResponse ? err.error?.requiredContradictions : null;
        if (Array.isArray(required) && required.every((code): code is string => typeof code === 'string')) {
          this.data.set({ ...d, contradictions: required });
          this.acknowledged = Object.fromEntries(required.map(code => [code, this.acknowledged[code] ?? false]));
          this.error.set('La selección cambió las contradicciones. Revisa las indicadas y vuelve a confirmar.');
        }
        this.busy.set(false);
      },
    });
  }
}
