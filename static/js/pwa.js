/**
 * Sanga Expense's PWA Manager
 * Registers root-scoped Service Worker, captures beforeinstallprompt,
 * wires all Download/Install App buttons, and shows fallback guide when needed.
 */

(function () {
    let deferredPrompt = null;
    let swRegistered = false;

    function isStandalone() {
        return (
            window.matchMedia('(display-mode: standalone)').matches ||
            window.navigator.standalone === true
        );
    }

    function setInstallButtonsVisible(visible) {
        document.querySelectorAll('.js-pwa-install').forEach(function (btn) {
            btn.style.display = visible ? '' : 'none';
        });
    }

    function updateReadyStatus() {
        const statusEl = document.getElementById('pwa-status-pill');
        if (!statusEl) return;

        if (isStandalone()) {
            statusEl.textContent = 'App is already installed';
            statusEl.className = 'pwa-status-pill is-ready';
            return;
        }
        if (deferredPrompt) {
            statusEl.textContent = 'Ready for 1-click install';
            statusEl.className = 'pwa-status-pill is-ready';
        } else if (swRegistered) {
            statusEl.textContent = 'PWA active — install via browser menu if prompt is hidden';
            statusEl.className = 'pwa-status-pill is-info';
        } else {
            statusEl.textContent = 'Use Chrome, Edge, or Safari over localhost/HTTPS to install';
            statusEl.className = 'pwa-status-pill is-info';
        }
    }

    function openInstallModal() {
        const modal = document.getElementById('pwa-install-modal');
        if (!modal) return;
        updateReadyStatus();
        modal.classList.add('open');
        modal.setAttribute('aria-hidden', 'false');
    }

    function closeInstallModal() {
        const modal = document.getElementById('pwa-install-modal');
        if (!modal) return;
        modal.classList.remove('open');
        modal.setAttribute('aria-hidden', 'true');
    }

    async function handleInstallClick(e) {
        e.preventDefault();
        if (isStandalone()) {
            setInstallButtonsVisible(false);
            return;
        }

        if (deferredPrompt) {
            deferredPrompt.prompt();
            try {
                const choice = await deferredPrompt.userChoice;
                if (choice && choice.outcome === 'accepted') {
                    deferredPrompt = null;
                    setInstallButtonsVisible(false);
                    closeInstallModal();
                    return;
                }
            } catch (_err) {
                // Fall back to instructions modal if prompt fails
            }
            deferredPrompt = null;
            updateReadyStatus();
            return;
        }

        openInstallModal();
    }

    window.addEventListener('beforeinstallprompt', function (e) {
        e.preventDefault();
        deferredPrompt = e;
        if (!isStandalone()) {
            setInstallButtonsVisible(true);
        }
        updateReadyStatus();
    });

    window.addEventListener('appinstalled', function () {
        deferredPrompt = null;
        setInstallButtonsVisible(false);
        closeInstallModal();
    });

    document.addEventListener('DOMContentLoaded', function () {
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker
                .register('/sw.js', { scope: '/' })
                .then(function () {
                    swRegistered = true;
                    updateReadyStatus();
                })
                .catch(function () {
                    swRegistered = false;
                    updateReadyStatus();
                });
        }

        if (isStandalone()) {
            setInstallButtonsVisible(false);
        }

        document.querySelectorAll('.js-pwa-install').forEach(function (btn) {
            btn.addEventListener('click', handleInstallClick);
        });

        document.querySelectorAll('.js-close-pwa-modal').forEach(function (btn) {
            btn.addEventListener('click', closeInstallModal);
        });

        const modal = document.getElementById('pwa-install-modal');
        if (modal) {
            modal.addEventListener('click', function (e) {
                if (e.target === modal) closeInstallModal();
            });
        }

        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') closeInstallModal();
        });

        updateReadyStatus();
    });
})();
