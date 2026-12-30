import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PDFDocument } from 'pdf-lib';
import { of } from 'rxjs';
import { OpsApi } from './data/ops-api';
import { Line, LinePage } from './data/ops-models';
import { OpsPhotos } from './data/ops-runtime';
import { group, prepare, readLines } from './data/preparation';
import { makePdf } from './data/preparation-pdf';
import { PreparationPage } from './pages/preparation';
import { LINES, garmentSvg } from './testing/ops-fixtures';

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
});
