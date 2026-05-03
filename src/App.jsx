import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import yaml from 'js-yaml'
import { fetchDashboard, fetchContainerLogs, fetchBlueprint, saveBlueprint, fetchSystemLogs, fetchDomains, resetSslFailed, fetchPipelines, fetchSettings, getAuthKey, setAuthKey, clearAuthKey } from './api'
import './App.css'

const appVersion = import.meta.env.VITE_APP_VERSION

function formatDate(str) {
  if (!str) return ''
  const d = new Date(str)
  if (isNaN(d)) return str
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function yamlDumpWithApplicationBlankLines(data) {
  const dumped = yaml.dump(data, { indent: 2, lineWidth: -1 })
  const lines = dumped.split('\n')
  const out = []
  let inApplications = false
  let sawAppItem = false
  for (const line of lines) {
    if (inApplications && line.length > 0 && !/^\s/.test(line)) {
      inApplications = false
      sawAppItem = false
    }
    if (/^applications:/.test(line)) {
      inApplications = true
      sawAppItem = false
      out.push(line)
      out.push('')
      continue
    }
    if (inApplications && /^  - /.test(line)) {
      if (sawAppItem) out.push('')
      sawAppItem = true
    }
    out.push(line)
  }
  return out.join('\n')
}

function escapeHtmlYaml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function suffixCommentHtml(suffix) {
  if (!suffix) return ''
  const m = suffix.match(/^(\s*)(#.*)$/)
  if (m) return `${m[1]}<span class="hl-comment">${m[2]}</span>`
  return suffix
}

function highlightYamlValue(trimmed) {
  if (!trimmed) return ''
  if (trimmed.startsWith('#')) {
    return `<span class="hl-comment">${trimmed}</span>`
  }
  let core = trimmed
  let suffix = ''
  const tcm = trimmed.match(/^([\s\S]+?)(\s+#.*)$/)
  if (tcm && !/['"]/.test(tcm[1])) {
    core = tcm[1].trimEnd()
    suffix = trimmed.slice(tcm[1].length)
  }
  return core + suffixCommentHtml(suffix)
}

function highlightYamlRestAfterColon(rest) {
  if (rest === '') return ''
  const lead = rest.match(/^\s*/)[0]
  const body = rest.slice(lead.length)
  if (body === '') return rest
  return lead + highlightYamlValue(body)
}

function highlightListRest(rest) {
  if (rest === '') return ''
  const km = rest.match(/^([a-zA-Z0-9_.-]+)\s*:(.*)$/)
  if (km) {
    return `<span class="hl-key-first">${km[1]}</span><span class="hl-colon">:</span>${highlightYamlRestAfterColon(km[2])}`
  }
  return highlightYamlValue(rest)
}

function highlightYamlLine(line) {
  if (/^\s*#/.test(line)) {
    return line.replace(/^(\s*)(#.*)$/, (_, sp, c) => `${sp}<span class="hl-comment">${c}</span>`)
  }
  const lm = line.match(/^(\s*)-\s*(.*)$/)
  if (lm) {
    const indent = lm[1]
    const after = lm[2]
    if (after === '') return `${indent}<span class="hl-dash">-</span>`
    return `${indent}<span class="hl-dash">-</span> ` + highlightListRest(after)
  }
  const kvm = line.match(/^(\s*)([a-zA-Z0-9_.-]+)\s*:(.*)$/)
  if (kvm) {
    const [, ind, key, rest] = kvm
    const kc = key === 'applications' && ind === '' ? 'hl-key-apps' : 'hl-key'
    return `${ind}<span class="${kc}">${key}</span><span class="hl-colon">:</span>${highlightYamlRestAfterColon(rest)}`
  }
  return line
}

function highlightYaml(code) {
  return escapeHtmlYaml(code).split('\n').map(highlightYamlLine).join('\n')
}

function blueprintChangedLineIndices(baseline, current) {
  if (baseline == null) return new Set()
  const a = baseline.split('\n')
  const b = current.split('\n')
  const out = new Set()
  for (let i = 0; i < b.length; i++) {
    if (i >= a.length || a[i] !== b[i]) out.add(i)
  }
  return out
}

function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'dark')
  const [authenticated, setAuthenticated] = useState(() => !!getAuthKey())
  const [authInput, setAuthInput] = useState('')
  const [authError, setAuthError] = useState(null)
  const [authLoading, setAuthLoading] = useState(false)
  const [activeView, setActiveView] = useState('applications')
  const [dashboard, setDashboard] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [expandedContainer, setExpandedContainer] = useState(null)
  const [expandedApp, setExpandedApp] = useState(null)
  const [appsSearch, setAppsSearch] = useState('')
  const [logs, setLogs] = useState({})
  const [logsLoading, setLogsLoading] = useState(null)
  const [systemLogs, setSystemLogs] = useState([])
  const [systemLogsLoading, setSystemLogsLoading] = useState(false)
  const [systemLogsUpdating, setSystemLogsUpdating] = useState(false)
  const [systemLogsAtBottom, setSystemLogsAtBottom] = useState(true)
  const systemLogsRef = useRef(null)
  const [blueprintYaml, setBlueprintYaml] = useState('')
  const [blueprintBaselineYaml, setBlueprintBaselineYaml] = useState(null)
  const [editorError, setEditorError] = useState(null)
  const [blueprintSaveError, setBlueprintSaveError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveStatus, setSaveStatus] = useState(null)
  const [domains, setDomains] = useState([])
  const [domainsLoading, setDomainsLoading] = useState(false)
  const [domainsSearch, setDomainsSearch] = useState('')
  const [resettingSsl, setResettingSsl] = useState(null)
  const [gatewayLogs, setGatewayLogs] = useState([])
  const [gatewayLogsLoading, setGatewayLogsLoading] = useState(false)
  const [gatewayLogsAtBottom, setGatewayLogsAtBottom] = useState(true)
  const gatewayLogsRef = useRef(null)
  const [pipelines, setPipelines] = useState([])
  const [pipelinesLoading, setPipelinesLoading] = useState(false)
  const [pipelinesSearch, setPipelinesSearch] = useState('')
  const [expandedPipeline, setExpandedPipeline] = useState(null)
  const [settings, setSettings] = useState(null)
  const [settingsLoading, setSettingsLoading] = useState(false)
  const [settingsDbExpanded, setSettingsDbExpanded] = useState(false)
  const [sshKeyCopied, setSshKeyCopied] = useState(false)
  const sshCopyTimerRef = useRef(null)
  const textareaRef = useRef(null)
  const highlightRef = useRef(null)
  const lineNumbersRef = useRef(null)

  const blueprintChangedLines = useMemo(
    () => blueprintChangedLineIndices(blueprintBaselineYaml, blueprintYaml),
    [blueprintBaselineYaml, blueprintYaml]
  )

  const handleLogin = async () => {
    setAuthLoading(true)
    setAuthError(null)
    setAuthKey(authInput)
    try {
      const data = await fetchDashboard()
      setDashboard(data)
      setError(null)
      setLoading(false)
      setAuthenticated(true)
    } catch {
      clearAuthKey()
      setAuthError('Invalid key')
    }
    setAuthLoading(false)
  }

  const isUnauthorized = (err) => {
    if (err?.message === 'Unauthorized') {
      clearAuthKey()
      setAuthenticated(false)
      return true
    }
    return false
  }

  const handleLogout = () => {
    clearAuthKey()
    setAuthenticated(false)
    setDashboard(null)
    setAuthInput('')
  }

  const loadDashboard = useCallback(async () => {
    try {
      const data = await fetchDashboard()
      setDashboard(data)
      setError(null)
    } catch (err) {
      if (isUnauthorized(err)) return
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  const loadBlueprint = useCallback(async () => {
    try {
      const data = await fetchBlueprint()
      const formatted = yamlDumpWithApplicationBlankLines(data)
      setBlueprintYaml(formatted)
      setBlueprintBaselineYaml(formatted)
      setEditorError(null)
      setBlueprintSaveError(null)
    } catch (err) {
      if (isUnauthorized(err)) return
      setEditorError(err.message)
    }
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem('theme', theme)
  }, [theme])

  const toggleTheme = () => setTheme(t => t === 'dark' ? 'light' : 'dark')

  useEffect(() => {
    if (!authenticated) return
    loadDashboard()
    loadBlueprint()
    const dashboardInterval = setInterval(loadDashboard, 5000)
    return () => {
      clearInterval(dashboardInterval)
    }
  }, [authenticated, loadDashboard, loadBlueprint])

  const handleToggleContainer = async (container) => {
    if (expandedContainer === container.id) {
      setExpandedContainer(null)
      return
    }
    setExpandedContainer(container.id)
    if (!logs[container.id]) {
      setLogsLoading(container.id)
      try {
        const logsData = await fetchContainerLogs(container.id)
        setLogs(prev => ({ ...prev, [container.id]: logsData }))
      } catch (err) {
        if (isUnauthorized(err)) return
        setLogs(prev => ({ ...prev, [container.id]: ['Failed to fetch logs'] }))
      } finally {
        setLogsLoading(null)
      }
    }
  }

  const handleSaveBlueprint = async () => {
    setSaving(true)
    setSaveStatus(null)
    setBlueprintSaveError(null)
    let data
    try {
      data = yaml.load(blueprintYaml, { json: true })
    } catch (err) {
      setSaveStatus('error')
      setEditorError(err.message)
      setSaving(false)
      return
    }
    try {
      await saveBlueprint(data)
      setBlueprintBaselineYaml(blueprintYaml)
      setBlueprintSaveError(null)
      setSaveStatus('success')
      setTimeout(() => setSaveStatus(null), 2000)
      loadDashboard()
    } catch (err) {
      if (isUnauthorized(err)) return
      setSaveStatus('error')
      setBlueprintSaveError(err.message || 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const handleEditorChange = (e) => {
    setBlueprintYaml(e.target.value)
    setBlueprintSaveError(null)
    try {
      yaml.load(e.target.value, { json: true })
      setEditorError(null)
    } catch (err) {
      setEditorError(err.message)
    }
  }

  const handleEditorScroll = (e) => {
    if (highlightRef.current) {
      highlightRef.current.scrollTop = e.target.scrollTop
      highlightRef.current.scrollLeft = e.target.scrollLeft
    }
    if (lineNumbersRef.current) {
      lineNumbersRef.current.scrollTop = e.target.scrollTop
    }
  }

  const handleEditorKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault()
      if (!saving && !editorError) handleSaveBlueprint()
      return
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      const start = e.target.selectionStart
      const end = e.target.selectionEnd
      const newValue = blueprintYaml.substring(0, start) + '  ' + blueprintYaml.substring(end)
      setBlueprintYaml(newValue)
      setTimeout(() => {
        e.target.selectionStart = e.target.selectionEnd = start + 2
      }, 0)
    }
  }

  const loadSystemLogs = useCallback(async (isInitial = false) => {
    if (isInitial) {
      setSystemLogsLoading(true)
    } else {
      setSystemLogsUpdating(true)
    }
    try {
      const logsData = await fetchSystemLogs(200)
      setSystemLogs(logsData)
    } catch (err) {
      if (isUnauthorized(err)) return
      setSystemLogs(['Failed to fetch system logs'])
    }
    if (isInitial) {
      setSystemLogsLoading(false)
    } else {
      setSystemLogsUpdating(false)
    }
  }, [])

  useEffect(() => {
    if (systemLogsRef.current && systemLogsAtBottom) {
      requestAnimationFrame(() => {
        if (systemLogsRef.current) {
          systemLogsRef.current.scrollTop = systemLogsRef.current.scrollHeight
        }
      })
    }
  }, [systemLogs, systemLogsAtBottom])

  useEffect(() => {
    if (activeView === 'logs') {
      setSystemLogsAtBottom(true)
      if (systemLogs.length === 0) {
        loadSystemLogs(true)
      } else {
        requestAnimationFrame(() => {
          if (systemLogsRef.current) {
            systemLogsRef.current.scrollTop = systemLogsRef.current.scrollHeight
          }
        })
      }
      const interval = setInterval(() => loadSystemLogs(false), 5000)
      return () => clearInterval(interval)
    }
  }, [activeView, loadSystemLogs])

  const handleSystemLogsScroll = useCallback((e) => {
    const { scrollTop, scrollHeight, clientHeight } = e.target
    const isAtBottom = scrollHeight - scrollTop - clientHeight < 50
    setSystemLogsAtBottom(isAtBottom)
  }, [])

  const loadDomains = useCallback(async () => {
    setDomainsLoading(true)
    try {
      const data = await fetchDomains()
      setDomains(data)
    } catch (err) {
      if (isUnauthorized(err)) return
      setDomains([])
    }
    setDomainsLoading(false)
  }, [])

  useEffect(() => {
    if (!authenticated) return
    loadDomains()
    const interval = setInterval(loadDomains, 10000)
    return () => clearInterval(interval)
  }, [authenticated, loadDomains])

  const handleResetSslFailed = async (domain) => {
    setResettingSsl(domain)
    try {
      await resetSslFailed(domain)
      await loadDomains()
    } catch (err) {
      if (isUnauthorized(err)) return
    }
    setResettingSsl(null)
  }

  useEffect(() => {
    if (!authenticated || activeView !== 'domains') return
    const interval = setInterval(loadDomains, 1000)
    return () => clearInterval(interval)
  }, [authenticated, activeView, loadDomains])

  const loadGatewayLogs = useCallback(async (isInitial = false) => {
    if (isInitial) setGatewayLogsLoading(true)
    try {
      const logsData = await fetchContainerLogs('TINYOPS_GATEWAY')
      setGatewayLogs(logsData)
    } catch (err) {
      if (isUnauthorized(err)) return
      setGatewayLogs(['Failed to fetch gateway logs'])
    }
    if (isInitial) setGatewayLogsLoading(false)
  }, [])

  useEffect(() => {
    if (gatewayLogsRef.current && gatewayLogsAtBottom) {
      requestAnimationFrame(() => {
        if (gatewayLogsRef.current) {
          gatewayLogsRef.current.scrollTop = gatewayLogsRef.current.scrollHeight
        }
      })
    }
  }, [gatewayLogs, gatewayLogsAtBottom])

  useEffect(() => {
    if (activeView === 'gateway') {
      setGatewayLogsAtBottom(true)
      if (gatewayLogs.length === 0) {
        loadGatewayLogs(true)
      } else {
        requestAnimationFrame(() => {
          if (gatewayLogsRef.current) {
            gatewayLogsRef.current.scrollTop = gatewayLogsRef.current.scrollHeight
          }
        })
      }
      const interval = setInterval(() => loadGatewayLogs(false), 2000)
      return () => clearInterval(interval)
    }
  }, [activeView, loadGatewayLogs])

  const handleGatewayLogsScroll = useCallback((e) => {
    const { scrollTop, scrollHeight, clientHeight } = e.target
    const isAtBottom = scrollHeight - scrollTop - clientHeight < 50
    setGatewayLogsAtBottom(isAtBottom)
  }, [])

  const loadPipelines = useCallback(async () => {
    setPipelinesLoading(true)
    try {
      const data = await fetchPipelines()
      setPipelines(data || [])
    } catch (err) {
      if (isUnauthorized(err)) return
      setPipelines([])
    }
    setPipelinesLoading(false)
  }, [])

  useEffect(() => {
    if (!authenticated) return
    loadPipelines()
    const ms = activeView === 'pipelines' ? 1000 : 10000
    const interval = setInterval(loadPipelines, ms)
    return () => clearInterval(interval)
  }, [authenticated, activeView, loadPipelines])

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true)
    try {
      const data = await fetchSettings()
      setSettings(data)
    } catch (err) {
      if (isUnauthorized(err)) return
      setSettings(null)
    }
    setSettingsLoading(false)
  }, [])

  useEffect(() => {
    if (activeView === 'settings') {
      loadSettings()
    }
  }, [activeView, loadSettings])

  useEffect(() => {
    if (activeView !== 'settings') {
      setSettingsDbExpanded(false)
      setSshKeyCopied(false)
      if (sshCopyTimerRef.current) {
        clearTimeout(sshCopyTimerRef.current)
        sshCopyTimerRef.current = null
      }
    }
  }, [activeView])

  const copySshPublicKey = useCallback(async () => {
    const key = settings?.ssh_public_key?.trim()
    if (!key) return
    try {
      await navigator.clipboard.writeText(key)
      setSshKeyCopied(true)
      if (sshCopyTimerRef.current) clearTimeout(sshCopyTimerRef.current)
      sshCopyTimerRef.current = setTimeout(() => {
        setSshKeyCopied(false)
        sshCopyTimerRef.current = null
      }, 2000)
    } catch {
    }
  }, [settings])

  const downloadSettingsDatabase = useCallback(() => {
    if (!settings) return
    const text = JSON.stringify(settings.database ?? {}, null, 2)
    const blob = new Blob([text], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `tinyops-database-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.json`
    a.click()
    URL.revokeObjectURL(url)
  }, [settings])

  const groupedAtoms = dashboard?.atoms?.reduce((acc, atom) => {
    const key = atom.name
    if (!acc[key]) acc[key] = []
    acc[key].push(atom)
    return acc
  }, {}) || {}

  const gatewayApp = dashboard?.blueprint?.applications?.find(app => app.name === 'TINYOPS_GATEWAY')
  const gatewayContainers = groupedAtoms['TINYOPS_GATEWAY'] || []
  const regularApps = dashboard?.blueprint?.applications?.filter(app => app.name !== 'TINYOPS_GATEWAY') || []

  if (!authenticated) {
    return (
      <div className="app">
        <div className="login-screen">
          <div className="login-left">
            <div className="login-left-brand">
              <span className="login-brand-tiny">TINY</span>
              <span className="login-brand-ops">OPS</span>
            </div>
            <div className="login-left-content">
              <img src="/images/tinyops_600x600.jpg" alt="TinyOps" className="login-logo-img" />
              <span className="login-subtitle">Make it Easy, make it fast</span>
              <div className="login-form">
                <input
                  type="password"
                  className="login-input"
                  placeholder="Password"
                  value={authInput}
                  onChange={(e) => setAuthInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleLogin()}
                  autoFocus
                />
                <button className="login-btn" onClick={handleLogin} disabled={authLoading || !authInput}>
                  {authLoading ? (
                    <span className="login-btn-loading">
                      <span className="login-spinner"></span>
                      Verifying
                    </span>
                  ) : 'Authenticate'}
                </button>
                {authError && <span className="login-error">{authError}</span>}
              </div>
            </div>
            {appVersion ? <div className="app-version app-version-login">{appVersion}</div> : null}
          </div>
          <div className="login-right">
            <div className="login-bg">
              <div className="login-grid"></div>
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className={`login-node node-${i}`}>
                  <span className="node-icon">⬡</span>
                </div>
              ))}
              <svg className="login-lines" viewBox="0 0 1000 1000" preserveAspectRatio="none">
                <line x1="15%" y1="20%" x2="40%" y2="35%" />
                <line x1="40%" y1="35%" x2="70%" y2="25%" />
                <line x1="70%" y1="25%" x2="85%" y2="45%" />
                <line x1="85%" y1="45%" x2="60%" y2="65%" />
                <line x1="60%" y1="65%" x2="30%" y2="55%" />
                <line x1="30%" y1="55%" x2="15%" y2="75%" />
                <line x1="15%" y1="75%" x2="45%" y2="85%" />
                <line x1="45%" y1="85%" x2="75%" y2="80%" />
                <line x1="40%" y1="35%" x2="30%" y2="55%" />
                <line x1="70%" y1="25%" x2="60%" y2="65%" />
              </svg>
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className={`login-packet packet-${i}`}></div>
              ))}
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="app">
        <div className="loading-screen">
          <div className="loading-logo">
            <span className="logo-tiny">TINY</span>
            <span className="logo-ops">OPS</span>
          </div>
          <div className="loading-bar">
            <div className="loading-progress"></div>
          </div>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="app">
        <div className="error-screen">
          <div className="error-icon">!</div>
          <h2>Connection Error</h2>
          <p>{error}</p>
          <button onClick={loadDashboard} className="retry-btn">Retry</button>
        </div>
      </div>
    )
  }

  const renderAppCard = (app, idx) => {
    const appContainers = groupedAtoms[app.name] || []
    const isExpanded = expandedApp === app.name
    const hasCreating = appContainers.some(c => c.up_for_creation)
    const hasDeleting = appContainers.some(c => c.up_for_deletion)
    const appStatus = hasDeleting || appContainers.length < app.replicas ? 'offline' : hasCreating ? 'creating' : 'healthy'
    const appStatusLabel = appStatus === 'healthy' ? 'Running' : appStatus === 'creating' ? 'Provisioning' : 'Degraded'
    const appImage = app.image || appContainers[0]?.image || null
    const appCreated = appContainers
      .filter(c => c.created_at)
      .map(c => c.created_at)
      .sort()
      .pop() || null
    return (
      <div key={idx} className={`app-card ${isExpanded ? 'expanded' : ''}`} style={{ animationDelay: `${idx * 50}ms` }}>
        <div className="app-card-header" onClick={() => setExpandedApp(isExpanded ? null : app.name)}>
          <div className="app-header-left">
            <span className={`app-status-wrap app-status-wrap-${appStatus}`}>
              <span className={`app-status-dot ${appStatus}`} />
              <span className="app-status-label">{appStatusLabel}</span>
            </span>
            <span className={`app-expand-icon ${isExpanded ? 'rotated' : ''}`}>▸</span>
            <h3>{app.name}</h3>
            {appImage && <span className="app-image-badge">{appImage}</span>}
            {app.name === 'TINYOPS_GATEWAY' && <span className="gateway-badge">GW</span>}
          </div>
          <div className="app-header-right">
            {appCreated && <span className="app-created">{formatDate(appCreated)}</span>}
            {app.domain && <a href={`${app.ssl ? 'https' : 'http'}://${app.domain}`} target="_blank" rel="noopener noreferrer" className="app-domain-link" onClick={e => e.stopPropagation()}>{app.domain} ↗</a>}
            <div className="app-replicas">
              <span className="app-replicas-value">{appContainers.length}/{app.replicas}</span>
            </div>
          </div>
        </div>
        
        {isExpanded && (
          <div className="app-card-body">
            <div className="app-meta-row">
              {app.ssl !== undefined && (
                <span className={`meta-tag ${app.ssl ? 'ssl-enabled' : 'ssl-disabled'}`}>
                  <span className="meta-tag-label">ssl</span>{app.ssl ? 'enabled' : 'disabled'}
                </span>
              )}
              {app.network && <span className="meta-tag"><span className="meta-tag-label">net</span>{app.network}</span>}
              {app.ports && Object.keys(app.ports).length > 0 && (
                <span className="meta-tag"><span className="meta-tag-label">ports</span>{Object.entries(app.ports).map(([k, v]) => `${k}:${v}`).join(', ')}</span>
              )}
              {app.env && Object.keys(app.env).length > 0 && (
                <span className="meta-tag"><span className="meta-tag-label">env</span>{Object.keys(app.env).length} vars</span>
              )}
              {app.volumes && app.volumes.length > 0 && (
                <span className="meta-tag"><span className="meta-tag-label">volumes</span>{app.volumes.length}</span>
              )}
            </div>

            {app.volumes && app.volumes.length > 0 && (
              <div className="volumes-grid">
                {app.volumes.map((vol, vIdx) => (
                  <div key={vIdx} className="volume-item">
                    <span className="volume-icon">⬡</span>
                    <span className="volume-path">{vol}</span>
                  </div>
                ))}
              </div>
            )}

            {app.env && Object.keys(app.env).length > 0 && (
              <div className="env-grid">
                {Object.entries(app.env).map(([key, value]) => (
                  <div key={key} className="env-item">
                    <span className="env-key">{key}</span>
                    <span className="env-value">{String(value)}</span>
                  </div>
                ))}
              </div>
            )}

            {appContainers.length > 0 && (
              <div className="containers-list">
                {appContainers.map(container => (
                  <div key={container.id} className={`container-item ${expandedContainer === container.id ? 'expanded' : ''} ${container.up_for_creation ? 'pending-creation' : ''} ${container.up_for_deletion ? 'pending-deletion' : ''}`}>
                    <div className="container-header" onClick={(e) => { e.stopPropagation(); handleToggleContainer(container); }}>
                      <div className="container-info">
                        <div className="container-status">
                          <span className={`status-dot ${container.up_for_creation ? 'creating' : container.up_for_deletion ? 'deleting' : 'running'}`}></span>
                          <span className="container-name">{container.container?.name}</span>
                          {container.up_for_creation && <span className="status-badge creating">Creating</span>}
                          {container.up_for_deletion && <span className="status-badge deleting">Deleting</span>}
                          {container.ssl && <span className="container-ssl-badge">SSL</span>}
                          {container.link && <span className="container-link-badge">↗</span>}
                        </div>
                        {container.ports && Object.keys(container.ports).length > 0 && (
                          <div className="container-ports">
                            {Object.entries(container.ports).map(([k, v]) => (
                              <span key={k} className="port-badge">{k}:{v}</span>
                            ))}
                          </div>
                        )}
                        <div className="container-metrics">
                          <div className="container-metric">
                            <span className="metric-label">CPU</span>
                            <span className="metric-value">{container.container?.cpu_usage?.toFixed(1)}%</span>
                            <div className="metric-bar">
                              <div className="metric-fill cpu" style={{ width: `${Math.min(container.container?.cpu_usage || 0, 100)}%` }}></div>
                            </div>
                          </div>
                          <div className="container-metric">
                            <span className="metric-label">MEM</span>
                            <span className="metric-value">{container.container?.memory_usage?.toFixed(1)}MB</span>
                            <div className="metric-bar">
                              <div className="metric-fill memory" style={{ width: `${Math.min((container.container?.memory_usage || 0) / 512 * 100, 100)}%` }}></div>
                            </div>
                          </div>
                        </div>
                      </div>
                      <span className={`expand-icon ${expandedContainer === container.id ? 'rotated' : ''}`}>▾</span>
                    </div>
                    {expandedContainer === container.id && (
                      <div className="container-logs">
                        {logsLoading === container.id ? (
                          <div className="logs-loading-inline">
                            <div className="loading-spinner"></div>
                            <span>Loading logs...</span>
                          </div>
                        ) : (
                          <div className="logs-inline">
                            {(logs[container.id] || []).map((line, i) => (
                              <div key={i} className={`log-line ${line.includes('[emerg]') || line.includes('[error]') ? 'log-error' : ''} ${line.includes('[warn]') ? 'log-warn' : ''}`}>
                                <span className="log-number">{i + 1}</span>
                                <span className="log-text">{line}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="sidebar-logo">
          <span className="logo-tiny">TINY</span>
          <span className="logo-ops">OPS</span>
        </div>
        <nav className="sidebar-nav">
          <button 
            className={`nav-item ${activeView === 'applications' ? 'active' : ''}`}
            onClick={() => setActiveView('applications')}
          >
            <span className="nav-icon">⬡</span>
            <span className="nav-label">Applications</span>
            <span className="nav-badge">{regularApps.length}</span>
          </button>
          <button 
            className={`nav-item ${activeView === 'gateway' ? 'active' : ''}`}
            onClick={() => setActiveView('gateway')}
          >
            <span className="nav-icon">◈</span>
            <span className="nav-label">Gateway</span>
            {gatewayApp && <span className="nav-status active"></span>}
          </button>
          <button 
            className={`nav-item ${activeView === 'domains' ? 'active' : ''}`}
            onClick={() => setActiveView('domains')}
          >
            <span className="nav-icon">◎</span>
            <span className="nav-label">Domains</span>
            <span className="nav-badge">{domains.length}</span>
          </button>
          <button 
            className={`nav-item ${activeView === 'pipelines' ? 'active' : ''}`}
            onClick={() => setActiveView('pipelines')}
          >
            <span className="nav-icon">▹</span>
            <span className="nav-label">Pipelines</span>
            <span className="nav-badge">{pipelines.length}</span>
          </button>
          <button 
            className={`nav-item ${activeView === 'blueprint' ? 'active' : ''}`}
            onClick={() => setActiveView('blueprint')}
          >
            <span className="nav-icon">◇</span>
            <span className="nav-label">Blueprint</span>
          </button>
          <button 
            className={`nav-item ${activeView === 'logs' ? 'active' : ''}`}
            onClick={() => setActiveView('logs')}
          >
            <span className="nav-icon">▤</span>
            <span className="nav-label">System Logs</span>
          </button>
          <button
            type="button"
            className={`nav-item ${activeView === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveView('settings')}
          >
            <span className="nav-icon">⚙</span>
            <span className="nav-label">Settings</span>
          </button>
        </nav>
        {appVersion ? <div className="app-version">{appVersion}</div> : null}
        <div className="sidebar-footer">
          <button className="theme-toggle" onClick={toggleTheme}>
            <span className="theme-toggle-icon">{theme === 'dark' ? '☀' : '☾'}</span>
            <span className="theme-toggle-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
          <button className="logout-btn" onClick={handleLogout}>
            <span className="logout-icon">⏻</span>
            <span className="logout-label">Logout</span>
          </button>
        </div>
        <div className="sidebar-stats">
          <div className="sidebar-stat">
            <span className="sidebar-stat-label">CPU</span>
            <span className="sidebar-stat-value">{dashboard.system_stats.cpu_usage_percent}%</span>
          </div>
          <div className="sidebar-stat">
            <span className="sidebar-stat-label">RAM</span>
            <span className="sidebar-stat-value">{dashboard.system_stats.ram_usage_percent}%</span>
          </div>
          <div className="sidebar-stat">
            <span className="sidebar-stat-label">Memory</span>
            <span className="sidebar-stat-value">{dashboard.system_stats.ram_usage}</span>
          </div>
          <div className="sidebar-stat">
            <span className="sidebar-stat-label">Cores</span>
            <span className="sidebar-stat-value">{dashboard.system_stats.number_of_cores}</span>
          </div>
          <div className="sidebar-stat">
            <span className="sidebar-stat-label">Threads</span>
            <span className="sidebar-stat-value">{dashboard.system_stats.number_of_threads}</span>
          </div>
        </div>
      </aside>

      <div className="layout">
        <div className="main-panel">
          <main className={`main ${activeView === 'gateway' || activeView === 'blueprint' ? 'no-scroll' : ''}`}>
            {activeView === 'applications' && (
              <section className="section">
                <div className="section-header">
                  <h2>Applications</h2>
                  <input
                    type="text"
                    className="apps-search"
                    placeholder="Search applications..."
                    value={appsSearch}
                    onChange={(e) => setAppsSearch(e.target.value)}
                  />
                </div>
                <div className="apps-grid">
                  {regularApps
                    .filter(app => {
                      if (appsSearch === '') return true
                      const q = appsSearch.toLowerCase()
                      return (
                        (app.name && app.name.toLowerCase().includes(q)) ||
                        (app.image && app.image.toLowerCase().includes(q)) ||
                        (app.domain && app.domain.toLowerCase().includes(q))
                      )
                    })
                    .map((app, idx) => renderAppCard(app, idx))}
                </div>
              </section>
            )}

            {activeView === 'gateway' && (
              <section className="section gateway-section">
                <div className="section-header">
                  <h2>Gateway</h2>
                  <div className="gateway-header-actions">
                    {!gatewayLogsAtBottom && (
                      <span className="scroll-indicator">Paused - scroll to bottom to resume</span>
                    )}
                    {gatewayApp && <span className="section-badge active">Active</span>}
                  </div>
                </div>
                {gatewayApp ? (
                  <div className="gateway-view-new">
                    <div className="gateway-stats-bar">
                      <div className="gateway-stat-item">
                        <span className="gateway-stat-icon">◈</span>
                        <span className="gateway-stat-label">Image</span>
                        <span className="gateway-stat-value">{gatewayApp.image}</span>
                      </div>
                      <div className="gateway-stat-item">
                        <span className="gateway-stat-label">Replicas</span>
                        <span className="gateway-stat-value">{gatewayContainers.length}/{gatewayApp.replicas}</span>
                      </div>
                      <div className="gateway-stat-item">
                        <span className="gateway-stat-label">SSL</span>
                        <span className={`gateway-stat-value ${gatewayApp.ssl ? 'ssl-on' : 'ssl-off'}`}>
                          {gatewayApp.ssl ? 'On' : 'Off'}
                        </span>
                      </div>
                      {gatewayApp.domain && (
                        <div className="gateway-stat-item">
                          <span className="gateway-stat-label">Domain</span>
                          <a 
                            href={`${gatewayApp.ssl ? 'https' : 'http'}://${gatewayApp.domain}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="gateway-stat-link"
                          >
                            {gatewayApp.domain} ↗
                          </a>
                        </div>
                      )}
                    </div>
                    <div className="gateway-logs-section">
                      <div className="gateway-logs-header">
                        <span className="gateway-logs-title">Gateway Logs</span>
                        <span className="gateway-logs-count">{gatewayLogs.length} lines</span>
                      </div>
                      {gatewayLogsLoading ? (
                        <div className="logs-loading">
                          <div className="loading-spinner"></div>
                          <span>Loading gateway logs...</span>
                        </div>
                      ) : (
                        <div 
                          className="gateway-logs-container"
                          ref={gatewayLogsRef}
                          onScroll={handleGatewayLogsScroll}
                        >
                          {gatewayLogs.map((line, idx) => (
                            <div key={idx} className={`log-line ${line.includes('[error]') || line.includes('[emerg]') ? 'log-error' : ''} ${line.includes('[warn]') ? 'log-warn' : ''}`}>
                              <span className="log-number">{idx + 1}</span>
                              <span className="log-text">{line}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="empty-state">
                    <span className="empty-icon">◈</span>
                    <p>No gateway configured</p>
                    <span className="empty-hint">Add TINYOPS_GATEWAY to your blueprint</span>
                  </div>
                )}
              </section>
            )}

            {activeView === 'domains' && (
              <section className="section">
                <div className="section-header">
                  <h2>Domains</h2>
                  <input
                    type="text"
                    className="domains-search"
                    placeholder="Search domains..."
                    value={domainsSearch}
                    onChange={(e) => setDomainsSearch(e.target.value)}
                  />
                </div>
                {domainsLoading && domains.length === 0 ? (
                  <div className="logs-loading">
                    <div className="loading-spinner"></div>
                    <span>Loading domains...</span>
                  </div>
                ) : domains.length === 0 ? (
                  <div className="empty-state">
                    <span className="empty-icon">◎</span>
                    <p>No domains configured</p>
                    <span className="empty-hint">Add domains to your applications in the blueprint</span>
                  </div>
                ) : (
                  <div className="domains-grid">
                    {[...domains]
                      .sort((a, b) => {
                        const aScore = a.ssl ? (a.ssl_creation_failed ? 1 : 0) : 2
                        const bScore = b.ssl ? (b.ssl_creation_failed ? 1 : 0) : 2
                        return aScore - bScore
                      })
                      .filter(d => 
                        domainsSearch === '' || 
                        d.domain.toLowerCase().includes(domainsSearch.toLowerCase()) ||
                        d.name.toLowerCase().includes(domainsSearch.toLowerCase())
                      )
                      .map((domain, idx) => (
                      <div key={idx} className={`domain-card ${domain.ssl && domain.ssl_creation_failed ? 'ssl-failed' : ''}`}>
                        <div className="domain-header">
                          <a 
                            href={`${domain.ssl_ready ? 'https' : 'http'}://${domain.domain}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="domain-name"
                          >
                            {domain.domain}
                            <span className="domain-link-icon">↗</span>
                          </a>
                          <span className="domain-app">{domain.name}</span>
                        </div>
                        <div className="domain-status">
                          <div className="domain-status-item">
                            <span className="status-label">SSL</span>
                            <span className={`status-value ${domain.ssl ? 'enabled' : 'disabled'}`}>
                              {domain.ssl ? 'Enabled' : 'Disabled'}
                            </span>
                          </div>
                          {domain.ssl && (
                            <div className="domain-status-item">
                              <span className="status-label">SSL Ready</span>
                              <span className={`status-value ${domain.ssl_ready ? 'ready' : 'not-ready'}`}>
                                {domain.ssl_ready ? 'Ready' : 'False'}
                              </span>
                            </div>
                          )}
                          {domain.ssl && domain.ssl_pending && (
                            <div className="domain-status-item">
                              <span className="status-label">SSL Pending</span>
                              <span className="status-value pending">Creating...</span>
                            </div>
                          )}
                          {domain.ssl && domain.ssl_creation_failed && (
                            <div className="domain-status-item">
                              <span className="status-label">SSL Failed</span>
                              <button 
                                className="retry-ssl-btn"
                                onClick={() => handleResetSslFailed(domain.domain)}
                                disabled={resettingSsl === domain.domain}
                              >
                                {resettingSsl === domain.domain ? 'Retrying...' : 'Retry SSL'}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {activeView === 'pipelines' && (
              <section className="section">
                <div className="section-header">
                  <h2>Pipelines</h2>
                  <input
                    type="text"
                    className="pipelines-search"
                    placeholder="Search pipelines..."
                    value={pipelinesSearch}
                    onChange={(e) => setPipelinesSearch(e.target.value)}
                  />
                </div>
                {pipelinesLoading && pipelines.length === 0 ? (
                  <div className="logs-loading">
                    <div className="loading-spinner"></div>
                    <span>Loading pipelines...</span>
                  </div>
                ) : pipelines.length === 0 ? (
                  <div className="empty-state">
                    <span className="empty-icon">▹</span>
                    <p>No pipelines found</p>
                    <span className="empty-hint">Pipelines will appear here when builds are triggered</span>
                  </div>
                ) : (
                  <div className="pipelines-list">
                    {pipelines
                      .filter(p => {
                        if (pipelinesSearch === '') return true
                        const q = pipelinesSearch.toLowerCase()
                        return (
                          (p.repo_name && p.repo_name.toLowerCase().includes(q)) ||
                          (p.image_name && p.image_name.toLowerCase().includes(q)) ||
                          (p.status && p.status.toLowerCase().includes(q)) ||
                          (p.git_url && p.git_url.toLowerCase().includes(q)) ||
                          (p.git_branch && p.git_branch.toLowerCase().includes(q))
                        )
                      })
                      .slice()
                      .reverse()
                      .map((pipeline, idx) => {
                        const isExpanded = expandedPipeline === pipeline.id
                        return (
                          <div key={pipeline.id} className={`pipeline-card ${isExpanded ? 'expanded' : ''}`} style={{ animationDelay: `${idx * 50}ms` }}>
                            <div className="pipeline-header" onClick={() => setExpandedPipeline(isExpanded ? null : pipeline.id)}>
                              <div className="pipeline-header-left">
                                <span className={`pipeline-status-dot ${pipeline.status}`}></span>
                                <span className={`pipeline-expand-icon ${isExpanded ? 'rotated' : ''}`}>▸</span>
                                <span className="pipeline-repo">{pipeline.repo_name}</span>
                                {pipeline.git_branch && <span className="pipeline-branch">{pipeline.git_branch}</span>}
                                <span className={`pipeline-status-badge ${pipeline.status}`}>{pipeline.status}</span>
                              </div>
                              <div className="pipeline-header-right">
                                <span className="pipeline-created">{formatDate(pipeline.created)}</span>
                                {pipeline.duration != null && (
                                  <span className="pipeline-duration">{pipeline.duration.toFixed(1)}s</span>
                                )}
                                <span className="pipeline-id">{pipeline.id}</span>
                              </div>
                            </div>
                            {isExpanded && (
                              <div className="pipeline-body">
                                <div className="pipeline-details">
                                  <div className="pipeline-detail">
                                    <span className="pipeline-detail-label">Git Key</span>
                                    <span className="pipeline-detail-value">{pipeline.git_key}</span>
                                  </div>
                                  <div className="pipeline-detail">
                                    <span className="pipeline-detail-label">Git URL</span>
                                    <span className="pipeline-detail-value">{pipeline.git_url}</span>
                                  </div>
                                  {pipeline.git_branch && (
                                    <div className="pipeline-detail">
                                      <span className="pipeline-detail-label">Branch</span>
                                      <span className="pipeline-detail-value">{pipeline.git_branch}</span>
                                    </div>
                                  )}
                                  <div className="pipeline-detail">
                                    <span className="pipeline-detail-label">Directory</span>
                                    <span className="pipeline-detail-value">{pipeline.directory}</span>
                                  </div>
                                  <div className="pipeline-detail">
                                    <span className="pipeline-detail-label">Image</span>
                                    <span className="pipeline-detail-value">{pipeline.image_name}</span>
                                  </div>
                                  <div className="pipeline-detail">
                                    <span className="pipeline-detail-label">Created</span>
                                    <span className="pipeline-detail-value">{formatDate(pipeline.created)}</span>
                                  </div>
                                  {pipeline.finished && (
                                    <div className="pipeline-detail">
                                      <span className="pipeline-detail-label">Finished</span>
                                      <span className="pipeline-detail-value">{formatDate(pipeline.finished)}</span>
                                    </div>
                                  )}
                                  {pipeline.duration != null && (
                                    <div className="pipeline-detail">
                                      <span className="pipeline-detail-label">Duration</span>
                                      <span className="pipeline-detail-value">{pipeline.duration.toFixed(1)}s</span>
                                    </div>
                                  )}
                                </div>
                                {pipeline.log && (
                                  <div className="pipeline-log">
                                    <div className="pipeline-log-header">Build Log</div>
                                    <div className="pipeline-log-content">
                                      {pipeline.log.split('\n').map((line, i) => (
                                        <div key={i} className={`log-line ${line.includes('ERROR') || line.includes('error') ? 'log-error' : ''}`}>
                                          <span className="log-number">{i + 1}</span>
                                          <span className="log-text">{line}</span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )
                      })}
                  </div>
                )}
              </section>
            )}

            {activeView === 'logs' && (
              <section className="section">
                <div className="section-header">
                  <h2>System Logs</h2>
                  <div className="logs-header-actions">
                    {!systemLogsAtBottom && (
                      <span className="scroll-indicator">Paused - scroll to bottom to resume</span>
                    )}
                    {systemLogsUpdating && (
                      <span className="updating-indicator">
                        <span className="updating-spinner"></span>
                        Updating
                      </span>
                    )}
                  </div>
                </div>
                {systemLogsLoading ? (
                  <div className="logs-loading">
                    <div className="loading-spinner"></div>
                    <span>Loading system logs...</span>
                  </div>
                ) : (
                  <div 
                    className="system-logs-container" 
                    ref={systemLogsRef}
                    onScroll={handleSystemLogsScroll}
                  >
                    {systemLogs.map((line, idx) => (
                      <div key={idx} className={`log-line ${line.includes('ERROR') ? 'log-error' : ''} ${line.includes('WARN') ? 'log-warn' : ''}`}>
                        <span className="log-number">{idx + 1}</span>
                        <span className="log-text">{line}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {activeView === 'settings' && (
              <section className="section">
                <div className="section-header">
                  <h2>Settings</h2>
                </div>
                {settingsLoading && !settings ? (
                  <div className="logs-loading">
                    <div className="loading-spinner"></div>
                    <span>Loading settings...</span>
                  </div>
                ) : !settings ? (
                  <div className="settings-empty">
                    <span>Could not load settings.</span>
                    <button type="button" className="retry-btn" onClick={loadSettings}>
                      Retry
                    </button>
                  </div>
                ) : (
                  <div className="settings-panels">
                    <div className="settings-block">
                      <div className="settings-ssh-header">
                        <div className="settings-block-title">SSH public key</div>
                        <button
                          type="button"
                          className={`settings-ssh-copy${sshKeyCopied ? ' settings-ssh-copy-done' : ''}`}
                          onClick={copySshPublicKey}
                          disabled={!settings.ssh_public_key?.trim()}
                          title={sshKeyCopied ? 'Copied' : 'Copy SSH public key'}
                        >
                          <span className="settings-ssh-copy-icon" aria-hidden="true">
                            {sshKeyCopied ? '✓' : '⧉'}
                          </span>
                        </button>
                      </div>
                      <p className="settings-ssh-hint">
                        Add this public key to your Git account (GitHub, GitLab, or similar) as an SSH authentication key so TinyOps can access your private repositories when it builds and deploys.
                      </p>
                      <pre className="settings-pre">{settings.ssh_public_key || '—'}</pre>
                    </div>
                    <div
                      className={`settings-block settings-db-block${settingsDbExpanded ? ' settings-db-block-expanded' : ''}`}
                    >
                      <div className="settings-db-toolbar">
                        <button
                          type="button"
                          className="settings-db-toggle"
                          onClick={() => setSettingsDbExpanded(v => !v)}
                          aria-expanded={settingsDbExpanded}
                        >
                          <span className="settings-db-chevron">{settingsDbExpanded ? '▼' : '▶'}</span>
                          <span className="settings-db-toggle-label">Database</span>
                          <span className="settings-db-toggle-hint">
                            {settingsDbExpanded ? 'Hide snapshot' : 'Show snapshot'}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="settings-db-download"
                          onClick={downloadSettingsDatabase}
                          title="Download database JSON"
                        >
                          <span className="settings-db-download-icon" aria-hidden="true">⬇</span>
                        </button>
                      </div>
                      {settingsDbExpanded && (
                        <pre className="settings-pre settings-pre-db">
                          {JSON.stringify(settings.database ?? {}, null, 2)}
                        </pre>
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}

            {activeView === 'blueprint' && (
              <section className="section blueprint-section">
                <div className="section-header">
                  <h2>Blueprint</h2>
                  <div className="blueprint-actions">
                    {blueprintChangedLines.size > 0 && (
                      <span className="blueprint-dirty-hint">
                        {blueprintChangedLines.size} line{blueprintChangedLines.size === 1 ? '' : 's'} differ from last load
                      </span>
                    )}
                    <button className="refresh-btn" onClick={loadBlueprint} title="Reload">↻</button>
                    <button 
                      className={`save-btn ${saveStatus === 'success' ? 'success' : ''} ${saveStatus === 'error' ? 'error' : ''}`}
                      onClick={handleSaveBlueprint}
                      disabled={saving || !!editorError}
                    >
                      {saving ? 'Saving...' : saveStatus === 'success' ? 'Saved!' : 'Save'}
                    </button>
                  </div>
                </div>
                {editorError && (
                  <div className="editor-error">
                    <span className="error-icon">!</span>
                    <span>{editorError}</span>
                  </div>
                )}
                {blueprintSaveError && (
                  <div className="editor-error blueprint-save-error">
                    <span className="error-icon">!</span>
                    <span className="blueprint-save-error-text">{blueprintSaveError}</span>
                  </div>
                )}
                <div className="blueprint-editor">
                  <div className="line-numbers" ref={lineNumbersRef}>
                    {blueprintYaml.split('\n').map((_, i) => (
                      <div
                        key={i}
                        className={`line-number${blueprintChangedLines.has(i) ? ' line-number-changed' : ''}`}
                      >
                        {i + 1}
                      </div>
                    ))}
                  </div>
                  <div className="editor-content">
                    <pre className="editor-highlight" ref={highlightRef} aria-hidden="true">
                      <code dangerouslySetInnerHTML={{ __html: highlightYaml(blueprintYaml) }} />
                    </pre>
                    <textarea
                      ref={textareaRef}
                      className="editor-textarea"
                      value={blueprintYaml}
                      onChange={handleEditorChange}
                      onScroll={handleEditorScroll}
                      onKeyDown={handleEditorKeyDown}
                      spellCheck={false}
                    />
                  </div>
                </div>
              </section>
            )}
          </main>
        </div>
      </div>
    </div>
  )
}

export default App

