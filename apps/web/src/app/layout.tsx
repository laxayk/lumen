import type { Metadata, Viewport } from 'next';
import { Ambient } from '@/components/Ambient';
import { BOOT_SCRIPT } from '@/lib/panel';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Lumen: ask your documents, see the proof', template: '%s · Lumen' },
  description:
    'Upload contracts, reports and manuals. Lumen answers from them only, shows the exact passage behind every answer, and says it could not find it instead of guessing.'
};

export const viewport: Viewport = { themeColor: '#07080c' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // data-theme / data-panel are set by BOOT_SCRIPT before first paint, so React must not reset them.
    <html lang="en" data-theme="dark" data-panel="open" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
      </head>
      <body>
        <Ambient />
        {children}
      </body>
    </html>
  );
}
