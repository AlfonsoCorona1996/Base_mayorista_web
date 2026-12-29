import { PDFDocument, PDFFont, PDFImage, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import { display, Group, Mode } from './preparation';

async function thumbnail(doc: PDFDocument, url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement('canvas');
  const scale = 160 / Math.max(image.naturalWidth, image.naturalHeight);
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return doc.embedPng(canvas.toDataURL());
}

export async function makePdf(kind: Mode | 'labels', groups: Group[], period: string, url: (sha:string) => Promise<string>) {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const supported = new Set(regular.getCharacterSet());
  const clean = (s:string) => Array.from(s.normalize()).map(c => supported.has(c.codePointAt(0)!) ? c : ' ').join('').trim();
  function lines(s: string, width: number, size: number, font: PDFFont) {
    const out: string[] = [];
    let line = '';
    for (const c of clean(s)) {
      if (font.widthOfTextAtSize(line + c, size) > width) {
        const pos = line.lastIndexOf(' ');
        out.push(pos > 0 ? line.slice(0, pos) : line);
        line = pos > 0 ? line.slice(pos + 1) : '';
      }
      line = (line + c).trimStart();
    }
    return [...out, line];
  }
  let missing = 0;
  if (kind === 'labels') {
    const mm = 72 / 25.4;
    for (const g of groups) {
      const page = doc.addPage([60 * mm, 40 * mm]);
      page.drawText(clean('BM   /   APARTADO      #' + g.ref), { x:10, y:92, size:9, font:bold });
      let size = 21;
      while (size > 6 && lines(g.title, 150, size, bold).length * (size + 2) > 60) size--;
      const name = lines(g.title, 150, size, bold);
      if (name.length * (size + 2) > 60 || !name[0]) throw Error('name');
      name.forEach((line, i) => page.drawText(line, {x:10, y:54 + ((name.length - 1)/2 - i)*(size+2) - size/4, size, font:bold}));
      page.drawText(period, {x:10, y:10, size:9, font:regular});
    }
  } else {
    let page: PDFPage;
    let y = 0;
    const photos = new Map<string, PDFImage>();
    const next = () => {
      page = doc.addPage([612, 792]);
      page.drawText('Base Mayorista AI   /   Solicitudes por ' + (kind === 'client' ? 'clienta' : 'prenda'), {x:32,y:750,font:bold,size:17});
      page.drawText(period + '    ·    Incluye pendientes y negadas    ·    Página ' + doc.getPageCount(), {x:32,y:729,font:regular,size:10});
      y = 699;
    };
    for (const g of groups) {
      const heading = lines(g.title + (kind === 'client' ? g.label ? '  #' + g.ref : '  (revisar clienta)' : '') +
        '   /   ' + g.total + ' pzas. solicitadas' + (g.unknown ? ' + por revisar' : ''), 530, 13, bold);
      let header = true;
      for (const r of g.rows) {
        const title = lines((r.quantity ?? '?') + ' × ' + (kind === 'client' ? r.product : r.client +
          (r.identified ? '  #' + r.ref : '  (revisar clienta)')), 464, 12, bold);
        const detail = lines(r.supplier + '   /   ' + r.variant, 464, 10, regular);
        const height = Math.max(76, 35 + (title.length + detail.length)*15);
        const h = 14 + heading.length*16;
        if (y - height - (header ? h : 0) < 32) { next(); header = true; }
        if (header) {
          page!.drawRectangle({x:32,y:y-h+6,width:548,height:h-6,color:rgb(.91,.94,.99)});
          heading.forEach((t,i) => page.drawText(t,{x:40,y:y-16-i*16,size:13,font:bold}));
          y -= h;
          header = false;
        }
        let photo = r.photo ? photos.get(r.photo) : undefined;
        if (!photo && r.photo) {
          try {
            photo = await thumbnail(doc, await url(r.photo));
            photos.set(r.photo, photo);
          } catch { /* Keep the request even if the pilot image expired. */ }
        }
        if (photo) {
          const dims = photo.scaleToFit(60,60);
          page!.drawImage(photo,{x:38,y:y-66,...dims});
        } else {
          missing++;
          page!.drawText('Sin foto',{x:38,y:y-36,font:regular,size:10});
        }
        y -= 16;
        for (const t of title) { page!.drawText(t,{x:110,y,size:12,font:bold}); y -= 15; }
        for (const t of detail) { page!.drawText(t,{x:110,y,size:10,font:regular}); y -= 15; }
        page!.drawText(display(r.date) + '    ·    ' + r.status + (r.review ? '    ·    Revisar' : ''),{x:110,y,size:10,font:regular});
        y -= height - 16 - 15*(title.length + detail.length);
        page!.drawLine({start:{x:32,y},end:{x:580,y},color:rgb(.87,.89,.93),thickness:.5});
      }
    }
  }
  return {bytes: await doc.save(), missing};
}
