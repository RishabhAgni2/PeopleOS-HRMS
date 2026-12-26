require('dotenv').config();

const prisma = require('../config/database');
const { dateForCompany } = require('../policies/attendance');
const compOffService = require('../services/compoff.service');
const leaveService = require('../services/leave.service');

async function main() {
  await prisma.$connect();
  const now = new Date();
  const leaveSummary = await leaveService.runLeaveAccrual(prisma, { now });
  const companies = await prisma.company.findMany({ select: { id: true, timezone: true } });
  let expiredCompOffCredits = 0;

  for (const company of companies) {
    expiredCompOffCredits += await compOffService.expireCompanyCredits(prisma, {
      companyId: company.id,
      today: dateForCompany(now, company.timezone),
    });
  }

  console.log(`Daily maintenance complete: ${JSON.stringify({ ...leaveSummary, expiredCompOffCredits })}`);
}

main()
  .catch(() => {
    console.error('Daily maintenance failed. Check database connectivity and migration state.');
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
