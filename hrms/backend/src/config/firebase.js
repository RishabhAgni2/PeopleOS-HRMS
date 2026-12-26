const { applicationDefault, cert, getApps, initializeApp } = require('firebase-admin/app');

function getFirebaseApp() {
  if (getApps().length > 0) return getApps()[0];

  const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const credential = serviceAccount
    ? cert(JSON.parse(serviceAccount))
    : applicationDefault();

  return initializeApp({
    credential,
    projectId: process.env.FIREBASE_PROJECT_ID,
  });
}

module.exports = { getFirebaseApp };
