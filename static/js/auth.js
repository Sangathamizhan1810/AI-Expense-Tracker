/**
 * Auth UI interactions: password visibility toggle, password strength meter,
 * confirm-password live matching, 6-digit OTP box navigation, and resend countdown.
 */

document.addEventListener('DOMContentLoaded', function () {
    // ── Password Visibility Toggle ───────────────────────────────
    document.querySelectorAll('.js-toggle-password').forEach(function (btn) {
        btn.addEventListener('click', function () {
            const targetId = btn.getAttribute('data-target');
            const input = document.getElementById(targetId);
            if (!input) return;

            const isHidden = input.type === 'password';
            input.type = isHidden ? 'text' : 'password';
            btn.textContent = isHidden ? 'Hide' : 'Show';
            btn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
            btn.setAttribute('title', isHidden ? 'Hide password' : 'Show password');
        });
    });

    // ── Password Strength Meter & Match Check ────────────────────
    const strengthSource = document.querySelector('.js-strength-source');
    const strengthFill = document.getElementById('password-strength-fill');
    const strengthText = document.getElementById('password-strength-text');
    const confirmInput = document.querySelector('.js-confirm-target');
    const matchHint = document.getElementById('password-match-hint');

    function evaluateStrength(value) {
        if (!value) return { score: 0, label: 'Use 6+ characters with letters and numbers', tone: '' };
        let score = 0;
        if (value.length >= 6) score += 1;
        if (value.length >= 10) score += 1;
        if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score += 1;
        if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score += 1;

        if (value.length < 6) {
            return { score: 1, label: 'Too short (minimum 6 characters)', tone: 'weak' };
        }
        if (score <= 2) {
            return { score: 2, label: 'Fair — add uppercase, numbers, or symbols', tone: 'fair' };
        }
        if (score === 3) {
            return { score: 3, label: 'Good password strength', tone: 'good' };
        }
        return { score: 4, label: 'Strong password', tone: 'strong' };
    }

    function updateMatchHint() {
        if (!strengthSource || !confirmInput || !matchHint) return;
        const p1 = strengthSource.value;
        const p2 = confirmInput.value;
        if (!p2) {
            matchHint.textContent = '';
            matchHint.className = 'form-hint';
            return;
        }
        if (p1 === p2) {
            matchHint.textContent = 'Passwords match';
            matchHint.className = 'form-hint auth-hint--ok';
        } else {
            matchHint.textContent = 'Passwords do not match';
            matchHint.className = 'form-hint auth-hint--bad';
        }
    }

    if (strengthSource && strengthFill && strengthText) {
        strengthSource.addEventListener('input', function () {
            const res = evaluateStrength(strengthSource.value);
            strengthFill.style.width = (res.score * 25) + '%';
            strengthFill.className = res.tone ? 'is-' + res.tone : '';
            strengthText.textContent = res.label;
            updateMatchHint();
        });
    }

    if (confirmInput) {
        confirmInput.addEventListener('input', updateMatchHint);
    }

    // ── 6-Digit Segmented OTP Input ──────────────────────────────
    const otpContainer = document.getElementById('otp-boxes');
    const otpSingleInput = document.getElementById('otp-single-input');
    if (otpContainer && otpSingleInput) {
        const boxes = Array.from(otpContainer.querySelectorAll('.js-otp-digit'));
        otpContainer.classList.add('is-enhanced');
        otpSingleInput.classList.add('is-visually-hidden');

        function syncOtpValue() {
            otpSingleInput.value = boxes.map(function (b) { return b.value; }).join('');
        }

        boxes.forEach(function (box, idx) {
            box.addEventListener('input', function (e) {
                const digits = e.target.value.replace(/\D/g, '');
                if (digits.length > 1) {
                    digits.slice(0, 6).split('').forEach(function (d, offset) {
                        if (boxes[idx + offset]) boxes[idx + offset].value = d;
                    });
                    const nextIdx = Math.min(idx + digits.length, boxes.length - 1);
                    boxes[nextIdx].focus();
                } else {
                    box.value = digits;
                    if (digits && idx < boxes.length - 1) {
                        boxes[idx + 1].focus();
                    }
                }
                syncOtpValue();
            });

            box.addEventListener('keydown', function (e) {
                if (e.key === 'Backspace' && !box.value && idx > 0) {
                    boxes[idx - 1].value = '';
                    boxes[idx - 1].focus();
                    syncOtpValue();
                } else if (e.key === 'ArrowLeft' && idx > 0) {
                    boxes[idx - 1].focus();
                } else if (e.key === 'ArrowRight' && idx < boxes.length - 1) {
                    boxes[idx + 1].focus();
                }
            });

            box.addEventListener('paste', function (e) {
                const pasted = (e.clipboardData || window.clipboardData).getData('text') || '';
                const digits = pasted.replace(/\D/g, '').slice(0, 6);
                if (!digits) return;
                e.preventDefault();
                digits.split('').forEach(function (d, i) {
                    if (boxes[i]) boxes[i].value = d;
                });
                const focusIdx = Math.min(digits.length, boxes.length - 1);
                boxes[focusIdx].focus();
                syncOtpValue();
            });
        });

        const otpForm = otpContainer.closest('form');
        if (otpForm) {
            otpForm.addEventListener('submit', function () {
                syncOtpValue();
            });
        }
    }

    // ── Resend OTP Cooldown Countdown ────────────────────────────
    const resendBtn = document.querySelector('.js-resend-btn');
    if (resendBtn) {
        let remaining = parseInt(resendBtn.getAttribute('data-cooldown') || '0', 10);
        if (remaining > 0) {
            const timer = setInterval(function () {
                remaining -= 1;
                if (remaining <= 0) {
                    clearInterval(timer);
                    resendBtn.disabled = false;
                    resendBtn.textContent = 'Resend OTP';
                } else {
                    resendBtn.textContent = 'Resend in ' + remaining + 's';
                }
            }, 1000);
        }
    }

    // ── Prevent Double Submit on Auth Forms ──────────────────────
    document.querySelectorAll('.js-auth-form').forEach(function (form) {
        form.addEventListener('submit', function () {
            const btn = form.querySelector('.js-submit-btn');
            if (btn && !btn.disabled) {
                btn.dataset.originalHtml = btn.innerHTML;
                btn.disabled = true;
                btn.style.opacity = '0.75';
            }
        });
    });
});
