const API_BASE = '/api'

export function getAuthKey() {
  return localStorage.getItem('auth_key') || ''
}

export function setAuthKey(key) {
  localStorage.setItem('auth_key', key)
}

export function clearAuthKey() {
  localStorage.removeItem('auth_key')
}

function authHeaders(extra = {}) {
  return { Authorization: getAuthKey(), ...extra }
}

async function authFetch(url, options = {}) {
  try {
    const response = await fetch(url, options)
    if (response.status === 401) {
      clearAuthKey()
      throw new Error('Unauthorized')
    }
    return response
  } catch (err) {
    if (err.message === 'Unauthorized') throw err
    throw err
  }
}

export async function fetchDashboard() {
  const response = await authFetch(`${API_BASE}/dashboard`, { headers: authHeaders() })
  if (!response.ok) throw new Error('Failed to fetch dashboard')
  return response.json()
}

export async function fetchBlueprint() {
  const response = await authFetch(`${API_BASE}/blueprint`, { headers: authHeaders() })
  if (!response.ok) throw new Error('Failed to fetch blueprint')
  return response.json()
}

function blueprintSaveErrorMessage(body, status) {
  if (body && Array.isArray(body.errors) && body.errors.length) {
    return body.errors.join('\n')
  }
  if (
    body &&
    body.detail &&
    typeof body.detail === 'object' &&
    !Array.isArray(body.detail) &&
    Array.isArray(body.detail.errors) &&
    body.detail.errors.length
  ) {
    return body.detail.errors.join('\n')
  }
  if (body && Array.isArray(body.detail)) {
    return body.detail
      .map(d => (Array.isArray(d.loc) && d.loc.length ? `${d.loc.join('.')}: ` : '') + (d.msg || ''))
      .filter(Boolean)
      .join('\n')
  }
  if (body && typeof body.detail === 'string') {
    return body.detail
  }
  if (status === 400) return 'Blueprint validation failed'
  return 'Failed to save blueprint'
}

export async function saveBlueprint(data) {
  const response = await authFetch(`${API_BASE}/blueprint`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(data)
  })
  if (response.ok) return response.json()
  let body = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  const err = new Error(blueprintSaveErrorMessage(body, response.status))
  err.status = response.status
  if (body && Array.isArray(body.errors)) err.errors = body.errors
  else if (
    body &&
    body.detail &&
    typeof body.detail === 'object' &&
    !Array.isArray(body.detail) &&
    Array.isArray(body.detail.errors)
  ) {
    err.errors = body.detail.errors
  }
  throw err
}

export async function fetchContainerLogs(containerId) {
  const response = await authFetch(`${API_BASE}/container/logs/${containerId}`, { headers: authHeaders() })
  if (!response.ok) throw new Error('Failed to fetch logs')
  return response.json()
}

export async function fetchSystemLogs(lines = 100) {
  const response = await authFetch(`${API_BASE}/system/logs?lines=${lines}`, { headers: authHeaders() })
  if (!response.ok) throw new Error('Failed to fetch system logs')
  return response.json()
}

export async function fetchDomains() {
  const response = await authFetch(`${API_BASE}/domain`, { headers: authHeaders() })
  if (!response.ok) throw new Error('Failed to fetch domains')
  return response.json()
}

export async function resetSslFailed(domain) {
  const response = await authFetch(`${API_BASE}/domain/${encodeURIComponent(domain)}/reset-ssl-failed`, {
    method: 'POST',
    headers: authHeaders()
  })
  if (!response.ok) throw new Error('Failed to reset SSL failed status')
  return response.json()
}

export async function fetchPipelines() {
  const response = await authFetch(`${API_BASE}/pipeline`, { headers: authHeaders() })
  if (!response.ok) throw new Error('Failed to fetch pipelines')
  return response.json()
}

export async function fetchSettings() {
  const response = await authFetch(`${API_BASE}/settings`, { headers: authHeaders() })
  if (!response.ok) throw new Error('Failed to fetch settings')
  return response.json()
}
