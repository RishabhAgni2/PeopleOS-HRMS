import { api } from './api';
import { auth } from './firebase';

const DATABASE_NAME = 'peopleos-attendance';
const STORE_NAME = 'offline-punches';
const MAX_PENDING_PUNCHES = 20;

function openDatabase() {
  if (!('indexedDB' in window)) throw new Error('This browser cannot store offline punches safely.');

  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'queueId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('The offline punch store could not be opened.'));
    request.onblocked = () => reject(new Error('Close another PeopleOS tab to open offline attendance storage.'));
  });
}

function runStore(mode, action) {
  return openDatabase().then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    let value;
    try {
      value = action(store);
    } catch (error) {
      database.close();
      reject(error);
      return;
    }
    transaction.oncomplete = () => {
      database.close();
      resolve(value);
    };
    transaction.onerror = () => {
      database.close();
      reject(new Error('The offline punch could not be saved on this device.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(new Error('The offline punch could not be saved on this device.'));
    };
  }));
}

async function readAll() {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('The offline punch queue could not be read.'));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => {
      database.close();
      reject(new Error('The offline punch queue could not be read.'));
    };
  });
}

function getScopedPunches(records, companyId, userId) {
  return records
    .filter((record) => record.companyId === companyId && record.userId === userId)
    .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt));
}

export async function listOfflinePunches(companyId, userId) {
  return getScopedPunches(await readAll(), companyId, userId);
}

export async function discardRejectedOfflinePunches(companyId, userId) {
  const rejected = (await listOfflinePunches(companyId, userId)).filter((punch) => punch.status === 'REJECTED');
  for (const punch of rejected) {
    await runStore('readwrite', (store) => store.delete(punch.queueId));
  }
  return rejected.length;
}

export async function queueOfflinePunch({ companyId, userId, operation, idempotencyKey, occurredAt, payload }) {
  const queueId = `${companyId}:${userId}:${operation}:${idempotencyKey}`;
  const punches = await listOfflinePunches(companyId, userId);
  if (punches.some((punch) => punch.queueId === queueId)) return punches.length;

  if (punches.length >= MAX_PENDING_PUNCHES) {
    throw new Error('The offline punch queue is full. Connect to the internet and sync before punching again.');
  }

  await runStore('readwrite', (store) => store.put({
    queueId,
    companyId,
    userId,
    operation,
    idempotencyKey,
    occurredAt,
    payload,
    status: 'PENDING',
    createdAt: new Date().toISOString(),
  }));
  return punches.length + 1;
}

export async function syncOfflinePunches(companyId, userId) {
  if (auth?.currentUser?.uid !== userId) throw new Error('Sign in with the account that recorded these offline punches.');
  const punches = await listOfflinePunches(companyId, userId);
  const pending = punches.filter((punch) => punch.status === 'PENDING').slice(0, MAX_PENDING_PUNCHES);
  if (!navigator.onLine || pending.length === 0) {
    return {
      synced: 0,
      rejected: 0,
      retry: 0,
      pending: pending.length,
      rejectedQueue: punches.filter((punch) => punch.status === 'REJECTED').length,
      offline: !navigator.onLine,
    };
  }

  const response = await api('/attendance/sync', {
    method: 'POST',
    headers: { 'X-Company-Id': companyId },
    body: JSON.stringify({
      events: pending.map((punch) => ({
        operation: punch.operation,
        idempotencyKey: punch.idempotencyKey,
        occurredAt: punch.occurredAt,
        ...punch.payload,
      })),
    }),
  });

  const eventByIndex = new Map(pending.map((punch, index) => [index, punch]));
  for (const result of response.results || []) {
    const punch = eventByIndex.get(result.index);
    if (!punch) continue;
    if (result.status === 'SYNCED') {
      await runStore('readwrite', (store) => store.delete(punch.queueId));
    } else if (result.status === 'REJECTED') {
      await runStore('readwrite', (store) => store.put({ ...punch, status: 'REJECTED', message: result.message }));
    }
  }

  const remaining = await listOfflinePunches(companyId, userId);
  return {
    ...response,
    pending: remaining.filter((punch) => punch.status === 'PENDING').length,
    rejectedQueue: remaining.filter((punch) => punch.status === 'REJECTED').length,
    offline: false,
  };
}
