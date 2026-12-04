/**
 * feedback.js — виджет обратной связи «Обратиться к технологу».
 *
 * Пользователь (worker/guest) видит кнопку «Обратиться к технологу» и переписывается
 * с главным администратором. Администратор видит окно «Обращения» со списком диалогов,
 * именами пользователей и возможностью ответить.
 *
 * Окно сворачивается кликом по шапке (мышкой) и свайпом вниз (на мобильном).
 * Скрипт сам подключает свой CSS и не требует правок в разметке, кроме тега <script>.
 */
(function () {
    'use strict';

    var scriptEl = document.currentScript || (function () {
        var all = document.getElementsByTagName('script');
        for (var i = all.length - 1; i >= 0; i--) {
            if (/js\/feedback\.js(\?|$)/.test(all[i].src)) return all[i];
        }
        return null;
    })();

    if (!scriptEl) return;
    var BASE = scriptEl.src.replace(/js\/feedback\.js(\?.*)?$/, '');

    // Подключаем стили рядом со скриптом
    var cssHref = BASE + 'css/feedback.css';
    if (!document.querySelector('link[data-kbf-css]')) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = cssHref;
        link.setAttribute('data-kbf-css', '1');
        document.head.appendChild(link);
    }

    var state = {
        user: null,
        isAdmin: false,
        open: false,
        view: 'thread',        // user: thread; admin: list | chat | recipients
        activeUserId: null,
        activeUserName: '',
        activeUserDeleted: false,
        messages: [],
        chats: [],
        recipients: [],
        sending: false,
        badgeTimer: null,
        openTimer: null,
        lastSignature: '',
        lastBadgeCount: 0
    };

    var dom = null;

    // ---------- API ----------
    function api(path, options) {
        options = options || {};
        var init = { method: options.method || 'GET', credentials: 'include' };
        if (options.body !== undefined) {
            init.headers = { 'Content-Type': 'application/json' };
            init.body = JSON.stringify(options.body);
        }
        return fetch(path, init).then(function (res) {
            if (res.status === 401 || res.status === 403) return null;
            return res.json().catch(function () { return {}; }).then(function (data) {
                if (!res.ok) throw new Error((data && data.error) || ('Ошибка ' + res.status));
                return data;
            });
        });
    }

    // ---------- Утилиты ----------
    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }

    function fmtTime(value) {
        if (!value) return '';
        var d = new Date(String(value).replace(' ', 'T') + 'Z');
        if (isNaN(d.getTime())) return '';
        return d.toLocaleString('ru-RU', {
            timeZone: 'Europe/Moscow',
            day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
        });
    }

    function svgIcon(paths) {
        var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '20');
        svg.setAttribute('height', '20');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        paths.forEach(function (d) {
            var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            p.setAttribute('d', d);
            svg.appendChild(p);
        });
        return svg;
    }

    // ---------- Разметка ----------
    function build() {
        var root = el('div');
        root.id = 'kbf-root';

        var toggle = el('button', 'kbf-toggle');
        toggle.type = 'button';
        toggle.id = 'kbfToggle';
        toggle.appendChild(svgIcon([
            'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z'
        ]));
        var toggleLabel = el('span', 'kbf-toggle-label', state.isAdmin ? 'Обращения' : 'Обратиться к технологу');
        toggle.appendChild(toggleLabel);
        var badge = el('span', 'kbf-badge', '0');
        badge.hidden = true;
        toggle.appendChild(badge);

        var panel = el('section', 'kbf-panel');
        panel.id = 'kbfPanel';
        panel.hidden = true;
        panel.setAttribute('aria-label', state.isAdmin ? 'Обращения пользователей' : 'Чат с технологом');

        var header = el('header', 'kbf-header');
        header.id = 'kbfHeader';

        var back = el('button', 'kbf-header-btn', '←');
        back.type = 'button';
        back.title = 'К списку обращений';
        back.hidden = true;

        var titleBox = el('div', 'kbf-header-title');
        var title = el('strong', null, state.isAdmin ? 'Обращения' : 'Технолог');
        var subtitle = el('small', null, state.isAdmin ? 'Диалоги пользователей' : 'Обратная связь');
        titleBox.appendChild(title);
        titleBox.appendChild(subtitle);

        var collapseBtn = el('button', 'kbf-header-btn', '—');
        collapseBtn.type = 'button';
        collapseBtn.title = 'Свернуть окно';

        // Админ может написать сотруднику первым, даже если переписки ещё не было
        var newChatBtn = el('button', 'kbf-header-btn kbf-new-chat', '+');
        newChatBtn.type = 'button';
        newChatBtn.title = 'Написать сотруднику первым';
        newChatBtn.hidden = true;

        header.appendChild(back);
        header.appendChild(titleBox);
        header.appendChild(newChatBtn);
        header.appendChild(collapseBtn);

        var body = el('div', 'kbf-body');
        body.id = 'kbfBody';

        var form = el('form', 'kbf-composer');
        var input = el('textarea', 'kbf-input');
        input.rows = 1;
        input.maxLength = 2000;
        input.placeholder = state.isAdmin ? 'Ответьте пользователю…' : 'Напишите сообщение технологу…';
        var sendBtn = el('button', 'kbf-send', '➤');
        sendBtn.type = 'submit';
        sendBtn.title = 'Отправить';
        form.appendChild(input);
        form.appendChild(sendBtn);
        form.hidden = true;

        // Подвал для удалённого сотрудника: вместо поля ввода — решение админа
        var actions = el('div', 'kbf-actions');
        var deleteChatBtn = el('button', 'kbf-delete-chat', 'Удалить чат');
        deleteChatBtn.type = 'button';
        actions.appendChild(deleteChatBtn);
        actions.hidden = true;

        panel.appendChild(header);
        panel.appendChild(body);
        panel.appendChild(form);
        panel.appendChild(actions);
        root.appendChild(toggle);
        root.appendChild(panel);
        document.body.appendChild(root);

        dom = {
            root: root,
            toggle: toggle,
            badge: badge,
            panel: panel,
            header: header,
            back: back,
            title: title,
            subtitle: subtitle,
            collapseBtn: collapseBtn,
            body: body,
            form: form,
            input: input,
            sendBtn: sendBtn,
            newChatBtn: newChatBtn,
            actions: actions,
            deleteChatBtn: deleteChatBtn
        };

        toggle.addEventListener('click', openPanel);
        collapseBtn.addEventListener('click', function (e) { e.stopPropagation(); collapse(); });
        back.addEventListener('click', function (e) { e.stopPropagation(); showChats(); });
        newChatBtn.addEventListener('click', function (e) { e.stopPropagation(); showRecipients(); });
        deleteChatBtn.addEventListener('click', function (e) { e.stopPropagation(); deleteChat(); });

        header.addEventListener('click', function (e) {
            if (e.target.closest('button')) return;
            collapse();
        });

        form.addEventListener('submit', function (e) {
            e.preventDefault();
            send();
        });

        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
            }
        });
        input.addEventListener('input', autosize);

        bindSwipe(header);
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && state.open) collapse();
        });
    }

    function autosize() {
        if (!dom) return;
        dom.input.style.height = 'auto';
        dom.input.style.height = Math.min(dom.input.scrollHeight, 96) + 'px';
    }

    // Свайп вниз по шапке сворачивает окно (мобильные)
    function bindSwipe(node) {
        var startY = null;
        node.addEventListener('touchstart', function (e) {
            if (e.touches.length !== 1) return;
            startY = e.touches[0].clientY;
        }, { passive: true });

        node.addEventListener('touchmove', function (e) {
            if (startY == null || e.touches.length !== 1) return;
            var dy = e.touches[0].clientY - startY;
            if (dy > 12) node.style.transform = 'translateY(' + Math.min(dy * 0.35, 40) + 'px)';
        }, { passive: true });

        node.addEventListener('touchend', function (e) {
            if (startY == null) return;
            var endY = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientY : startY;
            var dy = endY - startY;
            startY = null;
            node.style.transform = '';
            if (dy > 50) collapse();
        }, { passive: true });
    }

    // ---------- Открытие / закрытие ----------
    function openPanel() {
        if (!dom) return;
        state.open = true;
        dom.toggle.hidden = true;
        dom.panel.hidden = false;
        startOpenPolling();
        refreshBadge();
        if (state.isAdmin) {
            if (state.view === 'chat' && state.activeUserId) {
                showThread(state.activeUserId, state.activeUserName, state.activeUserDeleted);
            } else if (state.view === 'recipients') {
                showRecipients();
            } else {
                showChats();
            }
        } else {
            showThread();
        }
    }

    function collapse() {
        if (!dom) return;
        state.open = false;
        dom.panel.hidden = true;
        dom.toggle.hidden = false;
        stopOpenPolling();
        refreshBadge();
    }

    function startOpenPolling() {
        stopOpenPolling();
        state.openTimer = setInterval(function () {
            if (!state.open) return;
            if (state.isAdmin) {
                if (state.view === 'chat' && state.activeUserId) loadThread(state.activeUserId);
                else if (state.view === 'recipients') loadRecipients();
                else loadChats();
            } else {
                loadThread();
            }
            refreshBadge();
        }, 4000);
    }

    function stopOpenPolling() {
        if (state.openTimer) {
            clearInterval(state.openTimer);
            state.openTimer = null;
        }
    }

    // ---------- Счётчик непрочитанных ----------
    function refreshBadge() {
        api('/api/feedback/unread').then(function (data) {
            if (!data || !dom) return;
            var count = state.isAdmin ? (data.admin || 0) : (data.user || 0);
            var prev = state.lastBadgeCount || 0;
            if (count > 0) {
                dom.badge.textContent = count > 99 ? '99+' : String(count);
                dom.badge.hidden = false;
            } else {
                dom.badge.hidden = true;
            }
            if (count > prev) {
                dom.toggle.classList.remove('kbf-pulse');
                void dom.toggle.offsetWidth;
                dom.toggle.classList.add('kbf-pulse');
                setTimeout(function () { dom && dom.toggle.classList.remove('kbf-pulse'); }, 3200);
            }
            state.lastBadgeCount = count;
        }).catch(function () {});
    }

    // ---------- Диалог пользователя ----------
    function showThread(userId, userName, deleted) {
        if (state.isAdmin) {
            if (!userId) return;
            state.view = 'chat';
            state.activeUserId = userId;
            state.activeUserName = userName || '';
            state.activeUserDeleted = !!deleted;
            dom.back.hidden = false;
            dom.title.textContent = userName || 'Диалог';
            dom.subtitle.textContent = deleted ? 'Сотрудник удалён из базы' : 'Обращение пользователя';
            dom.form.hidden = !!deleted;
            dom.actions.hidden = !deleted;
            dom.newChatBtn.hidden = true;
            dom.input.placeholder = 'Ответьте пользователю…';
        } else {
            state.view = 'thread';
            dom.back.hidden = true;
            dom.title.textContent = 'Технолог';
            dom.subtitle.textContent = 'Обратная связь';
            dom.form.hidden = false;
            dom.actions.hidden = true;
            dom.newChatBtn.hidden = true;
            dom.input.placeholder = 'Напишите сообщение технологу…';
        }
        loadThread(userId);
    }

    // Удалённый сотрудник: вместо поля ввода показываем решение админа
    function setDeletedState(deleted) {
        state.activeUserDeleted = !!deleted;
        if (!dom || !state.isAdmin) return;
        dom.form.hidden = !!deleted;
        dom.actions.hidden = !deleted;
        dom.newChatBtn.hidden = true;
        if (deleted) {
            dom.subtitle.textContent = 'Сотрудник удалён из базы';
            dom.input.value = '';
        } else {
            dom.subtitle.textContent = 'Обращение пользователя';
        }
    }

    function loadThread(userId) {
        var path = '/api/feedback/messages';
        if (state.isAdmin) {
            if (!userId) return;
            path += '?user=' + encodeURIComponent(userId);
        }
        var requestedUser = userId;
        api(path).then(function (data) {
            if (!data || !dom) return;
            // Ответ может прийти с опозданием: чат уже удалили или открыли другой диалог.
            // Такой ответ игнорируем, иначе он вернёт заголовок и кнопку удалённого чата.
            if (state.isAdmin && (state.view !== 'chat' || String(state.activeUserId) !== String(requestedUser))) return;
            state.messages = data.messages || [];
            if (state.isAdmin && data.user) {
                state.activeUserName = data.user.name || state.activeUserName;
                dom.title.textContent = state.activeUserName || 'Диалог';
                setDeletedState(data.user.active === false);
            }
            renderMessages();
        }).catch(function (err) {
            console.warn('feedback: не удалось загрузить сообщения', err);
        });
    }

    function renderMessages() {
        var body = dom.body;
        body.innerHTML = '';

        if (state.isAdmin && state.activeUserDeleted) {
            body.appendChild(el('div', 'kbf-chat-deleted-note',
                'Сотрудник удалён из базы. Переписка сохранена, отправлять сообщения нельзя — ' +
                'решите, хранить её или удалить чат.'));
        }

        if (!state.messages.length) {
            body.appendChild(el('div', 'kbf-empty',
                state.isAdmin
                    ? 'Сообщений пока нет. Напишите первым — пользователь получит ответ в этом чате.'
                    : 'Здесь будет ваш диалог с технологом. Напишите сообщение — он получит его и ответит.'));
            return;
        }

        var signature = state.messages.map(function (m) { return m.id; }).join(',');
        var atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 60;

        state.messages.forEach(function (m) {
            var own = state.isAdmin ? m.senderRole === 'admin' : m.senderRole === 'user';
            var row = el('div', 'kbf-msg ' + (own ? 'kbf-msg-own' : 'kbf-msg-other'));

            var author = m.senderRole === 'admin'
                ? (state.isAdmin ? 'Вы (технолог)' : 'Технолог')
                : (state.isAdmin ? state.activeUserName : 'Вы');

            var meta = el('div', 'kbf-msg-meta', author + ' · ' + fmtTime(m.createdAt));
            row.appendChild(meta);
            row.appendChild(el('div', 'kbf-bubble', m.body));
            body.appendChild(row);
        });

        if (atBottom || signature !== state.lastSignature) {
            body.scrollTop = body.scrollHeight;
        }
        state.lastSignature = signature;
    }

    // ---------- Список диалогов (администратор) ----------
    function showChats() {
        if (!state.isAdmin) return;
        state.view = 'list';
        state.activeUserId = null;
        state.activeUserDeleted = false;
        dom.back.hidden = true;
        dom.title.textContent = 'Обращения';
        dom.subtitle.textContent = 'Диалоги пользователей';
        dom.form.hidden = true;
        dom.actions.hidden = true;
        dom.newChatBtn.hidden = false;
        loadChats();
    }

    function loadChats() {
        state.listRequestId = (state.listRequestId || 0) + 1;
        var requestId = state.listRequestId;
        api('/api/feedback/chats').then(function (data) {
            if (!data || !dom) return;
            if (state.view !== 'list') return;          // уже открыт диалог или другой экран
            if (requestId !== state.listRequestId) return; // ответ устарел
            state.chats = data.chats || [];
            renderChats();
        }).catch(function (err) {
            console.warn('feedback: не удалось загрузить обращения', err);
        });
    }

    function renderChats() {
        var body = dom.body;
        body.innerHTML = '';

        if (!state.chats.length) {
            body.appendChild(el('div', 'kbf-empty', 'Обращений пока нет. Когда пользователь напишет технологу, диалог появится здесь.'));
            return;
        }

        state.chats.forEach(function (c) {
            var deleted = c.user_active === false;
            var item = el('button', 'kbf-chat-item' + (deleted ? ' kbf-chat-item-deleted' : ''));
            item.type = 'button';

            var name = c.user_name || c.username || 'Пользователь';
            item.appendChild(el('div', 'kbf-avatar', deleted ? '✕' : (name.charAt(0) || '?').toUpperCase()));

            var main = el('div', 'kbf-chat-main');
            main.appendChild(el('div', 'kbf-chat-name', deleted ? name + ' — удалён' : name));
            var preview = deleted
                ? 'Сотрудник удалён. Хранить переписку или удалить чат?'
                : (c.last_body ? String(c.last_body).replace(/\s+/g, ' ') : '');
            main.appendChild(el('div', 'kbf-chat-preview', preview.length > 60 ? preview.slice(0, 60) + '…' : preview));
            item.appendChild(main);

            var side = el('div', 'kbf-chat-side');
            side.appendChild(el('div', 'kbf-chat-time', fmtTime(c.last_at)));
            var unread = Number(c.unread) || 0;
            var badge = el('span', 'kbf-chat-unread', unread > 99 ? '99+' : String(unread));
            badge.hidden = unread === 0;
            side.appendChild(badge);
            item.appendChild(side);

            item.addEventListener('click', function () {
                showThread(c.user_id, name, deleted);
            });
            body.appendChild(item);
        });
    }

    // ---------- Новый чат: админ пишет сотруднику первым ----------
    function showRecipients() {
        if (!state.isAdmin) return;
        state.view = 'recipients';
        state.activeUserId = null;
        state.activeUserDeleted = false;
        dom.back.hidden = false;
        dom.title.textContent = 'Новый чат';
        dom.subtitle.textContent = 'Кому написать';
        dom.form.hidden = true;
        dom.actions.hidden = true;
        dom.newChatBtn.hidden = true;
        loadRecipients();
    }

    function loadRecipients() {
        api('/api/feedback/recipients').then(function (data) {
            if (!data || !dom) return;
            if (state.view !== 'recipients') return;
            state.recipients = data.recipients || [];
            renderRecipients();
        }).catch(function (err) {
            console.warn('feedback: не удалось загрузить список сотрудников', err);
        });
    }

    function renderRecipients() {
        var body = dom.body;
        body.innerHTML = '';

        var free = state.recipients.filter(function (r) { return !r.hasChat; });
        if (!free.length) {
            body.appendChild(el('div', 'kbf-empty',
                'Все активные сотрудники уже есть в истории переписки. ' +
                'Новый чат появится, когда сотрудник напишет первым.'));
            return;
        }

        var search = el('input', 'kbf-search');
        search.type = 'search';
        search.placeholder = 'Поиск по имени или логину';

        var list = el('div', 'kbf-recipient-list');
        body.appendChild(search);
        body.appendChild(list);

        function draw() {
            var q = (search.value || '').trim().toLowerCase();
            list.innerHTML = '';
            free.filter(function (r) {
                if (!q) return true;
                return (r.name || '').toLowerCase().indexOf(q) >= 0 ||
                       (r.username || '').toLowerCase().indexOf(q) >= 0;
            }).forEach(function (r) {
                var item = el('button', 'kbf-chat-item');
                item.type = 'button';
                var name = r.name || r.username || 'Сотрудник';
                item.appendChild(el('div', 'kbf-avatar', (name.charAt(0) || '?').toUpperCase()));

                var main = el('div', 'kbf-chat-main');
                main.appendChild(el('div', 'kbf-chat-name', name));
                main.appendChild(el('div', 'kbf-chat-preview', r.username || ''));
                item.appendChild(main);

                item.addEventListener('click', function () {
                    showThread(r.id, name, false);
                });
                list.appendChild(item);
            });
            if (!list.children.length) {
                list.appendChild(el('div', 'kbf-empty', 'Никого не нашли.'));
            }
        }

        search.addEventListener('input', draw);
        draw();
    }

    function deleteChat() {
        if (!state.isAdmin || !state.activeUserId) return;
        var name = state.activeUserName || 'сотрудником';
        if (!window.confirm('Удалить переписку с ' + name + '? Сообщения будут удалены безвозвратно.')) return;

        api('/api/feedback/chats/' + encodeURIComponent(state.activeUserId), { method: 'DELETE' })
            .then(function () {
                state.activeUserId = null;
                state.activeUserDeleted = false;
                showChats();
                refreshBadge();
            })
            .catch(function (err) {
                alert('Не удалось удалить чат: ' + (err.message || 'ошибка сети'));
            });
    }

    // ---------- Отправка ----------
    function send() {
        if (!dom || state.sending) return;
        var text = dom.input.value.trim();
        if (!text) return;

        var payload = { text: text };
        if (state.isAdmin) {
            if (!state.activeUserId) return;
            payload.user = state.activeUserId;
        }

        state.sending = true;
        dom.sendBtn.disabled = true;

        api('/api/feedback/messages', { method: 'POST', body: payload }).then(function (res) {
            if (!res) throw new Error('Сессия истекла');
            dom.input.value = '';
            autosize();
            if (state.isAdmin && state.view === 'chat') loadThread(state.activeUserId);
            else if (state.isAdmin) loadChats();
            else loadThread();
            refreshBadge();
        }).catch(function (err) {
            alert('Не удалось отправить сообщение: ' + (err.message || 'ошибка сети'));
            // Сотрудника могли удалить между открытием чата и отправкой — перечитаем состояние
            if (state.isAdmin && state.activeUserId) loadThread(state.activeUserId);
        }).then(function () {
            state.sending = false;
            dom.sendBtn.disabled = false;
        });
    }

    // ---------- Запуск ----------
    function init() {
        api('/api/me').then(function (data) {
            if (!data || !data.user) return;   // не авторизован — виджет не нужен
            state.user = data.user;
            state.isAdmin = data.user.role === 'admin';
            build();
            refreshBadge();
            state.badgeTimer = setInterval(refreshBadge, 15000);
        }).catch(function (err) {
            console.warn('feedback: не удалось получить пользователя', err);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
