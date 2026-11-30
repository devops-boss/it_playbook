'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  IconAlertTriangle,
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  IconChevronRight,
  IconDots,
  IconEye,
  IconEyeOff,
  IconFolder,
  IconGripVertical,
  IconPencil,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createClient } from '@/lib/supabase/client';
import { cn, slugify } from '@/lib/utils';
import type { Category } from '@/types/database';

interface CategoryTreeManagerProps {
  categories: Category[];
}

/**
 * The category tree manager.
 *
 * Categories can be renamed, re-ordered, re-parented by drag and drop,
 * deactivated and merged. Renames keep the slug, so existing links and
 * saved filters keep working.
 */
export function CategoryTreeManager({ categories }: CategoryTreeManagerProps) {
  const router = useRouter();
  const [tree, setTree] = React.useState(categories);
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set());
  const [editing, setEditing] = React.useState<Category | null>(null);
  const [creatingUnder, setCreatingUnder] = React.useState<Category | null>(null);
  const [isCreatingRoot, setIsCreatingRoot] = React.useState(false);
  const [mergeSource, setMergeSource] = React.useState<Category | null>(null);
  const [mergeTargetId, setMergeTargetId] = React.useState('');
  const [impact, setImpact] = React.useState<{
    scenario_count: number;
    account_count: number;
  } | null>(null);
  const [activeId, setActiveId] = React.useState<string | null>(null);

  React.useEffect(() => setTree(categories), [categories]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const childrenOf = React.useCallback(
    (parentId: string | null) =>
      tree
        .filter((c) => c.parent_id === parentId)
        .sort((a, b) => a.sort_order - b.sort_order),
    [tree],
  );

  const refreshImpact = async (category: Category) => {
    const supabase = createClient();
    const { data, error } = await supabase.rpc('get_config_impact', {
      p_config_type: 'category',
      p_config_id: category.id,
    });
    // Showing "0" because the read failed would be read as "this category
    // affects nothing", which is the opposite of what a failure means.
    if (error) {
      setImpact(null);
      toast.error(`Could not work out the impact of this change: ${error.message}`);
      return;
    }
    if (data && data.length > 0) {
      setImpact({
        scenario_count: Number(data[0].scenario_count),
        account_count: Number(data[0].account_count),
      });
    } else {
      setImpact({ scenario_count: 0, account_count: 0 });
    }
  };

  const reorderCategory = async (category: Category, direction: -1 | 1) => {
    const siblings = childrenOf(category.parent_id);
    const currentIndex = siblings.findIndex((c) => c.id === category.id);
    const targetIndex = currentIndex + direction;
    if (targetIndex < 0 || targetIndex >= siblings.length) return;

    const newSiblings = [...siblings];
    const [moved] = newSiblings.splice(currentIndex, 1);
    newSiblings.splice(targetIndex, 0, moved);

    const updates = newSiblings.map((c, idx) => ({
      id: c.id,
      sort_order: idx * 10,
    }));

    setTree((prev) =>
      prev.map((c) => {
        const found = updates.find((u) => u.id === c.id);
        return found ? { ...c, sort_order: found.sort_order } : c;
      }),
    );

    const supabase = createClient();
    try {
      await Promise.all(
        updates.map((u) =>
          supabase.from('pb_categories').update({ sort_order: u.sort_order }).eq('id', u.id),
        ),
      );
      toast.success(`${category.name} reordered`);
    } catch (err) {
      toast.error('Failed to update category order');
    }
  };

  const onDragEnd = async (event: DragEndEvent) => {
    setActiveId(null);
    const { active, over } = event;
    if (!over) return;

    const draggedId = String(active.id);
    const overId = String(over.id);

    if (draggedId === overId) return;

    const dragged = tree.find((c) => c.id === draggedId);
    if (!dragged) return;

    const supabase = createClient();

    // 1. Dropping onto root zone: Move to top level
    if (overId === 'root') {
      const topSiblings = tree.filter((c) => c.parent_id === null && c.id !== draggedId);
      const newSortOrder = (topSiblings.length > 0 ? Math.max(...topSiblings.map((c) => c.sort_order ?? 0)) : 0) + 10;

      const { error } = await supabase
        .from('pb_categories')
        .update({ parent_id: null, sort_order: newSortOrder })
        .eq('id', draggedId);

      if (error) {
        toast.error(error.message);
        return;
      }

      setTree((prev) =>
        prev.map((c) => (c.id === draggedId ? { ...c, parent_id: null, sort_order: newSortOrder } : c)),
      );
      toast.success(`${dragged.name} moved to top level`);
      return;
    }

    // Refuse to drop a category into its own subtree.
    if (isDescendant(tree, overId, draggedId)) {
      toast.error('A category cannot be moved inside itself.');
      return;
    }

    const overCategory = tree.find((c) => c.id === overId);
    if (!overCategory) return;

    // 2. Dragging onto a sibling: Reorder among siblings!
    if (dragged.parent_id === overCategory.parent_id) {
      const siblings = childrenOf(dragged.parent_id);
      const draggedIndex = siblings.findIndex((c) => c.id === draggedId);
      const overIndex = siblings.findIndex((c) => c.id === overId);

      if (draggedIndex !== -1 && overIndex !== -1) {
        const newSiblings = [...siblings];
        const [moved] = newSiblings.splice(draggedIndex, 1);
        newSiblings.splice(overIndex, 0, moved);

        const updates = newSiblings.map((c, idx) => ({
          id: c.id,
          sort_order: idx * 10,
        }));

        setTree((prev) =>
          prev.map((c) => {
            const found = updates.find((u) => u.id === c.id);
            return found ? { ...c, sort_order: found.sort_order } : c;
          }),
        );

        await Promise.all(
          updates.map((u) =>
            supabase.from('pb_categories').update({ sort_order: u.sort_order }).eq('id', u.id),
          ),
        );
        toast.success(`${dragged.name} reordered`);
        return;
      }
    }

    // 3. Dragging onto a different category: Nest inside overCategory
    const newParentId = overId;
    const destChildren = childrenOf(newParentId);
    const newSortOrder = (destChildren.length > 0 ? Math.max(...destChildren.map((c) => c.sort_order ?? 0)) : 0) + 10;

    const { error } = await supabase
      .from('pb_categories')
      .update({ parent_id: newParentId, sort_order: newSortOrder })
      .eq('id', draggedId);

    if (error) {
      toast.error(error.message);
      return;
    }

    setTree((prev) =>
      prev.map((c) => (c.id === draggedId ? { ...c, parent_id: newParentId, sort_order: newSortOrder } : c)),
    );
    toast.success(`${dragged.name} moved under ${overCategory.name}`);
  };

  const toggleActive = async (category: Category) => {
    const supabase = createClient();
    const { error } = await supabase
      .from('pb_categories')
      .update({ is_active: !category.is_active })
      .eq('id', category.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    setTree((prev) =>
      prev.map((c) => (c.id === category.id ? { ...c, is_active: !c.is_active } : c)),
    );
  };

  const deleteCategory = async (category: Category) => {
    const supabase = createClient();
    await refreshImpact(category);

    const { count } = await supabase
      .from('pb_scenarios')
      .select('id', { count: 'exact', head: true })
      .eq('category_id', category.id)
      .is('deleted_at', null);

    if ((count ?? 0) > 0) {
      toast.error(
        `${category.name} is used by ${count} scenario${count === 1 ? '' : 's'}. ` +
          'Deactivate or merge it instead of deleting.',
      );
      return;
    }

    const { error } = await supabase
      .from('pb_categories')
      .delete()
      .eq('id', category.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    setTree((prev) => prev.filter((c) => c.id !== category.id));
    toast.success(`${category.name} deleted`);
  };

  const merge = async () => {
    if (!mergeSource || !mergeTargetId) return;
    const supabase = createClient();
    const { data, error } = await supabase.rpc('merge_categories', {
      p_source_id: mergeSource.id,
      p_target_id: mergeTargetId,
    });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(data ?? 'Categories merged');
    setMergeSource(null);
    setMergeTargetId('');
    router.refresh();
  };

  const renderNode = (category: Category, depth: number): React.ReactNode => {
    const children = childrenOf(category.id);
    const siblings = childrenOf(category.parent_id);
    const indexInSiblings = siblings.findIndex((c) => c.id === category.id);
    const isFirst = indexInSiblings <= 0;
    const isLast = indexInSiblings === siblings.length - 1;
    const isOpen = expanded.has(category.id);
    const isActive = activeId === category.id;

    return (
      <React.Fragment key={category.id}>
        <div
          className={cn(
            'group flex items-center gap-1.5 rounded-md border border-transparent px-1.5 py-1 transition-colors',
            'hover:border-border hover:bg-accent/40',
            !category.is_active && 'opacity-50',
          )}
          style={{ marginLeft: depth * 20 }}
        >
          <DragHandle id={category.id} />

          {children.length > 0 ? (
            <button
              type="button"
              className="flex h-4 w-4 shrink-0 items-center justify-center"
              onClick={() =>
                setExpanded((prev) => {
                  const next = new Set(prev);
                  if (next.has(category.id)) next.delete(category.id);
                  else next.add(category.id);
                  return next;
                })
              }
              aria-label={isOpen ? `Collapse ${category.name}` : `Expand ${category.name}`}
            >
              {isOpen ? (
                <IconChevronDown className="h-3 w-3" />
              ) : (
                <IconChevronRight className="h-3 w-3" />
              )}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}

          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: category.color ?? '#94a3b8' }}
            aria-hidden
          />

          <span className="min-w-0 flex-1 truncate text-xs font-medium">
            {category.name}
          </span>

          <span className="shrink-0 font-mono text-2xs text-muted-foreground/60">
            {category.slug}
          </span>

          {/* Sibling Reordering Controls (Move Up / Move Down) */}
          <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100 transition-opacity">
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 text-muted-foreground hover:text-foreground disabled:opacity-20"
              disabled={isFirst}
              onClick={(e) => {
                e.stopPropagation();
                reorderCategory(category, -1);
              }}
              title="Move Up"
              aria-label={`Move ${category.name} up`}
            >
              <IconArrowUp className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 text-muted-foreground hover:text-foreground disabled:opacity-20"
              disabled={isLast}
              onClick={(e) => {
                e.stopPropagation();
                reorderCategory(category, 1);
              }}
              title="Move Down"
              aria-label={`Move ${category.name} down`}
            >
              <IconArrowDown className="h-3.5 w-3.5" />
            </Button>
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 opacity-0 group-hover:opacity-100"
                aria-label={`Actions for ${category.name}`}
              >
                <IconDots className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                disabled={isFirst}
                onSelect={() => reorderCategory(category, -1)}
              >
                <IconArrowUp className="h-3.5 w-3.5" />
                Move Up
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={isLast}
                onSelect={() => reorderCategory(category, 1)}
              >
                <IconArrowDown className="h-3.5 w-3.5" />
                Move Down
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setEditing(category)}>
                <IconPencil className="h-3.5 w-3.5" />
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setCreatingUnder(category)}>
                <IconPlus className="h-3.5 w-3.5" />
                Add subcategory
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setMergeSource(category)}>
                <IconFolder className="h-3.5 w-3.5" />
                Merge into…
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => toggleActive(category)}>
                {category.is_active ? (
                  <>
                    <IconEyeOff className="h-3.5 w-3.5" />
                    Deactivate
                  </>
                ) : (
                  <>
                    <IconEye className="h-3.5 w-3.5" />
                    Activate
                  </>
                )}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => deleteCategory(category)}
                className="text-destructive"
              >
                <IconTrash className="h-3.5 w-3.5" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {isOpen && children.map((child) => renderNode(child, depth + 1))}
      </React.Fragment>
    );
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <div className="mb-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold tracking-tight">Categories</h1>
          <p className="mt-0.5 max-w-2xl text-xs text-muted-foreground">
            The category tree drives the sidebar, the category pages and the default
            coverage-matrix axis. Drag a category onto another to nest it; its slug
            stays stable so links keep working after a rename.
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setEditing(null);
            setCreatingUnder(null);
            setIsCreatingRoot(true);
          }}
          className="gap-1.5 self-start sm:self-auto shrink-0 bg-[#233B74] text-white hover:bg-[#233B74]/90"
        >
          <IconPlus className="h-4 w-4" />
          Add Category
        </Button>
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={(e) => setActiveId(String(e.active.id))}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveId(null)}
      >
        <Card>
          <CardContent className="p-2">
            <RootDropZone />
            {childrenOf(null).map((category) => renderNode(category, 0))}
          </CardContent>
        </Card>

        <DragOverlay>
          {activeId && (
            <div className="rounded-md border bg-card px-2 py-1 text-xs font-medium shadow-lg">
              {tree.find((c) => c.id === activeId)?.name}
            </div>
          )}
        </DragOverlay>
      </DndContext>

      <CategoryDialog
        open={editing !== null || creatingUnder !== null || isCreatingRoot}
        category={editing}
        parentId={creatingUnder?.id ?? null}
        onClose={() => {
          setEditing(null);
          setCreatingUnder(null);
          setIsCreatingRoot(false);
        }}
        onSaved={() => router.refresh()}
      />

      <Dialog
        open={mergeSource !== null}
        onOpenChange={(o) => !o && setMergeSource(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Merge category</DialogTitle>
            <DialogDescription>
              Move every scenario and child category from{' '}
              <strong>{mergeSource?.name}</strong> into another category. The
              source is deactivated afterwards.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="merge-target">Merge into</Label>
            <select
              id="merge-target"
              value={mergeTargetId}
              onChange={(e) => setMergeTargetId(e.target.value)}
              className="h-9 w-full rounded-md border bg-background px-2 text-xs"
            >
              <option value="">Choose a category…</option>
              {tree
                .filter((c) => c.id !== mergeSource?.id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>

          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setMergeSource(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!mergeTargetId}
              onClick={merge}
            >
              Merge
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DragHandle({ id }: { id: string }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id });

  return (
    <button
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      className={cn(
        'flex h-4 w-3 shrink-0 cursor-grab items-center justify-center text-muted-foreground/50 active:cursor-grabbing',
        isDragging && 'opacity-30',
      )}
      aria-label="Drag to move"
    >
      <IconGripVertical className="h-3 w-3" />
    </button>
  );
}

function RootDropZone() {
  const { setNodeRef, isOver } = useDroppable({ id: 'root' });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'mb-1 rounded-md border border-dashed px-2 py-1.5 text-2xs text-muted-foreground transition-colors',
        isOver ? 'border-primary bg-primary/5 text-primary' : 'border-border',
      )}
    >
      Top level - drop here to un-nest
    </div>
  );
}

function CategoryDialog({
  open,
  category,
  parentId,
  onClose,
  onSaved,
}: {
  open: boolean;
  category: Category | null;
  parentId: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = React.useState('');
  const [color, setColor] = React.useState('#64748b');
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (category) {
      setName(category.name);
      setColor(category.color ?? '#64748b');
    } else {
      setName('');
      setColor('#64748b');
    }
  }, [category, open]);

  const save = async () => {
    if (!name.trim()) return;
    setSaving(true);
    const supabase = createClient();

    try {
      if (category) {
        // The slug is intentionally preserved so links and saved filters
        // keep working after a rename.
        const { error } = await supabase
          .from('pb_categories')
          .update({ name: name.trim(), color })
          .eq('id', category.id);
        if (error) throw error;
        toast.success('Category renamed - existing links still work');
      } else {
        const { error } = await supabase.from('pb_categories').insert({
          name: name.trim(),
          slug: `${slugify(name)}-${Date.now().toString(36).slice(-4)}`,
          parent_id: parentId,
          color,
          sort_order: 999,
          is_active: true,
          is_global: true,
        });
        if (error) throw error;
        toast.success('Category created');
      }
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{category ? 'Rename category' : 'New category'}</DialogTitle>
          <DialogDescription>
            {category
              ? 'The URL slug stays the same, so bookmarks and saved filters keep working.'
              : parentId
                ? 'This will be nested under the selected category.'
                : 'This will be a top-level category.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="cat-name">Name</Label>
            <Input
              id="cat-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Wireless"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cat-color">Colour</Label>
            <div className="flex items-center gap-2">
              <input
                id="cat-color"
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-8 w-12 cursor-pointer rounded-md border bg-transparent"
              />
              <span className="font-mono text-2xs text-muted-foreground">{color}</span>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" onClick={save} disabled={!name.trim() || saving}>
            {saving ? 'Saving…' : category ? 'Save' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Is `candidateId` a descendant of `ancestorId`? */
function isDescendant(
  tree: Category[],
  candidateId: string,
  ancestorId: string,
): boolean {
  let current = tree.find((c) => c.id === candidateId);
  while (current?.parent_id) {
    if (current.parent_id === ancestorId) return true;
    current = tree.find((c) => c.id === current!.parent_id);
  }
  return false;
}
