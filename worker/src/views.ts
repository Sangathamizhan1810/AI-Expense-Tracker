import type { FullDashboardPayload } from './analytics';
import type {
  BudgetItem,
  BudgetSummary,
  CategoryRecord,
  ExpenseRecord,
  FlashMessage,
  SupabaseStorageStats,
  UserRecord,
} from './types';

export function escapeHtml(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtMoney(n: number): string {
  return Number(n || 0).toFixed(2);
}

interface LayoutOptions {
  title: string;
  activeEndpoint: string;
  currentUser: UserRecord | null;
  activeAlertCount?: number;
  flashes?: FlashMessage[];
  extraJs?: string;
  content: string;
}

export function renderLayout(opts: LayoutOptions): string {
  const {
    title,
    activeEndpoint,
    currentUser,
    activeAlertCount = 0,
    flashes = [],
    extraJs = '',
    content,
  } = opts;

  const flashHtml =
    flashes.length > 0
      ? `<div class="flash-container" id="flash-container">
          ${flashes
            .map((f) => {
              const icon =
                f.category === 'success'
                  ? '✓'
                  : f.category === 'error'
                    ? '✕'
                    : f.category === 'warning'
                      ? '⚠'
                      : 'ℹ';
              return `<div class="flash flash--${escapeHtml(f.category)}" role="alert">
                <span class="flash-icon">${icon}</span>
                <span class="flash-text">${escapeHtml(f.message)}</span>
                <button class="flash-close" onclick="this.parentElement.remove()" aria-label="Close">&times;</button>
              </div>`;
            })
            .join('\n')}
        </div>`
      : '';

  const shellHtml = currentUser
    ? `
    <div class="app-shell">
      <aside class="app-sidebar" id="app-sidebar">
        <div>
          <div class="app-sidebar-header">
            <a href="/dashboard" class="brand-link">
              <span class="brand-glyph">₹</span>
              <span class="brand-title">Sanga Expense's</span>
            </a>
          </div>
          <nav class="sidebar-nav" aria-label="Terminal Navigation">
            <a href="/dashboard" class="sidebar-link ${activeEndpoint === 'dashboard.index' ? 'active' : ''}">
              <svg class="sidebar-icon" viewBox="0 0 24 24">
                <rect x="3" y="3" width="7" height="7" rx="1"/>
                <rect x="14" y="3" width="7" height="7" rx="1"/>
                <rect x="14" y="14" width="7" height="7" rx="1"/>
                <rect x="3" y="14" width="7" height="7" rx="1"/>
              </svg>
              <span class="sidebar-link-text">Overview</span>
            </a>
            <a href="/expenses/" class="sidebar-link ${activeEndpoint.startsWith('expenses.') && activeEndpoint !== 'expenses.add' ? 'active' : ''}">
              <svg class="sidebar-icon" viewBox="0 0 24 24">
                <line x1="8" y1="6" x2="21" y2="6"/>
                <line x1="8" y1="12" x2="21" y2="12"/>
                <line x1="8" y1="18" x2="21" y2="18"/>
                <line x1="3" y1="6" x2="3.01" y2="6"/>
                <line x1="3" y1="12" x2="3.01" y2="12"/>
                <line x1="3" y1="18" x2="3.01" y2="18"/>
              </svg>
              <span class="sidebar-link-text">Ledger</span>
            </a>
            <a href="/budgets/" class="sidebar-link ${activeEndpoint.startsWith('budgets.') ? 'active' : ''}">
              <svg class="sidebar-icon" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="9"/>
                <circle cx="12" cy="12" r="5"/>
                <circle cx="12" cy="12" r="1.5"/>
              </svg>
              <span class="sidebar-link-text">Budgets</span>
              ${activeAlertCount > 0 ? `<span class="sidebar-link-badge">${activeAlertCount}</span>` : ''}
            </a>
          </nav>
        </div>
        <div class="sidebar-bottom">
          <button type="button" class="sidebar-action-btn js-open-entry-chooser" title="Add Expense">
            <svg class="sidebar-icon" viewBox="0 0 24 24" style="width: 14px; height: 14px;">
              <line x1="12" y1="5" x2="12" y2="19"/>
              <line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
            <span class="sidebar-action-text">+ Add Expense</span>
          </button>
          <div class="user-profile-row">
            <div class="user-info">
              <span class="user-name">${escapeHtml(currentUser.name)}</span>
              <span class="user-email">${escapeHtml(currentUser.email)}</span>
            </div>
            <a href="/auth/logout" title="Logout" style="color: var(--text-muted); display: flex; align-items: center;">
              <svg style="width: 15px; height: 15px; stroke: currentColor; fill: none; stroke-width: 1.8;" viewBox="0 0 24 24">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                <polyline points="16 17 21 12 16 7"/>
                <line x1="21" y1="12" x2="9" y2="12"/>
              </svg>
            </a>
          </div>
        </div>
      </aside>
      <div class="app-main">
        <header class="app-topbar">
          <div class="app-topbar-left">
            <div class="mobile-topbar-brand"><span class="brand-glyph">₹</span></div>
          </div>
          <div class="app-topbar-right">
            <button type="button" class="pwa-install-btn js-pwa-install" id="topbar-install-btn" title="Install Sanga Expense's App" aria-label="Download and install Sanga Expense's app">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
              <span class="pwa-install-label">Install App</span>
            </button>
            <button type="button" class="theme-toggle-btn js-theme-toggle" id="theme-toggle-btn" aria-label="Toggle light or dark theme" title="Toggle theme">
              <svg class="theme-toggle-icon theme-toggle-icon--moon" viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>
              <svg class="theme-toggle-icon theme-toggle-icon--sun" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="5"></circle>
                <line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line>
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
                <line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line>
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
              </svg>
            </button>
            <button type="button" class="btn btn--primary js-open-entry-chooser" id="topbar-add-expense-btn" style="padding: 0.4rem 0.9rem; font-size: 12px;">
              + Add Expense
            </button>
          </div>
        </header>
        <main class="app-content-body">
          ${content}
        </main>
      </div>
      <nav class="mobile-bottom-nav" aria-label="Mobile Navigation">
        <a href="/dashboard" class="mobile-nav-item ${activeEndpoint === 'dashboard.index' ? 'active' : ''}">
          <svg class="mobile-nav-icon" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>
          <span>Overview</span>
        </a>
        <a href="/expenses/" class="mobile-nav-item ${activeEndpoint.startsWith('expenses.') && activeEndpoint !== 'expenses.add' ? 'active' : ''}">
          <svg class="mobile-nav-icon" viewBox="0 0 24 24"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
          <span>Ledger</span>
        </a>
        <a href="#" class="mobile-nav-item js-open-entry-chooser" style="color: var(--text-primary);">
          <div style="width: 32px; height: 32px; border-radius: var(--radius-sm); background: #f1f5f9; color: #0c0e12; display: flex; align-items: center; justify-content: center; font-weight: 700;">+</div>
          <span>Add</span>
        </a>
        <a href="/budgets/" class="mobile-nav-item ${activeEndpoint.startsWith('budgets.') ? 'active' : ''}">
          <svg class="mobile-nav-icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/></svg>
          <span>Budgets</span>
        </a>
        <a href="/auth/logout" class="mobile-nav-item">
          <svg class="mobile-nav-icon" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
          <span>Exit</span>
        </a>
      </nav>
      <div class="cmd-palette-backdrop" id="entry-chooser-backdrop" role="dialog" aria-modal="true" aria-labelledby="entry-chooser-title">
        <div class="cmd-palette-panel" style="max-width: 460px;">
          <div class="cmd-palette-header">
            <h3 id="entry-chooser-title" class="cmd-palette-title">Add Expense</h3>
            <button type="button" class="cmd-palette-close js-close-entry-chooser" aria-label="Close dialog">&times;</button>
          </div>
          <div class="cmd-palette-body">
            <p style="margin: 0 0 var(--space-md); font-size: var(--font-size-sm); color: var(--text-secondary);">Choose how you'd like to log this transaction:</p>
            <div class="entry-chooser-grid">
              <button type="button" class="entry-choice-card js-choose-ai-entry" id="choose-ai-entry-btn">
                <span class="entry-choice-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 2L14.4 8.6L21 11L14.4 13.4L12 20L9.6 13.4L3 11L9.6 8.6L12 2Z"/></svg></span>
                <span class="entry-choice-content"><strong>AI Entry</strong><span>Type naturally (e.g. Swiggy 350) and let AI detect category &amp; details</span></span>
                <span class="entry-choice-arrow" aria-hidden="true">&rarr;</span>
              </button>
              <a href="/expenses/add" class="entry-choice-card" id="choose-manual-entry-btn">
                <span class="entry-choice-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></span>
                <span class="entry-choice-content"><strong>Manual Entry</strong><span>Fill amount, category, date, and note using the standard form</span></span>
                <span class="entry-choice-arrow" aria-hidden="true">&rarr;</span>
              </a>
            </div>
          </div>
        </div>
      </div>
      <div class="cmd-palette-backdrop" id="cmd-palette-backdrop" role="dialog" aria-modal="true" aria-labelledby="quick-log-title">
        <div class="cmd-palette-panel">
          <div class="cmd-palette-header">
            <h3 id="quick-log-title" class="cmd-palette-title">Quick add</h3>
            <button type="button" class="cmd-palette-close js-close-cmd" aria-label="Close dialog">&times;</button>
          </div>
          <form id="cmd-palette-form" action="/expenses/ai-quick-add" method="POST">
            <input type="hidden" name="sentence" id="cmd-hidden-sentence">
            <input type="hidden" name="amount" id="cmd-hidden-amount">
            <input type="hidden" name="category_id" id="cmd-hidden-category-id">
            <input type="hidden" name="note" id="cmd-hidden-note">
            <input type="hidden" name="expense_date" id="cmd-hidden-date">
            <div class="cmd-palette-body">
              <div class="cmd-input-container cmd-split-container">
                <input type="text" name="desc_display" id="cmd-input-desc" class="cmd-split-input cmd-split-input--desc" placeholder="Expense (e.g. Swiggy)" autocomplete="off">
                <div class="cmd-input-divider"></div>
                <input type="text" name="amt_display" id="cmd-input-amt" class="cmd-split-input cmd-split-input--amt" placeholder="₹ Amount" inputmode="decimal" autocomplete="off">
                <button type="button" id="cmd-clear-btn" class="cmd-clear-btn" aria-label="Clear inputs" style="display: none;">&times;</button>
              </div>
              <button type="button" id="cmd-quick-add-btn" class="cmd-quick-add-btn" style="display: none;">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M12 2L14.4 8.6L21 11L14.4 13.4L12 20L9.6 13.4L3 11L9.6 8.6L12 2Z"/></svg>
                <span>Quick add</span>
              </button>
              <div class="cmd-suggestions" id="cmd-suggestions">
                <span class="cmd-suggestions-label">Try:</span>
                <button type="button" class="cmd-suggest-chip js-suggest" data-desc="Swiggy" data-amt="350">Swiggy 350</button>
                <button type="button" class="cmd-suggest-chip js-suggest" data-desc="Uber" data-amt="420">Uber 420</button>
                <button type="button" class="cmd-suggest-chip js-suggest" data-desc="Grocery" data-amt="1450">Grocery 1450</button>
                <button type="button" class="cmd-suggest-chip js-suggest" data-desc="Electricity" data-amt="2200">Electricity 2200</button>
              </div>
              <div class="cmd-result-container" id="cmd-result-container" style="display: none;">
                <div class="cmd-fallback-notice" id="cmd-fallback-notice" style="display: none;">Gemini limit reached, showing an offline suggestion</div>
                <div class="cmd-result-content">
                  <div class="cmd-amount-row">
                    <span class="cmd-result-amount" id="cmd-result-amount">₹0.00</span>
                    <span class="cmd-sparkle-icon" title="Suggested by Gemini" aria-label="Suggested by Gemini">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 2L14.4 8.6L21 11L14.4 13.4L12 20L9.6 13.4L3 11L9.6 8.6L12 2Z"/></svg>
                    </span>
                  </div>
                  <div class="cmd-result-note" id="cmd-result-note"></div>
                  <div class="cmd-pills-row">
                    <div class="cmd-pill-wrapper">
                      <label class="cmd-pill" for="cmd-category-select" title="Change category">
                        <svg class="cmd-pill-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1"/></svg>
                        <span class="cmd-pill-text" id="cmd-category-text">Food</span>
                        <svg class="cmd-pill-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
                        <select id="cmd-category-select" class="cmd-pill-select" aria-label="Select category">
                          <option value="1">Food</option><option value="2">Travel</option><option value="3">Shopping</option><option value="4">Bills</option>
                          <option value="5">Entertainment</option><option value="6">Health</option><option value="7">Education</option><option value="8">Other</option>
                        </select>
                      </label>
                    </div>
                    <div class="cmd-pill-wrapper">
                      <label class="cmd-pill" for="cmd-date-input" title="Change date">
                        <svg class="cmd-pill-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                        <span class="cmd-pill-text" id="cmd-date-text">Today</span>
                        <svg class="cmd-pill-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
                        <input type="date" id="cmd-date-input" class="cmd-pill-date" aria-label="Select date">
                      </label>
                    </div>
                    <span class="cmd-pill cmd-pill--confidence" id="cmd-confidence-pill" style="display: none;"></span>
                  </div>
                </div>
              </div>
              <button type="submit" id="cmd-submit-btn" class="cmd-primary-btn" disabled>Save expense</button>
              <div class="cmd-secondary-links">
                <button type="button" class="cmd-text-link js-close-cmd">Cancel</button>
                <span class="cmd-link-dot">&bull;</span>
                <a href="/expenses/add" id="cmd-manual-entry-btn" class="cmd-text-link">Enter manually</a>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>`
    : `
    <div class="public-shell" style="min-height: 100vh; display: flex; flex-direction: column;">
      <nav class="navbar" id="main-nav">
        <div class="nav-container">
          <a href="/" class="nav-brand">
            <span class="brand-icon">₹</span>
            <span class="brand-text">Sanga Expense's</span>
          </a>
          <div class="nav-menu" id="nav-menu">
            <button type="button" class="pwa-install-btn js-pwa-install" id="public-install-btn" title="Download Sanga Expense's App" aria-label="Download and install Sanga Expense's app">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
              <span>Download App</span>
            </button>
            <button type="button" class="theme-toggle-btn js-theme-toggle" id="public-theme-toggle-btn" aria-label="Toggle light or dark theme" title="Toggle theme">
              <svg class="theme-toggle-icon theme-toggle-icon--moon" viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>
              <svg class="theme-toggle-icon theme-toggle-icon--sun" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="5"></circle>
                <line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line>
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
                <line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line>
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
              </svg>
            </button>
            <a href="/auth/login" class="nav-link">Sign In</a>
            <a href="/auth/register" class="btn btn--primary" style="padding: 0.45rem 1.1rem;">Get Started</a>
          </div>
        </div>
      </nav>
      <main class="main-content container" style="flex: 1; padding: var(--space-2xl) var(--space-lg);">
        ${content}
      </main>
      <footer class="footer" style="background: var(--bg-surface); border-top: 1px solid var(--border-hairline); padding: var(--space-xl) var(--space-lg); text-align: center;">
        <div class="footer-container">
          <p style="margin: 0; font-size: var(--font-size-xs); color: var(--text-muted);">&copy; 2026 Sanga Expense's — High-Performance Personal Financial Terminal</p>
        </div>
      </footer>
    </div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="description" content="Sanga Expense's — High-performance personal financial terminal with AI expense categorization, 3-month spending audits, and budget alerts.">
  <meta name="theme-color" content="#090b10">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <meta name="apple-mobile-web-app-title" content="Sanga Expense's">
  <title>${escapeHtml(title)} — Sanga Expense's</title>
  <link rel="manifest" href="/static/manifest.webmanifest">
  <link rel="icon" type="image/png" sizes="192x192" href="/static/icons/icon-192.png">
  <link rel="icon" type="image/svg+xml" href="/static/icons/icon.svg">
  <link rel="apple-touch-icon" sizes="180x180" href="/static/icons/apple-touch-icon.png">
  <script>
    (function() {
      var savedTheme = localStorage.getItem('expenseai_theme') || 'dark';
      document.documentElement.setAttribute('data-theme', savedTheme);
    })();
  </script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400;500;600&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/static/css/style.css">
</head>
<body class="${currentUser ? 'terminal-body' : 'public-body'}">
  ${flashHtml}
  ${shellHtml}
  <div class="pwa-modal-backdrop" id="pwa-install-modal" role="dialog" aria-modal="true" aria-labelledby="pwa-modal-title" aria-hidden="true">
    <div class="pwa-modal-panel">
      <div class="pwa-modal-header">
        <div style="display: flex; align-items: center; gap: 10px;">
          <span class="brand-glyph">₹</span>
          <div>
            <h3 id="pwa-modal-title" style="margin: 0; font-size: 1rem;">Install Sanga Expense's App</h3>
            <span class="pwa-status-pill is-info" id="pwa-status-pill">PWA ready</span>
          </div>
        </div>
        <button type="button" class="cmd-palette-close js-close-pwa-modal" aria-label="Close install dialog">&times;</button>
      </div>
      <div class="pwa-modal-body">
        <p style="margin: 0 0 var(--space-md); font-size: var(--font-size-sm); color: var(--text-secondary);">
          Install Sanga Expense's on your phone or desktop for one-tap launch in standalone app mode:
        </p>
        <div class="pwa-steps">
          <div class="pwa-step-card">
            <strong>Chrome / Edge (Desktop &amp; Android)</strong>
            <p>Click the <strong>Install</strong> icon in the address bar, or open browser menu (<strong>⋮</strong>) &rarr; <strong>Install Sanga Expense's</strong> / <strong>Add to Home screen</strong>.</p>
          </div>
          <div class="pwa-step-card">
            <strong>Safari (iPhone / iPad)</strong>
            <p>Tap the <strong>Share</strong> button at the bottom of Safari, then select <strong>Add to Home Screen</strong>.</p>
          </div>
        </div>
        <button type="button" class="btn btn--primary btn--block js-close-pwa-modal" style="margin-top: var(--space-md);">Got it</button>
      </div>
    </div>
  </div>
  <script src="/static/js/main.js"></script>
  <script src="/static/js/pwa.js"></script>
  ${currentUser ? '<script src="/static/js/command_bar.js"></script>' : ''}
  ${extraJs}
</body>
</html>`;
}

export function renderLandingPage(storage: SupabaseStorageStats): string {
  const ssStatus = storage.status || 'checking';
  const stateClass =
    ssStatus === 'live'
      ? 'is-live'
      : ssStatus === 'error'
        ? 'is-error'
        : ssStatus === 'unconfigured'
          ? 'is-warn'
          : 'is-checking';
  const badgeText =
    ssStatus === 'live'
      ? 'Live'
      : ssStatus === 'unconfigured'
        ? 'Local'
        : ssStatus === 'error'
          ? 'Offline'
          : 'Checking';
  const subtitleText =
    ssStatus === 'live'
      ? `Connected to Supabase Postgres${storage.project_ref ? ` &middot; ${escapeHtml(storage.project_ref)}` : ''}`
      : ssStatus === 'unconfigured'
        ? 'Supabase unconfigured &mdash; local fallback active'
        : ssStatus === 'error'
          ? escapeHtml(storage.error || 'Unable to reach Supabase storage telemetry')
          : 'Connecting to Supabase storage telemetry…';

  const ssPct = Math.max(0, Math.min(100, Number(storage.db_used_pct || 0)));
  const fillAlertClass = ssPct >= 95 ? 'is-danger' : ssPct >= 80 ? 'is-warning' : '';
  const tableEntries = Object.entries(storage.tables || {});
  const tablesHtml =
    tableEntries.length > 0
      ? tableEntries.map(([tbl, cnt]) => `${escapeHtml(tbl)}: ${cnt}`).join(' &middot; ')
      : 'Auto-refreshes every 15s';

  return `
  <section class="hero hero--minimal" id="hero">
    <div class="hero-content">
      <div class="hero-brand-lockup">
        <span class="brand-icon hero-brand-glyph" aria-hidden="true">₹</span>
        <h1 class="hero-title hero-title--brand">Sanga Expense's</h1>
      </div>

      <div class="hero-actions">
        <a href="/auth/register" class="btn btn--primary btn--lg" id="cta-register">Get Started</a>
        <a href="/auth/login" class="btn btn--secondary btn--lg" id="cta-login">Sign In</a>
        <button type="button" class="btn btn--secondary btn--lg js-pwa-install" id="cta-download-app">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="7 10 12 15 17 10"/>
            <line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
          <span>Download</span>
        </button>
      </div>

      <div class="storage-panel card" id="supabase-storage-panel" aria-live="polite">
        <div class="storage-panel-header">
          <div class="storage-panel-title-group">
            <span class="storage-live-dot ${stateClass}" id="storage-live-dot" aria-hidden="true"></span>
            <div class="storage-panel-heading">
              <h2 class="storage-panel-title">Live Supabase Storage</h2>
              <p class="storage-panel-subtitle" id="storage-status-text">${subtitleText}</p>
            </div>
          </div>
          <div class="storage-panel-meta">
            <span class="storage-status-badge ${stateClass}" id="storage-status-badge">${badgeText}</span>
            <button type="button" class="storage-refresh-btn" id="storage-refresh-btn" title="Refresh live storage" aria-label="Refresh Supabase storage telemetry">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="23 4 23 10 17 10"/>
                <polyline points="1 20 1 14 7 14"/>
                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
              </svg>
            </button>
          </div>
        </div>

        <div class="storage-metrics-grid">
          <div class="storage-metric-box">
            <span class="storage-metric-label">Used Storage</span>
            <strong class="storage-metric-value" id="storage-used-value">${storage.total_used_mb.toFixed(2)} MB</strong>
            <span class="storage-metric-sub" id="storage-used-sub">DB ${storage.db_used_mb.toFixed(2)} MB &middot; Files ${storage.file_used_mb.toFixed(2)} MB</span>
          </div>

          <div class="storage-metric-box">
            <span class="storage-metric-label">Available Storage</span>
            <strong class="storage-metric-value" id="storage-available-value">${storage.total_available_mb.toFixed(2)} MB</strong>
            <span class="storage-metric-sub" id="storage-available-sub">of ${Math.round(storage.total_quota_mb)} MB free-tier quota</span>
          </div>

          <div class="storage-metric-box">
            <span class="storage-metric-label">Database Quota</span>
            <strong class="storage-metric-value" id="storage-db-value">${storage.db_used_mb.toFixed(2)} / ${Math.round(storage.db_quota_mb)} MB</strong>
            <span class="storage-metric-sub" id="storage-db-available-sub">${storage.db_available_mb.toFixed(2)} MB free &middot; ${storage.total_rows} rows</span>
          </div>
        </div>

        <div class="storage-progress-wrap">
          <div class="storage-progress-header">
            <span>Database Capacity Used</span>
            <span class="storage-progress-pct" id="storage-pct-label">${ssPct.toFixed(2)}%</span>
          </div>
          <div class="storage-progress-track" role="progressbar" aria-label="Database storage utilization" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${ssPct.toFixed(2)}" id="storage-progress-bar">
            <div class="storage-progress-fill ${fillAlertClass}" id="storage-progress-fill" style="width: ${ssPct.toFixed(2)}%;"></div>
          </div>
        </div>

        <div class="storage-panel-footer">
          <span class="storage-tables-summary" id="storage-tables-summary">${tablesHtml}</span>
          <span class="storage-updated-at" id="storage-updated-at">Updated ${escapeHtml(storage.fetched_at)}</span>
        </div>
      </div>
    </div>
  </section>

  <script>
  (function () {
    const STORAGE_ENDPOINT = '/api/supabase-storage';
    const REFRESH_INTERVAL_MS = 15000;
    const liveDot = document.getElementById('storage-live-dot');
    const statusBadge = document.getElementById('storage-status-badge');
    const statusText = document.getElementById('storage-status-text');
    const usedVal = document.getElementById('storage-used-value');
    const usedSub = document.getElementById('storage-used-sub');
    const availVal = document.getElementById('storage-available-value');
    const availSub = document.getElementById('storage-available-sub');
    const dbVal = document.getElementById('storage-db-value');
    const dbAvailSub = document.getElementById('storage-db-available-sub');
    const pctLabel = document.getElementById('storage-pct-label');
    const progressBar = document.getElementById('storage-progress-bar');
    const progressFill = document.getElementById('storage-progress-fill');
    const tablesSummary = document.getElementById('storage-tables-summary');
    const updatedAt = document.getElementById('storage-updated-at');
    const refreshBtn = document.getElementById('storage-refresh-btn');
    if (!liveDot) return;

    function fmtMb(val) {
      const num = Number(val);
      return Number.isFinite(num) ? num.toFixed(2) : '0.00';
    }
    function fmtTime(isoStr) {
      if (!isoStr) return 'Updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const parsed = new Date(isoStr);
      if (Number.isNaN(parsed.getTime())) return 'Updated ' + isoStr;
      return 'Updated ' + parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }
    function applyStatusClass(el, stateClass) {
      if (!el) return;
      el.classList.remove('is-live', 'is-warn', 'is-error', 'is-checking');
      el.classList.add(stateClass);
    }
    function renderStorage(data) {
      if (!data || typeof data !== 'object') return;
      const status = data.status || (data.success ? 'live' : 'error');
      let stateClass = 'is-checking';
      let badgeText = 'Checking';
      let subtitle = 'Connecting to Supabase storage telemetry…';
      if (status === 'live') {
        stateClass = 'is-live';
        badgeText = 'Live';
        subtitle = data.project_ref ? 'Connected to Supabase Postgres · ' + data.project_ref : 'Connected to Supabase Postgres';
      } else if (status === 'unconfigured') {
        stateClass = 'is-warn';
        badgeText = 'Local';
        subtitle = 'Supabase unconfigured — local fallback active';
      } else if (status === 'error' || status === 'offline') {
        stateClass = 'is-error';
        badgeText = 'Offline';
        subtitle = data.error || 'Unable to reach Supabase storage telemetry';
      }
      applyStatusClass(liveDot, stateClass);
      applyStatusClass(statusBadge, stateClass);
      statusBadge.textContent = badgeText;
      statusText.textContent = subtitle;
      if (data.total_used_mb !== undefined && data.total_used_mb !== null) usedVal.textContent = fmtMb(data.total_used_mb) + ' MB';
      if (data.db_used_mb !== undefined && data.file_used_mb !== undefined) usedSub.textContent = 'DB ' + fmtMb(data.db_used_mb) + ' MB · Files ' + fmtMb(data.file_used_mb) + ' MB';
      if (data.total_available_mb !== undefined && data.total_available_mb !== null) availVal.textContent = fmtMb(data.total_available_mb) + ' MB';
      if (data.total_quota_mb !== undefined && data.total_quota_mb !== null) availSub.textContent = 'of ' + Math.round(Number(data.total_quota_mb)) + ' MB free-tier quota';
      if (data.db_used_mb !== undefined && data.db_quota_mb !== undefined) dbVal.textContent = fmtMb(data.db_used_mb) + ' / ' + Math.round(Number(data.db_quota_mb)) + ' MB';
      if (data.db_available_mb !== undefined) {
        const rowsSuffix = data.total_rows !== undefined && data.total_rows !== null ? ' · ' + data.total_rows + ' rows' : '';
        dbAvailSub.textContent = fmtMb(data.db_available_mb) + ' MB free' + rowsSuffix;
      }
      const pct = Math.max(0, Math.min(100, Number(data.db_used_pct || 0)));
      pctLabel.textContent = pct.toFixed(2) + '%';
      progressFill.style.width = pct.toFixed(2) + '%';
      progressFill.classList.remove('is-warning', 'is-danger');
      if (pct >= 95) progressFill.classList.add('is-danger');
      else if (pct >= 80) progressFill.classList.add('is-warning');
      if (progressBar) progressBar.setAttribute('aria-valuenow', pct.toFixed(2));
      if (data.tables && typeof data.tables === 'object') {
        const parts = Object.entries(data.tables).map(function (entry) { return entry[0] + ': ' + entry[1]; });
        tablesSummary.textContent = parts.length ? parts.join(' · ') : 'Auto-refreshes every 15s';
      }
      updatedAt.textContent = fmtTime(data.fetched_at);
    }
    async function fetchStorageStats() {
      if (refreshBtn) refreshBtn.classList.add('is-spinning');
      try {
        const res = await fetch(STORAGE_ENDPOINT, { method: 'GET', headers: { 'Accept': 'application/json' }, cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const payload = await res.json();
        renderStorage(payload);
      } catch (_err) {
        if (statusBadge && statusBadge.textContent.trim() === 'Checking') {
          applyStatusClass(liveDot, 'is-error');
          applyStatusClass(statusBadge, 'is-error');
          statusBadge.textContent = 'Offline';
          statusText.textContent = 'Live storage endpoint unavailable';
        }
      } finally {
        if (refreshBtn) refreshBtn.classList.remove('is-spinning');
      }
    }
    document.addEventListener('DOMContentLoaded', function () {
      if (refreshBtn) refreshBtn.addEventListener('click', fetchStorageStats);
      fetchStorageStats();
      setInterval(fetchStorageStats, REFRESH_INTERVAL_MS);
    });
  })();
  </script>`;
}

export function renderOfflinePage(): string {
  return `
  <div class="auth-page">
    <div class="auth-card card" style="text-align: center;">
      <div class="brand-icon" style="margin: 0 auto var(--space-md); width: 52px; height: 52px; font-size: 1.6rem;">₹</div>
      <h1 style="margin-bottom: var(--space-sm);">You're Offline</h1>
      <p style="color: var(--text-secondary); margin-bottom: var(--space-xl); line-height: 1.6;">
        Sanga Expense's could not reach the server right now. Check your connection, then try again.
      </p>
      <button type="button" class="btn btn--primary btn--block btn--lg" onclick="window.location.reload()">Retry Connection</button>
    </div>
  </div>`;
}

export function renderLoginPage(opts: {
  email?: string;
  next?: string;
  demoEnabled: boolean;
  demoUsername: string;
  demoPassword: string;
}): string {
  const actionUrl = opts.next ? `/auth/login?next=${encodeURIComponent(opts.next)}` : '/auth/login';
  const demoBox = opts.demoEnabled
    ? `
      <div class="auth-demo-box" id="auth-demo-box">
        <div class="auth-demo-info">
          <span class="auth-demo-badge">Pre-launch Inspection</span>
          <span class="auth-demo-creds">
            Username: <code>${escapeHtml(opts.demoUsername)}</code> &bull;
            Password: <code>${escapeHtml(opts.demoPassword)}</code>
          </span>
        </div>
        <button type="button" class="btn btn--secondary btn--sm"
          onclick="document.getElementById('email').value='${escapeHtml(opts.demoUsername)}';document.getElementById('password').value='${escapeHtml(opts.demoPassword)}';">Fill</button>
      </div>`
    : '';

  return `
  <div class="auth-page">
    <div class="auth-card card">
      <div class="auth-header">
        <div class="brand-icon" style="margin: 0 auto var(--space-md); width: 48px; height: 48px; font-size: 1.5rem;">₹</div>
        <h1>Welcome Back</h1>
        <p>Sign in to your Sanga Expense's account to continue</p>
      </div>
      <form action="${actionUrl}" method="POST" class="auth-form js-auth-form">
        ${opts.next ? `<input type="hidden" name="next" value="${escapeHtml(opts.next)}">` : ''}
        <div class="form-group">
          <label for="email" class="form-label">Email or Username</label>
          <input type="text" id="email" name="email" class="form-input" placeholder="name@example.com or admin" value="${escapeHtml(opts.email || '')}" inputmode="email" required autocomplete="username" autofocus>
        </div>
        <div class="form-group">
          <div class="auth-label-row">
            <label for="password" class="form-label" style="margin-bottom: 0;">Password</label>
            <a href="/auth/forgot-password" class="auth-inline-link">Forgot password?</a>
          </div>
          <div class="auth-password-wrap">
            <input type="password" id="password" name="password" class="form-input auth-password-input" placeholder="Enter your password" required autocomplete="current-password">
            <button type="button" class="auth-toggle-btn js-toggle-password" data-target="password" aria-label="Show password" title="Show password">Show</button>
          </div>
        </div>
        <div class="form-group" style="display: flex; align-items: center; gap: var(--space-sm); margin-bottom: var(--space-xl);">
          <input type="checkbox" id="remember" name="remember" style="accent-color: var(--accent-start); width: 16px; height: 16px; cursor: pointer;">
          <label for="remember" style="font-size: var(--font-size-sm); color: var(--text-secondary); cursor: pointer; user-select: none;">Remember me for 7 days</label>
        </div>
        <button type="submit" class="btn btn--primary btn--block btn--lg js-submit-btn">
          <span>Sign In</span>
          <span aria-hidden="true">&rarr;</span>
        </button>
      </form>
      ${demoBox}
      <div class="auth-footer">Don't have an account yet? <a href="/auth/register">Create an account</a></div>
    </div>
  </div>`;
}

export function renderRegisterPage(opts: { email?: string }): string {
  return `
  <div class="auth-page">
    <div class="auth-card card">
      <div class="auth-header">
        <div class="brand-icon" style="margin: 0 auto var(--space-md); width: 48px; height: 48px; font-size: 1.5rem;">₹</div>
        <h1>Create Account</h1>
        <p>Sign up with your email — we'll send a 6-digit OTP to verify it</p>
      </div>
      <form action="/auth/register" method="POST" class="auth-form js-auth-form">
        <div class="form-group">
          <label for="email" class="form-label">Email Address</label>
          <input type="email" id="email" name="email" class="form-input" placeholder="name@example.com" value="${escapeHtml(opts.email || '')}" required autocomplete="email" autofocus>
        </div>
        <div class="form-group">
          <label for="password" class="form-label">Password</label>
          <div class="auth-password-wrap">
            <input type="password" id="password" name="password" class="form-input auth-password-input js-strength-source" placeholder="At least 6 characters" minlength="6" required autocomplete="new-password">
            <button type="button" class="auth-toggle-btn js-toggle-password" data-target="password" aria-label="Show password" title="Show password">Show</button>
          </div>
          <div class="auth-strength" id="password-strength" aria-live="polite">
            <div class="auth-strength-bar"><span id="password-strength-fill"></span></div>
            <span class="auth-strength-label" id="password-strength-text">Use 6+ characters with letters and numbers</span>
          </div>
        </div>
        <div class="form-group">
          <label for="confirm_password" class="form-label">Confirm Password</label>
          <div class="auth-password-wrap">
            <input type="password" id="confirm_password" name="confirm_password" class="form-input auth-password-input js-confirm-target" placeholder="Re-enter your password" minlength="6" required autocomplete="new-password">
            <button type="button" class="auth-toggle-btn js-toggle-password" data-target="confirm_password" aria-label="Show password" title="Show password">Show</button>
          </div>
          <div class="form-hint" id="password-match-hint"></div>
        </div>
        <button type="submit" class="btn btn--primary btn--block btn--lg js-submit-btn" style="margin-top: var(--space-md);">
          <span>Send Verification OTP</span>
          <span aria-hidden="true">&rarr;</span>
        </button>
      </form>
      <div class="auth-footer">Already have an account? <a href="/auth/login">Sign In</a></div>
    </div>
  </div>`;
}

export function renderForgotPasswordPage(opts: { email?: string }): string {
  return `
  <div class="auth-page">
    <div class="auth-card card">
      <div class="auth-header">
        <div class="brand-icon" style="margin: 0 auto var(--space-md); width: 48px; height: 48px; font-size: 1.5rem;">₹</div>
        <h1>Forgot Password</h1>
        <p>Enter your registered email and we'll send a 6-digit OTP to reset your password</p>
      </div>
      <form action="/auth/forgot-password" method="POST" class="auth-form js-auth-form">
        <div class="form-group">
          <label for="email" class="form-label">Email Address</label>
          <input type="email" id="email" name="email" class="form-input" placeholder="name@example.com" value="${escapeHtml(opts.email || '')}" required autocomplete="email" autofocus>
        </div>
        <button type="submit" class="btn btn--primary btn--block btn--lg js-submit-btn">
          <span>Send Reset OTP</span>
          <span aria-hidden="true">&rarr;</span>
        </button>
      </form>
      <div class="auth-footer">Remembered your password? <a href="/auth/login">Back to Sign In</a></div>
    </div>
  </div>`;
}

export function renderVerifyOtpPage(opts: {
  mode: 'signup_verify' | 'password_reset';
  email: string;
  cooldownRemaining: number;
  expiryMinutes: number;
}): string {
  const isSignup = opts.mode === 'signup_verify';
  const boxes = [0, 1, 2, 3, 4, 5]
    .map(
      (i) =>
        `<input type="text" inputmode="numeric" pattern="[0-9]" maxlength="1" class="otp-box js-otp-digit" data-index="${i}" autocomplete="${i === 0 ? 'one-time-code' : 'off'}" aria-label="OTP digit ${i + 1}" ${i === 0 ? 'autofocus' : ''}>`,
    )
    .join('');

  return `
  <div class="auth-page">
    <div class="auth-card card">
      <div class="auth-header">
        <div class="brand-icon" style="margin: 0 auto var(--space-md); width: 48px; height: 48px; font-size: 1.5rem;">₹</div>
        <h1>${isSignup ? 'Verify Your Email' : 'Enter Reset OTP'}</h1>
        <p>Enter the 6-digit code sent to <strong style="color: var(--text-primary);">${escapeHtml(opts.email || 'your email')}</strong>. Valid for ${opts.expiryMinutes} minutes.</p>
      </div>
      <form action="${isSignup ? '/auth/verify-email' : '/auth/verify-reset-otp'}" method="POST" class="auth-form js-auth-form js-otp-form">
        ${
          opts.email
            ? `<input type="hidden" name="email" value="${escapeHtml(opts.email)}">`
            : `<div class="form-group"><label for="otp-email" class="form-label">Email Address</label><input type="email" id="otp-email" name="email" class="form-input" placeholder="name@example.com" required autocomplete="email"></div>`
        }
        <div class="form-group">
          <label for="otp-single-input" class="form-label">6-Digit Verification Code</label>
          <div class="otp-boxes" id="otp-boxes" aria-label="6-digit OTP input">${boxes}</div>
          <input type="text" id="otp-single-input" name="otp" class="form-input otp-fallback-input" inputmode="numeric" pattern="\\d{6}" maxlength="6" placeholder="Enter 6-digit code" required autocomplete="one-time-code">
        </div>
        <button type="submit" class="btn btn--primary btn--block btn--lg js-submit-btn">
          <span>${isSignup ? 'Verify & Activate Account' : 'Verify OTP'}</span>
          <span aria-hidden="true">&rarr;</span>
        </button>
      </form>
      ${
        opts.email
          ? `<form action="/auth/resend-otp" method="POST" class="auth-resend-row">
              <input type="hidden" name="purpose" value="${opts.mode}">
              <input type="hidden" name="email" value="${escapeHtml(opts.email)}">
              <span class="auth-resend-text">Didn't receive the code?</span>
              <button type="submit" class="auth-resend-btn js-resend-btn" data-cooldown="${opts.cooldownRemaining || 0}" ${opts.cooldownRemaining > 0 ? 'disabled' : ''}>
                ${opts.cooldownRemaining > 0 ? `Resend in ${opts.cooldownRemaining}s` : 'Resend OTP'}
              </button>
            </form>`
          : ''
      }
      <div class="auth-footer">
        ${isSignup ? 'Wrong email? <a href="/auth/register">Start over</a>' : 'Use another email? <a href="/auth/forgot-password">Change email</a>'}
      </div>
    </div>
  </div>`;
}

export function renderResetPasswordPage(email: string): string {
  return `
  <div class="auth-page">
    <div class="auth-card card">
      <div class="auth-header">
        <div class="brand-icon" style="margin: 0 auto var(--space-md); width: 48px; height: 48px; font-size: 1.5rem;">₹</div>
        <h1>Set New Password</h1>
        <p>Create a new password for <strong style="color: var(--text-primary);">${escapeHtml(email)}</strong></p>
      </div>
      <form action="/auth/reset-password" method="POST" class="auth-form js-auth-form">
        <div class="form-group">
          <label for="password" class="form-label">New Password</label>
          <div class="auth-password-wrap">
            <input type="password" id="password" name="password" class="form-input auth-password-input js-strength-source" placeholder="At least 6 characters" minlength="6" required autocomplete="new-password" autofocus>
            <button type="button" class="auth-toggle-btn js-toggle-password" data-target="password" aria-label="Show password" title="Show password">Show</button>
          </div>
          <div class="auth-strength" id="password-strength" aria-live="polite">
            <div class="auth-strength-bar"><span id="password-strength-fill"></span></div>
            <span class="auth-strength-label" id="password-strength-text">Use 6+ characters with letters and numbers</span>
          </div>
        </div>
        <div class="form-group">
          <label for="confirm_password" class="form-label">Confirm New Password</label>
          <div class="auth-password-wrap">
            <input type="password" id="confirm_password" name="confirm_password" class="form-input auth-password-input js-confirm-target" placeholder="Re-enter your new password" minlength="6" required autocomplete="new-password">
            <button type="button" class="auth-toggle-btn js-toggle-password" data-target="confirm_password" aria-label="Show password" title="Show password">Show</button>
          </div>
          <div class="form-hint" id="password-match-hint"></div>
        </div>
        <button type="submit" class="btn btn--primary btn--block btn--lg js-submit-btn">
          <span>Update Password</span>
          <span aria-hidden="true">&rarr;</span>
        </button>
      </form>
      <div class="auth-footer"><a href="/auth/login">Back to Sign In</a></div>
    </div>
  </div>`;
}

export function renderDashboardPage(month: string, payload: FullDashboardPayload): string {
  const { kpis, insights, audit_window } = payload;
  const utilPct = Math.min(kpis.budget_utilization, 100);
  const barBg =
    kpis.budget_utilization >= 100
      ? 'var(--danger)'
      : kpis.budget_utilization >= 80
        ? 'var(--warning)'
        : 'var(--success)';

  const headroomHtml =
    kpis.total_budget > 0
      ? kpis.is_over_budget
        ? `<div class="num-tabular" style="font-size: 1.65rem; font-weight: 600; color: var(--danger); margin-bottom: 4px;">-₹${fmtMoney(kpis.total_spent - kpis.total_budget)}</div>
           <div style="font-size: 11px; color: var(--danger); font-weight: 500;">Exceeded (₹${fmtMoney(kpis.total_budget)} 3-mo limit)</div>`
        : `<div class="num-tabular" style="font-size: 1.65rem; font-weight: 600; color: var(--success); margin-bottom: 4px;">₹${fmtMoney(kpis.budget_remaining)}</div>
           <div style="font-size: 11px; color: var(--text-secondary);">of ₹${fmtMoney(kpis.total_budget)} 3-month limit</div>`
      : `<div class="num-tabular" style="font-size: 1.65rem; font-weight: 600; color: var(--text-muted); margin-bottom: 4px;">Uncapped</div>
         <div style="font-size: 11px;"><a href="/budgets/?month=${escapeHtml(month)}" style="color: var(--text-primary); text-decoration: underline;">+ Set budget threshold</a></div>`;

  const topCatHtml = kpis.top_category
    ? `<div style="font-size: 1.25rem; font-weight: 600; color: var(--text-primary); margin-bottom: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(kpis.top_category.name)}</div>
       <div class="num-tabular" style="font-size: 11px; color: var(--text-secondary);">₹${fmtMoney(kpis.top_category.amount)} (${kpis.top_category.percentage}% share)</div>`
    : `<div style="font-size: 1.25rem; font-weight: 600; color: var(--text-muted); margin-bottom: 4px;">None</div>
       <div style="font-size: 11px; color: var(--text-muted);">No outflows this period</div>`;

  const emptyStateHtml =
    kpis.total_spent === 0 && kpis.active_budgets_count === 0
      ? `<div class="terminal-card" style="text-align: center; margin-bottom: var(--space-xl); padding: var(--space-2xl) var(--space-lg); border-style: dashed;">
          <h3 style="margin-bottom: var(--space-xs); font-size: 1.1rem; color: var(--text-primary);">No Expenses or Budgets for ${escapeHtml(audit_window.label)}</h3>
          <p class="text-muted" style="max-width: 480px; margin: 0 auto var(--space-lg); font-size: var(--font-size-xs);">Start tracking by logging an expense with natural language or setting a category spending limit.</p>
          <div style="display: flex; gap: var(--space-sm); justify-content: center; flex-wrap: wrap;">
            <button type="button" class="btn btn--primary js-open-entry-chooser">+ Add Expense</button>
            <a href="/budgets/?month=${escapeHtml(month)}" class="btn btn--secondary">Configure Budgets</a>
          </div>
        </div>`
      : '';

  const obsHtml =
    insights.observations.length > 0
      ? `<div style="display: flex; flex-direction: column; gap: 6px;">
          ${insights.observations
            .map(
              (obs) => `<div style="padding: 8px 10px; background: var(--bg-ground); border: 1px solid var(--border-hairline); border-radius: var(--radius-sm); font-size: var(--font-size-xs);">
                <div style="font-weight: 600; color: var(--text-primary); margin-bottom: 2px;">${escapeHtml(obs.title)}</div>
                <div style="color: var(--text-secondary); line-height: 1.4;">${escapeHtml(obs.text)}</div>
              </div>`,
            )
            .join('')}
        </div>`
      : `<div style="color: var(--text-muted); font-size: var(--font-size-xs);">No 3-month comparison observations available for this period.</div>`;

  const tipsHtml =
    insights.savings_tips.length > 0
      ? `<div style="display: flex; flex-direction: column; gap: 6px;">
          ${insights.savings_tips
            .map((tip) => {
              const tagColor =
                tip.priority === 'high'
                  ? 'var(--danger)'
                  : tip.priority === 'medium'
                    ? 'var(--warning)'
                    : 'var(--text-secondary)';
              const tagBg =
                tip.priority === 'high'
                  ? 'var(--danger-bg)'
                  : tip.priority === 'medium'
                    ? 'var(--warning-bg)'
                    : 'var(--bg-raised)';
              return `<div style="padding: 8px 10px; background: var(--bg-ground); border: 1px solid var(--border-hairline); border-radius: var(--radius-sm); font-size: var(--font-size-xs);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 2px;">
                  <span style="font-weight: 600; color: var(--text-primary);">${escapeHtml(tip.title)}</span>
                  <span style="font-size: 9px; font-weight: 700; text-transform: uppercase; padding: 1px 5px; border-radius: var(--radius-sm); background: ${tagBg}; color: ${tagColor}; font-family: var(--font-mono);">${escapeHtml(tip.priority || 'tip')}</span>
                </div>
                <div style="color: var(--text-secondary); line-height: 1.4;">${escapeHtml(tip.text)}</div>
              </div>`;
            })
            .join('')}
        </div>`
      : `<div style="color: var(--text-muted); font-size: var(--font-size-xs);">No budget recommendations active.</div>`;

  // Safely escape JSON inside <script> tag
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');

  return `
  <div class="dashboard-page">
    <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: var(--space-md); margin-bottom: var(--space-xl); padding-bottom: var(--space-md); border-bottom: 1px solid var(--border-hairline);">
      <div>
        <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); font-weight: 600; margin-bottom: 2px;">
          Financial Analytics &amp; Overview
        </div>
        <div style="display: flex; align-items: center; gap: var(--space-sm); flex-wrap: wrap;">
          <h1 style="font-size: 1.5rem; font-weight: 600; letter-spacing: -0.02em; color: var(--text-primary); margin: 0;">
            Last 3 Months Audit
          </h1>
          <span id="dashboard-audit-badge" style="font-size: 11px; font-family: var(--font-mono); font-weight: 600; padding: 2px 8px; border-radius: var(--radius-sm); background: var(--bg-raised); border: 1px solid var(--border-hairline); color: var(--text-secondary);">
            ${escapeHtml(audit_window.label)}
          </span>
        </div>
      </div>
      <div style="display: flex; align-items: center; gap: var(--space-sm); flex-wrap: wrap;">
        <form id="month-select-form" method="GET" action="/dashboard" style="display: flex; align-items: center; gap: 4px;">
          <button type="button" class="btn btn--secondary" id="prev-month-btn" style="padding: 0.4rem 0.65rem; font-size: 12px;" title="Previous Audit End Month">&larr;</button>
          <input type="month" name="month" id="dashboard-month-input" class="form-input" value="${escapeHtml(month)}" title="Select end month for Last 3 Months Audit" style="padding: 0.4rem 0.75rem; width: auto; font-size: 12px; cursor: pointer; font-family: var(--font-mono);">
          <button type="button" class="btn btn--secondary" id="next-month-btn" style="padding: 0.4rem 0.65rem; font-size: 12px;" title="Next Audit End Month">&rarr;</button>
        </form>
        <a href="/expenses/" class="btn btn--secondary" style="font-size: 12px; padding: 0.4rem 0.85rem;">View Ledger</a>
        <button type="button" class="btn btn--primary js-open-entry-chooser" style="font-size: 12px; padding: 0.4rem 0.85rem;">+ Add Expense</button>
      </div>
    </div>

    <div class="runway-strip">
      <div class="runway-cell">
        <div style="font-size: var(--font-size-xs); color: var(--text-muted); font-weight: 500; margin-bottom: 6px;">Last 3 Months Spend</div>
        <div class="num-tabular" style="font-size: 1.65rem; font-weight: 600; color: var(--text-primary); margin-bottom: 4px;">₹${fmtMoney(kpis.total_spent)}</div>
        <div style="font-size: 11px; color: var(--text-secondary);">${kpis.expense_count} transaction${kpis.expense_count !== 1 ? 's' : ''} · ${escapeHtml(kpis.window_label)}</div>
      </div>
      <div class="runway-cell">
        <div style="font-size: var(--font-size-xs); color: var(--text-muted); font-weight: 500; margin-bottom: 6px;">3-Month Budget Headroom</div>
        ${headroomHtml}
      </div>
      <div class="runway-cell">
        <div style="font-size: var(--font-size-xs); color: var(--text-muted); font-weight: 500; margin-bottom: 6px;">3-Month Budget Utilization</div>
        <div class="num-tabular" style="font-size: 1.65rem; font-weight: 600; color: var(--text-primary); margin-bottom: 4px;">${kpis.budget_utilization}%</div>
        <div style="width: 100%; height: 4px; background: var(--border-hairline); border-radius: 2px; overflow: hidden; margin-top: 6px; margin-bottom: 4px;">
          <div style="height: 100%; width: ${utilPct}%; background: ${barBg};"></div>
        </div>
        <div style="font-size: 11px; color: var(--text-secondary);">${kpis.active_budgets_count} categor${kpis.active_budgets_count !== 1 ? 'ies' : 'y'} audited</div>
      </div>
      <div class="runway-cell">
        <div style="font-size: var(--font-size-xs); color: var(--text-muted); font-weight: 500; margin-bottom: 6px;">Primary Outflow (3 Months)</div>
        ${topCatHtml}
      </div>
    </div>

    ${emptyStateHtml}

    <div class="terminal-stage-grid">
      <div style="display: flex; flex-direction: column; gap: var(--space-lg); min-width: 0;">
        <div class="terminal-card" style="min-height: 380px; display: flex; flex-direction: column;">
          <div class="terminal-card-header">
            <div>
              <h3 class="terminal-card-title">Spending Trajectory</h3>
              <span class="terminal-card-meta">6-month chronological expense velocity (Last 3 Months Audit highlighted)</span>
            </div>
            <span style="font-size: 11px; font-family: var(--font-mono); color: var(--text-muted);">6M TREND</span>
          </div>
          <div style="position: relative; flex: 1; min-height: 280px;"><canvas id="trendLineChart"></canvas></div>
        </div>
        <div class="terminal-card" style="min-height: 380px; display: flex; flex-direction: column;">
          <div class="terminal-card-header">
            <div>
              <h3 class="terminal-card-title">Last 3 Months Audit: Budget vs. Actual Outflow</h3>
              <span class="terminal-card-meta">Aggregated 3-month thresholds vs. recorded spend (${escapeHtml(kpis.window_label)})</span>
            </div>
            <span style="font-size: 11px; font-family: var(--font-mono); color: var(--text-muted);">3M AUDIT</span>
          </div>
          <div style="position: relative; flex: 1; min-height: 280px;">
            <canvas id="budgetBarChart"></canvas>
            <div id="bar-empty-notice" style="display: none; text-align: center; color: var(--text-muted); font-size: var(--font-size-xs); padding: var(--space-2xl) 0;">
              No active budgets or expenses recorded for the Last 3 Months Audit (${escapeHtml(kpis.window_label)})
            </div>
          </div>
        </div>
      </div>

      <div style="display: flex; flex-direction: column; gap: var(--space-lg); min-width: 0;">
        <div class="terminal-card" style="min-height: 340px; display: flex; flex-direction: column;">
          <div class="terminal-card-header">
            <div>
              <h3 class="terminal-card-title">Category Distribution · Last 3 Months Audit</h3>
              <span class="terminal-card-meta">Percentage share of 3-month spend (${escapeHtml(kpis.window_label)})</span>
            </div>
          </div>
          <div style="position: relative; flex: 1; display: flex; align-items: center; justify-content: center; min-height: 220px;">
            <canvas id="categoryDonutChart"></canvas>
            <div id="donut-empty-notice" style="display: none; text-align: center; color: var(--text-muted); font-size: var(--font-size-xs);">No expense data recorded for this Last 3 Months Audit window (${escapeHtml(kpis.window_label)})</div>
          </div>
        </div>

        <div class="terminal-card">
          <div class="terminal-card-header">
            <div>
              <h3 class="terminal-card-title">Spending Intelligence · Last 3 Months Audit</h3>
              <span class="terminal-card-meta">Deterministic comparison: ${escapeHtml(insights.window_label)} vs ${escapeHtml(insights.prev_window_label)}</span>
            </div>
          </div>
          <div style="margin-bottom: var(--space-md);">
            <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); font-weight: 600; margin-bottom: 6px;">Key Observations (Last 3 Months)</div>
            ${obsHtml}
          </div>
          <div>
            <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); font-weight: 600; margin-bottom: 6px;">Actionable Guidance</div>
            ${tipsHtml}
          </div>
        </div>
      </div>
    </div>
  </div>
  <script id="dashboard-data" type="application/json">${safeJson}</script>`;
}

export function renderExpensesPage(opts: {
  expenses: ExpenseRecord[];
  categories: CategoryRecord[];
  summary: { total_count: number; total_amount: number };
  selectedCategory: string;
  startDate: string;
  endDate: string;
  sortBy: string;
  sortOrder: string;
}): string {
  const exportParams = new URLSearchParams({
    category: opts.selectedCategory,
    start_date: opts.startDate,
    end_date: opts.endDate,
    sort: opts.sortBy,
    order: opts.sortOrder,
  });

  const catOptions = opts.categories
    .map(
      (c) =>
        `<option value="${c.id}" ${opts.selectedCategory === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`,
    )
    .join('');

  const tableHtml =
    opts.expenses.length > 0
      ? `<div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr><th>Date</th><th>Category</th><th>Description</th><th style="text-align: right;">Amount</th><th style="text-align: right;">Actions</th></tr>
            </thead>
            <tbody>
              ${opts.expenses
                .map((exp) => {
                  const catName = exp.category_name || 'Other';
                  return `<tr>
                    <td style="white-space: nowrap; color: var(--text-secondary);">${escapeHtml(exp.expense_date)}</td>
                    <td><span class="badge badge--${escapeHtml(catName.toLowerCase())}"><span class="badge-dot"></span>${escapeHtml(catName)}</span></td>
                    <td>${exp.note ? `<span>${escapeHtml(exp.note)}</span>` : '<span class="text-muted" style="font-style: italic;">No description</span>'}</td>
                    <td style="text-align: right;" class="amount-cell num-tabular">₹${fmtMoney(exp.amount)}</td>
                    <td>
                      <div class="table-actions">
                        <a href="/expenses/${exp.id}/edit" class="action-btn" title="Edit expense">Edit</a>
                        <button type="button" class="action-btn action-btn--delete"
                          onclick="openDeleteModal('${exp.id}', '${escapeHtml(catName)}', '${exp.amount}', '${escapeHtml(exp.expense_date)}')"
                          title="Delete expense">Delete</button>
                      </div>
                    </td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>`
      : `<div class="empty-state">
          <div class="empty-state-icon">💸</div>
          <h3>No Expenses Found</h3>
          <p>${opts.selectedCategory || opts.startDate || opts.endDate ? 'No expenses match your active filter criteria. Try adjusting or resetting filters.' : "You haven't logged any expenses yet. Record your first transaction to start tracking!"}</p>
          <div style="display: flex; gap: var(--space-sm); justify-content: center;">
            ${opts.selectedCategory || opts.startDate || opts.endDate ? '<a href="/expenses/" class="btn btn--secondary">Reset Filters</a>' : ''}
            <button type="button" class="btn btn--primary js-open-entry-chooser">+ Add First Expense</button>
          </div>
        </div>`;

  return `
  <div class="page-container">
    <div class="page-header">
      <div class="page-header-text">
        <h1>Expense Tracker</h1>
        <p>Review, filter, and manage your logged personal transactions.</p>
      </div>
      <div class="page-header-actions">
        <a href="/expenses/export?${exportParams.toString()}" class="btn btn--secondary">Export CSV</a>
        <button type="button" class="btn btn--primary js-open-entry-chooser">+ Add Expense</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card" style="background: var(--bg-surface); border: 1px solid var(--border-hairline);">
        <div class="kpi-content">
          <span class="kpi-label">Filtered Spend</span>
          <span class="kpi-value text-accent num-tabular">₹${fmtMoney(opts.summary.total_amount)}</span>
        </div>
        <div class="kpi-icon" style="color: var(--text-muted); font-size: 13px; font-family: var(--font-mono); font-weight: 700;">INR</div>
      </div>
      <div class="kpi-card" style="background: var(--bg-surface); border: 1px solid var(--border-hairline);">
        <div class="kpi-content">
          <span class="kpi-label">Total Transactions</span>
          <span class="kpi-value num-tabular">${opts.summary.total_count}</span>
        </div>
        <div class="kpi-icon" style="color: var(--text-muted); font-size: 13px; font-family: var(--font-mono); font-weight: 700;">CNT</div>
      </div>
    </div>

    <div class="filter-card">
      <form action="/expenses/" method="GET" class="filter-form">
        <div class="filter-group">
          <label for="filter-category">Category</label>
          <select name="category" id="filter-category" class="form-input">
            <option value="">All Categories</option>
            ${catOptions}
          </select>
        </div>
        <div class="filter-group">
          <label for="filter-start">From Date</label>
          <input type="date" id="filter-start" name="start_date" class="form-input" value="${escapeHtml(opts.startDate)}">
        </div>
        <div class="filter-group">
          <label for="filter-end">To Date</label>
          <input type="date" id="filter-end" name="end_date" class="form-input" value="${escapeHtml(opts.endDate)}">
        </div>
        <div class="filter-group">
          <label for="filter-sort">Sort Order</label>
          <select name="sort" id="filter-sort" class="form-input">
            <option value="date" ${opts.sortBy === 'date' && opts.sortOrder !== 'asc' ? 'selected' : ''}>Newest First</option>
            <option value="date" data-order="asc" ${opts.sortBy === 'date' && opts.sortOrder === 'asc' ? 'selected' : ''}>Oldest First</option>
            <option value="amount" ${opts.sortBy === 'amount' && opts.sortOrder !== 'asc' ? 'selected' : ''}>Highest Amount</option>
            <option value="amount" data-order="asc" ${opts.sortBy === 'amount' && opts.sortOrder === 'asc' ? 'selected' : ''}>Lowest Amount</option>
          </select>
          <input type="hidden" name="order" id="filter-order" value="${escapeHtml(opts.sortOrder)}">
        </div>
        <div class="filter-actions">
          <button type="submit" class="btn btn--primary">Apply</button>
          <a href="/expenses/" class="btn btn--secondary" title="Reset Filters">Reset</a>
        </div>
      </form>
    </div>

    <div class="table-card">${tableHtml}</div>
  </div>

  <div class="modal-overlay" id="delete-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <div class="modal-card">
      <div class="modal-icon" style="color: var(--danger); font-size: 1.5rem; font-weight: 700;">!</div>
      <h3 id="modal-title">Delete Expense</h3>
      <p>Are you sure you want to delete this <strong id="modal-category"></strong> expense of <strong id="modal-amount"></strong> from <span id="modal-date"></span>? This action cannot be undone.</p>
      <form id="delete-form" method="POST" action="">
        <div class="modal-actions">
          <button type="button" class="btn btn--secondary" onclick="closeDeleteModal()">Cancel</button>
          <button type="submit" class="btn btn--danger">Yes, Delete</button>
        </div>
      </form>
    </div>
  </div>
  <script>
    document.addEventListener('DOMContentLoaded', function () {
      const sortSelect = document.getElementById('filter-sort');
      const orderInput = document.getElementById('filter-order');
      if (sortSelect && orderInput) {
        sortSelect.addEventListener('change', function () {
          const opt = sortSelect.options[sortSelect.selectedIndex];
          orderInput.value = opt.getAttribute('data-order') || 'desc';
        });
      }
    });
    function openDeleteModal(id, category, amount, date) {
      document.getElementById('modal-category').textContent = category;
      document.getElementById('modal-amount').textContent = '₹' + parseFloat(amount).toFixed(2);
      document.getElementById('modal-date').textContent = date;
      document.getElementById('delete-form').action = '/expenses/' + id + '/delete';
      document.getElementById('delete-modal').classList.add('active');
    }
    function closeDeleteModal() {
      document.getElementById('delete-modal').classList.remove('active');
    }
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDeleteModal(); });
    document.getElementById('delete-modal')?.addEventListener('click', function (e) { if (e.target === this) closeDeleteModal(); });
  </script>`;
}

export function renderExpenseFormPage(opts: {
  actionTitle: string;
  buttonText: string;
  categories: CategoryRecord[];
  expense: {
    id?: number;
    amount: string | number;
    category_id: string | number;
    expense_date: string;
    note: string;
  };
  isEdit: boolean;
}): string {
  const catOptions = opts.categories
    .map(
      (c) =>
        `<option value="${c.id}" ${String(opts.expense.category_id) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`,
    )
    .join('');

  return `
  <div class="page-container" style="max-width: 600px;">
    <div style="margin-bottom: var(--space-xl);">
      <a href="/expenses/" class="nav-link" style="display: inline-flex; align-items: center; gap: 6px; margin-bottom: var(--space-sm); font-size: var(--font-size-sm);">
        <span>&larr;</span> Back to Expenses
      </a>
      <h1 style="font-size: var(--font-size-3xl);">${escapeHtml(opts.actionTitle)}</h1>
      <p class="text-muted">${opts.isEdit ? 'Update the details of your recorded transaction.' : 'Log a new manual transaction with amount, category, and date.'}</p>
    </div>
    <div class="card">
      <form method="POST" novalidate>
        <div class="form-group">
          <label for="amount" class="form-label">Amount (₹) *</label>
          <div class="input-group">
            <span class="input-prefix">₹</span>
            <input type="number" id="amount" name="amount" class="form-input" placeholder="0.00" step="0.01" min="0.01" value="${escapeHtml(opts.expense.amount)}" required autofocus>
          </div>
        </div>
        <div class="form-group">
          <label for="category_id" class="form-label">Category *</label>
          <select id="category_id" name="category_id" class="form-input" required>
            <option value="" disabled ${!opts.expense.category_id ? 'selected' : ''}>Select a category...</option>
            ${catOptions}
          </select>
        </div>
        <div class="form-group">
          <label for="expense_date" class="form-label">Date *</label>
          <input type="date" id="expense_date" name="expense_date" class="form-input" value="${escapeHtml(opts.expense.expense_date)}" required>
        </div>
        <div class="form-group">
          <label for="note" class="form-label">Note / Description (Optional)</label>
          <textarea id="note" name="note" class="form-input" rows="3" placeholder="e.g. Weekly grocery run, Swiggy order, Metro smart card recharge..." maxlength="255">${escapeHtml(opts.expense.note)}</textarea>
        </div>
        <div style="display: flex; gap: var(--space-md); margin-top: var(--space-xl);">
          <button type="submit" class="btn btn--primary btn--lg" style="flex: 1;"><span>${escapeHtml(opts.buttonText)}</span></button>
          <a href="/expenses/" class="btn btn--secondary btn--lg">Cancel</a>
        </div>
      </form>
    </div>
  </div>`;
}

export function renderBudgetsPage(opts: {
  month: string;
  items: BudgetItem[];
  summary: BudgetSummary;
  categories: CategoryRecord[];
  alerts: BudgetItem[];
}): string {
  const { month, items, summary, categories, alerts } = opts;
  const pctColor =
    summary.overall_percentage >= 100
      ? 'var(--danger)'
      : summary.overall_percentage >= 80
        ? 'var(--warning)'
        : 'var(--text-accent)';
  const overallFillClass =
    summary.overall_percentage >= 100
      ? 'progress-fill--exceeded'
      : summary.overall_percentage >= 80
        ? 'progress-fill--warning'
        : 'progress-fill--normal';

  const alertsHtml =
    alerts.length > 0
      ? `<div class="alert-container">
          ${alerts
            .map((a) =>
              a.status === 'exceeded'
                ? `<div class="alert-banner alert-banner--exceeded" role="alert">
                    <div class="alert-content">
                      <span class="alert-icon" style="font-family: var(--font-mono); font-weight: 700;">!</span>
                      <div><strong>Overspending Alert:</strong> You have exceeded your <strong>${escapeHtml(a.category_name)}</strong> budget by <span style="font-weight: 700;" class="num-tabular">₹${fmtMoney(a.overage_amount)}</span> (${a.percentage}% utilized).</div>
                    </div>
                    <button type="button" class="action-btn" onclick="openBudgetModal('${a.category_id}', '${a.limit_amount ?? ''}', '${escapeHtml(month)}')" style="border-color: currentColor; color: inherit;">Adjust Limit</button>
                  </div>`
                : `<div class="alert-banner alert-banner--warning" role="alert">
                    <div class="alert-content">
                      <span class="alert-icon" style="font-family: var(--font-mono); font-weight: 700;">!</span>
                      <div><strong>Warning (${a.percentage}%):</strong> Spending in <strong>${escapeHtml(a.category_name)}</strong> has reached <span class="num-tabular">₹${fmtMoney(a.spent_amount)}</span> of <span class="num-tabular">₹${fmtMoney(a.limit_amount ?? 0)}</span>. Only <span class="num-tabular">₹${fmtMoney(a.remaining_amount ?? 0)}</span> remaining for this month!</div>
                    </div>
                    <button type="button" class="action-btn" onclick="openBudgetModal('${a.category_id}', '${a.limit_amount ?? ''}', '${escapeHtml(month)}')" style="border-color: currentColor; color: inherit;">Adjust Limit</button>
                  </div>`,
            )
            .join('')}
        </div>`
      : '';

  const cardsHtml = items
    .map((item) => {
      const cardClass =
        item.status === 'exceeded'
          ? 'budget-card--exceeded'
          : item.status === 'warning'
            ? 'budget-card--warning'
            : '';
      const pill =
        item.status === 'exceeded'
          ? `<span class="badge" style="background: var(--danger-bg); color: var(--danger); border: 1px solid rgba(239, 68, 68, 0.3);">${item.percentage}% Over</span>`
          : item.status === 'warning'
            ? `<span class="badge" style="background: var(--warning-bg); color: var(--warning); border: 1px solid rgba(245, 158, 11, 0.3);">${item.percentage}% Warning</span>`
            : item.status === 'normal'
              ? `<span class="badge" style="background: var(--success-bg); color: var(--success); border: 1px solid rgba(34, 197, 94, 0.2);">${item.percentage}%</span>`
              : `<span class="badge" style="background: var(--bg-raised); color: var(--text-muted); border: 1px solid var(--border-control);">No Limit Set</span>`;

      const fillClass =
        item.status === 'exceeded'
          ? 'progress-fill--exceeded'
          : item.status === 'warning'
            ? 'progress-fill--warning'
            : 'progress-fill--normal';

      const pctClass =
        item.status === 'exceeded'
          ? 'text-danger'
          : item.status === 'warning'
            ? 'text-warning'
            : 'text-accent';

      return `
      <div class="budget-card ${cardClass}">
        <div class="budget-card-header">
          <span class="badge badge--${escapeHtml(item.category_name.toLowerCase())}"><span class="badge-dot"></span>${escapeHtml(item.category_name)}</span>
          ${pill}
        </div>
        <div class="budget-progress-section">
          <div class="progress-header">
            <span>Spent: ₹${fmtMoney(item.spent_amount)}</span>
            ${item.limit_amount ? `<span class="progress-pct ${pctClass}">${item.percentage}%</span>` : '<span class="progress-pct text-muted">--</span>'}
          </div>
          <div class="progress-track">
            ${
              item.limit_amount
                ? `<div class="progress-fill ${fillClass}" style="width: ${Math.min(item.percentage, 100)}%;"></div>`
                : `<div class="progress-fill progress-fill--unset" style="width: 0%;"></div>`
            }
          </div>
        </div>
        <div class="budget-stats-row">
          <div class="budget-stat">
            <span class="budget-stat-label">Monthly Limit</span>
            <span class="budget-stat-val">${item.limit_amount ? `₹${fmtMoney(item.limit_amount)}` : '<span class="text-muted" style="font-weight: 400;">Not set</span>'}</span>
          </div>
          <div class="budget-stat" style="text-align: right;">
            <span class="budget-stat-label">${item.status === 'exceeded' ? 'Over Limit By' : 'Remaining'}</span>
            <span class="budget-stat-val ${item.status === 'exceeded' ? 'text-danger' : item.remaining_amount !== null && item.remaining_amount >= 0 ? 'text-success' : 'text-muted'}">
              ${item.status === 'exceeded' ? `+₹${fmtMoney(item.overage_amount)}` : item.remaining_amount !== null ? `₹${fmtMoney(item.remaining_amount)}` : '--'}
            </span>
          </div>
        </div>
        <div class="budget-actions">
          <button type="button" class="action-btn" onclick="openBudgetModal('${item.category_id}', '${item.limit_amount ?? ''}', '${escapeHtml(month)}')">${item.limit_amount ? 'Edit Limit' : 'Set Limit'}</button>
          ${
            item.budget_id
              ? `<form action="/budgets/${item.budget_id}/delete?month=${encodeURIComponent(month)}" method="POST" style="display: inline;" onsubmit="return confirm('Remove budget limit for ${escapeHtml(item.category_name)}?')">
                  <button type="submit" class="action-btn action-btn--delete" title="Remove budget limit">Remove</button>
                </form>`
              : ''
          }
        </div>
      </div>`;
    })
    .join('');

  return `
  <div class="page-container">
    <div class="page-header">
      <div class="page-header-text">
        <h1>Budget Planner &amp; Alerts</h1>
        <p>Set monthly spending limits, track category utilization, and get instant warning alerts.</p>
      </div>
      <div class="page-header-actions">
        <form action="/budgets/" method="GET" style="display: flex; align-items: center; gap: var(--space-xs);">
          <input type="month" name="month" id="month-picker" class="form-input" value="${escapeHtml(month)}" onchange="this.form.submit()" style="padding: 0.5rem 0.85rem; font-size: var(--font-size-sm); cursor: pointer;">
        </form>
        <button type="button" class="btn btn--primary" onclick="openBudgetModal('', '', '${escapeHtml(month)}')"><span>+</span> Set Budget Limit</button>
      </div>
    </div>

    ${alertsHtml}

    <div class="card" style="margin-bottom: var(--space-2xl);">
      <div style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: var(--space-sm); margin-bottom: var(--space-md);">
        <div>
          <h3 style="font-size: var(--font-size-lg); margin-bottom: 2px;">Monthly Budget Overview (${escapeHtml(month)})</h3>
          <span class="text-muted" style="font-size: var(--font-size-xs);">${summary.configured_count} of 8 categories configured</span>
        </div>
        <div style="text-align: right;">
          <span style="font-size: var(--font-size-xl); font-weight: 800; color: ${pctColor};">${summary.overall_percentage}%</span>
          <span class="text-muted" style="font-size: var(--font-size-xs); display: block;">total utilized</span>
        </div>
      </div>
      <div class="progress-track" style="height: 12px; margin-bottom: var(--space-lg);">
        <div class="progress-fill ${overallFillClass}" style="width: ${Math.min(summary.overall_percentage, 100)}%;"></div>
      </div>
      <div class="kpi-grid" style="margin-bottom: 0;">
        <div class="kpi-card" style="background: var(--bg-surface); border: 1px solid var(--border-hairline);">
          <div class="kpi-content"><span class="kpi-label">Total Allocated</span><span class="kpi-value text-accent num-tabular">₹${fmtMoney(summary.total_budget)}</span></div>
          <div class="kpi-icon" style="color: var(--text-muted); font-size: 13px; font-family: var(--font-mono); font-weight: 700;">TGT</div>
        </div>
        <div class="kpi-card" style="background: var(--bg-surface); border: 1px solid var(--border-hairline);">
          <div class="kpi-content"><span class="kpi-label">Month Total Spent</span><span class="kpi-value num-tabular">₹${fmtMoney(summary.total_spent)}</span></div>
          <div class="kpi-icon" style="color: var(--text-muted); font-size: 13px; font-family: var(--font-mono); font-weight: 700;">OUT</div>
        </div>
        <div class="kpi-card" style="background: var(--bg-surface); border: 1px solid var(--border-hairline);">
          <div class="kpi-content"><span class="kpi-label">Safe Remaining</span><span class="kpi-value num-tabular ${summary.total_remaining < 0 ? 'text-danger' : 'text-success'}">₹${fmtMoney(summary.total_remaining)}</span></div>
          <div class="kpi-icon" style="color: var(--text-muted); font-size: 13px; font-family: var(--font-mono); font-weight: 700;">REM</div>
        </div>
      </div>
    </div>

    <h2 style="font-size: var(--font-size-xl); margin-bottom: var(--space-lg);">Category Budgets</h2>
    <div class="budget-grid">${cardsHtml}</div>
  </div>

  <div class="modal-overlay" id="budget-modal" role="dialog" aria-modal="true" aria-labelledby="budget-modal-title">
    <div class="modal-card" style="text-align: left; max-width: 440px;">
      <h3 id="budget-modal-title" style="margin-bottom: var(--space-xs);">Set Category Budget</h3>
      <p class="text-muted" style="margin-bottom: var(--space-lg); font-size: var(--font-size-xs);">Configure your target spending threshold for <strong id="modal-month-display">${escapeHtml(month)}</strong>.</p>
      <form action="/budgets/set" method="POST">
        <input type="hidden" name="month" id="modal-month" value="${escapeHtml(month)}">
        <div class="form-group">
          <label for="modal-category" class="form-label">Category *</label>
          <select name="category_id" id="modal-category" class="form-input" required>
            ${categories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="modal-limit" class="form-label">Monthly Limit (₹) *</label>
          <div class="input-group">
            <span class="input-prefix">₹</span>
            <input type="number" name="limit_amount" id="modal-limit" class="form-input" placeholder="5000.00" step="0.01" min="0.01" required autofocus>
          </div>
          <span class="text-muted" style="font-size: var(--font-size-xs); margin-top: 4px; display: block;">You will receive an amber alert at 80% and a red alert if exceeded.</span>
        </div>
        <div class="modal-actions" style="margin-top: var(--space-xl); justify-content: flex-end;">
          <button type="button" class="btn btn--secondary" onclick="closeBudgetModal()">Cancel</button>
          <button type="submit" class="btn btn--primary">Save Budget Limit</button>
        </div>
      </form>
    </div>
  </div>
  <script>
    function openBudgetModal(categoryId, limitAmount, month) {
      const modal = document.getElementById('budget-modal');
      if (categoryId) document.getElementById('modal-category').value = categoryId;
      document.getElementById('modal-limit').value = limitAmount ? parseFloat(limitAmount) : '';
      if (month) {
        document.getElementById('modal-month').value = month;
        document.getElementById('modal-month-display').textContent = month;
      }
      modal.classList.add('active');
      document.getElementById('modal-limit').focus();
    }
    function closeBudgetModal() { document.getElementById('budget-modal').classList.remove('active'); }
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeBudgetModal(); });
    document.getElementById('budget-modal')?.addEventListener('click', function (e) { if (e.target === this) closeBudgetModal(); });
  </script>`;
}
