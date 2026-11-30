'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  IconArrowLeft,
  IconClock,
  IconEdit,
  IconHistory,
  IconRestore,
  IconUser,
  IconFileText,
  IconCheck,
  IconEye,
} from '@tabler/icons-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { createClient } from '@/lib/supabase/client';
import { formatRelative } from '@/lib/utils';
import type { Scenario } from '@/types/database';

interface VersionItem {
  id: string;
  version_number: number;
  snapshot: Record<string, unknown>;
  change_note: string | null;
  created_at: string;
  changed_by: string | null;
  changed_by_profile: {
    display_name: string | null;
    email: string | null;
    photo_url: string | null;
  } | null;
}

interface ScenarioHistoryViewProps {
  scenario: Scenario;
  versions: VersionItem[];
  authorProfile: {
    display_name: string | null;
    email: string | null;
    photo_url: string | null;
  } | null;
  updaterProfile: {
    display_name: string | null;
    email: string | null;
    photo_url: string | null;
  } | null;
  canEdit: boolean;
}

export function ScenarioHistoryView({
  scenario,
  versions,
  authorProfile,
  updaterProfile,
  canEdit,
}: ScenarioHistoryViewProps) {
  const router = useRouter();
  const [selectedVersion, setSelectedVersion] = React.useState<VersionItem | null>(() => versions[0] ?? null);
  const [restoring, setRestoring] = React.useState(false);

  const handleRestore = async (version: VersionItem) => {
    if (!confirm(`Are you sure you want to restore Version ${version.version_number}? This will revert current content to this revision.`)) {
      return;
    }

    setRestoring(true);
    const supabase = createClient();
    const snapshot = version.snapshot ?? {};

    const { error } = await supabase
      .from('pb_scenarios')
      .update({
        title: (snapshot.title as string) ?? scenario.title,
        summary: (snapshot.summary as string) ?? scenario.summary,
        quick_fix: (snapshot.quick_fix as string) ?? scenario.quick_fix,
        symptoms: (snapshot.symptoms as string) ?? scenario.symptoms,
        causes: (snapshot.causes as string) ?? scenario.causes,
        workarounds: (snapshot.workarounds as string) ?? scenario.workarounds,
        resolutions: (snapshot.resolutions as string) ?? scenario.resolutions,
        escalation: (snapshot.escalation as string) ?? scenario.escalation,
        prevention: (snapshot.prevention as string) ?? scenario.prevention,
        custom_sections: (snapshot.custom_sections as Record<string, string>) ?? scenario.custom_sections,
        tags: (snapshot.tags as string[]) ?? scenario.tags,
      })
      .eq('id', scenario.id);

    setRestoring(false);

    if (error) {
      toast.error(`Failed to restore: ${error.message}`);
      return;
    }

    toast.success(`Restored Version v${version.version_number} successfully!`);
    router.refresh();
    router.push(`/scenario/${scenario.slug}`);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {/* Top Header Bar */}
      <div className="border-b px-4 py-3 bg-card/40 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link
            href={`/scenario/${scenario.slug}`}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            <IconArrowLeft className="h-4 w-4" />
            <span>Back to Playbook</span>
          </Link>
          <div className="h-4 w-px bg-border" />
          <div>
            <div className="flex items-center gap-2">
              <IconHistory className="h-4 w-4 text-primary" />
              <h1 className="text-sm font-bold tracking-tight text-foreground">
                Edit &amp; Version History
              </h1>
              <Badge variant="outline" className="text-[10px]">
                v{scenario.version} (Live)
              </Badge>
            </div>
            <p className="text-2xs text-muted-foreground mt-0.5">
              Review who edited <span className="font-semibold text-foreground">{scenario.title}</span> and restore previous revisions.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {canEdit && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => router.push(`/scenarios/${scenario.slug}/edit`)}
            >
              <IconEdit className="h-3.5 w-3.5" />
              Edit Playbook
            </Button>
          )}
          <Button
            variant="default"
            size="sm"
            className="h-8 gap-1.5 text-xs bg-[#233B74] hover:bg-[#1b2e5c]"
            onClick={() => router.push(`/scenario/${scenario.slug}`)}
          >
            <IconEye className="h-3.5 w-3.5" />
            View Live
          </Button>
        </div>
      </div>

      {/* Main Grid: Left Timeline / Right Preview */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-6xl grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Revision Timeline */}
          <div className="lg:col-span-5 space-y-4">
            {/* Current Metadata Card */}
            <Card className="border-primary/20 bg-primary/5">
              <CardContent className="p-4 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-primary">
                  Current Live State
                </div>
                <div className="text-xs space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Original Creator:</span>
                    <span className="font-medium flex items-center gap-1.5 text-foreground">
                      {authorProfile?.photo_url ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={authorProfile.photo_url}
                          alt=""
                          className="h-4 w-4 rounded-full object-cover"
                        />
                      ) : (
                        <IconUser className="h-3.5 w-3.5 text-muted-foreground" />
                      )}
                      {authorProfile?.display_name || authorProfile?.email || 'System'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Last Edited By:</span>
                    <span className="font-medium flex items-center gap-1.5 text-foreground">
                      {updaterProfile?.photo_url ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={updaterProfile.photo_url}
                          alt=""
                          className="h-4 w-4 rounded-full object-cover"
                        />
                      ) : (
                        <IconUser className="h-3.5 w-3.5 text-muted-foreground" />
                      )}
                      {updaterProfile?.display_name || updaterProfile?.email || authorProfile?.display_name || 'System'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Last Modified:</span>
                    <span className="font-mono text-2xs text-foreground">
                      {formatRelative(scenario.updated_at)}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Version List */}
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-1.5">
                <IconClock className="h-3.5 w-3.5" />
                Previous Version Snapshots ({versions.length})
              </h2>

              {versions.length === 0 ? (
                <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
                  <p className="font-medium text-foreground">No previous snapshots recorded yet.</p>
                  <p className="text-2xs mt-1">
                    A revision snapshot is automatically created every time this playbook is modified and saved.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {versions.map((ver) => {
                    const isSelected = selectedVersion?.id === ver.id;
                    const editorName =
                      ver.changed_by_profile?.display_name ||
                      ver.changed_by_profile?.email ||
                      authorProfile?.display_name ||
                      'IT Ops Member';

                    return (
                      <div
                        key={ver.id}
                        onClick={() => setSelectedVersion(ver)}
                        className={`cursor-pointer rounded-lg border p-3 transition-all text-xs ${
                          isSelected
                            ? 'border-primary bg-primary/10 shadow-xs'
                            : 'border-border bg-card hover:border-primary/40 hover:bg-muted/30'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Badge
                              variant={isSelected ? 'default' : 'secondary'}
                              className="text-[10px] font-mono h-5 px-1.5"
                            >
                              v{ver.version_number}
                            </Badge>
                            <span className="font-medium text-foreground truncate max-w-[160px]">
                              {(ver.snapshot.title as string) || scenario.title}
                            </span>
                          </div>
                          <span className="text-2xs font-mono text-muted-foreground">
                            {formatRelative(ver.created_at)}
                          </span>
                        </div>

                        <div className="mt-2 flex items-center justify-between text-2xs text-muted-foreground">
                          <div className="flex items-center gap-1.5">
                            {ver.changed_by_profile?.photo_url ? (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img
                                src={ver.changed_by_profile.photo_url}
                                alt=""
                                className="h-3.5 w-3.5 rounded-full object-cover"
                              />
                            ) : (
                              <IconUser className="h-3 w-3" />
                            )}
                            <span>Edited by: <strong className="text-foreground">{editorName}</strong></span>
                          </div>

                          {ver.change_note && (
                            <span className="truncate max-w-[120px] text-[10px] italic">
                              {ver.change_note}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Selected Version Snapshot Preview */}
          <div className="lg:col-span-7">
            {selectedVersion ? (
              <Card className="h-full flex flex-col">
                <CardHeader className="p-4 border-b flex flex-row items-center justify-between space-y-0">
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="font-mono text-xs">
                        v{selectedVersion.version_number}
                      </Badge>
                      <CardTitle className="text-sm font-bold">
                        {(selectedVersion.snapshot.title as string) || scenario.title}
                      </CardTitle>
                    </div>
                    <p className="text-2xs text-muted-foreground mt-1">
                      Snapshot taken on {new Date(selectedVersion.created_at).toLocaleString()}
                    </p>
                  </div>

                  {canEdit && (
                    <Button
                      variant="default"
                      size="sm"
                      className="h-8 gap-1.5 text-xs bg-amber-600 hover:bg-amber-700 text-white"
                      disabled={restoring}
                      onClick={() => handleRestore(selectedVersion)}
                    >
                      <IconRestore className="h-3.5 w-3.5" />
                      Restore Version
                    </Button>
                  )}
                </CardHeader>

                <CardContent className="p-5 flex-1 overflow-y-auto space-y-5 text-xs">
                  {/* Summary */}
                  <div>
                    <h3 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      Problem Summary
                    </h3>
                    <div className="rounded-md border bg-muted/20 p-3 leading-relaxed">
                      {(selectedVersion.snapshot.summary as string) || 'No summary recorded in this version.'}
                    </div>
                  </div>

                  {/* Quick Fix */}
                  <div>
                    <h3 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      Quick Fix
                    </h3>
                    <div className="rounded-md border bg-muted/20 p-3 leading-relaxed font-mono text-2xs">
                      {(selectedVersion.snapshot.quick_fix as string) || 'No quick fix recorded in this version.'}
                    </div>
                  </div>

                  {/* Symptoms */}
                  <div>
                    <h3 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      Symptoms &amp; Description
                    </h3>
                    <div
                      className="rounded-md border bg-muted/20 p-3 leading-relaxed prose prose-sm max-w-none dark:prose-invert"
                      dangerouslySetInnerHTML={{
                        __html:
                          (selectedVersion.snapshot.symptoms as string) ||
                          '<p class="text-muted-foreground italic">No symptoms html recorded.</p>',
                      }}
                    />
                  </div>

                  {/* Resolutions */}
                  <div>
                    <h3 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                      Resolutions &amp; Step-by-Step Procedure
                    </h3>
                    <div
                      className="rounded-md border bg-muted/20 p-3 leading-relaxed prose prose-sm max-w-none dark:prose-invert"
                      dangerouslySetInnerHTML={{
                        __html:
                          (selectedVersion.snapshot.resolutions as string) ||
                          '<p class="text-muted-foreground italic">No resolutions recorded.</p>',
                      }}
                    />
                  </div>
                </CardContent>
              </Card>
            ) : (
              <div className="h-full flex flex-col items-center justify-center p-12 text-center border rounded-xl border-dashed">
                <IconFileText className="h-10 w-10 text-muted-foreground/50 mb-3" />
                <h3 className="text-sm font-semibold text-foreground">Select a version snapshot</h3>
                <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                  Select a version from the left panel to inspect its recorded state and restore if needed.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
