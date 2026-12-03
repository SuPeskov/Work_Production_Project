// Редирект на актуальную ссылку файла в публичной папке «02 - ППР» Яндекс.Диска.
// Нужен потому, что веб-интерфейс Диска не открывает файл по ссылке «папка + путь»
// (авторизованного пользователя возвращает в корень папки).

const PUBLIC_KEY = 'https://disk.360.yandex.ru/d/jPzCInVsOsU_2Q';
const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map(); // path -> { href, ts }

function isValidDocPath(p) {
    return typeof p === 'string'
        && p.length > 0
        && p.length <= 600
        && p.startsWith('/')
        && !p.includes('..')
        && /^\/(02|03|05) - /.test(p)
        && /\.pdf$/i.test(p);
}

async function resolveDocHref(docPath) {
    const cached = cache.get(docPath);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.href;

    const url = 'https://cloud-api.yandex.net/v1/disk/public/resources/download'
        + '?public_key=' + encodeURIComponent(PUBLIC_KEY)
        + '&path=' + encodeURIComponent(docPath);

    const resp = await fetch(url, { headers: { 'User-Agent': 'scout-kb/1.0' } });
    if (!resp.ok) throw new Error('Яндекс.Диск вернул HTTP ' + resp.status);
    const data = await resp.json();
    if (!data || typeof data.href !== 'string' || !data.href.startsWith('https://')) {
        throw new Error('в ответе Яндекса нет ссылки на файл');
    }
    cache.set(docPath, { href: data.href, ts: Date.now() });
    return data.href;
}

function handler(req, res) {
    const p = typeof req.query.p === 'string' ? req.query.p : '';
    if (!isValidDocPath(p)) {
        return res.status(400).type('text/plain; charset=utf-8').send('Некорректный путь к документу');
    }
    return resolveDocHref(p)
        .then(href => res.redirect(302, href))
        .catch(err => {
            console.warn('Яндекс.Диск: не удалось получить ссылку на', p, '-', err.message);
            res.redirect(302, PUBLIC_KEY);
        });
}

module.exports = { handler, isValidDocPath, resolveDocHref, PUBLIC_KEY };
