'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  IconArrowLeft,
  IconBook2,
  IconFilter,
  IconPlus,
  IconSearch,
  IconX,
} from '@tabler/icons-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScenarioCard } from '@/components/scenarios/scenario-card';
import { buildCriteriaLookup, resolveChips } from '@/lib/data/criteria-lookup';
import type { Category, CriteriaField, CriteriaOption, Scenario, ScenarioCriteriaValue, SearchResult } from '@/types/database';

interface SopDirectoryViewProps {
  playbooks: Scenario[];
  categories: Category[];
  fields: CriteriaField[];
  optionsByField: Record<string, CriteriaOption[]>;
  criteriaValues: Record<string, ScenarioCriteriaValue[]>;
}

export function SopDirectoryView({
  playbooks,
  categories,
  fields,
  optionsByField,
  criteriaValues,
}: SopDirectoryViewProps) {
  const [search, setSearch] = React.useState('');
  const [selectedCategory, setSelectedCategory] = React.useState<string | null>(null);

  // Criteria chips lookup
  const lookup = React.useMemo(
    () => buildCriteriaLookup(categories, fields, optionsByField),
    [categories, fields, optionsByField],
  );

  const chipsFor = React.useCallback(
    (item: Scenario) => {
      const vals = criteriaValues[item.id] ?? [];
      const fakeResult: SearchResult = {
        id: item.id,
        title: item.title,
        slug: item.slug,
        summary: item.summary,
        quick_fix: item.quick_fix,
        sample_ticket_ids: item.sample_ticket_ids,
        category_id: item.category_id,
        category_name: categories.find((c) => c.id === item.category_id)?.name ?? null,
        category_color: categories.find((c) => c.id === item.category_id)?.color ?? null,
        status: item.status,
        occurrence_count: item.occurrence_count,
        last_occurred_at: item.last_occurred_at,
        created_at: item.created_at,
        updated_at: item.updated_at,
        is_global: true,
        account_id: item.account_id,
        account_name: null,
        account_code: null,
        account_color: null,
      };
      return resolveChips(fakeResult, vals, lookup);
    },
    [categories, criteriaValues, lookup],
  );

  // Category counts
  const categoryCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of playbooks) {
      if (p.category_id) {
        counts[p.category_id] = (counts[p.category_id] ?? 0) + 1;
      }
    }
    return counts;
  }, [playbooks]);

  // Filtered list
  const filtered = React.useMemo(() => {
    let list = playbooks;

    if (selectedCategory) {
      list = list.filter((p) => p.category_id === selectedCategory);
    }

    if (search.trim()) {
      const q = search.toLowerCase().trim();
      list = list.filter((p) => {
        const titleMatch = p.title.toLowerCase().includes(q);
        const summaryMatch = (p.summary ?? '').toLowerCase().includes(q);
        const tagMatch = Array.isArray(p.tags) && p.tags.some((t) => t.toLowerCase().includes(q));
        return titleMatch || summaryMatch || tagMatch;
      });
    }

    return list;
  }, [playbooks, search, selectedCategory]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {/* Top Header Bar */}
      <div className="border-b px-4 py-4 sm:px-6 bg-card/40">
        <div className="mx-auto max-w-7xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Link
                href="/"
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors mr-1"
              >
                <IconArrowLeft className="h-3.5 w-3.5" />
                <span>Dashboard</span>
              </Link>
              <span className="text-muted-foreground/40">&bull;</span>
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-2xs">
                  <IconBook2 className="h-4 w-4" />
                </span>
                <h1 className="text-base font-bold tracking-tight text-foreground">
                  Documentation &amp; SOP Setup Guides
                </h1>
                <Badge variant="outline" className="text-xs font-mono font-bold text-indigo-600 border-indigo-500/30 bg-indigo-500/10">
                  {playbooks.length} Total
                </Badge>
              </div>
            </div>
            <p className="text-xs text-muted-foreground max-w-2xl pl-0 sm:pl-7">
              All official standard operating procedures, documentation walkthroughs, and onboarding setup guides compiled in one centralized directory.
            </p>
          </div>

          <div className="flex items-center gap-2.5 self-start sm:self-auto shrink-0">
            <Button
              size="sm"
              className="gap-1.5 bg-[#233B74] text-white hover:bg-[#1c305e] text-xs h-8"
              asChild
            >
              <Link href="/scenarios/new">
                <IconPlus className="h-3.5 w-3.5" />
                <span>New SOP Guide</span>
              </Link>
            </Button>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-7xl space-y-5">
          {/* Filter Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            {/* Search Input */}
            <div className="relative flex-1 max-w-md">
              <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                type="text"
                placeholder="Search SOP title, keyword, summary or #tags..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 pr-8 h-9 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <IconX className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 text-xs">
              <Button
                variant={selectedCategory === null ? 'default' : 'outline'}
                size="sm"
                onClick={() => setSelectedCategory(null)}
                className="h-8 text-xs font-medium shrink-0"
              >
                All SOPs ({playbooks.length})
              </Button>
              {categories
                .filter((cat) => (categoryCounts[cat.id] ?? 0) > 0)
                .map((cat) => (
                  <Button
                    key={cat.id}
                    variant={selectedCategory === cat.id ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setSelectedCategory(selectedCategory === cat.id ? null : cat.id)}
                    className="h-8 text-xs font-medium shrink-0 gap-1.5"
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: cat.color ?? '#64748b' }}
                    />
                    <span>{cat.name}</span>
                    <span className="opacity-70 font-mono text-[10px]">
                      ({categoryCounts[cat.id]})
                    </span>
                  </Button>
                ))}
            </div>
          </div>

          {/* SOP Cards Grid */}
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed p-12 text-center space-y-3 bg-muted/10">
              <IconBook2 className="h-10 w-10 text-muted-foreground/40 mx-auto" />
              <h3 className="text-sm font-semibold text-foreground">No SOP Guides Found</h3>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                {search || selectedCategory
                  ? 'No documentation playbooks matched your filter criteria. Try clearing the search.'
                  : 'No documentation or SOP setup guides have been published yet.'}
              </p>
              {(search || selectedCategory) && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-xs h-8"
                  onClick={() => {
                    setSearch('');
                    setSelectedCategory(null);
                  }}
                >
                  Clear Filters
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filtered.map((item) => (
                <ScenarioCard
                  key={item.id}
                  id={item.id}
                  title={item.title}
                  slug={item.slug}
                  summary={item.summary}
                  quickFix={item.quick_fix}
                  sampleTicketIds={item.sample_ticket_ids}
                  searchQuery={search}
                  occurrenceCount={item.occurrence_count}
                  lastOccurredAt={item.last_occurred_at}
                  updatedAt={item.updated_at}
                  isGlobal={true}
                  status={item.status}
                  isDocumentation={true}
                  chips={chipsFor(item)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
