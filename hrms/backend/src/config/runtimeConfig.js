function isDatabaseUrl(value, protocols) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return protocols.includes(url.protocol) && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function isMongoUrl(value) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return ['mongodb:', 'mongodb+srv:'].includes(url.protocol) && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function validateProductionConfig(env = process.env) {
  if (env.NODE_ENV !== 'production') return;

  const problems = [];
  if (!isDatabaseUrl(env.DATABASE_URL, ['postgres:', 'postgresql:'])) problems.push('DATABASE_URL must be a PostgreSQL URL');
  if (!isDatabaseUrl(env.DIRECT_URL, ['postgres:', 'postgresql:'])) problems.push('DIRECT_URL must be a PostgreSQL URL');
  if (!env.FIREBASE_PROJECT_ID?.trim()) problems.push('FIREBASE_PROJECT_ID is required');
  if (!isMongoUrl(env.MONGODB_URI)) problems.push('MONGODB_URI must be a MongoDB URL');

  const origins = (env.FRONTEND_ORIGIN || '').split(',').map((origin) => origin.trim()).filter(Boolean);
  if (origins.length === 0) {
    problems.push('FRONTEND_ORIGIN is required');
  } else if (origins.some((origin) => {
    try {
      const parsed = new URL(origin);
      return parsed.protocol !== 'https:' || parsed.origin !== origin;
    } catch {
      return true;
    }
  })) {
    problems.push('FRONTEND_ORIGIN must contain exact HTTPS origins separated by commas');
  }

  if (env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) {
    try {
      const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
      if (!serviceAccount || typeof serviceAccount !== 'object' || Array.isArray(serviceAccount)) {
        problems.push('FIREBASE_SERVICE_ACCOUNT_JSON must be a service account object');
      } else if (typeof serviceAccount.client_email !== 'string' || typeof serviceAccount.private_key !== 'string') {
        problems.push('FIREBASE_SERVICE_ACCOUNT_JSON must contain service account credentials');
      } else if (serviceAccount.project_id && serviceAccount.project_id !== env.FIREBASE_PROJECT_ID) {
        problems.push('FIREBASE_SERVICE_ACCOUNT_JSON must match FIREBASE_PROJECT_ID');
      }
    } catch {
      problems.push('FIREBASE_SERVICE_ACCOUNT_JSON must be valid JSON');
    }
  } else if (!env.GOOGLE_APPLICATION_CREDENTIALS) {
    problems.push('Firebase Admin credentials are required');
  }

  if (env.AUTH_DEV_BYPASS === 'true') problems.push('AUTH_DEV_BYPASS must be false');

  const port = Number(env.PORT || 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push('PORT must be between 1 and 65535');

  if (problems.length) {
    throw new Error(`Invalid production configuration: ${problems.join('; ')}.`);
  }
}

module.exports = { validateProductionConfig };
