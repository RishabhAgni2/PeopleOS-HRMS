require('dotenv').config();

const { PrismaClient } = require('@prisma/client');
const { dateForCompany } = require('../src/policies/attendance');
const database = new PrismaClient();

async function seedDemoCompany() {
  const firebaseUid = process.env.DEMO_FIREBASE_UID || 'demo-firebase-uid';

  const user = await database.user.upsert({
    where: { firebaseUid },
    create: { firebaseUid, email: 'admin@acme.test', displayName: 'Demo Admin' },
    update: {},
  });
  const managerUser = await database.user.upsert({
    where: { firebaseUid: 'peopleos-local-manager' },
    create: { firebaseUid: 'peopleos-local-manager', email: 'manager@acme.test', displayName: 'Demo Manager' },
    update: {},
  });
  const employeeUser = await database.user.upsert({
    where: { firebaseUid: 'peopleos-local-employee' },
    create: { firebaseUid: 'peopleos-local-employee', email: 'employee@acme.test', displayName: 'Demo Employee' },
    update: {},
  });

  const company = await database.company.upsert({
    where: { slug: 'acme-demo' },
    create: { name: 'Acme Studio', slug: 'acme-demo', timezone: 'Asia/Kolkata' },
    update: {},
  });
  const demoHireDate = dateForCompany(new Date(), company.timezone);

  // Example-only allowances for the demo tenant; production policies are set by each company.
  for (const leaveType of [
    { code: 'ANNUAL', name: 'Annual leave', annualAllowanceUnits: 36 },
    { code: 'SICK', name: 'Sick leave', annualAllowanceUnits: 20 },
    { code: 'CASUAL', name: 'Casual leave', annualAllowanceUnits: 12 },
  ]) {
    await database.leaveType.upsert({
      where: { companyId_code: { companyId: company.id, code: leaveType.code } },
      create: { companyId: company.id, ...leaveType },
      update: {},
    });
  }

  const department = await database.department.upsert({
    where: { companyId_name: { companyId: company.id, name: 'Operations' } },
    create: { companyId: company.id, name: 'Operations' },
    update: {},
  });

  let shift = await database.shift.findFirst({
    where: { companyId: company.id, name: 'Standard day' },
  });
  if (!shift) {
    shift = await database.shift.create({
      data: {
        companyId: company.id,
        name: 'Standard day',
        startTime: '09:00',
        endTime: '17:30',
        weeklyOffs: [0, 6],
        breakMinutes: 60,
      },
    });
  }

  const employee = await database.employee.upsert({
    where: { companyId_employeeCode: { companyId: company.id, employeeCode: 'AC-001' } },
    create: {
      companyId: company.id,
      employeeCode: 'AC-001',
      firstName: 'Demo',
      lastName: 'Admin',
      workEmail: 'admin@acme.test',
      departmentId: department.id,
      shiftId: shift.id,
      joiningDate: demoHireDate,
    },
    update: {},
  });
  const managerEmployee = await database.employee.upsert({
    where: { companyId_employeeCode: { companyId: company.id, employeeCode: 'AC-002' } },
    create: {
      companyId: company.id,
      employeeCode: 'AC-002',
      firstName: 'Demo',
      lastName: 'Manager',
      workEmail: 'manager@acme.test',
      departmentId: department.id,
      shiftId: shift.id,
      joiningDate: demoHireDate,
    },
    update: { departmentId: department.id, shiftId: shift.id },
  });
  const teamEmployee = await database.employee.upsert({
    where: { companyId_employeeCode: { companyId: company.id, employeeCode: 'AC-003' } },
    create: {
      companyId: company.id,
      employeeCode: 'AC-003',
      firstName: 'Demo',
      lastName: 'Employee',
      workEmail: 'employee@acme.test',
      departmentId: department.id,
      managerId: managerEmployee.id,
      shiftId: shift.id,
      joiningDate: demoHireDate,
    },
    update: { departmentId: department.id, managerId: managerEmployee.id, shiftId: shift.id },
  });

  const demoEmployees = [employee, managerEmployee, teamEmployee];
  for (const demoEmployee of demoEmployees) {
    if (demoEmployee.status !== 'ACTIVE') continue;
    await database.employmentPeriod.upsert({
      where: { activeEmployeeId: demoEmployee.id },
      create: {
        companyId: company.id,
        employeeId: demoEmployee.id,
        activeEmployeeId: demoEmployee.id,
        startDate: demoEmployee.joiningDate || demoHireDate,
        startReason: 'HIRE',
      },
      update: {},
    });
  }

  await database.membership.upsert({
    where: { companyId_userId: { companyId: company.id, userId: user.id } },
    create: { companyId: company.id, userId: user.id, employeeId: employee.id, role: 'ADMIN' },
    update: { employeeId: employee.id, role: 'ADMIN' },
  });
  await database.membership.upsert({
    where: { companyId_userId: { companyId: company.id, userId: managerUser.id } },
    create: { companyId: company.id, userId: managerUser.id, employeeId: managerEmployee.id, role: 'MANAGER' },
    update: { employeeId: managerEmployee.id, role: 'MANAGER' },
  });
  await database.membership.upsert({
    where: { companyId_userId: { companyId: company.id, userId: employeeUser.id } },
    create: { companyId: company.id, userId: employeeUser.id, employeeId: teamEmployee.id, role: 'EMPLOYEE' },
    update: { employeeId: teamEmployee.id, role: 'EMPLOYEE' },
  });

  const leaveTypes = await database.leaveType.findMany({ where: { companyId: company.id, active: true } });
  const leaveYear = Number(new Intl.DateTimeFormat('en', {
    timeZone: company.timezone,
    year: 'numeric',
  }).format(new Date()));
  for (const demoEmployee of demoEmployees) {
    for (const leaveType of leaveTypes) {
      const created = await database.leaveBalance.createMany({
        data: [{
          companyId: company.id,
          employeeId: demoEmployee.id,
          leaveTypeId: leaveType.id,
          year: leaveYear,
          allocatedUnits: leaveType.annualAllowanceUnits,
          availableUnits: leaveType.annualAllowanceUnits,
          updatedAt: new Date(),
        }],
        skipDuplicates: true,
      });
      if (created.count === 1 && leaveType.annualAllowanceUnits > 0) {
        const balance = await database.leaveBalance.findUnique({
          where: { employeeId_leaveTypeId_year: { employeeId: demoEmployee.id, leaveTypeId: leaveType.id, year: leaveYear } },
        });
        await database.leaveBalanceEntry.create({
          data: {
            companyId: company.id,
            balanceId: balance.id,
            entryKey: `initial:${balance.id}`,
            action: 'ALLOCATE',
            deltaAllocatedUnits: leaveType.annualAllowanceUnits,
            deltaAvailableUnits: leaveType.annualAllowanceUnits,
            reason: 'Demo company initial leave allocation',
          },
        });
      }
    }
  }

  const location = await database.workLocation.upsert({
    where: { id: 'demo-office-location' },
    create: {
      id: 'demo-office-location',
      companyId: company.id,
      name: 'Acme Studio Office',
      latitude: 12.9716,
      longitude: 77.5946,
      radiusMeters: 250,
    },
    update: {},
  });
  await database.employeeLocation.createMany({
    data: demoEmployees.map(({ id }) => ({ employeeId: id, locationId: location.id })),
    skipDuplicates: true,
  });

  console.log('Demo company ready. Local IDs: peopleos-local-admin, peopleos-local-manager, peopleos-local-employee.');
}

seedDemoCompany()
  .catch((error) => {
    console.error('Could not seed the demo company:', error);
    process.exitCode = 1;
  })
  .finally(() => database.$disconnect());
