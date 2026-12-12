import type { Role } from './types';

export interface RoleDefinition {
  id: Role;
  label: string;
  shortLabel: string;
  description: string;
  readOnly: boolean;
  permissions: string[];
}

export const ROLE_DEFINITIONS: RoleDefinition[] = [
  {
    id: 'patient',
    label: 'Patient',
    shortLabel: 'Patient',
    description: 'Owns and manages one patient medication record.',
    readOnly: false,
    permissions: ['view_own_patient', 'upload_prescription', 'verify_own_ocr', 'screen_own_regimen', 'reconcile_own_regimen', 'log_symptoms', 'manage_own_reminders', 'use_ai', 'manage_caregiver_consent'],
  },
  {
    id: 'caregiver',
    label: 'Caregiver / Read-only viewer',
    shortLabel: 'Caregiver',
    description: 'Can read only patient records covered by an explicit approved consent.',
    readOnly: true,
    permissions: ['view_consented_patients', 'view_consented_reports', 'use_ai_read_only', 'manage_own_preferences'],
  },
  {
    id: 'clinical_reviewer',
    label: 'Clinical reviewer / Pharmacist',
    shortLabel: 'Reviewer',
    description: 'Reviews verification requests, interaction findings, reconciliation results, and DDI rule candidates.',
    readOnly: false,
    permissions: ['view_all_patients', 'verify_ocr', 'screen_regimen', 'reconcile_regimen', 'review_rules', 'approve_rules', 'view_rule_audit_logs', 'use_ai'],
  },
  {
    id: 'admin',
    label: 'System administrator',
    shortLabel: 'Administrator',
    description: 'Manages users, roles, integrations, audit logs, and system-wide configuration status.',
    readOnly: false,
    permissions: ['*'],
  },
];

export function roleDefinition(role: Role): RoleDefinition {
  return ROLE_DEFINITIONS.find((item) => item.id === role) || ROLE_DEFINITIONS[0];
}

export function permissionsFor(role: Role): string[] {
  return roleDefinition(role).permissions;
}

export function hasPermission(role: Role, permission: string): boolean {
  const permissions = permissionsFor(role);
  return permissions.includes('*') || permissions.includes(permission);
}

export function isReadOnly(role: Role): boolean {
  return roleDefinition(role).readOnly;
}
