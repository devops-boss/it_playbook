import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

function getActiveCutoff(): string {
  // 5 minutes active window (300,000 ms)
  return new Date(Date.now() - 5 * 60 * 1000).toISOString();
}

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ success: false, users: [], error: 'Unauthorized' }, { status: 401 });
    }

    const admin = createAdminClient();
    const serverClient = createClient();
    const cutoff = getActiveCutoff();

    let rows: any[] | null = null;

    try {
      const { data, error } = await admin
        .from('pb_user_presence')
        .select('user_id, display_name, email, role, photo_url, last_seen_at')
        .gt('last_seen_at', cutoff)
        .order('last_seen_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        rows = data;
      }
    } catch {}

    if (!rows) {
      try {
        const { data, error } = await serverClient
          .from('pb_user_presence')
          .select('user_id, display_name, email, role, photo_url, last_seen_at')
          .gt('last_seen_at', cutoff)
          .order('last_seen_at', { ascending: false });

        if (!error && Array.isArray(data)) {
          rows = data;
        }
      } catch {}
    }

    const users = (rows || []).map((row) => ({
      id: row.user_id,
      displayName: row.display_name || 'User',
      email: row.email,
      role: row.role || 'IT Support',
      photoUrl: row.photo_url,
      onlineAt: row.last_seen_at,
    }));

    return NextResponse.json({ success: true, users });
  } catch (err: any) {
    console.error('[API Presence GET Error]:', err);
    return NextResponse.json({ success: false, users: [], error: 'Failed to load presence' }, { status: 500 });
  }
}

export async function POST() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized: No active user session' }, { status: 401 });
    }

    // Derive identity strictly from verified server session (never trust request body)
    const userId = user.id;
    const userEmail = user.email ?? null;
    const displayName = user.displayName || (userEmail ? userEmail.split('@')[0] : 'User');
    const role =
      user.roleNames && user.roleNames.length > 0
        ? user.roleNames[0]
        : user.isSuperAdmin
          ? 'Super Admin'
          : 'IT Support';
    const photoUrl = user.photoUrl || null;

    const admin = createAdminClient();
    const serverClient = createClient();

    const rpcPayload = {
      p_user_id: userId,
      p_display_name: displayName,
      p_email: userEmail,
      p_role: role,
      p_photo_url: photoUrl,
    };

    try {
      const { data: rpcRes, error: rpcErr } = await admin.rpc('record_presence_heartbeat', rpcPayload);
      if (!rpcErr && rpcRes && (rpcRes as any).success && Array.isArray((rpcRes as any).users)) {
        return NextResponse.json({ success: true, users: (rpcRes as any).users });
      }
    } catch {}

    try {
      const { data: rpcRes, error: rpcErr } = await serverClient.rpc('record_presence_heartbeat', rpcPayload);
      if (!rpcErr && rpcRes && (rpcRes as any).success && Array.isArray((rpcRes as any).users)) {
        return NextResponse.json({ success: true, users: (rpcRes as any).users });
      }
    } catch {}

    const presenceRecord = {
      user_id: userId,
      display_name: displayName,
      email: userEmail,
      role,
      photo_url: photoUrl,
      last_seen_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    let upserted = false;
    try {
      const { error: upsertErr } = await admin
        .from('pb_user_presence')
        .upsert(presenceRecord, { onConflict: 'user_id' });
      if (!upsertErr) upserted = true;
    } catch {}

    if (!upserted) {
      try {
        await serverClient
          .from('pb_user_presence')
          .upsert(presenceRecord, { onConflict: 'user_id' });
      } catch {}
    }

    const cutoff = getActiveCutoff();
    let rows: any[] | null = null;

    try {
      const { data } = await admin
        .from('pb_user_presence')
        .select('user_id, display_name, email, role, photo_url, last_seen_at')
        .gt('last_seen_at', cutoff)
        .order('last_seen_at', { ascending: false });

      if (Array.isArray(data) && data.length > 0) {
        rows = data;
      }
    } catch {}

    if (!rows) {
      try {
        const { data } = await serverClient
          .from('pb_user_presence')
          .select('user_id, display_name, email, role, photo_url, last_seen_at')
          .gt('last_seen_at', cutoff)
          .order('last_seen_at', { ascending: false });

        if (Array.isArray(data)) {
          rows = data;
        }
      } catch {}
    }

    const users = (rows || []).map((row) => ({
      id: row.user_id,
      displayName: row.display_name || 'User',
      email: row.email,
      role: row.role || 'IT Support',
      photoUrl: row.photo_url,
      onlineAt: row.last_seen_at,
    }));

    return NextResponse.json({ success: true, users });
  } catch (err: any) {
    console.error('[API Presence POST Error]:', err);
    return NextResponse.json(
      { success: false, error: 'Presence update failed', users: [] },
      { status: 500 },
    );
  }
}

export async function DELETE() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const admin = createAdminClient();
    const serverClient = createClient();
    try { await admin.from('pb_user_presence').delete().eq('user_id', user.id); } catch {}
    try { await serverClient.from('pb_user_presence').delete().eq('user_id', user.id); } catch {}

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
