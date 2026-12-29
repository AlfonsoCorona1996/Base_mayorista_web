import { HttpErrorResponse } from '@angular/common/http';
import { Type, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { ObserverAccess } from '../../core/observer-access';
import { OpsApi } from './data/ops-api';
import { OPS_SESSION_KEY, OpsFeedback, OpsPhotos } from './data/ops-runtime';
import { OpsActions } from './data/ops-actions';
import { formatCents, formatDay } from './data/ops-format';
import { Line } from './data/ops-models';
import { HomePage } from './pages/home';
import { BmAiShell } from './pages/shell';
import { RequestsPage } from './pages/requests';
import { CLIENTS, LINES, mockOpsApi } from './testing/ops-fixtures';
import { BmClientPicker } from './ui/client-picker';
import { BmIntakeTray } from './ui/intake-tray';
import { BmAliasReview } from './ui/alias-review';
import { BmPieces } from './ui/pieces';
import { BmPilotPanel } from './ui/pilot-panel';
import { DecisionIntent, BmRequestRow } from './ui/request-row';
import { toCents } from './ui/cost-editor';

const flush = () => new Promise(resolve => setTimeout(resolve));

describe('Base Mayorista AI V1', () => {
  describe('formato', () => {
    it('muestra pesos con centavos, fechas de calendario sin zona y lee importes', () => {
      expect(formatCents(27950)).toContain('279.50');
      expect(formatCents(null)).toBe('Sin costo');
      expect(formatDay('2026-12-15')).toBe('mar 15 dic');
      expect(toCents('279.50')).toBe(27950);
      expect(toCents('$1,250')).toBe(125000);
      expect(toCents('279,5')).toBe(27950);
      expect(toCents('doscientos')).toBeNull();
    });
  });

  describe('fila de solicitud', () => {
    function row(line: Line) {
      TestBed.configureTestingModule({ imports: [BmRequestRow], providers: [{ provide: OpsApi, useValue: mockOpsApi() }, { provide: OPS_SESSION_KEY, useValue: () => 'spec' }] });
      const fixture = TestBed.createComponent(BmRequestRow);
      fixture.componentRef.setInput('line', line);
      fixture.detectChanges();
      return fixture;
    }

    it('confirma con un toque las piezas en espera y conserva las ya decididas', () => {
      const fixture = row(LINES[0]); // 5 requested, 3 confirmed, 2 waiting
      const emitted: DecisionIntent[] = [];
      fixture.componentInstance.decided.subscribe(e => emitted.push(e));
      const [confirm, deny] = Array.from(fixture.nativeElement.querySelectorAll('button.decide')) as HTMLButtonElement[];
      expect(confirm.textContent).toContain('Confirmar 2');
      expect(confirm.getAttribute('aria-label')).toBe('Confirmar 2 restantes');
      confirm.click();
      deny.click();
      expect(emitted.map(e => [e.verb, e.confirmed, e.denied])).toEqual([['confirm', 5, 0], ['deny', 3, 2]]);
    });

    it('explica qué falta y ofrece asignar proveedor sin permitir decidir', () => {
      const fixture = row(LINES[3]);
      const root: HTMLElement = fixture.nativeElement;
      expect(root.querySelector('button.btn.ok, button.btn.no')).toBeNull();
      expect(root.textContent).toContain('Falta proveedor');
      expect(root.textContent).toContain('Asignar proveedor');
    });

    it('bloquea los botones mientras se guarda', () => {
      const fixture = row(LINES[1]);
      fixture.componentRef.setInput('busy', 'confirm');
      fixture.detectChanges();
      const buttons = Array.from(fixture.nativeElement.querySelectorAll('button.decide')) as HTMLButtonElement[];
      expect(buttons.every(b => b.disabled)).toBeTrue();
      expect(buttons[0].textContent).toContain('Guardando');
    });
  });

  it('la barra de piezas siempre dice los números, no solo colores', () => {
    TestBed.configureTestingModule({ imports: [BmPieces] });
    const fixture = TestBed.createComponent(BmPieces);
    fixture.componentRef.setInput('quantity', 5);
    fixture.componentRef.setInput('confirmed', 3);
    fixture.componentRef.setInput('denied', 1);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('3 confirmadas, 1 negada, 1 en espera de 5');
    expect(fixture.nativeElement.querySelectorAll('.pip').length).toBe(5);
  });

  describe('acciones auditadas', () => {
    it('evita doble envío y reutiliza la clave de idempotencia al reintentar la misma decisión', async () => {
      const keys: string[] = [];
      const pending = new Subject<never>();
      let call = 0;
      const api = { decide: (_d: unknown, key: string) => { keys.push(key); call++;
        return call === 1 ? pending.asObservable() : call === 2 ? throwError(() => new HttpErrorResponse({ status: 0 })) : of({ batch: 'b', seq: 1, replayed: false }); } };
      TestBed.configureTestingModule({ providers: [{ provide: OpsApi, useValue: api }] });
      const actions = TestBed.inject(OpsActions);
      const target = [{ line: LINES[1], confirmed: 2, denied: 0 }];
      const first = actions.decide(target, { reload: () => undefined });
      expect(actions.busy().get('r2')).toBe('other');
      expect(await actions.decide(target, { reload: () => undefined })).toBeFalse();
      pending.error(new HttpErrorResponse({ status: 0 }));
      expect(await first).toBeFalse();
      expect(await actions.decide(target, { reload: () => undefined })).toBeFalse();
      expect(await actions.decide(target, { reload: () => undefined })).toBeTrue();
      expect(keys.length).toBe(3);
      expect(new Set(keys).size).toBe(1);
      expect(actions.busy().size).toBe(0);
    });
  });

  it('el resumen se carga una vez aunque cada respuesta sea un objeto nuevo (sin bucle de peticiones)', async () => {
    const mock = mockOpsApi('empty');
    let calls = 0;
    const api = { ...mock, home: () => { calls++; return mock.home!(); } };
    TestBed.configureTestingModule({ imports: [BmAiShell], providers: [provideRouter([]), { provide: OpsApi, useValue: api }, { provide: OPS_SESSION_KEY, useValue: () => 'spec' },
      { provide: ObserverAccess, useValue: { state: signal('ready') } }] });
    const fixture = TestBed.createComponent(BmAiShell);
    for (let i = 0; i < 5; i++) { fixture.detectChanges(); await flush(); }
    const settled = calls;
    for (let i = 0; i < 10; i++) { fixture.detectChanges(); await flush(); }
    // First load plus one reload for the first pulse version; then it must stop.
    expect(settled).toBeLessThanOrEqual(2);
    expect(calls).toBe(settled);
  });

  it('abrir una solicitud no recarga la lista ni borra la selección', async () => {
    const mock = mockOpsApi();
    let calls = 0;
    const api = { ...mock, lines: (q: Record<string, string | number | null | undefined>) => { calls++; return mock.lines!(q); } };
    TestBed.configureTestingModule({ imports: [RequestsPage], providers: [provideRouter([]), { provide: OpsApi, useValue: api },
      { provide: OPS_SESSION_KEY, useValue: () => 'spec' }, { provide: ObserverAccess, useValue: { state: signal('ready') } }] });
    const fixture = TestBed.createComponent(RequestsPage);
    for (let i = 0; i < 4; i++) { fixture.detectChanges(); await flush(); }
    const page = fixture.componentInstance;
    const settled = calls;
    page.toggle('line_x');
    page.openLine(LINES[0].id);
    for (let i = 0; i < 4; i++) { fixture.detectChanges(); await flush(); }
    expect(calls).toBe(settled);
    expect(page.selected().has('line_x')).toBeTrue();
  });

  it('la bandeja lista solo excepciones que requieren a una persona; la cola del agente es una línea', async () => {
    TestBed.configureTestingModule({ imports: [BmIntakeTray], providers: [provideRouter([]), { provide: OpsApi, useValue: mockOpsApi() },
      { provide: OPS_SESSION_KEY, useValue: () => 'spec' }] });
    const fixture = TestBed.createComponent(BmIntakeTray);
    fixture.componentRef.setInput('kind', 'requests');
    for (let i = 0; i < 3; i++) { fixture.detectChanges(); await flush(); }
    expect(fixture.componentInstance.actionable().length).toBe(0);
    expect(fixture.componentInstance.queued()).toBe(1);
    expect(fixture.nativeElement.textContent).toContain('No cuentan como demanda');
    fixture.componentRef.setInput('kind', 'publications');
    for (let i = 0; i < 2; i++) { fixture.detectChanges(); await flush(); }
    expect(fixture.componentInstance.actionable().length).toBe(1);
    expect(fixture.nativeElement.textContent).toContain('Requiere tu revisión');
  });

  it('el panel del piloto muestra precisión evaluable, cobertura, errores, latencia y consumo, y se oculta sin métricas', async () => {
    TestBed.configureTestingModule({ imports: [BmPilotPanel], providers: [{ provide: OpsApi, useValue: mockOpsApi() }] });
    const fixture = TestBed.createComponent(BmPilotPanel);
    fixture.detectChanges(); await flush(); fixture.detectChanges();
    const text = fixture.nativeElement.textContent as string;
    for (const part of ['Piloto 2', 'Día 2 de 14', '83.3%', '95.8%', 'US$1.32', '7 min', '420 ms']) expect(text).toContain(part);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [BmPilotPanel], providers: [{ provide: OpsApi, useValue: mockOpsApi('empty') }] });
    const empty = TestBed.createComponent(BmPilotPanel);
    empty.detectChanges(); await flush(); empty.detectChanges();
    expect((empty.nativeElement.textContent as string).trim()).toBe('');
  });

  it('la decisión envía la versión, la revisión, el proveedor y el ciclo vistos', async () => {
    const sent: unknown[] = [];
    TestBed.configureTestingModule({ providers: [{ provide: OpsApi, useValue: { decide: (d: unknown) => { sent.push(d);
      return of({ batch: 'b', seq: 1, replayed: false, requests: ['r2'], notices: 0, withoutRecipient: 1 }); } } }] });
    const actions = TestBed.inject(OpsActions);
    await actions.decide([{ line: LINES[1], confirmed: 2, denied: 0 }], { reload: () => undefined });
    expect(sent[0]).toEqual([{ request: 'r2', confirmed: 2, denied: 0, version: 0, revision: 'rev-r2', supplier: 'sup_1', cycle: 'cyc_1' }]);
    // Without a seller the message never claims that a notice is ready.
    const toast = TestBed.inject(OpsFeedback).toasts().at(-1)!.text;
    expect(toast).toContain('Sin vendedora registrada: no se generó aviso');
    expect(toast).not.toContain('quedó listo');
  });

  it('las fotos cargadas para una sesión no se reutilizan con otro usuario o negocio', async () => {
    let session = 'u1|bm';
    let calls = 0;
    TestBed.configureTestingModule({ providers: [{ provide: OPS_SESSION_KEY, useValue: () => session },
      { provide: OpsApi, useValue: { photo: () => { calls++; return of(new Blob(['x'], { type: 'image/png' })); } } }] });
    const photos = TestBed.inject(OpsPhotos);
    await photos.url('a'.repeat(64));
    await photos.url('a'.repeat(64));
    expect(calls).toBe(1);
    session = 'u2|bm';
    await photos.url('a'.repeat(64));
    expect(calls).toBe(2);
  });

  it('una solicitud que cambió en el grupo después de decidir muestra la diferencia y ofrece revisar', () => {
    TestBed.configureTestingModule({ imports: [BmRequestRow], providers: [{ provide: OpsApi, useValue: mockOpsApi() }, { provide: OPS_SESSION_KEY, useValue: () => 'spec' }] });
    const fixture = TestBed.createComponent(BmRequestRow);
    fixture.componentRef.setInput('line', LINES[5]);
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Cambió en el grupo después de decidir: la interpretación, la talla');
    expect(text).toContain('Revisar y confirmar');
  });

  describe('clientas del directorio', () => {
    const r3 = LINES.find(l => l.id === 'r3')!;
    const r9 = LINES.find(l => l.id === 'r9')!;
    function rowOf(line: Line) {
      TestBed.configureTestingModule({ imports: [BmRequestRow], providers: [{ provide: OpsApi, useValue: mockOpsApi() }, { provide: OPS_SESSION_KEY, useValue: () => 'spec' }] });
      const fixture = TestBed.createComponent(BmRequestRow);
      fixture.componentRef.setInput('line', line);
      fixture.detectChanges();
      return fixture;
    }

    it('muestra el nombre oficial y conserva lo escrito en el chat', () => {
      const text = rowOf(r3).nativeElement.textContent as string;
      expect(text).toContain('María Fernanda de la Garza Villaseñor');
      expect(text).toContain('escrito: «Mafer»');
    });

    it('una clienta ambigua se resuelve con «Elegir clienta», sin decidir piezas', () => {
      const fixture = rowOf(r9);
      const root: HTMLElement = fixture.nativeElement;
      let asked = 0;
      fixture.componentInstance.identify.subscribe(() => asked++);
      expect(root.querySelector('button.btn.ok, button.btn.no')).toBeNull();
      const button = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.includes('Elegir clienta'));
      expect(button).toBeDefined();
      button!.click();
      expect(asked).toBe(1);
    });

    it('el selector envía la clienta elegida con la revisión vista, o conserva el nombre sin crear ficha', async () => {
      const bodies: unknown[] = [];
      const api = { ...mockOpsApi(), clients: () => of(CLIENTS),
        identifyClient: (_id: string, body: unknown) => { bodies.push(body); return of({ reviewId: 'identity-1' }); } };
      TestBed.configureTestingModule({ imports: [BmClientPicker], providers: [{ provide: OpsApi, useValue: api }, { provide: OPS_SESSION_KEY, useValue: () => 'spec' }] });
      const fixture = TestBed.createComponent(BmClientPicker);
      fixture.componentRef.setInput('line', r9);
      let done = 0;
      fixture.componentInstance.done.subscribe(() => done++);
      fixture.detectChanges();
      await flush(); fixture.detectChanges();
      const root: HTMLElement = fixture.nativeElement;
      const rows = Array.from(root.querySelectorAll<HTMLButtonElement>('button.row'));
      expect(rows.length).toBe(3);
      expect(root.textContent).toContain('Diminutivo y apellido');
      rows[0].click();
      await flush(); fixture.detectChanges();
      Array.from(root.querySelectorAll<HTMLButtonElement>('button.keep'))[0].click();
      await flush();
      expect(bodies).toEqual([
        { revision: 'rev-r9', client: 'Guadalupe Rentería Soto', client_id: 'cli_1' },
        { revision: 'rev-r9', client: 'Lupe', client_id: null },
      ]);
      expect(done).toBe(2);
    });

    it('los nombres por aprender se aprueban o descartan uno por uno', async () => {
      const decisions: unknown[] = [];
      const api = { ...mockOpsApi(), decideAlias: (body: unknown) => { decisions.push(body); return of({ batch: 'b', seq: 1, replayed: false }); } };
      TestBed.configureTestingModule({ imports: [BmAliasReview], providers: [{ provide: OpsApi, useValue: api }, { provide: OPS_SESSION_KEY, useValue: () => 'spec' }] });
      const fixture = TestBed.createComponent(BmAliasReview);
      fixture.detectChanges();
      await flush(); fixture.detectChanges();
      const root: HTMLElement = fixture.nativeElement;
      expect(root.textContent).toContain('«Mafer»');
      root.querySelector<HTMLButtonElement>('button.btn.ok')!.click();
      await flush();
      expect(decisions).toEqual([{ proposal: 'alias_1', decision: 'approve' }]);
    });
  });

  describe('pantallas en los cinco tamaños', () => {
    const sizes: [number, number][] = [[1440, 900], [1024, 768], [768, 1024], [390, 844], [360, 800]];
    function render(component: Type<unknown>) {
      TestBed.configureTestingModule({ imports: [component], providers: [provideRouter([]), { provide: OpsApi, useValue: mockOpsApi() }, { provide: OPS_SESSION_KEY, useValue: () => 'spec' },
        { provide: ObserverAccess, useValue: { state: signal('ready') } }] });
      const fixture = TestBed.createComponent(component);
      fixture.detectChanges();
      return fixture;
    }
    async function check(component: Type<unknown>) {
      const fixture = render(component);
      if (fixture.componentInstance instanceof RequestsPage) {
        fixture.componentInstance.filtersOpen.set(true);
        fixture.detectChanges();
      }
      await flush(); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      document.body.appendChild(host);
      try {
        for (const [width] of sizes) {
          host.style.display = 'block';
          host.style.width = width + 'px';
          const overflow = Array.from(host.querySelectorAll<HTMLElement>('*')).filter(el => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.right > host.getBoundingClientRect().right + 1 && getComputedStyle(el).position !== 'fixed' &&
              !el.closest('.kpis');
          });
          expect(overflow.map(el => el.className)).withContext(`desbordamiento a ${width}px`).toEqual([]);
          const small = Array.from(host.querySelectorAll<HTMLElement>('button, a')).filter(el => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.height < 40 || r.width < 40) && !el.classList.contains('title') && !el.classList.contains('prod-title') &&
              !el.classList.contains('chip-x');
          });
          expect(small.map(el => `${el.className}|${el.textContent?.trim()}|${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`))
            .withContext(`áreas táctiles a ${width}px`).toEqual([]);
        }
      } finally { host.remove(); }
    }
    it('inicio sin desbordamiento ni controles pequeños', async () => { await check(HomePage); });
    it('solicitudes sin desbordamiento ni controles pequeños', async () => { await check(RequestsPage); });
  });
});
