// ============================================================================
// MOCK LAYER: sample workspace data for the app shell (LUM-026).
// Shown only when the URL has ?demo=1, so reviewers can compare against design screens 04 and 12.
// Replaced by real data from the API in later tickets (documents, chat, sources). Nothing here is
// real user or document content.
// ============================================================================

export type MockDoc = {
  id: string;
  name: string;
  icon: 'file' | 'table' | 'alert';
  status: 'ready' | 'processing' | 'failed';
  meta: string;
  progress?: number;
  badges: { tone: 'good' | 'v' | 'warn' | 'neutral'; label: string; dot?: boolean; icon?: 'alert' }[];
  canReplace?: boolean;
};

export const MOCK_DOCS: MockDoc[] = [
  {
    id: 'd1',
    name: 'Employment_Agreement.pdf',
    icon: 'file',
    status: 'ready',
    meta: '24 pages · 2 hours ago',
    badges: [
      { tone: 'good', label: 'Ready', dot: true },
      { tone: 'v', label: 'v2' }
    ],
    canReplace: true
  },
  {
    id: 'd2',
    name: 'Q3_Financial_Report.pdf',
    icon: 'table',
    status: 'ready',
    meta: '61 pages · yesterday',
    badges: [
      { tone: 'good', label: 'Ready', dot: true },
      { tone: 'neutral', label: 'Tables detected · 38' }
    ]
  },
  {
    id: 'd3',
    name: 'Office_Policy_Handbook.docx',
    icon: 'file',
    status: 'processing',
    meta: 'Reading page 41 of 64…',
    progress: 64,
    badges: []
  },
  {
    id: 'd4',
    name: 'Vendor_Contract_Draft.pdf',
    icon: 'file',
    status: 'ready',
    meta: '12 pages · 3 days ago',
    badges: [
      { tone: 'good', label: 'Ready', dot: true },
      { tone: 'warn', label: 'Instruction-like text found', icon: 'alert' }
    ]
  },
  {
    id: 'd5',
    name: 'scan_receipt.pdf',
    icon: 'alert',
    status: 'failed',
    meta: "No text layer. Scanned PDFs aren't supported yet.",
    badges: []
  }
];

export type Seg = { t: 'text' | 'b'; v: string } | { t: 'cite'; src: string };
export type MockMessage =
  | { kind: 'user'; text: string }
  | {
      kind: 'answer';
      paras: { segs: Seg[]; muted?: boolean }[];
      table?: { head: string[]; rows: string[][]; highlight?: number };
      caveat?: string;
      foot: string;
    };

export const MOCK_THREAD: MockMessage[] = [
  { kind: 'user', text: "What's the notice period for termination?" },
  {
    kind: 'answer',
    paras: [
      {
        segs: [
          { t: 'text', v: 'Either party can end the agreement with ' },
          { t: 'b', v: "60 days' written notice" },
          { t: 'text', v: '.' },
          { t: 'cite', src: 's1' },
          { t: 'text', v: ' During the ' },
          { t: 'b', v: '3-month probation period' },
          { t: 'text', v: ' the notice is shorter: ' },
          { t: 'b', v: '14 days' },
          { t: 'text', v: '.' },
          { t: 'cite', src: 's2' }
        ]
      },
      {
        muted: true,
        segs: [
          { t: 'text', v: "If the company terminates for cause, the agreement doesn't require notice." },
          { t: 'cite', src: 's1' }
        ]
      }
    ],
    foot: '2 sources · Employment_Agreement.pdf v2'
  },
  { kind: 'user', text: 'Revenue by region for Q3?' },
  {
    kind: 'answer',
    paras: [
      {
        segs: [
          { t: 'text', v: 'Q3 revenue by region was:' },
          { t: 'cite', src: 's3' }
        ]
      }
    ],
    table: {
      head: ['Region', 'Q3 revenue', 'YoY'],
      rows: [
        ['North America', '$48.2M', '+12%'],
        ['EMEA', '$31.7M', '+8%'],
        ['APAC', '$22.4M', '+21%'],
        ['LATAM', '$9.1M', '+4%']
      ],
      highlight: 1
    },
    caveat:
      'Totals are not calculated here: this answer lists only the rows found on page 12. Ask for "the total" and I\'ll point to the report\'s own total line if one exists.',
    foot: '1 source · Q3_Financial_Report.pdf'
  }
];

export type MockSource = {
  id: string;
  n: number;
  doc: string;
  version?: string;
  page: string;
  where: { icon: 'book' | 'table'; label: string };
  /** passage parts; `hit` parts are the highlighted cited quote. Rendered as text, never as HTML. */
  passage: { v: string; hit?: boolean; br?: boolean }[];
  context?: { v: string; hit?: boolean }[];
};

export const MOCK_SOURCES: MockSource[] = [
  {
    id: 's1',
    n: 1,
    doc: 'Employment_Agreement.pdf',
    version: 'v2',
    page: 'p. 7',
    where: { icon: 'book', label: '§ 9.2 Termination' },
    passage: [
      { v: '…without prejudice to accrued rights. ' },
      {
        v: "Either party may terminate this Agreement by giving the other party sixty (60) days' prior written notice.",
        hit: true
      },
      {
        v: ' The Company may terminate immediately for Cause, as defined in Schedule B, without notice or payment in lieu.'
      }
    ],
    context: [
      { v: '…9.1 This Agreement may be ended as set out in this clause. ' },
      { v: "9.2 Either party may terminate … sixty (60) days' prior written notice.", hit: true },
      {
        v: ' 9.3 Termination does not affect rights accrued before the termination date, including unpaid salary and accrued leave…'
      }
    ]
  },
  {
    id: 's2',
    n: 2,
    doc: 'Employment_Agreement.pdf',
    version: 'v2',
    page: 'p. 4',
    where: { icon: 'book', label: '§ 4.1 Probationary Period' },
    passage: [
      { v: 'The first three (3) months of employment constitute the Probationary Period. ' },
      {
        v: "During the Probationary Period, either party may terminate employment with fourteen (14) days' written notice.",
        hit: true
      }
    ]
  },
  {
    id: 's3',
    n: 3,
    doc: 'Q3_Financial_Report.pdf',
    page: 'p. 12',
    where: { icon: 'table', label: 'Table 4 · Revenue by region (USD)' },
    passage: [
      { v: 'Region | Q3 Revenue | YoY', br: true },
      { v: 'North America | $48.2M | +12%', br: true },
      { v: 'EMEA | $31.7M | +8%', hit: true, br: true },
      { v: 'APAC | $22.4M | +21%' }
    ]
  }
];
