/** Regenerates the DOCX/TXT/MD fixtures (synthetic content). npx tsx apps/api/test-fixtures/generate-docs.ts */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow } from 'docx';

const out = join(dirname(fileURLToPath(import.meta.url)), 'docs');
mkdirSync(out, { recursive: true });

const cell = (t: string) => new TableCell({ children: [new Paragraph(t)] });
const doc = new Document({
  sections: [
    {
      children: [
        new Paragraph({ text: 'Service Agreement', heading: HeadingLevel.HEADING_1 }),
        new Paragraph('This agreement is between the supplier and the customer.'),
        new Paragraph({ text: 'Payment Terms', heading: HeadingLevel.HEADING_2 }),
        new Paragraph('Invoices are payable within 30 days & include VAT.'),
        new Table({
          rows: [
            new TableRow({ children: ['Plan', 'Seats', 'Price'].map(cell) }),
            new TableRow({ children: ['Basic', '5', '49.00'].map(cell) }),
            new TableRow({ children: ['Pro', '25', '199.00'].map(cell) })
          ]
        }),
        new Paragraph({ text: 'Termination', heading: HeadingLevel.HEADING_2 }),
        new Paragraph('Either party may terminate with 60 days notice.')
      ]
    }
  ]
});
writeFileSync(join(out, 'agreement.docx'), await Packer.toBuffer(doc));
writeFileSync(
  join(out, 'notes.txt'),
  'First paragraph of notes.\r\n\r\n  Second   paragraph\twith odd   spacing.\r\n\r\n\r\n\r\nThird paragraph.\r\n'
);
writeFileSync(
  join(out, 'guide.md'),
  '# User Guide\n\nWelcome to the guide.\n\n## Installation\n\nRun the installer.\n\n| Option | Default |\n| --- | ---: |\n| port | 8080 |\n| debug | false |\n\n## Usage\n\n```\n# not a heading\n```\n\nThat is all.\n'
);
writeFileSync(join(out, 'latin1.txt'), Buffer.from('caf\xe9 cr\xe8me', 'latin1'));
writeFileSync(
  join(out, 'utf16.txt'),
  Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Hola señor', 'utf16le')])
);
writeFileSync(join(out, 'not-a-docx.docx'), 'plain text pretending to be docx');
