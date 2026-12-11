// Small hand-built primitives. Visual styling lives in globals.css (ported from the design system).
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import Link from 'next/link';
import { Icon, type IconName } from './Icon';

const cx = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(' ');

type Variant = 'primary' | 'ghost' | 'danger' | 'default';
type Size = 'sm' | 'md' | 'lg';
const btnClass = (variant: Variant, size: Size, extra?: string) =>
  cx('btn', variant !== 'default' && variant, size !== 'md' && size, extra);

export function Button({
  variant = 'default',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return <button type={type} className={btnClass(variant, size, className)} {...props} />;
}

export function ButtonLink({
  href,
  variant = 'default',
  size = 'md',
  className,
  children
}: {
  href: string;
  variant?: Variant;
  size?: Size;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={btnClass(variant, size, className)}>
      {children}
    </Link>
  );
}

export function IconButton({
  icon,
  label,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string }) {
  return (
    <button type="button" className="icon-btn" title={label} aria-label={label} {...props}>
      <Icon name={icon} />
    </button>
  );
}

type Tone = 'neutral' | 'v' | 'good' | 'warn' | 'bad' | 'cool';
export function Badge({
  tone = 'neutral',
  icon,
  dot,
  children
}: {
  tone?: Tone;
  icon?: IconName;
  dot?: boolean;
  children: ReactNode;
}) {
  return (
    <span className={cx('badge', tone !== 'neutral' && tone)}>
      {dot && <span className="dot" />}
      {icon && <Icon name={icon} />}
      {children}
    </span>
  );
}

/** Card with the cursor-following spotlight border/fill. Reuse for every card. */
export function SpotCard({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('spot', className)} {...props} />;
}
