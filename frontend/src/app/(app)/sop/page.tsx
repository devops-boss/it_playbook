import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getCurrentUser } from '@/lib/auth';
import {
  getCategories,
  getCriteriaFields,
  getCriteriaValuesForScenarios,
  getDocumentationPlaybooks,
  getOptionsForFields,
} from '@/lib/data/criteria';
import { SopDirectoryView } from '@/components/sop/sop-directory-view';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export const metadata: Metadata = {
  title: 'Documentation & SOP Setup Guides | IT Operations Playbook',
  description: 'All official standard operating procedures, documentation walkthroughs, and onboarding setup guides.',
};

export default async function SopDirectoryPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');

  const [categoriesRes, fieldsRes, docsRes] = await Promise.allSettled([
    getCategories(false),
    getCriteriaFields('scenarios'),
    getDocumentationPlaybooks(250),
  ]);

  const categories = categoriesRes.status === 'fulfilled' ? categoriesRes.value : [];
  const fields = fieldsRes.status === 'fulfilled' ? fieldsRes.value : [];
  const playbooks = docsRes.status === 'fulfilled' ? docsRes.value : [];

  const [optionsRes, valuesRes] = await Promise.allSettled([
    getOptionsForFields(fields.map((f) => f.id)),
    getCriteriaValuesForScenarios(playbooks.map((p) => p.id)),
  ]);

  const optionsByField = optionsRes.status === 'fulfilled' ? optionsRes.value : {};
  const criteriaValues = valuesRes.status === 'fulfilled' ? valuesRes.value : {};

  return (
    <SopDirectoryView
      playbooks={playbooks}
      categories={categories}
      fields={fields}
      optionsByField={optionsByField}
      criteriaValues={criteriaValues}
    />
  );
}
