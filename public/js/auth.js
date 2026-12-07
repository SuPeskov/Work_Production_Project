/**
 * auth.js — Логика авторизации и управления сессией
 * Включает защиту от параллельных входов (перехват 401 -> session-terminated)
 * и обработку ошибки 409 (пользователь уже активен).
 */
const SESSION_KEY = 'modular_house_session';

function setSession(user) {
    const session = {
        username: user.username,
        name: user.name,
        role: user.roleLabel || user.role,
        access: user.access || [],
        loginTime: new Date().toISOString()
    };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function getCurrentUser() {
    const data = sessionStorage.getItem(SESSION_KEY);
    if (data) {
        try { return JSON.parse(data); } catch (e) { return null; }
    }
    return null;
}

function isAuthenticated() {
    return getCurrentUser() !== null;
}

function logout() {
    // Сначала отправляем запрос на сервер и ЖДЕМ ответа
    fetch('/api/logout', { 
        method: 'POST', 
        credentials: 'include' 
    })
    .then(response => {
        if (response.ok) {
            // Только после успешного ответа сервера очищаем локальную сессию
            sessionStorage.removeItem(SESSION_KEY);
            // И переходим на страницу входа
            window.location.href = '/index.html';
        } else {
            console.error('Ошибка выхода:', response.status);
            // Даже при ошибке сервера — выходим локально, чтобы пользователь не застрял
            sessionStorage.removeItem(SESSION_KEY);
            window.location.href = '/index.html';
        }
    })
    .catch(error => {
        console.error('Сетевая ошибка при выходе:', error);
        // При сетевой ошибке тоже выходим локально
        sessionStorage.removeItem(SESSION_KEY);
        window.location.href = '/index.html';
    });
}

// === Перехватчик завершения сессии ===
// Сервер вместе с 401 присылает code (причину) и user (логин), поэтому окно
// предупреждения показывает конкретный случай, а не всегда «новый вход».
(function() {
    const originalFetch = window.fetch;
    window.fetch = async function(...args) {
        const response = await originalFetch.apply(this, args);
        
        // Если получили 401 и мы НЕ на странице входа/предупреждения
        if (response.status === 401 && 
            !window.location.pathname.includes('index.html') && 
            !window.location.pathname.includes('session-terminated')) {
            
            // Логин читаем ДО очистки: иначе в предупреждении будет «пользователя»
            let username = null;
            try {
                const session = JSON.parse(sessionStorage.getItem(SESSION_KEY) || '{}');
                username = session.username || null;
            } catch (e) { /* ignore */ }

            let reason = 'ended';
            try {
                const data = await response.clone().json();
                if (data && data.code) reason = data.code;
                if (data && data.user) username = data.user;
            } catch (e) { /* тело не JSON — оставляем причину по умолчанию */ }

            sessionStorage.removeItem(SESSION_KEY);

            const params = new URLSearchParams({ reason: reason });
            if (username) params.set('user', username);
            window.location.href = '/session-terminated.html?' + params.toString();
        }
        return response;
    };
})();

document.addEventListener('DOMContentLoaded', function () {
    const loginForm = document.getElementById('loginForm');
    if (!loginForm) return;
    
    const errorDiv = document.getElementById('errorMessage');
    const errorText = document.getElementById('errorText');
    const toggleBtn = document.getElementById('togglePassword');
    const passwordInput = document.getElementById('password');

    // Куда вернуть после входа: сервер кладёт next=/o/3.1.11 при переходе по QR.
    // Берём только внутренние пути, чтобы ссылка не увела на чужой сайт.
    function loginTarget() {
        const raw = new URLSearchParams(window.location.search).get('next');
        if (!raw) return 'dashboard.html';
        if (!/^\/(?![\/\\])/.test(raw) || raw.includes('\\')) return 'dashboard.html';
        if (raw.startsWith('/index.html')) return 'dashboard.html';
        return raw;
    }
    
// Проверяем не только наличие сессии в браузере, но и её валидность на сервере
if (isAuthenticated()) {
    fetch('/api/me', { credentials: 'include' })
        .then(res => res.json())
        .then(data => {
            if (data.user) {
                // Сессия валидна — пускаем туда, куда шли (или на дашборд)
                window.location.href = loginTarget();
            } else {
                // Сессия невалидна (пользователь был выкинут) — очищаем и остаемся на логине
                sessionStorage.removeItem(SESSION_KEY);
            }
        })
        .catch(() => {
            // Ошибка сети — очищаем сессию на всякий случай
            sessionStorage.removeItem(SESSION_KEY);
        });
    return;
}
    
    if (toggleBtn && passwordInput) {
        toggleBtn.addEventListener('click', function () {
            const type = passwordInput.getAttribute('type') === 'password' ? 'text' : 'password';
            passwordInput.setAttribute('type', type);
            toggleBtn.classList.toggle('active');
        });
    }
    
    loginForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        const username = document.getElementById('username').value.trim();
        const password = document.getElementById('password').value;
        
        if (!username || !password) {
            showError('Заполните все поля');
            return;
        }
        
        const btn = document.getElementById('loginBtn');
        const originalText = btn.querySelector('span').textContent;
        btn.disabled = true;
        btn.querySelector('span').textContent = 'Проверка...';
        
        try {
            const response = await fetch('/api/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ username, password })
            });
            
            const data = await response.json();
            
            if (response.ok && data.ok) {
                hideError();
                // Запрашиваем полные данные пользователя (с разделами)
                const meResponse = await fetch('/api/me', { credentials: 'include' });
                const meData = await meResponse.json();
                
                if (meData.user) {
                    setSession({
                        ...meData.user,
                        access: meData.sections
                    });
                } else {
                    setSession(data.user);
                }
                
                btn.classList.add('success');
                btn.querySelector('span').textContent = 'Вход выполнен!';
                setTimeout(() => {
                    window.location.href = loginTarget();
                }, 800);
            } else {
                // ОБРАБОТКА ОШИБОК
                let errorMsg = data.error || 'Неверный логин или пароль';
                
                // Специальная обработка для занятой сессии (код 409)
                if (response.status === 409) {
                    errorMsg = '⚠️ Этот сотрудник уже работает в системе!\nПовторный вход под одним логином запрещен.';
                }
                
                showError(errorMsg);
                loginForm.classList.add('shake');
                setTimeout(() => loginForm.classList.remove('shake'), 500);
            }
        } catch (error) {
            console.error('Ошибка входа:', error);
            showError('Ошибка соединения с сервером');
        } finally {
            btn.disabled = false;
            btn.querySelector('span').textContent = originalText;
        }
    });
    
    function showError(msg) {
        if (errorText) errorText.textContent = msg;
        if (errorDiv) errorDiv.classList.remove('hidden');
    }
    
    function hideError() {
        if (errorDiv) errorDiv.classList.add('hidden');
    }
});