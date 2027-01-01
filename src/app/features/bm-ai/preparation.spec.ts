import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PDFDocument } from 'pdf-lib';
import { of, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { ObserverApi } from '../observer-ai/observer-api';
import { IdentifyManyBody } from './data/ops-models';
import { OpsApi } from './data/ops-api';
import { Line, LinePage } from './data/ops-models';
import { OpsPhotos } from './data/ops-runtime';
import { group, pendingNames, prepare, readLines } from './data/preparation';
import { makePdf } from './data/preparation-pdf';
import { PreparationPage } from './pages/preparation';
import { CLIENTS, LINES, garmentSvg } from './testing/ops-fixtures';

describe('Preparación de solicitudes', () => {
  const start = '2026-12-24', end = '2026-12-30';
  const base = Date.parse(start + 'T06:00:00Z');
  const sample: Line[] = Array.from({length:5}, (_,i) => ({
    ...LINES[2], id:'s'+i, clientId:'c'+i, clientOfficial:'María '+i, createdAt:base
  }));
  const image = async () => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(garmentSvg('a1'));
  it('incluye ambos días locales y separa cerradas y sin fecha', () => {
    const rows = [base-1,base,base+7*86400000-1,base+7*86400000,null].map((createdAt,i) => ({...sample[i],createdAt}));
    const result = prepare([...rows,{...sample[0],state:'closed'}],start,end);
    expect(result.rows.map(r=>r.id)).toEqual(['s1','s2']);
    expect([result.closed,result.undated]).toEqual([1,1]);
  });
  it('cuadra cinco clientas con una prenda y una segunda prenda homónima', () => {
    const rows = prepare([...sample,{...sample[0],id:'extra',supplier:null,product:{...sample[0].product!,id:'extra'}}],start,end).rows;
    expect(group(rows,'client').length).toBe(5);
    expect(group(rows,'product').map(g=>g.total).sort()).toEqual([1,5]);
    expect(rows[5].supplier).toContain('Sin proveedor');
  });
  it('no junta nombres ambiguos ni les asigna etiqueta', () => {
    const rows = prepare(sample.map(l=>({...l,clientResolution:'ambiguous',clientOfficial:'María'})),start,end).rows;
    const groups = group(rows,'client');
    expect(groups.length).toBe(5);
    expect(groups.some(g=>g.label)).toBeFalse();
  });
  it('solo da etiqueta a una ficha verificada con nombre oficial', () => {
    const label = (change: object) => {
      const [g] = group(prepare([{...sample[0],client:'la güera',...change} as Line],start,end).rows,'client');
      return g.label ? g.title : null;
    };
    for (const clientResolution of ['directory','human_review','memory']) expect(label({clientResolution})).toBe('María 0');
    for (const clientResolution of [null,undefined,'model_proposed','ambiguous','unresolved','valor_nuevo'])
      expect(label({clientResolution})).withContext(String(clientResolution)).toBeNull();
    for (const clientOfficial of [null,undefined,'','  ']) expect(label({clientOfficial})).toBeNull();
    expect(label({clientId:null})).toBeNull();
  });
  it('conserva en el reporte la solicitud sin nombre oficial', () => {
    const rows = prepare([sample[0],{...sample[0],id:'sin',client:'la güera',clientOfficial:null}],start,end).rows;
    expect(group(rows,'client').map(g => [g.title,g.label])).toEqual([['la güera',false],['María 0',true]]);
  });
  it('lee hasta el final y rechaza páginas duplicadas, incompletas o modificadas', async () => {
    const page = (offset:number) => ({items:sample.slice(offset,offset+3),next:offset ? null : 3,total:5,version:'1'} as LinePage);
    expect(await readLines(async offset=>page(offset))).toEqual(sample);
    await expectAsync(readLines(async ()=>page(0))).toBeRejected();
    await expectAsync(readLines(async ()=>({...page(0),next:null}))).toBeRejected();
    await expectAsync(readLines(async i=>({...page(i),version:String(i)}))).toBeRejected();
  });
  it('crea cinco etiquetas de 60 × 40 mm y dos documentos con y sin fotos', async () => {
    const rows = prepare(sample,start,end).rows;
    const clients = group(rows,'client');
    const pdf = await PDFDocument.load((await makePdf('labels',clients,'Periodo',image)).bytes);
    expect(pdf.getPageCount()).toBe(5);
    const size = pdf.getPage(0).getSize();
    expect(size.width*25.4/72).toBeCloseTo(60);
    expect(size.height*25.4/72).toBeCloseTo(40);
    expect((await makePdf('client',clients,'Periodo',image)).missing).toBe(0);
    const result = await makePdf('product',group([...rows,...rows],'product'),'Periodo',async()=>{throw Error();});
    expect(result.missing).toBe(10);
    expect((await PDFDocument.load(result.bytes)).getPageCount()).toBeGreaterThan(1);
  });
  it('alterna ambas vistas y filtra fechas sin nuevas peticiones', async () => {
    const lines = jasmine.createSpy().and.returnValue(of({items:sample,total:5,next:null,version:'1'}));
    TestBed.configureTestingModule({imports:[PreparationPage],providers:[provideRouter([]),
      {provide:OpsApi,useValue:{lines}},{provide:OpsPhotos,useValue:{url:image}}]});
    const fixture = TestBed.createComponent(PreparationPage);
    const page = fixture.componentInstance;
    page.range.set({start,end});
    await page.load();
    fixture.detectChanges();
    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelectorAll('article').length).toBe(5);
    page.mode.set('product');
    fixture.detectChanges();
    expect(host.querySelectorAll('article').length).toBe(1);
    expect(host.querySelectorAll('.row').length).toBe(5);
    for (const [width,height] of [[360,800],[390,844],[768,1024],[1024,768],[1440,900]]) {
      const frame = document.createElement('iframe');
      frame.width = String(width);
      frame.height = String(height);
      document.body.appendChild(frame);
      try {
        const doc = frame.contentDocument!;
        for (const style of Array.from(document.querySelectorAll('style'))) doc.head.appendChild(style.cloneNode(true));
        doc.body.style.margin = '16px';
        for (const mode of ['client','product'] as const) {
          page.mode.set(mode);
          fixture.detectChanges();
          doc.body.replaceChildren(host.cloneNode(true));
          expect(doc.documentElement.scrollWidth).withContext(mode + ' ' + width).toBeLessThanOrEqual(width);
          expect(doc.querySelector('article')!.clientWidth).toBeGreaterThan(240);
        }
      } finally { frame.remove(); }
    }
    page.change('start',end);
    expect(page.groups()).toEqual([]);
    expect(lines).toHaveBeenCalledTimes(1);
  });

  // Four of "la güera": three of Lupita (written in different ways) and one of another seller; one without a name.
  const waiting = (id: string, extra: object = {}): Line => ({ ...sample[0], id, client: 'la güera', clientId: null, clientOfficial: null,
    clientResolution: 'unresolved', revision: 'rev-' + id, createdAt: base + Number(id.slice(1)) * 60000, ...extra });
  const other = { id: 'sel_b', name: 'Vendedora B' };
  const mixed = [sample[1], waiting('q1'), waiting('q2', { client: 'La  Guera' }), waiting('q3'), waiting('q4', { seller: other }),
    waiting('q5', { client: null }), waiting('q6', { client: null })];

  it('junta las pendientes por nombre y vendedora; sin nombre o sin vendedora van solas', () => {
    const names = pendingNames(prepare([...mixed, waiting('q7', { seller: null }), waiting('q8', { seller: null })], start, end).rows);
    expect(names.map(g => g.rows.map(r => r.id))).toEqual([['q1', 'q2', 'q3'], ['q4'], ['q5'], ['q6'], ['q7'], ['q8']]);
    expect(names[0].seller).toBe('Lupita');
  });

  async function open(over: object = {}) {
    let data = mixed;
    const bodies: IdentifyManyBody[] = [];
    const api = { lines: () => of({ items: data, total: data.length, next: null, version: '1' }), clients: () => of({ ...CLIENTS, written: 'la güera' }),
      refreshClients: jasmine.createSpy('refresh').and.returnValue(of({ ok: true })),
      identifyMany: (body: IdentifyManyBody) => {
        bodies.push(body);
        const official = CLIENTS.items.find(c => c.id === body.client_id)!.label;
        data = data.map(l => body.items.some(i => i.id === l.id) ? { ...l, clientId: body.client_id, clientOfficial: official, clientResolution: 'human_review' as const } : l);
        return of({ client: { id: body.client_id, official }, done: body.items.length, results: body.items.map(i => ({ id: i.id, status: 'done' as const })) });
      }, ...over };
    TestBed.configureTestingModule({ imports: [PreparationPage], providers: [provideRouter([]), { provide: OpsApi, useValue: api },
      { provide: OpsPhotos, useValue: { url: image } }, { provide: ObserverApi, useValue: { detail: () => of({ evidence: [{ id: 'm', text: 'la güera talla M', time: base / 1000 }] }) } }] });
    const fixture = TestBed.createComponent(PreparationPage);
    const page = fixture.componentInstance;
    const host: HTMLElement = fixture.nativeElement;
    document.body.appendChild(host);
    const settle = async () => { for (let i = 0; i < 4; i++) { fixture.detectChanges(); await new Promise(r => setTimeout(r, 5)); } fixture.detectChanges(); };
    const press = async (text: string) => {
      const b = Array.from(host.querySelectorAll('button')).find(x => (x.getAttribute('aria-label') ?? x.textContent ?? '').includes(text));
      if (!b) throw Error('Sin botón ' + text + ': ' + host.textContent);
      b.click(); await settle();
    };
    const pick = async (selector: string, n: number) => { host.querySelectorAll<HTMLInputElement>(selector)[n].click(); await settle(); };
    page.range.set({ start, end });
    await page.load(); await settle();
    return { fixture, page, host, api, bodies, settle, press, pick };
  }

  it('identifica solo las marcadas, reagrupa y conserva fechas y vista', async () => {
    const { page, host, bodies, press, pick, settle } = await open();
    expect(host.textContent).toContain('6 por identificar, en 4 nombres');
    expect(page.labels().length).toBe(1);
    await press('Identificar clientas');
    await press('«la güera»');
    const boxes = Array.from(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
    expect(boxes.map(b => b.checked)).withContext('solo la que se abrió').toEqual([true, false, false]);
    const save = () => Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('Guardar clienta'))!;
    expect(save().disabled).withContext('sin elegir clienta no se guarda').toBeTrue();
    await pick('input[type=checkbox]', 1);
    await pick('input[type=radio]', 0);
    expect(host.textContent).toContain('2 solicitudes para Guadalupe Rentería Soto.');
    expect(host.textContent).toContain('Ciudad de ejemplo');
    expect(host.textContent).toContain('Sin ciudad registrada');
    await press('Guardar clienta');
    expect(bodies).toEqual([{ client_id: 'cli_1', items: [{ id: 'q1', revision: 'rev-q1', seen: null }, { id: 'q2', revision: 'rev-q2', seen: null }] }]);
    // The third one stays pending and open, with nothing chosen for her.
    expect(page.target()?.rows.map(r => r.id)).toEqual(['q3']);
    expect(page.pending()).toBe(4);
    expect(host.textContent).toContain('2 solicitudes quedaron con Guadalupe Rentería Soto. 4 por identificar.');
    expect(save().disabled).toBeTrue();
    expect(page.clients().find(g => g.title === 'Guadalupe Rentería Soto')!.rows.length).toBe(2);
    expect(page.labels().length).toBe(2);
    await press('Volver a preparar');
    expect(page.range()).toEqual({ start, end });
    expect(TestBed.inject(Router).url).toContain('desde=' + start);
    host.remove();
  });

  it('dos nombres de la misma ficha dan un grupo; «Cambiar clienta» corrige sin marcar nada de antemano', async () => {
    const { page, host, bodies, press, pick, settle } = await open();
    for (const id of ['q1', 'q4']) {
      page.identify(id); await settle();
      await press('Ver mensajes');
      expect(host.textContent).toContain('la güera talla M');
      await pick('input[type=radio]', 2);
      await press('Guardar clienta');
    }
    expect(page.clients().filter(g => g.title === 'Guadalupe Islas').map(g => g.rows.map(r => r.id).sort())).toEqual([['q1', 'q4']]);
    await press('Volver a preparar');
    await press('Cambiar clienta de Guadalupe Islas');
    expect(host.querySelectorAll('input[type=checkbox]:checked').length).toBe(0);
    await pick('input[type=checkbox]', 1);
    await pick('input[type=radio]', 1);
    await press('Guardar clienta');
    expect(bodies[2].items[0].seen).withContext('lleva la clienta que se estaba viendo').toBe('cli_3');
    expect(page.identifying()).toBeFalse();
    expect(page.clients().filter(g => g.label).map(g => g.title).sort()).toEqual(['Guadalupe Islas', 'Lupita Arredondo', 'María 1']);
    host.remove();
  });

  it('un cambio de otra persona guarda las demás y lo dice; un fallo conserva la elección', async () => {
    let fail = true;
    const { page, host, press, pick, settle } = await open({ identifyMany: (body: IdentifyManyBody) => fail ?
      throwError(() => new HttpErrorResponse({ status: 0 })) :
      of({ client: { id: 'cli_1', official: 'Guadalupe Rentería Soto' }, done: 1, results: [{ id: body.items[0].id, status: 'done' as const },
        { id: body.items[1].id, status: 'conflict' as const, current: 'Rosa de Prueba' }] }) });
    page.identify('q1'); await settle();
    await press('Seleccionar las 3');
    await pick('input[type=radio]', 0);
    await press('Guardar clienta');
    expect(host.textContent).toContain('Tu elección sigue aquí');
    expect(host.querySelectorAll('input:checked').length).toBe(4);
    fail = false;
    await press('Guardar clienta');
    expect(host.textContent).toContain('Se guardaron 1. 1 solicitud cambió mientras elegías y ahora dice Rosa de Prueba');
    host.remove();
  });

  it('avisa quién queda sin etiqueta antes de imprimir un lote parcial', async () => {
    const { page, host, press, settle } = await open();
    const print = spyOn(page, 'download').and.resolveTo();
    await press('Etiquetas (1)');
    expect(print).not.toHaveBeenCalled();
    expect(host.textContent).toContain('6 solicitudes no tendrán etiqueta');
    expect(host.textContent).toContain('Vendedora B');
    await press('Imprimir solo 1');
    expect(print).toHaveBeenCalledOnceWith('labels');
    host.remove();
  });

  it('las capturadas a mano no se ofrecen para identificar y se avisan antes de imprimir', async () => {
    const hand = waiting('q9', { origin: 'manual', client: 'Rosa', seller: null });
    const { page, host, press } = await open({ lines: () => of({ items: [sample[1], hand], total: 2, next: null, version: '1' }) });
    expect(page.names()).toEqual([]);
    expect(host.textContent).toContain('1 capturada a mano no tiene ficha');
    expect(host.textContent).not.toContain('Identificar');
    const print = spyOn(page, 'download').and.resolveTo();
    await press('Etiquetas (1)');
    expect(print).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Capturadas a mano (1)');
    await press('Imprimir solo 1');
    expect(print).toHaveBeenCalledOnceWith('labels');
    host.remove();
  });

  it('pide el alta en Clientas con regreso al mismo nombre, sin nombres en la dirección', async () => {
    const { page, host, press, settle } = await open();
    page.identify('q1'); await settle();
    await press('Todos los nombres');
    await press('«la güera»');
    const go = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    await press('dar de alta');
    const [path, extras] = go.calls.mostRecent().args;
    expect(path).toEqual(['/main/clientas']);
    const back = extras!.queryParams!['volver'] as string;
    expect(back).toContain('solicitud=q1');
    expect(back).toContain('hasta=' + end);
    expect(decodeURIComponent(back)).not.toContain('güera');
    host.remove();
  });
});
