// ============================================================================
// MOCK LAYER: sample workspace data for the app shell (LUM-026).
// Only the LIBRARY is mocked (shown with ?demo=1) until the library ticket (LUM-027) wires the documents API.
// Chat, sources and summaries come from the real chat API (or scripts/mock-api.mjs in dev/tests).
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
