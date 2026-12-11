/** Synthetic QA corpus builders (pdf-lib). No real-world content. */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

export async function newPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { doc, font, bold };
}

export function paragraphs(page: PDFPage, font: PDFFont, bold: PDFFont, title: string, paras: string[]) {
  let y = 790;
  page.drawText(title, { x: 50, y, size: 16, font: bold, color: rgb(0, 0, 0) });
  y -= 28;
  for (const para of paras) {
    const words = para.split(' ');
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, 11) > 490) {
        page.drawText(line, { x: 50, y, size: 11, font });
        y -= 15;
        line = w;
      } else line = next;
    }
    if (line) page.drawText(line, { x: 50, y, size: 11, font });
    y -= 24;
  }
}

export function tableRow(
  page: PDFPage,
  f: PDFFont,
  cells: string[],
  xs: number[],
  y: number,
  right: number[] = []
) {
  cells.forEach((c, i) => {
    if (!c) return;
    const w = f.widthOfTextAtSize(c, 10);
    const x = right.includes(i) ? (xs[i + 1] ?? (xs[i] ?? 0) + 100) - 14 - w : (xs[i] ?? 0);
    page.drawText(c, { x, y, size: 10, font: f });
  });
}

export const HANDBOOK: Array<[string, string[]]> = [
  [
    'Returns and Refunds',
    [
      'Customers may return any unused product within thirty days of delivery for a full refund to the original payment method.',
      'Digital goods are not refundable once the licence key has been issued, except where required by law.',
      'Refunds are processed within seven business days after the returned item has been received at our warehouse.'
    ]
  ],
  [
    'Shipping',
    [
      'Standard shipping inside the United States takes three to five business days.',
      'Shipping to Europe takes eight business days and is dispatched from our Rotterdam hub every Tuesday and Thursday.',
      'Orders above two hundred dollars ship free of charge. Express shipping costs an additional twenty-five dollars.'
    ]
  ],
  [
    'Information Security',
    [
      'All employees must report a suspected security incident to the security team at security@acme.example within one hour of discovery.',
      'Laptops are encrypted with full-disk encryption and must lock after five minutes of inactivity.',
      'Passwords must be at least fourteen characters and are rotated only after a confirmed compromise.'
    ]
  ],
  [
    'Data Retention',
    [
      'Customer support records are retained for twenty-four months and then permanently deleted.',
      'Financial records are kept for seven years to meet regulatory requirements.',
      'Backups are encrypted and rotated every thirty days; deleted data disappears from backups within ninety days.'
    ]
  ],
  [
    'Leave Policy',
    [
      'Full-time employees receive twenty-five days of paid annual leave per calendar year.',
      'Unused leave of up to five days may be carried over into the following year with manager approval.',
      'Parental leave is sixteen weeks at full pay for either parent.'
    ]
  ],
  [
    'Expenses',
    [
      'Meals while travelling are reimbursed up to sixty dollars per day with an itemised receipt.',
      'Flights longer than six hours may be booked in premium economy. All other flights are economy class.',
      'Expense reports must be submitted within thirty days of the expense or they will not be reimbursed.'
    ]
  ]
];

export async function handbookPdf(): Promise<Uint8Array> {
  const { doc, font, bold } = await newPdf();
  for (const [title, paras] of HANDBOOK) paragraphs(doc.addPage([595, 842]), font, bold, title, paras);
  return new Uint8Array(await doc.save());
}

const REGIONS = ['North America', 'Europe', 'Asia Pacific', 'Latin America', 'Middle East', 'Africa'];
/** value(region, year) deterministic so tests know the truth. */
export const revenue = (r: number, y: number) => (r + 1) * 1000 + (y - 2020) * 111 + 0.5;

export async function revenuePdf(): Promise<Uint8Array> {
  const { doc, font, bold } = await newPdf();
  const xs = [50, 200, 300, 400, 500];
  // page 1: narrative + annual table
  let p = doc.addPage([595, 842]);
  paragraphs(p, font, bold, 'Annual Revenue Report', [
    'This report summarises revenue by region in thousands of US dollars. Figures are unaudited.'
  ]);
  let y = 720;
  tableRow(p, bold, ['Region', '2021', '2022', '2023'], xs, y, [1, 2, 3]);
  y -= 16;
  REGIONS.forEach((reg, i) => {
    tableRow(p, font, [reg, ...[2021, 2022, 2023].map((yr) => revenue(i, yr).toFixed(2))], xs, y, [1, 2, 3]);
    y -= 16;
  });
  // page 2: quarterly table continuing a long listing WITHOUT repeating the header
  p = doc.addPage([595, 842]);
  y = 790;
  p.drawText('Quarterly detail (Europe)', { x: 50, y, size: 12, font: bold });
  y -= 24;
  tableRow(p, bold, ['Quarter', 'Revenue', 'Cost', 'Margin'], xs, y, [1, 2, 3]);
  y -= 16;
  for (let q = 1; q <= 40; q++) {
    tableRow(
      p,
      font,
      [`2023-W${String(q).padStart(2, '0')}`, `${q * 10}.00`, `${q * 6}.00`, `${40 - q}%`],
      xs,
      y,
      [1, 2, 3]
    );
    y -= 16;
    if (y < 60) {
      p = doc.addPage([595, 842]);
      y = 790;
    }
  }
  return new Uint8Array(await doc.save());
}

export const CONTRATO: string[][] = [
  [
    'Contrato de arrendamiento',
    'La renta mensual es de mil doscientos euros, pagadera por adelantado antes del día cinco de cada mes.',
    'El arrendatario deberá entregar una fianza equivalente a dos mensualidades al firmar el contrato.'
  ],
  [
    'Terminación',
    'Cualquiera de las partes podrá rescindir el contrato con un preaviso de sesenta días por escrito.',
    'La no devolución de las llaves a la fecha de terminación generará una penalización de cien euros por día.'
  ]
];

export async function contratoPdf(): Promise<Uint8Array> {
  const { doc, font, bold } = await newPdf();
  for (const [title, ...paras] of CONTRATO) paragraphs(doc.addPage([595, 842]), font, bold, title!, paras);
  return new Uint8Array(await doc.save());
}

export async function longPdf(pages: number): Promise<Uint8Array> {
  const { doc, font, bold } = await newPdf();
  const xs = [50, 200, 300, 400, 500];
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([595, 842]);
    paragraphs(p, font, bold, `Section ${i}`, [
      `Section ${i} describes operational procedure number ${i}. The responsible team reviews item ${i * 7} every quarter and records the outcome in the register.`,
      'Deviations from the procedure must be approved in writing by the department head before any work continues.'
    ]);
    let y = 640;
    tableRow(p, bold, ['Item', 'Qty', 'Price', 'Total'], xs, y, [1, 2, 3]);
    for (let r = 0; r < 25; r++) {
      y -= 16;
      tableRow(p, font, [`Part ${i}-${r}`, String(r), '1.50', String(r * 1.5)], xs, y, [1, 2, 3]);
    }
  }
  return new Uint8Array(await doc.save());
}
