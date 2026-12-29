import { rangePage } from './data/request-range';
import { Line } from './data/ops-models';
import { LINES } from './testing/ops-fixtures';

describe('Solicitudes por fecha de México', () => {
  const range = {start:'2026-12-14', end:'2026-12-29'};
  const start = Date.parse('2026-12-14T06:00Z'), end = Date.parse('2026-12-30T06:00Z');
  const lines: Line[] = [start-1,start,end-1,end,null,start+1].map((createdAt,i) => ({
    ...LINES[0], id:String(i), createdAt, actionable:i===5, waiting:1, state:i===1?'closed':'waiting',
    attention:i===2, previousPilot:i===1
  }));
  it('incluye ambos pilotos, bloqueadas y cerradas antes de paginar y excluye fechas ajenas', () => {
    const page = rangePage(lines,range,'open',0,2,'v');
    expect(page.items.map(l=>l.id)).toEqual(['2','5']);
    expect(page.total).toBe(3);
    expect(page.counts.waiting).toBe(1);
    expect(rangePage(lines,range,'open',2,2,'v').items.map(l=>l.id)).toEqual(['1']);
    expect(rangePage(lines,range,'attention',0,2,'v').items.map(l=>l.id)).toEqual(['2']);
  });
});
