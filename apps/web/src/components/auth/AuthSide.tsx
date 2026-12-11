import { Brand } from '@/components/Logo';
import { Icon } from '@/components/Icon';
import { ThemeToggle } from '@/components/ThemeToggle';

export function AuthSide() {
  return (
    <aside className="authside">
      <Brand />
      <blockquote>
        &ldquo;A wrong answer is worse than <em>no answer.</em>&rdquo;
        <div
          style={{
            fontSize: 14,
            color: 'var(--muted)',
            letterSpacing: 0,
            marginTop: 18,
            lineHeight: 1.6,
            fontWeight: 400
          }}
        >
          So Lumen answers only from your documents, shows where each answer came from, and tells you when it
          can&apos;t find it.
        </div>
      </blockquote>
      <div className="flex items-center justify-between">
        <ul className="flex gap-[18px] text-[12.5px] text-faint">
          <li className="flex items-center gap-1.5">
            <Icon name="lock" />
            Private to you
          </li>
          <li className="flex items-center gap-1.5">
            <Icon name="quote" />
            Cited answers
          </li>
          <li className="flex items-center gap-1.5">
            <Icon name="trash" />
            Delete means gone
          </li>
        </ul>
        <ThemeToggle />
      </div>
    </aside>
  );
}
