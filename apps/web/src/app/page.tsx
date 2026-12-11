import { Brand } from '@/components/Logo';
import { Icon } from '@/components/Icon';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Badge, Button, SpotCard } from '@/components/ui';

// Skeleton home page (LUM-004): proves tokens, primitives, theme toggle and the /api proxy.
// The real landing page replaces this in LUM-006.
export default function Home() {
  return (
    <main className="landing p-12">
      <div className="mx-auto flex max-w-3xl flex-col items-center gap-6 text-center">
        <Brand />
        <h1 className="text-5xl font-semibold tracking-tight">Ask your documents.</h1>
        <p className="text-muted">Lumen web skeleton: tokens, primitives and the API proxy.</p>
        <div className="flex items-center gap-3">
          <Button variant="primary">
            Primary <Icon name="send" />
          </Button>
          <Button>Default</Button>
          <Button variant="ghost">Ghost</Button>
          <ThemeToggle />
        </div>
        <div className="flex gap-2">
          <Badge tone="good" dot>
            Ready
          </Badge>
          <Badge tone="v">v2</Badge>
          <Badge tone="warn" icon="alert">
            Warning
          </Badge>
        </div>
        <SpotCard className="w-full max-w-md p-5 text-left">
          <h3 className="font-semibold">Spotlight card</h3>
          <p className="text-muted">Move the cursor over this card.</p>
          <input className="input mt-3 w-full" placeholder="Input primitive" aria-label="Sample input" />
        </SpotCard>
      </div>
    </main>
  );
}
