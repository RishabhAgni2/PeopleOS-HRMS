import { auth } from './firebase';

const apiBaseUrl = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';

function getDevelopmentHeaders() {
  if (!import.meta.env.DEV || import.meta.env.VITE_AUTH_DEV_BYPASS !== 'true') return {};
  const uid = localStorage.getItem('peopleos-dev-uid');
  return uid ? { 'x-dev-uid': uid } : {};
}

export async function api(path, options = {}) {
  const token = await auth?.currentUser?.getIdToken();
  const companyId = localStorage.getItem('companyId');

  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...getDevelopmentHeaders(),
      ...(companyId ? { 'X-Company-Id': companyId } : {}),
      ...options.headers,
    },
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.message || 'The request could not be completed.');
    error.status = response.status;
    throw error;
  }
  return result;
}

export async function downloadApiFile(path, filename) {
  const token = await auth?.currentUser?.getIdToken();
  const companyId = localStorage.getItem('companyId');
  const response = await fetch(`${apiBaseUrl}${path}`, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...getDevelopmentHeaders(),
      ...(companyId ? { 'X-Company-Id': companyId } : {}),
    },
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.message || 'The file could not be downloaded.');
  }

  const objectUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
