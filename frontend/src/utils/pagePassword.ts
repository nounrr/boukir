export const PAGE_PASSWORD_STORAGE_PREFIX = 'employee-page-password-v3:';

export async function pagePasswordRequest(path: string, body?: object, method = 'POST') {
  const token = localStorage.getItem('token');
  const response = await fetch(`/api/auth/page-password${path}`, {
    method: body ? method : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Vérification impossible. Veuillez réessayer.');
  return data as { configured?: boolean; verified?: boolean; mode?: 'login' | 'separate' };
}

export async function verifyPagePassword(password: string) {
  await pagePasswordRequest('/verify', { password });
  return { ok: true };
}

export function clearPagePasswordUnlocks() {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith('employee-page-password-') || key.startsWith('page-password-gate:')) sessionStorage.removeItem(key);
    }
  } catch { /* In-memory gates still work if session storage is unavailable. */ }
}
