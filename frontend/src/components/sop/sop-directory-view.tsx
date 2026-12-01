'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  IconArrowLeft,
  IconBook2,
  IconPlus,
  IconSearch,
  IconX,
} from '@tabler/icons-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScenarioCard } from '@/components/scenarios/scenario-card';
import { buildCriteriaLookup, resolveChips } from '@/lib/data/criteria-lookup';
import type {
  Account,
  Category,
  CriteriaField,
  CriteriaOption,
  Scenario,
  ScenarioCriteriaValue,
} from '@/types/database';

interface SopDirectoryViewProps {
  playbooks: Scenario[];
  accounts: Account[];
  categories: Category[];
  fields: CriteriaField[];
  optionsByField: Record<string, CriteriaOption[]>;
  criteriaValues: Record<string, ScenarioCriteriaValue[]>;
}

export function SopDirectoryView({
  playbooks,
  accounts,
  categories,
  fields,
  optionsByField,
  criteriaValues,
}: SopDirectoryViewProps) {
  const [search, setSearch] = React.useState('');
  const [selectedCategory, setSelectedCategory] = React.useState<string | null>(null);

  const lookup = React.useMemo(
    () => buildCriteriaLookup(fields, optionsByField, categories),
    [fields, optionsByField, categories],
  );

  const accountNames = React.useMemo(
    () => new Map(accounts.map((a) => [a.id, a.name])),
    [accounts],
  );

  const categoryNames = React.useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );

  const chipsFor = React.useCallback(
    (item: Scenario) => {
      const vals = criteriaValues[item.id] ?? [];
      return resolveChips(
        {
          account_id: item.account_id,
          category_id: item.category_id,
          issue_type_id: item.issue_type_id,
          severity_id: item.severity_id,
          impact_scope_id: item.impact_scope_id,
          is_global: item.is_global,
        },
        vals,
        lookup,
        accountNames,
        categoryNames,
      );
    },
    [criteriaValues, lookup, accountNames, categoryNames],
  );

  const categoryCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of playbooks) {
      if (p.category_id) {
        counts[p.category_id] = (counts[p.category_id] ?? 0) + 1;
      }
    }
    return counts;
  }, [playbooks]);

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
        const tagMatch =
          Array.isArray(p.tags) && p.tags.some((t) => String(t).toLowerCase().includes(q));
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
            <div className="flex items-center gap-2 flex-wrap">
              <Link
                href="/"
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors mr-1"
              >
                <IconArrowLeft className="h-3.5 w-3.5" />
                <span>Dashboard</span>
              </Link>
              <span className="text-muted-foreground/40">&bull;</span>
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 shadow-2xs">
                  <IconBook2 className="h-4 w-4" />
                </span>
                <h1 className="text-base font-bold tracking-tight text-foreground">
                  Documentation &amp; SOP Setup Guides
                </h1>
                <Badge
                  variant="outline"
                  className="text-xs font-mono font-bold text-blue-600 dark:text-blue-400 border-blue-500/30 bg-blue-500/10"
                >
                  {playbooks.length} Total
                </Badge>
              </div>
            </div>
            <p className="text-xs text-muted-foreground max-w-2xl pl-0 sm:pl-7">
              All official standard operating procedures, documentation walkthroughs, and onboarding setup guides compiled in one directory.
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
                  aria-label="Clear search"
                >
                  <IconX className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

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
                    onClick={() =>
                      setSelectedCategory(selectedCategory === cat.id ? null : cat.id)
                    }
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

          {/* SOP Cards List */}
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
                  searchQuery={search}
                  occurrenceCount={item.occurrence_count}
                  lastOccurredAt={item.last_occurred_at}
                  updatedAt={item.updated_at}
                  isGlobal={item.is_global}
                  accountName={item.account_id ? accountNames.get(item.account_id) ?? null : null}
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

