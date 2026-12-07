/**
 * qr-focus.js — подсветка техкарты, на которую пришли по QR-коду.
 *
 * Сервер по короткой ссылке /o/<операция>/<номер> ведёт на страницу операции
 * с параметрами ?from=qr&doc=N. Скрипт находит в блоке «Необходимая документация»
 * карточку N и включает пульсацию фона (стиль .qr-pulse в style.css).
 * Пульсация прекращается, когда пользователь нажимает на техкарту
 * или уходит со страницы.
 */
(function () {
    'use strict';

    var params = new URLSearchParams(window.location.search);
    if (params.get('from') !== 'qr') return;

    var PULSE_CLASS = 'qr-pulse';

    function focusDoc() {
        var section = document.querySelector('.operation-section.documentation');
        if (!section) return;

        var cards = Array.prototype.slice.call(section.querySelectorAll('.doc-link'));
        if (!cards.length) return;

        var number = parseInt(params.get('doc'), 10);
        var targets = (number >= 1 && number <= cards.length) ? [cards[number - 1]] : cards;

        targets.forEach(function (card) { card.classList.add(PULSE_CLASS); });

        // Если карточка за пределами экрана — прокручиваем к ней
        var first = targets[0];
        var rect = first.getBoundingClientRect();
        if ((rect.top < 0 || rect.bottom > window.innerHeight) && typeof first.scrollIntoView === 'function') {
            first.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }

        function stop() {
            targets.forEach(function (card) { card.classList.remove(PULSE_CLASS); });
        }

        // Клик по любой техкарте в блоке — пользователь нашёл нужную
        section.addEventListener('click', function (event) {
            if (event.target.closest('.doc-link')) stop();
        });

        window.addEventListener('pagehide', stop);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', focusDoc);
    } else {
        focusDoc();
    }
})();
