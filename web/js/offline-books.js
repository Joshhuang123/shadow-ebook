// 只保存用户点选的正文。与可变的 API 响应、应用外壳分开存放。
window.OfflineBooks = (() => {
    const name = 'reader-text-v1';
    const key = id => '/saved-reading/' + encodeURIComponent(id);
    const available = 'caches' in window && window.isSecureContext;
    const button = () => document.getElementById('offline-book');
    async function read(id) {
        if (!available) return null;
        const r = await (await caches.open(name)).match(key(id));
        return r ? r.json() : null;
    }
    async function save(book) {
        const cache = await caches.open(name);
        await cache.put(key(book.id), new Response(JSON.stringify({savedAt:Date.now(), book})));
        ReadingPosition.remember(book.id, shelfProgress[book.id]);
    }
    async function remove(id) {
        if (available) await (await caches.open(name)).delete(key(id));
        ReadingPosition.forget(id);
    }
    function label(saved) {
        const btn = button();
        btn.setAttribute('aria-pressed', String(saved));
        btn.textContent = saved ? '已存本机 · 移除离线书' : '保存本书到本机';
    }
    async function display(book, offline) {
        if (!available) {
            button().hidden = true;
            return;
        }
        try {
            const saved = await read(book.id);
            if (currentBookId !== book.id) return;
            label(!!saved);
            if (saved && !offline) await save(book);
            if (offline) showToast('正在读离线副本，查词和跟读分析需要联网');
        } catch { showToast('本机存储不可用，仍可在线阅读'); }
    }
    async function list() {
        if (!available) return [];
        const cache = await caches.open(name);
        const books = [];
        for (const request of await cache.keys()) {
            const r = await cache.match(request);
            if (!r) continue;
            const {book} = await r.json();
            books.push({id:book.id, title:book.book, author:book.creator || book.author, lexile:book.lexile,
                source_format:book.source_format,
                chapters:book.chapters.length, chapter_sentences:book.chapters.map(c => c.sentences.length)});
        }
        return books;
    }
    async function load(id) {
        let response;
        try {
            response = await fetch('/api/book/' + encodeURIComponent(id));
        } catch { /* 只有离线和服务不可用时尝试本地副本 */ }
        if (response && (response.ok || response.status < 500)) {
            if (response.status === 404) await remove(id);
            return {response, data:await response.json()};
        }
        const local = await read(id);
        if (local) return {offline:true, data:{success:true, book:local.book}};
        throw new Error('这本书没有离线副本');
    }
    return {read, save, remove, list, display, load, label};
})();

async function toggleOfflineBook() {
    const book = bookData;
    const btn = document.getElementById('offline-book');
    btn.disabled = true;
    try {
        const saved = !!(await OfflineBooks.read(book.id));
        if (saved) {
            if (!confirm('仅移除本机的离线正文，保留书架原书和学习记录。继续吗？')) return;
            await OfflineBooks.remove(book.id);
        } else {
            await OfflineBooks.save(book);
        }
        if (currentBookId === book.id) OfflineBooks.label(!saved);
        showToast(saved ? '已移除本机副本' : '正文已保存，可在此浏览器离线阅读');
    } catch { showToast('保存失败，请检查浏览器存储空间'); }
    finally { btn.disabled = false; }
}
