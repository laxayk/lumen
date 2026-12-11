import { NextResponse, type NextRequest } from 'next/server';

// Cheap first gate for /app: no session cookie means no need to render anything.
// The real check (is this cookie a live session?) happens server-side in the /app layout via GET /me.
export function proxy(request: NextRequest) {
  if (!request.cookies.has('lumen_session')) {
    const url = request.nextUrl.clone();
    const target = request.nextUrl.pathname + request.nextUrl.search;
    url.pathname = '/login';
    url.search = '';
    if (target !== '/app') url.searchParams.set('next', target);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/app', '/app/:path*'] };
