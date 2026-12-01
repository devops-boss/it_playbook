import { NextRequest, NextResponse } from 'next/server';
import { can, getCurrentUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_PAYLOAD_KEYS = [
  'title',
  'summary',
  'quick_fix',
  'symptoms',
  'causes',
  'workarounds',
  'resolutions',
  'escalation',
  'prevention',
  'custom_sections',
  'status',
  'is_global',
  'tags',
  'account_id',
  'category_id',
  'issue_type_id',
  'severity_id',
  'impact_scope_id',
] as const;

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const {
      id: scenarioIdParam,
      payload,
      account_ids = [],
      is_global = false,
      custom_criteria = {},
      flowchart = null,
    } = body;

    if (!payload || typeof payload !== 'object' || !payload.title || !String(payload.title).trim()) {
      return NextResponse.json({ error: 'A playbook title is required.' }, { status: 400 });
    }

    const cleanPayload: Record<string, unknown> = {};
    for (const key of ALLOWED_PAYLOAD_KEYS) {
      if (key in payload) {
        cleanPayload[key] = (payload as Record<string, unknown>)[key];
      }
    }

    const supabase = createClient();
    let scenarioId = scenarioIdParam ? String(scenarioIdParam).trim() : '';
    let scenarioSlug = '';

    if (scenarioId && !UUID_REGEX.test(scenarioId)) {
      return NextResponse.json({ error: 'Invalid scenario ID.' }, { status: 400 });
    }

    if (!scenarioId) {
      if (!can(user, 'create_scenarios') && !can(user, 'edit_any_scenario')) {
        return NextResponse.json({ error: 'Permission denied: cannot create scenarios' }, { status: 403 });
      }

      const { data, error } = await supabase
        .from('pb_scenarios')
        .insert({
          ...cleanPayload,
          created_by: user.id,
          updated_by: user.id,
          version: 1,
        })
        .select('id, slug')
        .single();

      if (error) {
        console.error('Error inserting scenario:', error);
        throw error;
      }
      scenarioId = data.id;
      scenarioSlug = data.slug;
    } else {
      const { data: existing, error: existingErr } = await supabase
        .from('pb_scenarios')
        .select('id, created_by, status')
        .eq('id', scenarioId)
        .is('deleted_at', null)
        .maybeSingle();

      if (existingErr) throw existingErr;
      if (!existing) {
        return NextResponse.json({ error: 'Scenario not found' }, { status: 404 });
      }

      const canEditTarget =
        can(user, 'edit_any_scenario') ||
        (existing.created_by === user.id &&
          (can(user, 'edit_own_scenario') || existing.status === 'draft')) ||
        (existing.status === 'pending_review' && can(user, 'review_scenario'));

      if (!canEditTarget) {
        return NextResponse.json({ error: 'Permission denied: cannot edit this scenario' }, { status: 403 });
      }

      const { data, error } = await supabase
        .from('pb_scenarios')
        .update({
          ...cleanPayload,
          updated_by: user.id,
          updated_at: new Date().toISOString(),
        })
        .eq('id', scenarioId)
        .select('id, slug')
        .single();

      if (error) {
        console.error('Error updating scenario:', error);
        throw error;
      }
      if (data?.slug) scenarioSlug = data.slug;
    }

    if (!scenarioSlug && scenarioId) {
      const { data: scenData } = await supabase
        .from('pb_scenarios')
        .select('slug')
        .eq('id', scenarioId)
        .maybeSingle();
      if (scenData?.slug) scenarioSlug = scenData.slug;
    }

    // Sync multi-account relations (pb_scenario_accounts)
    try {
      await supabase.from('pb_scenario_accounts').delete().eq('scenario_id', scenarioId);

      if (!is_global && Array.isArray(account_ids) && account_ids.length > 0) {
        const validAccIds = account_ids.filter((id: unknown) => typeof id === 'string' && UUID_REGEX.test(id));
        if (validAccIds.length > 0) {
          const accRows = validAccIds.map((accId: string) => ({
            scenario_id: scenarioId,
            account_id: accId,
          }));
          await supabase.from('pb_scenario_accounts').insert(accRows);
        }
      }
    } catch (accErr) {
      console.warn('Non-fatal error syncing scenario accounts:', accErr);
    }

    // Sync custom criteria (pb_scenario_criteria_values)
    try {
      if (custom_criteria && typeof custom_criteria === 'object') {
        for (const [fieldId, values] of Object.entries(custom_criteria)) {
          if (!UUID_REGEX.test(fieldId)) continue;
          await supabase
            .from('pb_scenario_criteria_values')
            .delete()
            .eq('scenario_id', scenarioId)
            .eq('field_id', fieldId);

          if (Array.isArray(values)) {
            for (const value of values) {
              const strVal = String(value);
              const isOption = UUID_REGEX.test(strVal);
              await supabase.from('pb_scenario_criteria_values').insert({
                scenario_id: scenarioId,
                field_id: fieldId,
                option_id: isOption ? strVal : null,
                value_text: isOption ? null : strVal,
              });
            }
          }
        }
      }
    } catch (critErr) {
      console.warn('Non-fatal error syncing scenario criteria values:', critErr);
    }

    // Sync flowchart (permission already verified above)
    try {
      if (flowchart && Array.isArray(flowchart.nodes) && flowchart.nodes.length > 0) {
        const adminSupabase = createAdminClient();
        await adminSupabase.from('pb_flowcharts').upsert(
          {
            scenario_id: scenarioId,
            nodes: flowchart.nodes,
            edges: flowchart.edges ?? [],
          },
          { onConflict: 'scenario_id' },
        );
      }
    } catch (fcErr) {
      console.warn('Non-fatal error syncing flowchart:', fcErr);
    }

    // Sync sample tickets (permission already verified above)
    try {
      if (Array.isArray(body.tickets)) {
        const adminSupabase = createAdminClient();
        await adminSupabase.from('pb_sample_tickets').delete().eq('scenario_id', scenarioId);
        if (body.tickets.length > 0) {
          const uniqueTickets = Array.from(
            new Set(
              body.tickets
                .map((t: any) => (typeof t === 'string' ? t.trim() : String(t?.ticket_id || '').trim()))
                .filter(Boolean),
            ),
          );
          if (uniqueTickets.length > 0) {
            const rows = uniqueTickets.map((ticketId: string) => ({
              scenario_id: scenarioId,
              ticket_id: ticketId,
            }));
            await adminSupabase.from('pb_sample_tickets').insert(rows);
          }
        }
      }
    } catch (tkErr) {
      console.warn('Non-fatal error syncing sample tickets:', tkErr);
    }

    // Sync related scenarios (permission already verified above)
    try {
      if (Array.isArray(body.related_scenario_ids)) {
        const adminSupabase = createAdminClient();
        await adminSupabase.from('pb_related_scenarios').delete().eq('scenario_id', scenarioId);
        if (body.related_scenario_ids.length > 0) {
          const relRows = body.related_scenario_ids
            .filter((relId: unknown) => typeof relId === 'string' && UUID_REGEX.test(relId) && relId !== scenarioId)
            .map((relId: string) => ({
              scenario_id: scenarioId,
              related_scenario_id: relId,
              relation_type: 'related',
            }));
          if (relRows.length > 0) {
            await adminSupabase.from('pb_related_scenarios').insert(relRows);
          }
        }
      }
    } catch (relErr) {
      console.warn('Non-fatal error syncing related scenarios:', relErr);
    }

    return NextResponse.json({
      success: true,
      id: scenarioId,
      slug: scenarioSlug,
    });
  } catch (err: any) {
    console.error('API save error:', err);
    return NextResponse.json(
      { error: 'Failed to save scenario' },
      { status: 500 },
    );
  }
}
