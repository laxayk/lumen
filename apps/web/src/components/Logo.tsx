import Link from 'next/link';

export function Brand({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="brand" aria-label="Lumen home">
      <img src="/logo-mark.svg" alt="" width={30} height={30} />
      <b>lumen</b>
    </Link>
  );
}
