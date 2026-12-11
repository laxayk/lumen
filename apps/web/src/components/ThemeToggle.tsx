'use client';
import { THEME_STORAGE_KEY } from '@/lib/panel';
import { Icon } from './Icon';
import { useHtmlAttr } from './useHtmlAttr';

export function ThemeToggle({ className = 'icon-btn' }: { className?: string }) {
  const theme = useHtmlAttr<'dark' | 'light'>('data-theme', 'dark');
  const next = theme === 'light' ? 'dark' : 'light';
  return (
    <button
      type="button"
      className={className}
      title={`Switch to ${next} theme`}
      aria-label={`Switch to ${next} theme`}
      onClick={() => {
        document.documentElement.setAttribute('data-theme', next);
        try {
          localStorage.setItem(THEME_STORAGE_KEY, next);
        } catch {
          /* storage blocked: theme still applies for this page view */
        }
      }}
    >
      <Icon name={theme === 'light' ? 'moon' : 'sun'} />
    </button>
  );
}
