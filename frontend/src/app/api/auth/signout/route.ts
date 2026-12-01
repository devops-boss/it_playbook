import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';

function getLoginRedirect(request: NextRequest): NextResponse {
  // Always use a safe same-origin relative path or validated configured origin
  const rawOrigin = process.env.SITE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  let location = '/login';

  if (rawOrigin) {
    try {
      const allowed = new URL(rawOrigin);
      const reqHost = request.headers.get('x-forwarded-host') || request.headers.get('host');
      if (reqHost && reqHost.toLowerCase() === allowed.host.toLowerCase()) {
        location = `${allowed.origin}/login`;
      }
    } catch {}
  }

  return new NextResponse(null, {
    status: 302,
    headers: {
      Location: location,
    },
  });
}

async function handleSignOut(request: NextRequest) {
  const cookieStore = cookies();
  const supabase = createClient();

  try {
    await supabase.auth.signOut();
  } catch {
    // Continue even if session is already expired
  }

  const response = getLoginRedirect(request);

  const allCookies = cookieStore.getAll();
  for (const c of allCookies) {
    if (c.name.startsWith('sb-') || c.name.includes('supabase') || c.name.includes('auth')) {
      cookieStore.delete(c.name);
      response.cookies.delete(c.name);
    }
  }

  return response;
}

export async function GET(request: NextRequest) {
  return handleSignOut(request);
}

export async function POST(request: NextRequest) {
  return handleSignOut(request);
}
