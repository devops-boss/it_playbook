'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  IconArrowLeft,
  IconArrowsExchange,
  IconClock,
  IconEdit,
  IconHistory,
  IconRestore,
  IconUser,
  IconFileText,
  IconEye,
  IconBolt,
  IconCheck,
  IconCopy,
  IconPlus,
  IconMinus,
} from '@tabler/icons-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { createClient } from '@/lib/supabase/client';
import { formatRelative, cn } from '@/lib/utils';
import { FormattedText } from '@/components/ui/formatted-text';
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

interface ResolutionStep {
  step: number;
  instruction: string;
  command?: string | null;
  imageUrl?: string | null;
  imageCaption?: string | null;
}

function SanitizedHtml({
  html,
  className,
}: {
  html: unknown;
  className?: string;
}) {
  const raw = typeof html === 'string' ? html : '';
  const [safe, setSafe] = React.useState('');

  React.useEffect(() => {
    let cancelled = false;
    if (!raw) {
      setSafe('');
      return;
    }
    import('@/lib/sanitize').then(({ sanitizeHtml }) => {
      if (!cancelled) setSafe(sanitizeHtml(raw));
    });
    return () => {
      cancelled = true;
    };
  }, [raw]);

  if (!raw) return null;
  return (
    <div
      className={className}
      dangerouslySetInnerHTML={{ __html: safe }}
    />
  );
}

function isSafeMediaUrl(url: string): boolean {
  const t = url.trim();
  if (!t) return false;
  if (/^https?:\/\//i.test(t) || /^\/(?!\/)/.test(t)) return true;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(t)) return true;
  return false;
}

function getSnapshotObj(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {}
  }
  return {};
}

function formatTimestamp(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

function parseSteps(raw: unknown): ResolutionStep[] | null {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    return raw.filter((item): item is ResolutionStep => Boolean(item) && typeof item === 'object');
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is ResolutionStep => Boolean(item) && typeof item === 'object');
      }
    } catch {
      return null;
    }
  }
  return null;
}

function parseList(raw: unknown): Array<{ title?: string; text?: string; probability?: string; notes?: string }> | null {
  if (!raw) return null;
  const normalize = (arr: unknown[]) =>
    arr
      .filter((item) => item !== null && item !== undefined)
      .map((item) => (typeof item === 'object' ? (item as { title?: string; text?: string; probability?: string; notes?: string }) : { text: String(item) }));
  if (Array.isArray(raw)) return normalize(raw);
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return normalize(parsed);
    } catch {
      return null;
    }
  }
  return null;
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
  const [viewMode, setViewMode] = React.useState<'preview' | 'diff'>('preview');
  const [compareToId, setCompareToId] = React.useState<string>('previous');
  const [restoring, setRestoring] = React.useState(false);

  // Find the version object being compared against
  const previousVersion = React.useMemo(() => {
    if (!selectedVersion) return null;
    const currentIndex = versions.findIndex((v) => v.id === selectedVersion.id);
    if (currentIndex === -1 || currentIndex === versions.length - 1) return null;
    return versions[currentIndex + 1]; // sorted newest first
  }, [selectedVersion, versions]);

  const compareVersion = React.useMemo(() => {
    if (compareToId === 'live') {
      return {
        id: 'live',
        version_number: scenario.version,
        snapshot: {
          title: scenario.title,
          summary: scenario.summary,
          quick_fix: scenario.quick_fix,
          symptoms: scenario.symptoms,
          causes: scenario.causes,
          workarounds: scenario.workarounds,
          resolutions: scenario.resolutions,
          escalation: scenario.escalation,
          prevention: scenario.prevention,
          tags: scenario.tags,
        },
        change_note: 'Current live state',
        created_at: scenario.updated_at,
        changed_by: null,
        changed_by_profile: updaterProfile,
      } as VersionItem;
    }
    if (compareToId === 'previous') return previousVersion;
    return versions.find((v) => v.id === compareToId) ?? previousVersion;
  }, [compareToId, previousVersion, scenario, updaterProfile, versions]);

  const handleRestore = async (version: VersionItem) => {
    if (!confirm(`Are you sure you want to restore Version v${version.version_number}? This will revert current content to this revision.`)) {
      return;
    }

    setRestoring(true);
    const supabase = createClient();
    const snapshot = getSnapshotObj(version.snapshot);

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

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied to clipboard');
    } catch {
      toast.error('Failed to copy');
    }
  };

  // Compute differences between selected version snapshot and compared snapshot
  const diffSections = React.useMemo(() => {
    if (!selectedVersion || !compareVersion) return [];

    const cur = getSnapshotObj(selectedVersion.snapshot);
    const prev = getSnapshotObj(compareVersion.snapshot);

    const fields = [
      { key: 'title', label: 'Playbook Title' },
      { key: 'summary', label: 'Problem Summary' },
      { key: 'quick_fix', label: 'Quick Fix' },
      { key: 'symptoms', label: 'Symptoms & Description' },
      { key: 'resolutions', label: 'Resolutions & Steps' },
      { key: 'causes', label: 'Possible Causes' },
      { key: 'workarounds', label: 'Workarounds' },
      { key: 'escalation', label: 'Escalation Procedures' },
      { key: 'prevention', label: 'Prevention & Best Practices' },
    ];

    return fields.map(({ key, label }) => {
      const curVal = cur[key] ?? '';
      const prevVal = prev[key] ?? '';

      const curStr = typeof curVal === 'string' ? curVal.trim() : JSON.stringify(curVal);
      const prevStr = typeof prevVal === 'string' ? prevVal.trim() : JSON.stringify(prevVal);

      const hasChange = curStr !== prevStr;
      const isAdded = !prevStr && !!curStr;
      const isRemoved = !!prevStr && !curStr;

      return {
        key,
        label,
        hasChange,
        isAdded,
        isRemoved,
        curVal,
        prevVal,
        curStr,
        prevStr,
      };
    });
  }, [selectedVersion, compareVersion]);

  const changedCount = diffSections.filter((d) => d.hasChange).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {/* Top Header Bar */}
      <div className="border-b px-4 py-3 bg-card/40 flex flex-wrap items-center justify-between gap-3">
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
              <Badge variant="outline" className="text-[10px] font-mono">
                v{scenario.version} (Live)
              </Badge>
            </div>
            <p className="text-2xs text-muted-foreground mt-0.5">
              Review who edited <span className="font-semibold text-foreground">{scenario.title}</span>, inspect changes, and restore previous revisions.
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
            View Live Playbook
          </Button>
        </div>
      </div>

      {/* Main Grid: Left Timeline / Right Preview */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-7xl grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Revision Timeline */}
          <div className="lg:col-span-4 space-y-4">
            {/* Current Metadata Card */}
            <Card className="border-primary/20 bg-primary/5">
              <CardContent className="p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-2xs font-bold uppercase tracking-wider text-primary">
                    Current Live State
                  </span>
                  <Badge variant="secondary" className="text-[10px] font-mono">
                    v{scenario.version}
                  </Badge>
                </div>
                <div className="text-xs space-y-1.5 pt-1 border-t border-border/40">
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
              <div className="flex items-center justify-between mb-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <IconClock className="h-3.5 w-3.5" />
                  Version Snapshots ({versions.length})
                </h2>
                <span className="text-[10px] text-muted-foreground">Click to inspect</span>
              </div>

              {versions.length === 0 ? (
                <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
                  <p className="font-medium text-foreground">No previous snapshots recorded yet.</p>
                  <p className="text-2xs mt-1">
                    A revision snapshot is automatically created every time this playbook is modified and saved.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {versions.map((ver, idx) => {
                    const isSelected = selectedVersion?.id === ver.id;
                    const editorName =
                      ver.changed_by_profile?.display_name ||
                      ver.changed_by_profile?.email ||
                      authorProfile?.display_name ||
                      'IT Ops Member';
                    const snap = getSnapshotObj(ver.snapshot);

                    return (
                      <div
                        key={ver.id}
                        onClick={() => setSelectedVersion(ver)}
                        className={`cursor-pointer rounded-lg border p-3 transition-all text-xs ${
                          isSelected
                            ? 'border-primary bg-primary/10 shadow-xs ring-1 ring-primary/40'
                            : 'border-border bg-card hover:border-primary/40 hover:bg-muted/30'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Badge
                              variant={isSelected ? 'default' : 'secondary'}
                              className={cn(
                                'text-[10px] font-mono h-5 px-1.5 font-bold',
                                isSelected && 'bg-primary text-primary-foreground',
                              )}
                            >
                              v{ver.version_number}
                            </Badge>
                            <span className="font-semibold text-foreground truncate max-w-[150px]">
                              {(snap.title as string) || scenario.title}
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
                            <span className="truncate max-w-[140px]">
                              Edited by: <strong className="text-foreground">{editorName}</strong>
                            </span>
                          </div>

                          {ver.change_note ? (
                            <span className="truncate max-w-[100px] text-[10px] italic text-primary/80">
                              {ver.change_note}
                            </span>
                          ) : idx === versions.length - 1 ? (
                            <span className="text-[10px] text-muted-foreground">Initial creation</span>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Selected Version Playbook View & Diff Mode */}
          <div className="lg:col-span-8">
            {selectedVersion ? (
              <Card className="h-full flex flex-col shadow-sm border-border">
                {/* Snapshot Header with Controls */}
                <CardHeader className="p-4 border-b bg-card/60 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge variant="default" className="font-mono text-xs font-bold bg-[#233B74] text-white">
                        Snapshot v{selectedVersion.version_number}
                      </Badge>
                      <CardTitle className="text-base font-bold text-foreground">
                        {(getSnapshotObj(selectedVersion.snapshot).title as string) || scenario.title}
                      </CardTitle>
                    </div>
                    <div className="flex items-center gap-2 text-2xs text-muted-foreground mt-1">
                      <span>Saved {formatTimestamp(selectedVersion.created_at)}</span>
                      <span>&bull;</span>
                      <span>
                        Author:{' '}
                        <strong className="text-foreground">
                          {selectedVersion.changed_by_profile?.display_name ||
                            selectedVersion.changed_by_profile?.email ||
                            'IT Ops Member'}
                        </strong>
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
                    {/* View Mode Toggle: Full Playbook vs Changes Diff */}
                    <div className="flex items-center rounded-lg border bg-muted/40 p-0.5">
                      <button
                        type="button"
                        onClick={() => setViewMode('preview')}
                        className={cn(
                          'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all',
                          viewMode === 'preview'
                            ? 'bg-background text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <IconFileText className="h-3.5 w-3.5" />
                        <span>Playbook View</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('diff')}
                        className={cn(
                          'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-all',
                          viewMode === 'diff'
                            ? 'bg-background text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <IconArrowsExchange className="h-3.5 w-3.5" />
                        <span>Highlighted Changes</span>
                        {changedCount > 0 && (
                          <Badge variant="secondary" className="h-4 px-1 text-[9px] font-bold">
                            {changedCount}
                          </Badge>
                        )}
                      </button>
                    </div>

                    {canEdit && (
                      <Button
                        variant="default"
                        size="sm"
                        className="h-8 gap-1.5 text-xs bg-amber-600 hover:bg-amber-700 text-white shrink-0"
                        disabled={restoring}
                        onClick={() => handleRestore(selectedVersion)}
                      >
                        <IconRestore className="h-3.5 w-3.5" />
                        <span>Restore</span>
                      </Button>
                    )}
                  </div>
                </CardHeader>

                {/* Diff Comparison Selector Bar (visible when Diff mode is active) */}
                {viewMode === 'diff' && (
                  <div className="border-b px-4 py-2.5 bg-muted/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <span className="font-semibold text-foreground">Comparing v{selectedVersion.version_number} against:</span>
                      <select
                        value={compareToId}
                        onChange={(e) => setCompareToId(e.target.value)}
                        className="h-7 rounded border bg-background px-2 text-xs font-medium text-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
                      >
                        <option value="previous">
                          Previous Snapshot {previousVersion ? `(v${previousVersion.version_number})` : '(Initial)'}
                        </option>
                        <option value="live">Current Live Playbook (v{scenario.version})</option>
                        {versions
                          .filter((v) => v.id !== selectedVersion.id && v.id !== previousVersion?.id)
                          .map((v) => (
                            <option key={v.id} value={v.id}>
                              Snapshot v{v.version_number} ({formatRelative(v.created_at)})
                            </option>
                          ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-2 text-2xs">
                      {changedCount === 0 ? (
                        <Badge variant="outline" className="text-emerald-600 border-emerald-500/30 bg-emerald-500/10">
                          Identical (No differences)
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-amber-600 border-amber-500/30 bg-amber-500/10 font-medium">
                          {changedCount} section{changedCount === 1 ? '' : 's'} modified
                        </Badge>
                      )}
                    </div>
                  </div>
                )}

                {/* Content Body */}
                <CardContent className="p-5 flex-1 overflow-y-auto space-y-6">
                  {viewMode === 'preview' ? (
                    <FullPlaybookPreview
                      snapshot={selectedVersion.snapshot}
                      onCopy={copyToClipboard}
                    />
                  ) : (
                    <HighlightedDiffView
                      diffSections={diffSections}
                      selectedVersionNumber={selectedVersion.version_number}
                      comparedVersionNumber={compareVersion?.version_number ?? 0}
                      onCopy={copyToClipboard}
                    />
                  )}
                </CardContent>
              </Card>
            ) : (
              <div className="h-full flex flex-col items-center justify-center p-12 text-center border rounded-xl border-dashed">
                <IconFileText className="h-10 w-10 text-muted-foreground/50 mb-3" />
                <h3 className="text-sm font-semibold text-foreground">Select a version snapshot</h3>
                <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                  Select a version from the left panel to inspect its recorded state and view highlighted changes.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================= */
/* Subcomponent: Full Playbook Preview (Matches Reader typography and layout)     */
/* ============================================================================= */
function FullPlaybookPreview({
  snapshot,
  onCopy,
}: {
  snapshot: Record<string, unknown>;
  onCopy: (text: string) => void;
}) {
  const snap = getSnapshotObj(snapshot);
  const quickFixRaw = typeof snap.quick_fix === 'string' ? snap.quick_fix : '';
  const symptomsRaw = typeof snap.symptoms === 'string' ? snap.symptoms : '';
  const summary = typeof snap.summary === 'string' ? snap.summary : '';
  const resolutionSteps = parseSteps(snap.resolutions);
  const rawResolutions = typeof snap.resolutions === 'string' ? snap.resolutions : '';
  const causesList = parseList(snap.causes);
  const rawCauses = typeof snap.causes === 'string' ? snap.causes : '';
  const workaroundsList = parseList(snap.workarounds);
  const rawWorkarounds = typeof snap.workarounds === 'string' ? snap.workarounds : '';
  const escalation = typeof snap.escalation === 'string' ? snap.escalation : '';
  const prevention = typeof snap.prevention === 'string' ? snap.prevention : '';
  const tags = Array.isArray(snap.tags) ? snap.tags.map((t) => String(t)).filter(Boolean) : [];

  return (
    <div className="space-y-6">
      {/* 1. Quick Fix Banner (Signature BOS Orange Box) */}
      {quickFixRaw && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 shadow-2xs">
          <div className="flex items-center gap-2 mb-2 text-amber-600 dark:text-amber-400 font-bold text-xs uppercase tracking-wider">
            <IconBolt className="h-4 w-4" />
            <span>Quick Fix / Triage Solution</span>
          </div>
          <SanitizedHtml
            html={quickFixRaw}
            className="prose prose-sm max-w-none text-xs leading-relaxed text-foreground dark:prose-invert"
          />
        </div>
      )}

      {/* 2. Problem Summary */}
      <div>
        <h3 className="text-2xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
          Problem Summary
        </h3>
        {summary ? (
          <div className="rounded-lg border bg-card p-3.5 text-xs leading-relaxed text-foreground">
            <FormattedText text={summary} />
          </div>
        ) : (
          <p className="text-xs text-muted-foreground italic">No summary recorded in this version.</p>
        )}
      </div>

      {/* 3. Symptoms & Description */}
      <div>
        <h3 className="text-2xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
          Symptoms &amp; Description
        </h3>
        {symptomsRaw ? (
          <SanitizedHtml
            html={symptomsRaw}
            className="rounded-lg border bg-card p-3.5 prose prose-sm max-w-none text-xs leading-relaxed text-foreground dark:prose-invert"
          />
        ) : (
          <p className="text-xs text-muted-foreground italic">No symptoms recorded in this version.</p>
        )}
      </div>

      {/* 4. Resolutions & Step-by-Step Procedure */}
      <div>
        <h3 className="text-2xs font-bold uppercase tracking-wider text-muted-foreground mb-2">
          Resolutions &amp; Step-by-Step Procedure
        </h3>
        {resolutionSteps && resolutionSteps.length > 0 ? (
          <div className="space-y-3">
            {resolutionSteps.map((step, idx) => {
              const stepNumber = step.step ?? idx + 1;
              const instruction =
                typeof step.instruction === 'string'
                  ? step.instruction
                  : step.instruction != null
                    ? String(step.instruction)
                    : '';
              const command = typeof step.command === 'string' ? step.command : '';
              const imageUrl =
                typeof step.imageUrl === 'string' && isSafeMediaUrl(step.imageUrl)
                  ? step.imageUrl
                  : '';
              const imageCaption = typeof step.imageCaption === 'string' ? step.imageCaption : '';

              return (
                <div key={idx} className="rounded-xl border bg-card p-4 shadow-2xs space-y-2">
                  <div className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary font-bold text-2xs font-mono">
                      {stepNumber}
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="text-2xs font-bold uppercase tracking-wider text-primary">
                        Step {stepNumber}:{' '}
                      </span>
                      <FormattedText
                        text={instruction}
                        className="text-xs leading-relaxed text-foreground"
                      />
                    </div>
                  </div>

                  {command && (
                    <div className="ml-7 flex items-center justify-between rounded-lg bg-zinc-950 px-3 py-2 font-mono text-2xs text-zinc-200">
                      <span className="truncate pr-2">{command}</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 shrink-0 gap-1 px-1.5 text-[10px] text-zinc-400 hover:text-zinc-100"
                        onClick={() => onCopy(command)}
                      >
                        <IconCopy className="h-3 w-3" />
                        Copy
                      </Button>
                    </div>
                  )}

                  {imageUrl && (
                    <div className="ml-7 mt-2 overflow-hidden rounded-lg border bg-muted/20 p-2 max-w-md">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={imageUrl}
                        alt={imageCaption || `Step ${stepNumber} screenshot`}
                        className="max-h-56 w-auto rounded object-contain"
                      />
                      {imageCaption && (
                        <p className="mt-1 text-2xs text-muted-foreground italic">
                          Figure: {imageCaption}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : rawResolutions ? (
          <SanitizedHtml
            html={rawResolutions}
            className="rounded-lg border bg-card p-3.5 prose prose-sm max-w-none text-xs leading-relaxed text-foreground dark:prose-invert"
          />
        ) : (
          <p className="text-xs text-muted-foreground italic">No resolution steps recorded in this version.</p>
        )}
      </div>

      {/* 5. Causes & Workarounds (if present) */}
      {((causesList && causesList.length > 0) || rawCauses) && (
        <div>
          <h3 className="text-2xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
            Possible Causes
          </h3>
          {causesList && causesList.length > 0 ? (
            <ul className="rounded-lg border bg-card p-3.5 space-y-2 text-xs list-disc list-inside">
              {causesList.map((c, i) => (
                <li key={i} className="text-foreground">
                  <span className="font-semibold">{c.title || c.text}</span>
                  {c.probability && (
                    <Badge variant="outline" className="ml-2 text-[10px]">
                      {c.probability}
                    </Badge>
                  )}
                  {c.notes && <p className="text-2xs text-muted-foreground ml-4 mt-0.5">{c.notes}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <SanitizedHtml
              html={rawCauses}
              className="rounded-lg border bg-card p-3.5 prose prose-sm max-w-none text-xs leading-relaxed text-foreground dark:prose-invert"
            />
          )}
        </div>
      )}

      {((workaroundsList && workaroundsList.length > 0) || rawWorkarounds) && (
        <div>
          <h3 className="text-2xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
            Workarounds
          </h3>
          {workaroundsList && workaroundsList.length > 0 ? (
            <ul className="rounded-lg border bg-card p-3.5 space-y-2 text-xs list-disc list-inside">
              {workaroundsList.map((w, i) => (
                <li key={i} className="text-foreground">
                  <span className="font-semibold">{w.title || w.text}</span>
                  {w.notes && <p className="text-2xs text-muted-foreground ml-4 mt-0.5">{w.notes}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <SanitizedHtml
              html={rawWorkarounds}
              className="rounded-lg border bg-card p-3.5 prose prose-sm max-w-none text-xs leading-relaxed text-foreground dark:prose-invert"
            />
          )}
        </div>
      )}

      {/* 6. Escalation & Prevention */}
      {(escalation || prevention) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {escalation && (
            <div>
              <h3 className="text-2xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                Escalation
              </h3>
              <SanitizedHtml
                html={escalation}
                className="rounded-lg border bg-card p-3 prose prose-sm max-w-none text-xs leading-relaxed text-foreground dark:prose-invert"
              />
            </div>
          )}
          {prevention && (
            <div>
              <h3 className="text-2xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                Prevention
              </h3>
              <SanitizedHtml
                html={prevention}
                className="rounded-lg border bg-card p-3 prose prose-sm max-w-none text-xs leading-relaxed text-foreground dark:prose-invert"
              />
            </div>
          )}
        </div>
      )}

      {/* 7. Tags */}
      {tags.length > 0 && (
        <div>
          <h3 className="text-2xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
            Tags &amp; Keywords
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {tags.map((t, idx) => (
              <Badge key={idx} variant="secondary" className="text-2xs">
                #{t}
              </Badge>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================= */
/* Subcomponent: Highlighted Changes (Diff) View                                 */
/* ============================================================================= */
function HighlightedDiffView({
  diffSections,
  selectedVersionNumber,
  comparedVersionNumber,
  onCopy,
}: {
  diffSections: Array<{
    key: string;
    label: string;
    hasChange: boolean;
    isAdded: boolean;
    isRemoved: boolean;
    curVal: unknown;
    prevVal: unknown;
    curStr: string;
    prevStr: string;
  }>;
  selectedVersionNumber: number;
  comparedVersionNumber: number;
  onCopy: (text: string) => void;
}) {
  const [showUnchanged, setShowUnchanged] = React.useState(false);

  const displayedSections = React.useMemo(() => {
    if (showUnchanged) return diffSections;
    return diffSections.filter((d) => d.hasChange);
  }, [diffSections, showUnchanged]);

  if (diffSections.every((d) => !d.hasChange)) {
    return (
      <div className="rounded-xl border border-dashed border-emerald-500/40 bg-emerald-500/5 p-8 text-center space-y-2">
        <IconCheck className="h-8 w-8 text-emerald-500 mx-auto" />
        <h4 className="text-sm font-bold text-foreground">No Changes Detected</h4>
        <p className="text-xs text-muted-foreground max-w-md mx-auto">
          The contents of Version v{selectedVersionNumber} are identical to the compared snapshot (v{comparedVersionNumber}).
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Diff Controls & Summary */}
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          Showing differences between{' '}
          <strong className="text-foreground">v{comparedVersionNumber}</strong> (Before) and{' '}
          <strong className="text-foreground">v{selectedVersionNumber}</strong> (After).
        </p>

        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => setShowUnchanged((prev) => !prev)}
        >
          {showUnchanged ? 'Hide Unchanged Sections' : 'Show All Sections'}
        </Button>
      </div>

      {/* Sections List */}
      <div className="space-y-5">
        {displayedSections.map((sec) => {
          if (!sec.hasChange) {
            return (
              <div key={sec.key} className="rounded-lg border border-border/50 bg-muted/20 p-3 opacity-60">
                <div className="flex items-center justify-between text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <span>{sec.label}</span>
                  <Badge variant="outline" className="text-[9px]">Unchanged</Badge>
                </div>
              </div>
            );
          }

          return (
            <div
              key={sec.key}
              className="rounded-xl border border-amber-500/30 bg-card p-4 shadow-2xs space-y-3"
            >
              {/* Section Header */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-foreground">
                    {sec.label}
                  </span>
                  {sec.isAdded && (
                    <Badge variant="default" className="text-[10px] bg-emerald-600 text-white font-medium">
                      + Added
                    </Badge>
                  )}
                  {sec.isRemoved && (
                    <Badge variant="destructive" className="text-[10px] font-medium">
                      - Removed
                    </Badge>
                  )}
                  {!sec.isAdded && !sec.isRemoved && (
                    <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-500/40 bg-amber-500/10 font-medium">
                      Modified
                    </Badge>
                  )}
                </div>
              </div>

              {/* Side-by-side or Stacked Diff */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {/* BEFORE / PREVIOUS */}
                <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    <span className="flex items-center gap-1">
                      <IconMinus className="h-3 w-3" />
                      Before (v{comparedVersionNumber})
                    </span>
                    <span className="text-[10px] opacity-75 font-mono">Previous</span>
                  </div>
                  <div className="pt-1 border-t border-rose-500/20 text-xs leading-relaxed text-foreground/80">
                    {renderDiffContent(sec.key, sec.prevVal, onCopy)}
                  </div>
                </div>

                {/* AFTER / CURRENT */}
                <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                    <span className="flex items-center gap-1">
                      <IconPlus className="h-3 w-3" />
                      After (v{selectedVersionNumber})
                    </span>
                    <span className="text-[10px] opacity-75 font-mono">This Version</span>
                  </div>
                  <div className="pt-1 border-t border-emerald-500/20 text-xs leading-relaxed text-foreground">
                    {renderDiffContent(sec.key, sec.curVal, onCopy)}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function renderDiffContent(key: string, val: unknown, onCopy: (text: string) => void) {
  if (!val || (typeof val === 'string' && !val.trim())) {
    return <span className="text-muted-foreground italic text-2xs">(Empty)</span>;
  }

  if (key === 'resolutions') {
    const steps = parseSteps(val);
    if (steps && steps.length > 0) {
      return (
        <div className="space-y-2">
          {steps.map((s, idx) => {
            const instruction =
              typeof s.instruction === 'string'
                ? s.instruction
                : s.instruction != null
                  ? String(s.instruction)
                  : '';
            const command = typeof s.command === 'string' ? s.command : '';

            return (
              <div key={idx} className="rounded border bg-background/80 p-2 text-2xs space-y-1">
                <span className="font-bold text-primary font-mono">Step {s.step ?? idx + 1}: </span>
                <FormattedText text={instruction} />
                {command && (
                  <div className="mt-1 flex items-center justify-between rounded bg-zinc-950 px-2 py-1 font-mono text-[10px] text-zinc-200">
                    <span className="truncate">{command}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-5 px-1 text-[9px] text-zinc-400 hover:text-white"
                      onClick={() => onCopy(command)}
                    >
                      Copy
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      );
    }
  }

  if (typeof val === 'string') {
    if (/<[a-z][\s\S]*>/i.test(val)) {
      return (
        <SanitizedHtml
          html={val}
          className="prose prose-sm max-w-none text-xs leading-relaxed dark:prose-invert"
        />
      );
    }
    return <FormattedText text={val} />;
  }

  return <pre className="font-mono text-2xs whitespace-pre-wrap">{JSON.stringify(val, null, 2)}</pre>;
}
