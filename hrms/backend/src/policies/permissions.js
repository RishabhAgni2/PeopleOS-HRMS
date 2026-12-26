const PERMISSIONS_BY_ROLE = Object.freeze({
  ADMIN: Object.freeze([
    'company:read', 'company:manage',
    'departments:read', 'departments:manage',
    'locations:read', 'locations:manage',
    'holidays:read', 'holidays:manage',
    'employees:read', 'employees:manage', 'invitations:manage',
    'shifts:read', 'shifts:manage',
    'attendance:self', 'attendance:team', 'attendance:company',
    'requests:self', 'requests:team', 'requests:company', 'requests:decide',
    'expenses:self', 'expenses:decide',
    'helpdesk:self', 'helpdesk:manage',
    'surveys:self', 'surveys:manage',
    'reports:read:team', 'reports:read:company',
    'payroll:manage',
    'assets:read', 'assets:manage',
  ]),
  MANAGER: Object.freeze([
    'employees:read',
    'shifts:read',
    'attendance:self', 'attendance:team',
    'requests:self', 'requests:team', 'requests:decide',
    'expenses:self', 'expenses:decide',
    'helpdesk:self', 'helpdesk:manage',
    'surveys:self',
    'reports:read:team',
    'assets:read',
  ]),
  EMPLOYEE: Object.freeze([
    'employees:read',
    'shifts:read',
    'attendance:self',
    'requests:self',
    'expenses:self',
    'helpdesk:self',
    'surveys:self',
    'assets:read',
  ]),
});

function hasPermission(role, permission) {
  return PERMISSIONS_BY_ROLE[role]?.includes(permission) || false;
}

module.exports = { PERMISSIONS_BY_ROLE, hasPermission };
