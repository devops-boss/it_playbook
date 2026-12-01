import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sendOtpEmail } from '@/lib/mailer';
import { checkOtpSendRateLimit, saveOtp } from '@/lib/otp-store';
import { createAdminClient } from '@/lib/supabase/admin';

function getClientIp(request: NextRequest): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return request.headers.get('x-real-ip') || 'unknown';
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const email = body.email;

    if (!email || typeof email !== 'string') {
      return NextResponse.json({ error: 'Please provide a valid work email address.' }, { status: 400 });
    }

    const cleanEmail = email.trim().toLowerCase();

    if (/[\r\n]/.test(cleanEmail) || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(cleanEmail)) {
      return NextResponse.json({ error: 'Please enter a valid email format.' }, { status: 400 });
    }

    const clientIp = getClientIp(request);
    if (!checkOtpSendRateLimit(cleanEmail, clientIp)) {
      return NextResponse.json(
        { error: 'Too many OTP requests. Please wait a few minutes before trying again.' },
        { status: 429 },
      );
    }

    // Only issue OTP codes for existing active provisioned users
    const admin = createAdminClient();
    const { data: profile, error: profileError } = await admin
      .from('pb_user_profiles')
      .select('id, is_active')
      .ilike('email', cleanEmail)
      .maybeSingle();

    if (profileError) {
      console.error('Failed to look up user profile for OTP:', profileError.message);
      return NextResponse.json(
        { error: 'Unable to verify account status. Please try again later.' },
        { status: 500 },
      );
    }

    if (!profile || profile.is_active === false) {
      // Return generic success response without dispatching email to prevent user enumeration & abuse
      return NextResponse.json({
        success: true,
        message: `If an active account exists for ${cleanEmail}, a 6-digit OTP code has been sent.`,
      });
    }

    // Generate cryptographically random 6-digit OTP code
    const generatedOtp = crypto.randomInt(100000, 1000000).toString();

    // Save to memory store with 10-minute expiry
    saveOtp(cleanEmail, generatedOtp, 10);

    try {
      await sendOtpEmail(cleanEmail, generatedOtp);
    } catch (mailErr: any) {
      console.error('Failed to send OTP email:', mailErr);
      return NextResponse.json(
        {
          error: 'Failed to deliver OTP email. Please contact your administrator.',
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      success: true,
      message: `If an active account exists for ${cleanEmail}, a 6-digit OTP code has been sent.`,
    });
  } catch (err: any) {
    console.error('Error in send-otp route:', err);
    return NextResponse.json(
      { error: 'An unexpected error occurred while generating the OTP.' },
      { status: 500 },
    );
  }
}
