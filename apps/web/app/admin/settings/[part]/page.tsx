'use client';

import { notFound, useParams } from 'next/navigation';
import { AreasPart } from '@/components/settings/areas';
import { AlertsPart, DepartmentsPart, TypesPart } from '@/components/settings/lists';
import { HealthWeightsPart } from '@/components/settings/health';
import { ContactPart, FeaturesPart } from '@/components/settings/pilot';
import { RoutingPart } from '@/components/settings/routing';
import { RulesPart } from '@/components/settings/rules';
import { SystemPart } from '@/components/settings/system';

const PARTS = { areas: AreasPart, departments: DepartmentsPart, types: TypesPart, routing: RoutingPart, rules: RulesPart, alerts: AlertsPart, contact: ContactPart, features: FeaturesPart, health: HealthWeightsPart, system: SystemPart };

export default function SettingsPartPage() {
  const { part } = useParams<{ part: string }>();
  if (!Object.hasOwn(PARTS, part)) notFound();
  const Part = PARTS[part as keyof typeof PARTS];
  return <Part />;
}
