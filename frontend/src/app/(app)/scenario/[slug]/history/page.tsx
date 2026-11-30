import { notFound, redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getCurrentUser, can } from '@/lib/auth';
import { getScenarioForEdit } from '@/lib/data/editor';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { ScenarioHistoryView } from '@/components/scenarios/scenario-history-view';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: { slug: string };
}): Promise<Metadata> {
  const scenario = await getScenarioForEdit(params.slug).catch(() => null);
  return {
    title: scenario ? `History: ${scenario.title} | IT Operations Playbook` : 'Version History',
  };
}

export default async function ScenarioHistoryBySlugPage({
  params,
}: {
  params: { slug: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');

  const scenario = await getScenarioForEdit(params.slug).catch(() => null);
  if (!scenario) notFound();

  const supabase = createClient();

  // Load versions for this scenario safely
  let versionsData: Record<string, unknown>[] = [];
  try {
    const { data, error } = await supabase
      .from('pb_versions')
      .select('*')
      .eq('scenario_id', scenario.id)
      .order('version_number', { ascending: false })
      .limit(100);

    if (!error && Array.isArray(data)) {
      versionsData = data as Record<string, unknown>[];
    }
  } catch (err) {
    console.error('Error fetching pb_versions:', err);
  }

  // Load profiles using admin client (or session client fallback)
  const profileMap: Record<string, { display_name: string | null; email: string | null; photo_url: string | null }> = {};
  try {
    let profiles: Array<{ id: string; display_name: string | null; email: string | null; photo_url: string | null }> = [];
    try {
      const admin = createAdminClient();
      const res = await admin.from('pb_user_profiles').select('id, display_name, email, photo_url');
      if (Array.isArray(res.data)) profiles = res.data;
    } catch {
      const res = await supabase.from('pb_user_profiles').select('id, display_name, email, photo_url');
      if (Array.isArray(res.data)) profiles = res.data;
    }

    for (const prof of profiles) {
      profileMap[prof.id] = {
        display_name: prof.display_name,
        email: prof.email,
        photo_url: prof.photo_url,
      };
    }
  } catch (err) {
    console.error('Error fetching pb_user_profiles:', err);
  }

  // Load author of original scenario
  let authorProfile = null;
  if (scenario.created_by && profileMap[scenario.created_by]) {
    authorProfile = profileMap[scenario.created_by];
  }

  // Load last updater profile
  let updaterProfile = null;
  if (scenario.updated_by && profileMap[scenario.updated_by]) {
    updaterProfile = profileMap[scenario.updated_by];
  }

  const versions = versionsData.map((v) => {
    let snapshotObj: Record<string, unknown> = {};
    if (v.snapshot && typeof v.snapshot === 'object') {
      snapshotObj = v.snapshot as Record<string, unknown>;
    } else if (typeof v.snapshot === 'string') {
      try {
        snapshotObj = JSON.parse(v.snapshot);
      } catch {
        snapshotObj = {};
      }
    }

    const changedById = v.changed_by as string | null;

    return {
      id: (v.id as string) || String(Math.random()),
      version_number: (v.version_number as number) ?? 1,
      snapshot: snapshotObj,
      change_note: (v.change_note as string) ?? null,
      created_at: (v.created_at as string) || new Date().toISOString(),
      changed_by: changedById,
      changed_by_profile: changedById && profileMap[changedById] ? profileMap[changedById] : null,
    };
  });

  const canEdit =
    can(user, 'edit_any_scenario') ||
    (can(user, 'edit_own_scenario') && scenario.created_by === user.id);

  return (
    <ScenarioHistoryView
      scenario={scenario}
      versions={versions}
      authorProfile={authorProfile}
      updaterProfile={updaterProfile}
      canEdit={canEdit}
    />
  );
}
