import fs from 'node:fs';
import path from 'node:path';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

let cachedConfig: FirebaseAppletConfig | null = null;

function loadFirebaseConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  let raw = '';
  try {
    const moduleConfigUrl = new URL('../../firebase-applet-config.json', import.meta.url);
    raw = fs.readFileSync(moduleConfigUrl, 'utf8');
  } catch {
    const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
    raw = fs.readFileSync(configPath, 'utf8');
  }
  const parsed = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
  if (!parsed.projectId || !parsed.apiKey || !parsed.firestoreDatabaseId) {
    throw new Error('Thiếu cấu hình firebase-applet-config.json.');
  }
  cachedConfig = {
    projectId: parsed.projectId,
    apiKey: parsed.apiKey,
    firestoreDatabaseId: parsed.firestoreDatabaseId,
  };
  return cachedConfig;
}

function getDatabaseRootPath(): string {
  const cfg = loadFirebaseConfig();
  return `projects/${cfg.projectId}/databases/${cfg.firestoreDatabaseId}/documents`;
}

function getBaseUrl(): string {
  const cfg = loadFirebaseConfig();
  return `https://firestore.googleapis.com/v1/${getDatabaseRootPath()}`;
}

function getApiKeyQuery(): string {
  const cfg = loadFirebaseConfig();
  return `key=${encodeURIComponent(cfg.apiKey)}`;
}

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export function toFirestoreValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof value === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

export function fromFirestoreValue(value: FirestoreValue | undefined): unknown {
  if (!value || typeof value !== 'object') return undefined;
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return Boolean(value.booleanValue);
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('stringValue' in value) return value.stringValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) {
    return (value.arrayValue.values ?? []).map((item) => fromFirestoreValue(item));
  }
  if ('mapValue' in value) {
    const out: Record<string, unknown> = {};
    const fields = value.mapValue.fields ?? {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

export interface RawFirestoreDocument {
  name?: string;
  fields?: Record<string, FirestoreValue>;
}

export function decodeFirestoreDoc<T extends Record<string, unknown>>(
  docObj: RawFirestoreDocument
): (T & { id: string }) | null {
  if (!docObj || !docObj.name) return null;
  const parts = docObj.name.split('/');
  const id = parts[parts.length - 1] ?? '';
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(docObj.fields ?? {})) {
    data[k] = fromFirestoreValue(v);
  }
  return { ...(data as T), id };
}

export function encodeFirestoreFields(
  obj: Record<string, unknown>
): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

export async function getFirestoreDoc<T extends Record<string, unknown>>(
  collectionId: string,
  docId: string
): Promise<(T & { id: string }) | null> {
  const url = `${getBaseUrl()}/${encodeURIComponent(collectionId)}/${encodeURIComponent(docId)}?${getApiKeyQuery()}`;
  const res = await fetch(url, { method: 'GET' });
  if (res.status === 404) return null;
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Firestore GET ${collectionId}/${docId} failed (${res.status}): ${body}`);
  }
  const json = (await res.json()) as RawFirestoreDocument;
  return decodeFirestoreDoc<T>(json);
}

export async function listPublicCollection<T extends Record<string, unknown>>(
  collectionId: string,
  extraWhere?: { field: string; value: string | boolean | number }
): Promise<Array<T & { id: string }>> {
  const url = `${getBaseUrl()}:runQuery?${getApiKeyQuery()}`;
  const filters: Array<Record<string, unknown>> = [
    {
      fieldFilter: {
        field: { fieldPath: 'isPublic' },
        op: 'EQUAL',
        value: { booleanValue: true },
      },
    },
  ];
  if (extraWhere) {
    filters.push({
      fieldFilter: {
        field: { fieldPath: extraWhere.field },
        op: 'EQUAL',
        value: toFirestoreValue(extraWhere.value),
      },
    });
  }

  const whereClause =
    filters.length === 1
      ? filters[0]
      : { compositeFilter: { op: 'AND', filters } };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: whereClause,
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Firestore runQuery ${collectionId} failed (${res.status}): ${body}`);
  }

  const rows = (await res.json()) as Array<{ document?: RawFirestoreDocument }>;
  const results: Array<T & { id: string }> = [];
  for (const row of rows) {
    if (!row.document) continue;
    const decoded = decodeFirestoreDoc<T>(row.document);
    if (decoded) results.push(decoded);
  }
  return results;
}

export interface FirestoreCommitWrite {
  type: 'set' | 'patch' | 'delete';
  collectionId: string;
  docId: string;
  data?: Record<string, unknown>;
  serverTimestampFields?: string[];
  createOnly?: boolean;
}

export async function commitFirestoreWrites(
  writes: FirestoreCommitWrite[]
): Promise<void> {
  if (writes.length === 0) return;
  const rootPath = getDatabaseRootPath();
  const payloadWrites = writes.map((w) => {
    const docName = `${rootPath}/${w.collectionId}/${w.docId}`;
    if (w.type === 'delete') {
      return { delete: docName };
    }

    const fields = encodeFirestoreFields(w.data ?? {});
    const transforms = (w.serverTimestampFields ?? []).map((fieldPath) => ({
      fieldPath,
      setToServerValue: 'REQUEST_TIME',
    }));

    const writeObj: Record<string, unknown> = {
      update: {
        name: docName,
        fields,
      },
    };

    if (w.createOnly) {
      writeObj.currentDocument = { exists: false };
    }

    if (w.type === 'patch') {
      writeObj.updateMask = {
        fieldPaths: Object.keys(fields),
      };
    }

    if (transforms.length > 0) {
      writeObj.updateTransforms = transforms;
    }

    return writeObj;
  });

  const url = `${getBaseUrl()}:commit?${getApiKeyQuery()}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes: payloadWrites }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Firestore commit failed (${res.status}): ${body}`);
  }
}
