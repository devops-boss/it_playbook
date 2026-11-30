import { notFound, redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { getScenarioForEdit } from '@/lib/data/editor';
import { createClient } from '@/lib/supabase/server';
import { ScenarioHistoryView } from '@/components/scenarios/scenario-history-view';

export const dynamic = 'force-dynamic';

export default async function ScenarioHistoryBySlugPage({
  params,
}: {
  params: { slug: string };
}) {
  const user = await getCurrentUser();
  if (!user) redirect('/login');

  const scenario = await getScenarioForEdit(params.slug);
  if (!scenario) notFound();

  const supabase = createClient();

  // Load versions for this scenario
  const { data: versionsData } = await supabase
    .from('pb_versions')
    .select('*')
    .eq('scenario_id', scenario.id)
    .order('version_number', { ascending: false })
    .limit(100);

  // Load all user profiles to map changed_by and created_by to names, emails, photos
  const { data: profilesData } = await supabase
    .from('pb_user_profiles')
    .select('id, display_name, email, photo_url');

  const profileMap: Record<string, { display_name: string | null; email: string | null; photo_url: string | null }> = {};
  for (const prof of profilesData ?? []) {
    profileMap[prof.id] = {
      display_name: prof.display_name,
      email: prof.email,
      photo_url: prof.photo_url,
    };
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

  const versions = (versionsData ?? []).map((v) => ({
    id: v.id as string,
    version_number: v.version_number as number,
    snapshot: (v.snapshot ?? {}) as Record<string, unknown>,
    change_note: v.change_note as string | null,
    created_at: v.created_at as string,
    changed_by: v.changed_by as string | null,
    changed_by_profile: v.changed_by && profileMap[v.changed_by] ? profileMap[v.changed_by] : null,
  }));

  const canEdit =
    user.isSuperAdmin ||
    user.permissions.global.has('edit_any_scenario') ||
    (user.permissions.global.has('edit_own_scenario') && scenario.created_by === user.id);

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

