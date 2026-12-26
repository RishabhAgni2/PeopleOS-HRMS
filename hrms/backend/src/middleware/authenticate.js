const { getAuth } = require('firebase-admin/auth');
const { getFirebaseApp } = require('../config/firebase');
const prisma = require('../config/database');
const { AppError } = require('../utils/errors');

async function authenticate(req, res, next) {
  if (process.env.AUTH_DEV_BYPASS === 'true' && process.env.NODE_ENV === 'development') {
    const uid = req.header('x-dev-uid');
    if (!uid) return next(new AppError(401, 'The x-dev-uid header is required in development mode.'));

    try {
      req.user = await findOrCreateUser({ uid, email: 'demo@example.test', name: 'Demo User' });
      return next();
    } catch (error) {
      console.error('Could not load the development user profile:', error.code || error.name);
      return next(new AppError(503, 'The user profile could not be loaded. Check the database connection.'));
    }
  }

  const authorization = req.header('Authorization');
  if (!authorization || !authorization.startsWith('Bearer ')) {
    return next(new AppError(401, 'A Firebase ID token is required.'));
  }

  const token = authorization.slice('Bearer '.length);
  let identity;

  try {
    identity = await getAuth(getFirebaseApp()).verifyIdToken(token, true);
  } catch (error) {
    console.warn('Firebase ID token verification failed:', error.code || error.name);
    return next(new AppError(401, 'Firebase could not verify this sign-in. Sign out and sign in again.'));
  }

  try {
    req.user = await findOrCreateUser(identity);
    next();
  } catch (error) {
    console.error('Could not save the verified Firebase user:', error.code || error.name);
    next(new AppError(503, 'The user profile could not be loaded. Check the database connection.'));
  }
}

async function findOrCreateUser(identity) {
  const uid = identity.uid || identity.sub;
  const profile = {
    email: identity.email || null,
    phone: identity.phone_number || null,
    displayName: identity.name || null,
    photoUrl: identity.picture || null,
  };
  const user = await prisma.user.upsert({
    where: { firebaseUid: uid },
    update: profile,
    create: { firebaseUid: uid, ...profile },
  });

  return {
    id: user.id,
    uid: user.firebaseUid,
    email: user.email,
    phone: user.phone,
    displayName: user.displayName,
  };

}

module.exports = { authenticate };
