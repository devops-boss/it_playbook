import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { AUTH_COOKIE_NAME } from '@/lib/supabase/client';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkOtpVerifyRateLimit, verifyOtp } from '@/lib/otp-store';

function getClientIp(request: NextRequest): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return request.headers.get('x-real-ip') || 'unknown';
}

export async function POST(request: NextRequest) {
  try {
    const clientIp = getClientIp(request);
    if (!checkOtpVerifyRateLimit(clientIp)) {
      return NextResponse.json(
        { error: 'Too many verification attempts. Please wait a few minutes before trying again.' },
        { status: 429 },
      );
    }

    const body = await request.json();
    const email = body.email;
    const otp = body.otp;

    if (!email || typeof email !== 'string') {
      return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 });
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanOtp = (otp || '').toString().trim();

    if (!cleanOtp || !/^\d{6}$/.test(cleanOtp)) {
      return NextResponse.json({ error: 'Please enter the 6-digit OTP code.' }, { status: 400 });
    }

    if (!verifyOtp(cleanEmail, cleanOtp)) {
      return NextResponse.json(
        { error: 'Invalid or expired OTP code. Please check your email or request a new code.' },
        { status: 400 },
      );
    }

    // Confirm user exists and is active in pb_user_profiles
    const admin = createAdminClient();
    const { data: profile, error: profileErr } = await admin
      .from('pb_user_profiles')
      .select('id, email, display_name, is_active')
      .ilike('email', cleanEmail)
      .maybeSingle();

    if (profileErr || !profile || profile.is_active === false) {
      return NextResponse.json(
        { error: 'This account is not active or has not been provisioned by an administrator.' },
        { status: 403 },
      );
    }

    const kongUrl = process.env.INTERNAL_API_URL || 'http://kong:8000';
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
    const displayName = profile.display_name || cleanEmail.split('@')[0].replace(/[._-]/g, ' ');

    // Mint a one-time random 256-bit password per login so no static shared password exists
    const oneTimeSecret = crypto.randomBytes(32).toString('base64url');

    let synced = false;
    try {
      const { error: updErr } = await admin.auth.admin.updateUserById(profile.id, {
        password: oneTimeSecret,
        email_confirm: true,
      });
      if (!updErr) synced = true;
    } catch {}

    if (!synced) {
      try {
        const { data: created, error: createErr } = await admin.auth.admin.createUser({
          id: profile.id,
          email: cleanEmail,
          password: oneTimeSecret,
          email_confirm: true,
          user_metadata: { display_name: displayName },
        });
        if (!createErr && created?.user) {
          synced = true;
        }
      } catch {}
    }

    if (!synced) {
      try {
        const { data: listData } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
        const existingAuth = listData?.users?.find((u) => u.email?.toLowerCase() === cleanEmail);
        if (existingAuth) {
          const { error: updErr } = await admin.auth.admin.updateUserById(existingAuth.id, {
            password: oneTimeSecret,
            email_confirm: true,
          });
          if (!updErr) synced = true;
        }
      } catch {}
    }

    if (!synced) {
      return NextResponse.json(
        { error: 'Unable to initialize session for this account. Please contact your administrator.' },
        { status: 500 },
      );
    }

    // Perform GoTrue password authentication with the ephemeral single-use secret
    let tokenRes: Response | null = null;
    let tokenData: any = null;
    try {
      tokenRes = await fetch(`${kongUrl}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: anonKey,
        },
        body: JSON.stringify({
          email: cleanEmail,
          password: oneTimeSecret,
        }),
        signal: AbortSignal.timeout(4000),
      });
      tokenData = await tokenRes.json();
    } catch {}

    if (!tokenRes || !tokenRes.ok || !tokenData?.access_token) {
      return NextResponse.json(
        { error: 'Account could not be verified. Please contact your administrator.' },
        { status: 400 },
      );
    }

    // Save session in HTTP cookies via Next.js SSR client using internal kongUrl
    const cookieStore = cookies();
    const supabase = createServerClient(kongUrl, anonKey, {
      cookieOptions: {
        name: AUTH_COOKIE_NAME,
        path: '/',
        sameSite: 'lax',
      },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, {
              ...options,
              httpOnly: false,
            });
          });
        },
      },
    });

    await supabase.auth.setSession({
      access_token: tokenData.access_token,
      refresh_token: tokenData.refresh_token,
    });

    return NextResponse.json({
      success: true,
      session: {
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token,
        user: tokenData.user,
      },
    });
  } catch (err: any) {
    console.error('Error in OTP verification route:', err);
    return NextResponse.json(
      { error: 'Authentication error occurred.' },
      { status: 500 },
    );
  }
}
