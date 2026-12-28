
        // 状态
        let bookData = null;
        let currentBookId = null;
        // 书架列表拉到的阅读进度。loadBook 要用「继续读」接着上次的位置,
        // 但 loadBook 不一定有列表数据(直接从别的入口进来),所以单独存一份。
        let shelfProgress = {};
        let currentChapterIndex = 0;
        let currentSentenceIndex = 0;
        let sentences = [];
        // chapterStarts[i] = 第 i 章第一句在全书 sentences 里的下标。
        // 全书拍平成一条流之后,翻页才能从本章末屏直接接到下一章首屏。
        let chapterStarts = [];
        // 每屏句数与阅读形态由「书的蓝思值 - 孩子的蓝思值」算出,不是写死的。
        // 权威公式在 extensions/books.py 的 calc_reading_density(),
        // 这里的表必须和它逐档一致(tests/test_reading_density.py 有 parity 测试)。
        let sentencesPerPage = 3;
        let readingMode = 'focus';
        let childProfile = { name: '', age: null, lexile: null };
        // 没建档案时按「刚够读」处理;和后端 DEFAULT_CHILD_LEXILE 一致。
        const DEFAULT_CHILD_LEXILE = 600;
        const READING_DENSITY_STEPS = [
            [-200, 10, 'book'],
            [-50, 7, 'book'],
            [50, 5, 'focus'],
            [150, 4, 'focus'],
            [null, 3, 'focus'],
        ];
        let audioElement = null;
        let currentAudioUrl = null;  // 当前 audioElement 的 blob URL, 用于 revoke
        let isPlaying = false;
        let ttsRequestSeq = 0;  // 单调递增, 丢弃过期响应, 防止双击叠音

        // 服务端要不要合成?家长在家长页可以把语音来源换成「平板自带语音」,
        // 那时服务端一个音频都不该生成,前端直接用 speechSynthesis 念。
        // 读一次就够 —— 设置变了刷新页面即可,不值得为此做实时推送。
        let serverSynthesis = true;
        let ttsProvider = 'edge';      // 服务端当前用的引擎
        let serverVoice = '';          // 家长在家长页配的音色
        async function loadTtsMode() {
            try {
                const r = await fetch('/api/tts/settings');
                const j = await r.json();
                if (j && j.success) {
                    if (typeof j.server_synthesis === 'boolean') serverSynthesis = j.server_synthesis;
                    if (j.provider) ttsProvider = j.provider;
                    if (typeof j.voice === 'string') serverVoice = j.voice;
                }
            } catch (e) {
                serverSynthesis = true;  // 拉不到就按原样,别把朗读弄坏
            }
            syncVoicePicker();
        }

        // 顶栏那个「朗读音色」下拉列的是微软的音色名。
        // 家长换成自建服务或系统语音之后,这个下拉就没有意义了 ——
        // 留着会让人以为选它有用,其实请求里根本不会被采纳。直接藏起来。
        function syncVoicePicker() {
            const picker = document.querySelector('.voice-picker');
            if (!picker) return;
            picker.style.display = (ttsProvider === 'edge') ? '' : 'none';
        }

        // 真正要发给服务端的音色:只有微软引擎才用顶栏下拉的值,
        // 其余引擎一律用家长在家长页配的(serverVoice 由服务端自己决定)。
        function voiceForRequest() {
            if (ttsProvider === 'edge') return currentVoice;
            return serverVoice || '';
        }
        let currentWord = null;
        let vocabulary = JSON.parse(localStorage.getItem('vocabulary') || '[]');
        let lookedWords = JSON.parse(localStorage.getItem('lookedWords') || '{}');

        // XSS 防御: 字典 API / 翻译 API / 生词本 等所有外部数据用这个转义后再 innerHTML
        const _escMap = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
        const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c => _escMap[c]);

        // TTS音色设置
        let currentVoice = localStorage.getItem('ttsVoice') || 'en-US-AriaNeural';

        // ==================== IndexedDB TTS 缓存管理 ====================
        class AudioCacheManager {
            constructor() {
                this.dbName = 'ShadowEbookTTS';
                this.dbVersion = 1;
                this.storeName = 'audio_cache';
                this.db = null;
                this.cacheProgress = {};
            }

            async open() {
                return new Promise((resolve, reject) => {
                    const request = indexedDB.open(this.dbName, this.dbVersion);
                    request.onerror = () => reject(request.error);
                    request.onsuccess = () => { this.db = request.result; resolve(this.db); };
                    request.onupgradeneeded = (event) => {
                        const db = event.target.result;
                        if (!db.objectStoreNames.contains(this.storeName)) {
                            const store = db.createObjectStore(this.storeName, { keyPath: 'id' });
                            store.createIndex('bookId', 'bookId', { unique: false });
                            store.createIndex('sentenceIndex', 'sentenceIndex', { unique: false });
                        }
                    };
                });
            }

            async getSentenceId(bookId, sentenceIndex, text) {
                const textHash = await this.hashText(text + (typeof voiceForRequest === 'function' ? voiceForRequest() : currentVoice));
                return `${bookId}_${sentenceIndex}_${textHash}`;
            }

            async hashText(text) {
                const encoder = new TextEncoder();
                const data = encoder.encode(text);
                const hashBuffer = await crypto.subtle.digest('SHA-256', data);
                const hashArray = Array.from(new Uint8Array(hashBuffer));
                return hashArray.map(b => b.toString(16).padStart(2, '0')).join('').substring(0, 16);
            }

            async getAudio(bookId, sentenceIndex, text) {
                await this.ensureOpen();
                const id = await this.getSentenceId(bookId, sentenceIndex, text);
                return new Promise((resolve, reject) => {
                    const tx = this.db.transaction(this.storeName, 'readonly');
                    const request = tx.objectStore(this.storeName).get(id);
                    request.onerror = () => reject(request.error);
                    request.onsuccess = () => resolve(request.result?.audio || null);
                });
            }

            async saveAudio(bookId, sentenceIndex, text, audioBlob) {
                await this.ensureOpen();
                const id = await this.getSentenceId(bookId, sentenceIndex, text);
                return new Promise((resolve, reject) => {
                    const tx = this.db.transaction(this.storeName, 'readwrite');
                    const request = tx.objectStore(this.storeName).put({
                        id, bookId, sentenceIndex, text, audio: audioBlob,
                        voice: (typeof voiceForRequest === 'function' ? voiceForRequest() : currentVoice), cachedAt: Date.now()
                    });
                    request.onerror = () => reject(request.error);
                    request.onsuccess = () => {
                        if (!this.cacheProgress[bookId]) this.cacheProgress[bookId] = { cached: 0, total: 0 };
                        this.cacheProgress[bookId].cached++;
                        resolve(id);
                    };
                });
            }

            async getBookProgress(bookId) {
                await this.ensureOpen();
                return new Promise((resolve, reject) => {
                    const tx = this.db.transaction(this.storeName, 'readonly');
                    const request = tx.objectStore(this.storeName).index('bookId').getAll(bookId);
                    request.onerror = () => reject(request.error);
                    request.onsuccess = () => {
                        const cached = request.result || [];
                        resolve({ cached: cached.length, total: this.cacheProgress[bookId]?.total || 0 });
                    };
                });
            }

            setBookTotal(bookId, total) {
                if (!this.cacheProgress[bookId]) this.cacheProgress[bookId] = { cached: 0, total: 0 };
                this.cacheProgress[bookId].total = total;
            }

            async clearBookCache(bookId) {
                await this.ensureOpen();
                return new Promise((resolve, reject) => {
                    const tx = this.db.transaction(this.storeName, 'readwrite');
                    const cursor = tx.objectStore(this.storeName).index('bookId').openCursor(bookId);
                    cursor.onerror = () => reject(cursor.error);
                    cursor.onsuccess = (event) => {
                        const cur = event.target.result;
                        if (cur) { cur.delete(); cur.continue(); }
                        else { if (this.cacheProgress[bookId]) this.cacheProgress[bookId].cached = 0; resolve(); }
                    };
                });
            }

            async ensureOpen() {
                if (!this.db) await this.open();
            }
        }

        const audioCache = new AudioCacheManager();
        audioCache.open().catch(console.error);

        // 初始化音色选择器
        document.getElementById('voice-select').value = currentVoice;
        document.getElementById('voice-select').addEventListener('change', (e) => changeVoice(e.target.value));

        function changeVoice(voice) {
            currentVoice = voice;
            localStorage.setItem('ttsVoice', voice);
        }

        // 艾宾浩斯复习间隔（天）
        const REVIEW_INTERVALS = [1, 3, 7, 14, 30];

        // 复习数据
        let reviewQueue = [];
        let currentReviewIndex = 0;
        let reviewCorrect = 0;
        let reviewWrong = 0;

        // 录音状态
        let isRecording = false;
        let mediaRecorder = null;
        let recordingId = 0;
        let currentMode = 'read';  // 'read' 或 'shadow'

        // 初始化
        updateVocabCount();
        updateReviewReminder();
        loadBookList();
        loadTtsMode();

        // 显示书籍列表
        function showBookList() {
            openRequest++;
            flushProgress();
            if (isRecording) stopRecording();
            document.getElementById('book-list-page').classList.remove('hidden');
            document.getElementById('reader-page').classList.remove('active');
            loadBookList();
        }

        // 显示阅读器
        function showReader() {
            initFontSize();
            document.getElementById('book-list-page').classList.add('hidden');
            document.getElementById('reader-page').classList.add('active');
            // 侧栏的初始状态:宽屏常驻一列,窄屏收起成浮层。
            // (进阅读器时重置一次 —— 上次读一半收起过,不该带到这一本。)
            const page = document.getElementById('reader-page');
            const drawer = document.getElementById('sidebar');
            page.classList.remove('side-collapsed');
            drawer.classList.toggle('open', isWideSidebar());
            document.getElementById('drawer-scrim').classList.remove('open');
            syncSidebarButton(false);
        }

        // R10: 全局缓存家长登录状态, 让 import 卡片显示"需先登录"提示
        let parentAuthed = false;
        async function refreshParentAuth() {
            try {
                const r = await fetch('/api/parent/check');
                const d = await r.json();
                parentAuthed = d.authenticated === true;
            } catch (e) {
                parentAuthed = false;
            }
        }
        // 页面加载时查一次, login/logout 之后再查
        refreshParentAuth();

        // R24: 侧栏从「常驻第三列」改成抽屉。设计稿底栏只有三个动作
        // (字号 / 朗读 / 更多),六块功能全部收进 ☰ 后面。
        //
        // 2026-10-21 改:孩子在 iPad 横屏上跟读,侧栏藏着不方便 ——
        // 「跟读评分」那块的录音键在里面,每读一章都要多点一次 ☰;
        // 而拉开时遮罩把正文压成阴影,又没法一边看句子一边读。
        // 所以**宽屏(≥1000px)侧栏常驻**:它是右侧一列,正文往左让,
        // 不浮在上面,也没有遮罩。窄屏(竖屏平板/手机)仍是浮层,
        // 但遮罩调淡了,不再把正文压暗。
        const WIDE_SIDEBAR = '(min-width: 1000px)';
        // matchMedia 不一定在:分页测试用 Node 沙箱跑这段脚本,
        // 那个沙箱里没有 matchMedia。缺了就当窄屏(浮层),
        // 宁可退回旧行为,也不要让整段脚本在沙箱里炸掉。
        const isWideSidebar = () => (typeof window.matchMedia === 'function')
            && window.matchMedia(WIDE_SIDEBAR).matches;

        function toggleSidebar() {
            const drawer = document.getElementById('sidebar');
            const page = document.getElementById('reader-page');
            const scrim = document.getElementById('drawer-scrim');

            if (isWideSidebar()) {
                // 宽屏:收 / 放这一列
                const collapsed = page.classList.toggle('side-collapsed');
                drawer.classList.toggle('open', !collapsed);
                scrim.classList.remove('open');
                document.removeEventListener('keydown', escCloseDrawer);
                syncSidebarButton(collapsed);
                return;
            }

            const open = drawer.classList.toggle('open');
            scrim.classList.toggle('open', open);
            // 键盘可达:抽屉开着时 Esc 关闭
            if (open) document.addEventListener('keydown', escCloseDrawer);
            else document.removeEventListener('keydown', escCloseDrawer);
        }
        function escCloseDrawer(e) {
            if (e.key === 'Escape') toggleSidebar();
        }
        function closeDrawer() {
            const drawer = document.getElementById('sidebar');
            if (drawer.classList.contains('open')) toggleSidebar();
        }

        // ☰ 按钮的提示语要跟着状态走:宽屏是「收起侧栏 / 展开侧栏」,
        // 窄屏是「更多功能」。别让孩子猜这个键是干什么的。
        function syncSidebarButton(collapsed) {
            const btn = document.querySelector('.drawer-open');
            if (!btn) return;
            const wide = isWideSidebar();
            const label = wide
                ? (collapsed ? '展开侧栏' : '收起侧栏')
                : '更多功能';
            btn.setAttribute('title', label);
            btn.setAttribute('aria-label', label);
            btn.setAttribute('aria-expanded', String(wide ? !collapsed : drawerIsOpen()));
        }
        function drawerIsOpen() {
            const drawer = document.getElementById('sidebar');
            return !!(drawer && drawer.classList.contains('open'));
        }

        // 从窄屏拖到宽屏(或反过来):浮层状态要收干净。
        // 窄屏开着浮层拖到宽屏 → 遮罩还挂着会盖住正文。
        let lastWide = isWideSidebar();
        window.addEventListener('resize', () => {
            const wide = isWideSidebar();
            if (wide === lastWide) return;
            lastWide = wide;
            const page = document.getElementById('reader-page');
            const drawer = document.getElementById('sidebar');
            const scrim = document.getElementById('drawer-scrim');
            scrim.classList.remove('open');
            document.removeEventListener('keydown', escCloseDrawer);
            if (wide) {
                // 宽屏:常驻一列,按宽屏的状态重置
                page.classList.remove('side-collapsed');
                drawer.classList.add('open');
            } else {
                // 窄屏:回到浮层,默认收起
                page.classList.remove('side-collapsed');
                drawer.classList.remove('open');
            }
            syncSidebarButton(page.classList.contains('side-collapsed'));
        });

        // R10: 简易 toast (章节边界未识别等临时提示用)
        function showToast(msg, ms) {
            const t = document.createElement('div');
            t.textContent = msg;
            t.style.cssText = 'position:fixed;top:80px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.78);color:white;padding:10px 20px;border-radius:8px;z-index:9999;font-size:0.9em;';
            document.body.appendChild(t);
            setTimeout(() => t.remove(), ms || 2500);
        }

        // R22: 书架页渲染 (照设计稿 C)
        // 三段结构:继续读大卡(有进度才出现) / 空状态(没书才出现) / 我的书架网格。
        // 排序按「正在读 → 最近读过 → 剩下的」,不按蓝思值分组 ——
        // 孩子回来时记得的是「上次读那本」,不是「上个月加的那个」。
        async function loadBookList() {
            try {
                const [booksRes, progressRes] = await Promise.all([
                    fetch('/api/books'),
                    fetch('/api/progress').catch(() => ({ json: async () => ({ progress: {} }) })),
                ]);
                const booksData = await booksRes.json();
                const progressMap = (await progressRes.json()).progress || {};
                shelfProgress = progressMap;

                const books = booksData.success ? booksData.books : [];
                const continueCard = document.getElementById('continue-card');
                const emptyState = document.getElementById('shelf-empty');
                const shelfTitle = document.getElementById('shelf-title');
                // 标题行(含「导入新书」按钮)和格式说明行 ——
                // 它们现在是导入的常驻入口,不能再跟着「网格里还有别的书」走。
                const shelfHead = document.getElementById('shelf-head');
                const shelfHint = document.getElementById('shelf-hint');
                const grid = document.getElementById('book-grid');

                if (books.length === 0) {
                    continueCard.hidden = true;
                    shelfTitle.hidden = true;
                    if (shelfHead) shelfHead.hidden = true;
                    if (shelfHint) shelfHint.hidden = true;
                    grid.innerHTML = '';
                    emptyState.hidden = false;
                    document.getElementById('shelf-empty-hint').textContent =
                        parentAuthed ? '支持 EPUB / PDF / TXT / Word / MOBI' : '导入需要家长密码';
                    return;
                }

                emptyState.hidden = true;
                shelfTitle.hidden = false;
                // 标题行一直显示 —— 「导入新书」就挂在这儿。
                // 以前这个标题行在「只有继续读那一本」时被整个藏掉,
                // 结果那一屏上找不到任何能加书的地方。
                if (shelfHead) shelfHead.hidden = false;
                if (shelfHint) shelfHint.hidden = false;

                // 正在读 = 最近打开过的那本。取一个,其余全部进网格,避免同一本出现两次。
                const currentId = pickContinueBookId(books, progressMap);
                const rest = books
                    .filter(b => b.id !== currentId)
                    .sort((a, b) => lastOpen(b, progressMap) - lastOpen(a, progressMap));

                renderContinueCard(books.find(b => b.id === currentId), progressMap[currentId]);

                // 只有一本书时它一定在「继续读」卡里,网格就是空的。
                // 这时别留一个光秃秃的「我的书架 (0)」标题 + 一片空白 ——
                // 直接把整段收起来,页面就只剩一个焦点。
                if (rest.length === 0) {
                    // 只有「继续读」那一本:网格是空的,但标题行要留着,
                    // 导入入口不能跟着书一起消失。
                    grid.innerHTML = '';
                    document.getElementById('shelf-count').textContent = `(${books.length})`;
                    bindCoverFallbacks(continueCard);
                    return;
                }

                shelfTitle.hidden = false;
                // 计数是**总本数**,不是网格里剩几本 —— 「继续读」那本也在书架上
                document.getElementById('shelf-count').textContent = `(${books.length})`;
                grid.innerHTML = rest.map(b => shelfCardHtml(b, progressMap[b.id])).join('');

                // 有书时,导入入口放在网格最后一张卡后面
                if (parentAuthed) {
                    grid.insertAdjacentHTML('beforeend', `
                        <div class="import-card" data-action="shelfImport">
                            <div class="icon"><span class="ico ico-plus ico--solo" aria-hidden="true"></span></div>
                            <div class="text">导入新书</div>
                            <div class="hint">EPUB / PDF / TXT / Word / MOBI</div>
                        </div>
                    `);
                }

                bindCoverFallbacks(grid);
                bindCoverFallbacks(continueCard);
                // 进度条宽度用 JS 设,不能写进 innerHTML 的 style 属性 ——
                // CSP 的 style-src 'self' 会把内联 style 全丢掉。
                grid.querySelectorAll('.shelf-card-fill').forEach(el => {
                    el.style.width = el.dataset.pct + '%';
                });
            } catch (err) {
                console.error('Failed to load book list:', err);
            } finally {
                // 用 finally 而不是放在 try 之后:上面「网格为空」那条分支会 return,
                // 放外面会被跳过,音频缓存徽章就永远不刷新了。
                updateAllCacheBadges();
            }
        }

        // 最近打开时间;没打开过返回 0(排最后)
        function lastOpen(book, progressMap) {
            const p = progressMap[book.id];
            return (p && p.last_open_ts) || 0;
        }

        // 正在读的那本:最近打开过、且还没读完的里面挑一个。
        // TODO(h-jh): 见下方「你来写」注释。
        function pickContinueBookId(books, progressMap) {
            return books
                .filter(b => progressMap[b.id])
                .sort((a, b) => lastOpen(b, progressMap) - lastOpen(a, progressMap))[0]?.id || null;
        }

        // 占位封面:没封面、或封面文件 404 时顶上。跟有封面的卡片同规格(3:4),
        // 否则同一行卡片高度参差,网格会很难看。
        function coverFallbackHtml(book) {
            return `<div class="shelf-card-cover is-empty">${escapeHtml(book.title)}</div>`;
        }

        // TODO(h-jh): 难度标签。蓝思值分三档,和旧版 getLevelClass 一样的边界。
        function levelTag(book) {
            const l = book.lexile || 0;
            if (l >= 500 && l < 800) return ['beginner', '初级'];
            if (l >= 800 && l <= 1000) return ['intermediate', '中级'];
            if (l > 1000) return ['advanced', '高级'];
            return ['unknown', '未评估'];
        }

        // 进度 = 读过的句子数 / 全书总句数。
        // 不用「章数比」,因为各章长短差很多(有的 8 句有的 15 句),按章算会失真。
        // 当前这句算已读(+1),否则孩子读完整本书的最后一句,进度条停在 99%,永远满不了。
        //
        // 越界:句子数按全书 clamp 到 0~100。chapter_idx 超出实际章节数只可能是
        // 书被重新导入后章节变少,此时「已读完」比「刚开始」更接近事实。
        function computeProgress(book, p) {
            if (!p) return 0;
            const counts = book.chapter_sentences || [];
            const total = counts.reduce((a, b) => a + b, 0);
            if (total <= 0) return 0;

            const before = counts.slice(0, p.chapter_idx).reduce((a, b) => a + b, 0);
            const inChapter = counts[p.chapter_idx] || 0;
            const read = before + Math.min((p.sentence_idx || 0) + 1, inChapter);

            return Math.max(0, Math.min(100, Math.round((read / total) * 100)));
        }

        function renderContinueCard(book, p) {
            const card = document.getElementById('continue-card');
            if (!book || !p) { card.hidden = true; return; }
            card.hidden = false;

            document.getElementById('continue-title').textContent = book.title;
            document.getElementById('continue-author').textContent = book.author || '';
            const cc = document.getElementById('continue-cover');
            cc.innerHTML = book.cover
                ? `<img src="${book.cover}" alt="${escapeHtml(book.title)}">`
                // 必须是 continue-cover,不能复用 coverFallbackHtml 的 shelf-card-cover:
                // 后者是 width:100% + aspect-ratio:3/4 的网格卡规格,塞进 .continue-card
                // 这个 flex 容器会撑满整行,把标题和「继续读」按钮挤成竖排一列字。
                : makeFallback(book.title, 'continue');
            document.getElementById('continue-fill').style.width = computeProgress(book, p) + '%';
            document.getElementById('continue-pos').textContent =
                `第 ${(p.chapter_idx || 0) + 1} 章 / 共 ${book.chapters} 章`;
            const btn = document.getElementById('continue-btn');
            btn.dataset.arg = book.id;
        }

        function shelfCardHtml(book, p) {
            const [cls, label] = levelTag(book);
            const pct = computeProgress(book, p);
            const pos = p ? `第 ${(p.chapter_idx || 0) + 1} / 共 ${book.chapters} 章` : '未开始';
            const cover = book.cover
                ? `<div class="shelf-card-cover"><img src="${book.cover}" alt="${escapeHtml(book.title)}" loading="lazy"></div>`
                : coverFallbackHtml(book);

            return `
                <div class="shelf-card" data-action="loadBook" data-arg="${book.id}">
                    ${cover}
                    <h3 class="shelf-card-title">${escapeHtml(book.title)}</h3>
                    <p class="shelf-card-author">${escapeHtml(book.author || '')}</p>
                    <div class="shelf-card-meta">
                        <span class="level-tag ${cls}">${label}</span>
                        <span>${pos}</span>
                    </div>
                    <div class="shelf-card-bar"><div class="shelf-card-fill" data-pct="${pct}"></div></div>
                    <button class="shelf-card-del" data-action="clickStopDeleteBook"
                            data-arg="${book.id}" data-arg2="${escapeHtml(book.title)}"
                            aria-label="删除《${escapeHtml(book.title)}》">×</button>
                </div>
            `;
        }

        // 封面 404 → 换成占位。旧版有 onerror,重排时漏了会导致卡片显示断图标。
        function bindCoverFallbacks(root) {
            root.querySelectorAll('.shelf-card-cover img, .continue-cover img').forEach(img => {
                img.addEventListener('error', () => {
                    const box = img.parentElement;
                    const isContinue = box.classList.contains('continue-cover');
                    box.outerHTML = makeFallback(img.alt || '这本书', isContinue ? 'continue' : 'shelf');
                }, { once: true });
            });
        }

        // 返回 **HTML 字符串**,不是 DOM 元素。
        // 原来返回元素,结果有一处把它塞进 innerHTML 模板串,
        // 页面上就出现字面量「[object HTMLDivElement]」——
        // 以前每本书都有封面,这条路径从没被走到,导入无封面的书才暴露。
        function makeFallback(title, kind) {
            const cls = kind === 'continue'
                ? 'continue-cover is-empty' : 'shelf-card-cover is-empty';
            return `<div class="${cls}">${escapeHtml(title)}</div>`;
        }

        async function updateAllCacheBadges() {
            const badges = document.querySelectorAll('[id^="cache-badge-"]');
            for (const badge of badges) {
                const bookId = badge.id.replace('cache-badge-', '');
                try {
                    const progress = await audioCache.getBookProgress(bookId);
                    if (progress.total > 0 && progress.cached > 0) {
                        badge.innerHTML = `<span class="ico ico-speaker" aria-hidden="true"></span>${progress.cached}/${progress.total}`;
                        badge.style.display = 'inline-block';
                    } else {
                        badge.style.display = 'none';
                    }
                } catch (e) {
                    badge.style.display = 'none';
                }
            }
        }

        // 缓存整本书的音频（后台执行）
        async function cacheBookAudio(bookId) {
            if (!serverSynthesis) return;
            const btn = document.querySelector(`.cache-audio-btn[onclick*="${bookId}"]`);
            if (btn) {
                btn.classList.add('caching');
                btn.textContent = '⏳';
            }

            try {
                // 获取书籍数据
                const res = await fetch(`/api/book/${bookId}`);
                const data = await res.json();
                if (!data.success) return;

                const book = data.book;
                let totalSentences = 0;
                book.chapters.forEach(ch => totalSentences += ch.sentences.length);

                // 设置总数
                audioCache.setBookTotal(bookId, totalSentences);

                // 逐句缓存
                let cached = 0;
                for (const chapter of book.chapters) {
                    for (let i = 0; i < chapter.sentences.length; i++) {
                        const text = chapter.sentences[i];
                        if (!text || text.length > 500) continue;

                        // 检查是否已缓存
                        const existing = await audioCache.getAudio(bookId, i, text);
                        if (existing) continue;

                        // 生成并缓存
                        try {
                            const ttsRes = await fetch('/api/tts', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ text, voice: voiceForRequest() })
                            });
                            const ttsData = await ttsRes.json();
                            if (ttsData.success && ttsData.audio_url) {
                                const audioRes = await fetch(ttsData.audio_url);
                                const audioBlob = await audioRes.blob();
                                await audioCache.saveAudio(bookId, i, text, audioBlob);
                                cached++;
                            }
                        } catch (e) {}

                        // 更新进度
                        const badge = document.getElementById(`cache-badge-${bookId}`);
                        if (badge) {
                            badge.innerHTML = `<span class="ico ico-speaker" aria-hidden="true"></span>${cached}/${totalSentences}`;
                            badge.style.display = 'inline-block';
                        }
                    }
                }
            } catch (e) {
                console.error('Cache failed:', e);
            }

            if (btn) {
                btn.classList.remove('caching');
                btn.innerHTML = '<span class="ico ico-speaker" aria-hidden="true"></span>';
            }
        }

        // 打开一本书时从哪一章开始。
        //
        // 两件事,都不是洁癖:
        // 1) EPUB 前面通常压着版权页、目录、前言。默认从头读,孩子点开
        //    第一句读到的是 "Text copyright © 2001 by ...",「读一句」这个
        //    核心功能第一下就教给了他一串 ISBN 号。
        // 2) 书架上那张卡叫「继续读」,点进去却每次都回到第 1 章,
        //    名不副实;孩子自己也不知道读到哪了。
        // 有阅读记录就用记录,没有就跳过开头的前置页。
        const FRONT_MATTER = /^\s*(cover|copyright|contents|table of contents|title page|titlepage|colophon|imprint|dedication|acknowledg)/i;

        function startChapterFor(book) {
            const chapters = (book && book.chapters) || [];
            const saved = shelfProgress[book && book.id];

            // 只在开头找,最多看 6 章:有些书第一章就叫「Prologue」是正文,
            // 翻过头会把孩子直接送到中段。
            const limit = Math.min(chapters.length, 6);
            let firstReal = 0;
            for (let i = 0; i < limit; i++) {
                const ch = chapters[i] || {};
                const name = String(ch.name || ch.title || '');
                if (!FRONT_MATTER.test(name)) { firstReal = i; break; }
            }

            if (saved && Number.isFinite(Number(saved.chapter_idx))) {
                const ch = Math.max(0, Math.min(Number(saved.chapter_idx), chapters.length - 1));
                // 记录停在版权页/目录页上,说明孩子还没真正开始读这本书。
                // 这种"进度"钉住不放 —— 每次点「继续读」都落在版权页上,
                // 打开应用第一眼是一屏法律声明。直接进正文第一页。
                if (ch >= firstReal) return ch;
            }
            return firstReal;
        }

        // 加载书籍
        let openRequest = 0;
        async function loadBook(bookId) {
            const request = ++openRequest;
            try {
                const res = await fetch(`/api/book/${bookId}`);
                const data = await res.json();

                if (request !== openRequest) return;
                if (!data.success) {
                    // 以前这里是「if (data.success) {...}」,条件不满足就什么都不做。
                    // 结果是:点「继续读」毫无反应、日志里也干干净净,
                    // 家长只会以为 App 坏了。失败必须出声,而且要说人话。
                    console.error('loadBook: 服务端返回 success=false', res.status, data);
                    const msg = res.status === 404 ? '找不到这本书'
                        : res.ok ? '这本书打不开,请重新导入'
                        : '连不上服务器,请检查服务是否在运行';
                    showToast(msg);
                    return;
                }

                {
                    bookData = data.book;
                    currentBookId = bookId;
                    lastCursor = null;
                    document.getElementById('reader-title').textContent = bookData.book;

                    // R9: 渲染顶部"关于此书"卡
                    renderBookInfoCard(bookData);

                    // R9: 渲染左侧真 TOC 侧边栏 (用真 toc 优先, 降级到 chapter 列表)
                    renderTocSidebar(bookData);

                    flattenBook(bookData);
                    await applyReadingDensity();
                    // 书架列表没来得及跑完就直接点进书(或者刷新后直奔阅读器),
                    // 这时 shelfProgress 是空的,自己补拉一次,免得「继续读」
                    // 又从版权页开始。
                    if (!Object.keys(shelfProgress).length) {
                        try {
                            const r = await fetch('/api/progress');
                            shelfProgress = (await r.json()).progress || {};
                        } catch (e) { /* 拉不到就从头读,不影响 */ }
                    }
                    if (request !== openRequest) return;
                    const ci = startChapterFor(bookData);
                    const saved = shelfProgress[bookId];
                    const count = bookData.chapters[ci]?.sentences?.length || 0;
                    const offset = saved?.chapter_idx === ci && Number.isInteger(saved.sentence_idx)
                        ? Math.max(0, Math.min(saved.sentence_idx, count - 1)) : 0;
                    currentSentenceIndex = (chapterStarts[ci] || 0) + offset;
                    updateDisplay(!saved);
                    clearTranslation();
                    showReader();
                    calculateAR();
                }
            } catch (err) {
                console.error('Failed to load book:', err);
                showToast('打开失败,请检查服务器是否还在运行');
            }
        }

        // R9/R24: 渲染目录 (现在在抽屉里) — 用真 toc, 没有时降级到 chapter 列表
        function renderTocSidebar(book) {
            const list = document.getElementById('toc-list');
            list.innerHTML = '';
            const toc = book.toc || [];
            const chapters = book.chapters || [];

            // 目录里混着封面页 / 版权页 / 扉页。它们不是章节,
            // 排在最前面只会让孩子对着 "Copyright" 发呆 —— 滤掉。
            const FRONT_ITEM = /^\s*(cover|title\s*page|titlepage|copyright|contents|table\s*of\s*contents|colophon|imprint|dedication|acknowledg)/i;

            // toc 的第 i 项**不一定**等于 chapters 的第 i 项:
            // 一本书的 toc 常常比章节多出封面/版权页/扉页,而 chapters
            // 是从正文开始编的。原来直接拿 i 去 selectChapter,
            // 点 "Prologue" 会跳到第 5 章去 —— 差了三章。
            // 现在按标题对齐,对不上再退回按位置。
            const chapterOf = (entry, i) => {
                const t = String((entry && entry.title) || '').trim().toLowerCase();
                const hit = chapters.findIndex(c =>
                    String(c.name || c.title || '').trim().toLowerCase() === t);
                return hit >= 0 ? hit : Math.min(i, chapters.length - 1);
            };

            // 优先用真 toc
            if (toc.length > 0) {
                // 章节边界未识别时(扫描版/无 h1),所有点击都落在同一章,
                // 列出来也没用 —— 给个提示告诉家长真相。
                const unusable = toc.length > chapters.length * 2;
                const items = toc
                    .map((entry, i) => ({ entry, chapter: chapterOf(entry, i) }))
                    .filter(it => !FRONT_ITEM.test(String(it.entry.title || '')));

                items.forEach((it, n) => {
                    const btn = document.createElement('button');
                    btn.className = 'toc-item';
                    btn.dataset.chapter = String(it.chapter);
                    btn.innerHTML =
                        `<span class="toc-num">${n + 1}</span>` +
                        `<span class="toc-title">${escapeHtml(it.entry.title)}</span>`;
                    btn.onclick = () => {
                        if (unusable) {
                            showToast('此书未识别章节边界,目录仅供参考');
                            return;
                        }
                        selectChapter(it.chapter);
                    };
                    list.appendChild(btn);
                });
                // 章节边界未识别时, 在 list 底部再放一次提示
                if (unusable) {
                    list.insertAdjacentHTML('beforeend',
                        '<div class="toc-empty">此书未识别章节边界,目录仅供参考</div>');
                }
            } else if (chapters.length > 0) {
                // 降级: 用 chapter.name 当目录项
                chapters.forEach((ch, i) => {
                    const btn = document.createElement('button');
                    btn.className = 'toc-item';
                    btn.dataset.chapter = String(i);
                    btn.innerHTML =
                        `<span class="toc-num">${i + 1}</span>` +
                        `<span class="toc-title">${escapeHtml(ch.name || `第 ${i + 1} 章`)}</span>`;
                    btn.onclick = () => selectChapter(i);
                    list.appendChild(btn);
                });
            } else {
                list.innerHTML = '<div class="toc-empty">无目录信息</div>';
            }
        }

        // R9: 渲染顶部"关于此书"卡 — 封面 + 标题 + 作者/出版/年份 + 简介 (可展开)
        function renderBookInfoCard(book) {
            const card = document.getElementById('book-info-card');
            card.style.display = 'flex';

            // 封面 (有本地 cover 用本地, 没有显示 fallback 色块)
            const coverSlot = document.getElementById('book-info-cover-slot');
            if (book.cover) {
                const safeTitle = (book.book || '').replace(/'/g, '&#39;');
                coverSlot.innerHTML = `<img class="book-info-cover" src="${book.cover}" alt="${(book.book || '').replace(/"/g, '&quot;')}">`;
                const img = coverSlot.querySelector('.book-info-cover');
                if (img) img.addEventListener('error', () => {
                    img.outerHTML = `<div class="book-info-cover-fallback">${safeTitle}</div>`;
                });
            } else {
                coverSlot.innerHTML = `<div class="book-info-cover-fallback">${book.book || ''}</div>`;
            }

            // 标题
            document.getElementById('book-info-title').textContent = book.book || '';

            // meta 行: 作者 · 出版 · 年份 · 语言 · 标识符
            const meta = document.getElementById('book-info-meta');
            const parts = [];
            if (book.creator) parts.push(`<span>👤 ${book.creator}</span>`);
            if (book.publisher) parts.push(`<span><span class="ico ico-books" aria-hidden="true"></span>${book.publisher}</span>`);
            if (book.year) parts.push(`<span><span class="ico ico-calendar" aria-hidden="true"></span>${book.year}</span>`);
            if (book.language) parts.push(`<span>🌐 ${book.language}</span>`);
            if (book.identifier) parts.push(`<span>🆔 ${book.identifier}</span>`);
            meta.innerHTML = parts.join('') || '<span>无出版信息</span>';

            // 简介 (有描述才显示)
            const desc = document.getElementById('book-info-description');
            const toggle = document.getElementById('book-info-toggle');
            if (book.description) {
                desc.textContent = book.description;
                desc.classList.remove('expanded');
                desc.classList.add('collapsed');
                // 内容超 4.8em 时显示 "展开"
                if (desc.scrollHeight > desc.clientHeight + 4) {
                    toggle.style.display = 'inline';
                    toggle.textContent = '展开 ↓';
                    toggle.onclick = () => {
                        const expanded = desc.classList.toggle('expanded');
                        desc.classList.toggle('collapsed', !expanded);
                        toggle.textContent = expanded ? '收起 ↑' : '展开 ↓';
                    };
                } else {
                    toggle.style.display = 'none';
                }
            } else {
                desc.textContent = '';
                toggle.style.display = 'none';
            }
        }

        // 把全书各章拍平成一条句子流。
        // 原来 sentences 只装当前一章,于是 nextPage 到本章末屏就夹住不动,
        // 「下一页」按钮变灰 —— 读完整本书得靠一次次手动点目录换章。
        // 16 章的书读起来像 16 本 12 页的小册子,自然被当成「书被截断了」。
        function flattenBook(book) {
            const chs = (book && book.chapters) || [];
            const all = [];
            const starts = [];
            chs.forEach((ch) => {
                starts.push(all.length);
                const s = (ch && ch.sentences) || [];
                for (let k = 0; k < s.length; k++) all.push(s[k]);
            });
            sentences = all;
            chapterStarts = starts;
        }

        // 句子下标 → 所属章。空章的 start 与下一章相同,这里取到的是后面那章,
        // 免得游标停在空章上、章名一片空白。
        function chapterIndexOf(idx) {
            let ci = 0;
            for (let i = 0; i < chapterStarts.length; i++) {
                if (chapterStarts[i] <= idx) ci = i; else break;
            }
            return ci;
        }

        // 读孩子档案。每次打开一本书都拉一次 —— 一次小请求而已,
        // 但换来的是「家长刚改完档案,孩子下一本书立刻生效」。
        // 之前做成一会话只拉一次,结果家长改完档案孩子这边纹丝不动。
        async function fetchChildProfile() {
            try {
                const res = await fetch('/api/child/profile');
                const data = await res.json();
                if (data && data.success && data.child) childProfile = data.child;
            } catch (e) {
                // 拉不到档案不该挡住读书,退回默认值继续
            }
            return childProfile;
        }

        // 按「书的难度 - 孩子的水平」定每屏句数。
        // gap = book - child:负数说明书比孩子简单,孩子读得轻松就该少打断;
        // 正数说明书偏难,拆细、留白,否则满屏字看着就发怵。
        function computeDensity(bookLexile, childLexile) {
            // 注意:Number(null) 和 Number('') 都是 0,不是 NaN。
            // 只判 Number.isFinite 的话,「没填蓝思值」会被当成 0 分处理,
            // gap 变成整本书的难度,直接把密度压到最低档。必须先挡掉空值。
            const num = (v, fallback) => {
                if (v === null || v === undefined || v === '') return fallback;
                const n = Number(v);
                return Number.isFinite(n) ? n : fallback;
            };
            const bl = num(bookLexile, 500);
            let cl = num(childLexile, DEFAULT_CHILD_LEXILE);
            cl = Math.max(0, Math.min(cl, 2000));
            const gap = bl - cl;
            for (const [upper, perPage, mode] of READING_DENSITY_STEPS) {
                if (upper === null || gap <= upper) {
                    return { sentencesPerPage: perPage, mode, gap,
                             bookLexile: bl, childLexile: cl };
                }
            }
            return { sentencesPerPage: 3, mode: 'focus', gap,
                     bookLexile: bl, childLexile: cl };
        }

        async function applyReadingDensity() {
            await fetchChildProfile();
            const d = computeDensity(bookData && bookData.lexile, childProfile.lexile);
            sentencesPerPage = d.sentencesPerPage;
            readingMode = d.mode;
            // 形态切换靠 reader-page 上的 class,两种样式在 CSS 里各写一套。
            const page = document.getElementById('reader-page');
            if (page) page.classList.toggle('mode-book', d.mode === 'book');
            updateDensityHint(d);
            return d;
        }

        // 把「为什么这一屏是几句」讲清楚,不然家长看到 10 句会以为坏了。
        function updateDensityHint(d) {
            const el = document.getElementById('density-hint');
            if (!el) return;
            const who = childProfile.name ? childProfile.name : '孩子';
            if (d.childLexile === DEFAULT_CHILD_LEXILE && childProfile.lexile == null) {
                el.textContent = `每页 ${d.sentencesPerPage} 句 · 还没设置孩子水平,按默认估的`;
                el.title = '在家长页填「孩子档案」后,每页句数会按书的难度自动变';
                return;
            }
            el.textContent = `每页 ${d.sentencesPerPage} 句 · ${who} ${d.childLexile}L / 本书 ${d.bookLexile}L`;
            el.title = d.gap < 0
                ? '这本书比孩子的水平简单,所以一页多给一些'
                : (d.gap > 0 ? '这本书比孩子的水平难,所以拆细一些' : '难度和孩子正好匹配');
        }

        // 目录高亮 + 上一章/下一章按钮的可用态。
        // 翻页现在会跨章,所以这活儿不能只挂在 selectChapter 上 ——
        // 必须每次重绘都重算,否则读到下一章首句时章名还停在上一章。
        function updateChapterChrome() {
            currentChapterIndex = chapterIndexOf(currentSentenceIndex);
            // 目录项已经滤掉封面/版权页,DOM 顺序和章节序号对不上了,
            // 所以用元素上记的 data-chapter 认领当前章。
            document.querySelectorAll('.toc-item').forEach((item) => {
                item.className = item.className.replace(/\s*active/g, '');
                const ch = Number(item.dataset.chapter);
                if (Number.isFinite(ch) && ch === currentChapterIndex) {
                    item.className += ' active';
                }
            });
            const last = (bookData && bookData.chapters ? bookData.chapters.length : 1) - 1;
            document.querySelectorAll('[data-action="prevChapter"]')
                .forEach(b => b.disabled = currentChapterIndex === 0);
            document.querySelectorAll('[data-action="nextChapter"]')
                .forEach(b => b.disabled = currentChapterIndex >= last);
        }

        // 选择章节
        function selectChapter(index) {
            if (!chapterStarts.length) return;
            const ci = Math.max(0, Math.min(parseInt(index, 10) || 0,
                                            chapterStarts.length - 1));
            currentChapterIndex = ci;
            currentSentenceIndex = chapterStarts[ci];

            updateDisplay();
            clearTranslation();
        }

        // 上一章
        function prevChapter() {
            if (currentChapterIndex > 0) {
                selectChapter(currentChapterIndex - 1);
            }
        }

        // 下一章
        function nextChapter() {
            if (currentChapterIndex < bookData.chapters.length - 1) {
                selectChapter(currentChapterIndex + 1);
            }
        }

        // 跳转到句子
        function jumpTo(index) {
            currentSentenceIndex = index;
            updateDisplay();
            translateSentence(sentences[index], { quiet: true });
            scrollToCurrentSentence();
            playCurrentSentence();
        }

        // ========== 整屏翻页(侧栏的「上一页 / 下一页」) ==========
        // 底栏那两个键是**逐句**的(上一句/下一句),页级挪到了侧栏目录卡里。
        // 方向键也是一句一句挪的(见 keydown 那段)。三者分工:
        //   底栏 / ← → → 上一句、下一句(精确控制读哪一句,走到底自动翻页)
        //   侧栏        → 上一页、下一页(一次跳一整屏,快速略过)
        //   PageUp/PageDown → 同侧栏
        // 页级之所以降级:一屏只放几句(3~10 句),而逐句一次只 +1,
        // 家长要的是「把��子停在第 76 句上跟读」,页级帮不上这个忙。
        function prevPage() {
            if (!sentences || !sentences.length) return;
            currentSentenceIndex = Math.max(0, currentSentenceIndex - sentencesPerPage);
            updateDisplay();
        }

        function nextPage() {
            if (!sentences || !sentences.length) return;
            // 末屏不满 sentencesPerPage 句,直接落到最后一句所在屏
            const maxStart = Math.max(0, Math.ceil(sentences.length / sentencesPerPage) - 1);
            const target = pageStartIndex(currentSentenceIndex) + sentencesPerPage;
            currentSentenceIndex = Math.min(target, maxStart * sentencesPerPage);
            currentSentenceIndex = Math.min(currentSentenceIndex, sentences.length - 1);
            updateDisplay();
        }

        // 首屏/末屏时把翻页按钮置灰,和上一章/下一章的处理保持一致
        function updatePageButtons() {
            const total = sentences ? sentences.length : 0;
            const per = sentencesPerPage;
            const page = total ? Math.floor(currentSentenceIndex / per) : 0;
            const lastPage = total ? Math.max(0, Math.ceil(total / per) - 1) : 0;
            document.querySelectorAll('[data-action="prevPage"]')
                .forEach(b => b.disabled = page <= 0);
            document.querySelectorAll('[data-action="nextPage"]')
                .forEach(b => b.disabled = page >= lastPage);
            const pos = document.getElementById('page-pos');
            if (pos) pos.textContent = `${page + 1} / ${lastPage + 1} 页`;
        }

        // 逐句按钮的禁用态:第一句不能再往前,最后一句不能再往后。
        // 不用置灰也没关系(点了不动),但置灰能告诉家长「到头了」。
        function updateSentenceButtons() {
            const total = sentences ? sentences.length : 0;
            document.querySelectorAll('[data-action="prevSentence"]')
                .forEach(b => b.disabled = currentSentenceIndex <= 0);
            document.querySelectorAll('[data-action="nextSentence"]')
                .forEach(b => b.disabled = currentSentenceIndex >= total - 1);
        }

        // 导航
        function prevSentence() {
            if (currentSentenceIndex > 0) {
                currentSentenceIndex--;
                updateDisplay();
                translateSentence(sentences[currentSentenceIndex], { quiet: true });
                scrollToCurrentSentence();
            }
        }

        function nextSentence() {
            if (currentSentenceIndex < sentences.length - 1) {
                currentSentenceIndex++;
                updateDisplay();
                translateSentence(sentences[currentSentenceIndex], { quiet: true });
                scrollToCurrentSentence();
            }
        }

        // 翻译句子
        //
        // 逐句移动(上一句/下一句)会连着触发好几次翻译:每一下都往
        // mymemory 发一次请求,每一下还弹一个 5 秒的 toast —— 连点几下
        // 就是一串提示盖在正文上,正好挡住要读的那一句。
        // 所以:
        //   1) 防抖:停下来 500ms 才真去翻,中间的请求直接丢掉;
        //   2) quiet(逐句移动、跳章用):不弹 toast —— 翻译直接写进
        //      侧栏那张卡,宽屏侧栏常驻,本来就看得见。
        //      点句子主动要看翻译时(不 quiet)才弹,那是用户明确要的。
        let _translateTimer = null;
        let _translateSeq = 0;

        function translateSentence(sentence, opts) {
            const quiet = !!(opts && opts.quiet);
            const el = document.getElementById('translation-content');
            if (el) el.innerHTML = '<div class="translation-loading">翻译中...</div>';

            const seq = ++_translateSeq;
            if (_translateTimer) clearTimeout(_translateTimer);
            _translateTimer = setTimeout(() => {
                _translateTimer = null;
                _doTranslate(sentence, el, seq, quiet);
            }, 500);
        }

        async function _doTranslate(sentence, el, seq, quiet) {
            try {
                const res = await fetch(
                    `https://api.mymemory.translated.net/get?q=${encodeURIComponent(sentence)}&langpair=en|zh-CN`
                );
                const data = await res.json();
                // 已经被更晚的一次翻译顶掉了,这次的结果丢弃
                if (seq !== _translateSeq) return;

                if (data.responseStatus === 200 && data.responseData?.translatedText) {
                    const text = data.responseData.translatedText;
                    if (el) el.innerHTML = `<div class="sentence-translation-text">${text}</div>`;
                    // 宽屏侧栏常驻,译文就写在那儿,不用再弹一遍;
                    // 窄屏侧栏是收起的,弹一下让家长一眼看到。
                    if (!quiet || !isWideSidebar()) showToast(text, 5000);
                } else {
                    if (el) el.innerHTML = '<div class="translation-content">翻译失败</div>';
                    if (!quiet) showToast('翻译失败: API 未返回结果', 3000);
                }
            } catch (err) {
                if (seq !== _translateSeq) return;
                if (el) el.innerHTML = '<div class="translation-content">翻译失败</div>';
                if (!quiet) showToast('翻译失败: 网络错误', 3000);
            }
        }

        function clearTranslation() {
            document.getElementById('translation-content').innerHTML = '翻到哪句，这里就显示哪句的译文';
        }

        // 查词
        async function lookupWord(word, element, event) {
            event.stopPropagation();
            const cleanWord = word.replace(/[^a-zA-Z]/g, '').toLowerCase();
            if (!cleanWord) return;

            currentWord = cleanWord;

            // 如果已经标记过，则取消标记
            if (lookedWords[cleanWord]) {
                element.classList.remove('looked');
                delete lookedWords[cleanWord];
                localStorage.setItem('lookedWords', JSON.stringify(lookedWords));
                shadowReport({ vocabulary: { lookedWords } });
                return;
            }

            // 标记为已查
            element.classList.add('looked');
            lookedWords[cleanWord] = true;
            localStorage.setItem('lookedWords', JSON.stringify(lookedWords));
            shadowReport({ vocabulary: { lookedWords } });

            const modal = document.getElementById('word-modal');
            document.getElementById('modal-word').textContent = cleanWord;
            document.getElementById('modal-phonetic').textContent = '加载中...';
            document.getElementById('modal-meanings').innerHTML = '<div class="translation-loading">查询中...</div>';
            modal.classList.add('show');

            // 更新生词本按钮状态
            const vocabBtn = document.getElementById('btn-add-vocab');
            vocabBtn.textContent = vocabulary.find(v => v.word === cleanWord) ? '✓ 已收录' : '+ 生词本';
            vocabBtn.disabled = !!vocabulary.find(v => v.word === cleanWord);

            try {
                // 走自家后端而不是直连词典站(2026-09-30)。前端直连
                // api.dictionaryapi.dev 在国内 100% 连不上,查词按钮等于坏的;
                // 挪到服务端后由后端选上游 + 缓存,平板换网络也不影响。
                const res = await fetch(`/api/dict/${encodeURIComponent(cleanWord)}`);
                const data = await res.json().catch(() => null);

                if (data && data.success) {
                    document.getElementById('modal-phonetic').textContent =
                        data.phonetic ? `/${data.phonetic}/` : '';

                    const meanings = data.meanings || [];
                    document.getElementById('modal-meanings').innerHTML = meanings.length
                        ? meanings.map(m => `
                            <div class="word-meaning-item">
                                ${m.part ? `<div class="word-meaning-part">${escapeHtml(m.part)}</div>` : ''}
                                <div class="word-meaning-cn">${escapeHtml(m.cn)}</div>
                            </div>`).join('')
                        : '<div>没查到这个词</div>';
                } else if (data && data.retryable) {
                    // 词典连不上 ≠ 查无此词,两回事,别混成一句「查询失败」
                    document.getElementById('modal-phonetic').textContent = '';
                    document.getElementById('modal-meanings').innerHTML =
                        '<div>词典暂时连不上,检查一下网络再点一次</div>';
                } else {
                    document.getElementById('modal-phonetic').textContent = '';
                    document.getElementById('modal-meanings').innerHTML =
                        `<div>${escapeHtml(data?.error || '没查到这个词')}</div>`;
                }
            } catch (err) {
                document.getElementById('modal-phonetic').textContent = '';
                document.getElementById('modal-meanings').innerHTML = '<div>查询失败,检查一下网络</div>';
            }
        }

        function closeWordModal() {
            document.getElementById('word-modal').classList.remove('show');
        }

        // 发音 (使用微软edge-tts)
        function playPronunciation() {
            if (!currentWord) return;

            // 优先使用微软edge-tts
            fetch('/api/tts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text: currentWord, voice: currentVoice })
            }).then(res => res.json()).then(data => {
                if (data.success) new Audio(data.audio_url).play();
            }).catch(err => {
                // 降级使用浏览器TTS
                if ('speechSynthesis' in window) {
                    speechSynthesis.cancel();
                    const utterance = new SpeechSynthesisUtterance(currentWord);
                    utterance.lang = 'en-US';
                    utterance.rate = 0.9;
                    speechSynthesis.speak(utterance);
                }
            });
        }

        // 生词本
        function addToVocab() {
            if (!currentWord) return;
            if (vocabulary.find(v => v.word === currentWord)) return;

            // 按 .word-meaning-item 逐条读, 别拿两个 class 并行 indexOf ——
            // 渲染时释义用的是 .word-meaning-cn(不是 .word-meaning-def),
            // 按 def 取会全空, 生词本/复习卡就只剩「未找到释义」。
            const meaning = [...document.getElementById('modal-meanings')
                .querySelectorAll('.word-meaning-item')]
                .map(item => {
                    const part = item.querySelector('.word-meaning-part')?.textContent.trim();
                    const cn = item.querySelector('.word-meaning-cn')?.textContent.trim();
                    if (!cn) return '';
                    return part ? `${part} ${cn}; ` : `${cn}; `;
                })
                .join('') || document.getElementById('modal-meanings').textContent.trim();

            // 艾宾浩斯：明天复习
            const tomorrow = new Date();
            tomorrow.setDate(tomorrow.getDate() + 1);

            vocabulary.push({
                word: currentWord,
                meaning: meaning || '未找到释义',
                book: bookData?.book || 'Unknown',
                chapter: bookData?.chapters[currentChapterIndex]?.name || 'Unknown',
                date: new Date().toLocaleDateString(),
                nextReview: tomorrow.toISOString().split('T')[0],
                level: 0
            });

            localStorage.setItem('vocabulary', JSON.stringify(vocabulary));
            shadowReport({ vocabulary: { newWords: vocabulary } });
            updateVocabCount();
            renderVocabList();
            updateReviewReminder();
            updateStats({ wordsLearned: 1 });

            const vocabBtn = document.getElementById('btn-add-vocab');
            vocabBtn.textContent = '✓ 已收录';
            vocabBtn.disabled = true;
        }

        function updateVocabCount() {
            document.getElementById('vocab-count').textContent = `(${vocabulary.length})`;
        }

        function renderVocabList() {
            const list = document.getElementById('vocab-list');
            if (vocabulary.length === 0) {
                list.innerHTML = '<div class="vocab-empty">点击单词加入生词本</div>';
                return;
            }
            list.innerHTML = vocabulary.slice(-10).reverse().map(v => {
                const m = escapeHtml((v.meaning || '').substring(0, 50)) + (v.meaning && v.meaning.length > 50 ? '...' : '');
                return `
                <div class="vocab-item">
                    <div class="vocab-word">${escapeHtml(v.word)}</div>
                    <div class="vocab-meaning">${m}</div>
                </div>
            `;}).join('');
        }

        // ========== 艾宾浩斯复习系统 ==========

        // 获取需要复习的单词
        function getWordsForReview() {
            const today = new Date().toISOString().split('T')[0];
            return vocabulary.filter(v => {
                // 没有复习日期的单词需要复习
                if (!v.nextReview) return true;
                // 复习日期 <= 今天需要复习
                if (v.nextReview <= today) return true;
                return false;
            });
        }

        // 更新复习提醒
        function updateReviewReminder() {
            const toReview = getWordsForReview();
            const badge = document.getElementById('review-badge');
            const count = document.getElementById('review-count');
            const btn = document.getElementById('btn-start-review');

            if (toReview.length > 0) {
                badge.classList.remove('hidden');
                count.textContent = toReview.length;
                btn.style.display = 'block';
            } else {
                badge.classList.add('hidden');
                btn.style.display = 'none';
            }
        }

        // 开始复习
        function startReview() {
            reviewQueue = getWordsForReview();
            if (reviewQueue.length === 0) {
                alert('暂无需要复习的单词！');
                return;
            }
            currentReviewIndex = 0;
            reviewCorrect = 0;
            reviewWrong = 0;
            showReviewCard();
            document.getElementById('review-modal').classList.add('show');
        }

        // 显示复习卡片
        function showReviewCard() {
            if (currentReviewIndex >= reviewQueue.length) {
                showReviewDone();
                return;
            }

            const word = reviewQueue[currentReviewIndex];
            const content = document.getElementById('review-content');
            content.innerHTML = `
                <div class="review-progress">${currentReviewIndex + 1} / ${reviewQueue.length}</div>
                <div class="review-word">${escapeHtml(word.word)}</div>
                <div class="review-meaning">${escapeHtml(word.meaning)}</div>
                <div class="review-buttons">
                    <button class="review-btn wrong" data-action="reviewAnswer" data-arg="false">不认识</button>
                    <button class="review-btn correct" data-action="reviewAnswer" data-arg="true">认识 ✓</button>
                </div>
            `;
        }

        // 复习答题
        function reviewAnswer(correct) {
            const word = reviewQueue[currentReviewIndex];

            if (correct) {
                reviewCorrect++;
                // 答对了，提升复习间隔
                word.level = (word.level || 0) + 1;
                const intervalIndex = Math.min(word.level, REVIEW_INTERVALS.length - 1);
                const days = REVIEW_INTERVALS[intervalIndex];
                const next = new Date();
                next.setDate(next.getDate() + days);
                word.nextReview = next.toISOString().split('T')[0];
            } else {
                reviewWrong++;
                // 答错了，重置间隔
                word.level = 0;
                const next = new Date();
                next.setDate(next.getDate() + 1);
                word.nextReview = next.toISOString().split('T')[0];
            }

            // 保存到 localStorage
            localStorage.setItem('vocabulary', JSON.stringify(vocabulary));
            shadowReport({ vocabulary: { newWords: vocabulary } });

            currentReviewIndex++;
            setTimeout(showReviewCard, 300);
        }

        // 复习完成
        function showReviewDone() {
            const content = document.getElementById('review-content');
            const accuracy = reviewQueue.length > 0 ? Math.round((reviewCorrect / reviewQueue.length) * 100) : 0;

            content.innerHTML = `
                <div class="review-done">
                    <div class="review-done-icon">${accuracy >= 80 ? '<span class="ico ico-trophy ico--xl" aria-hidden="true"></span>' : accuracy >= 50 ? '<span class="ico ico-check ico--xl" aria-hidden="true"></span>' : '<span class="ico ico-spark ico--xl" aria-hidden="true"></span>'}</div>
                    <h3>${accuracy >= 80 ? '太棒了！' : accuracy >= 50 ? '不错！' : '继续加油！'}</h3>
                    <p class="done-sub">本次复习完成</p>
                    <div class="review-stats">
                        <div class="review-stat">
                            <div class="review-stat-value correct">${reviewCorrect}</div>
                            <div>认识</div>
                        </div>
                        <div class="review-stat">
                            <div class="review-stat-value wrong">${reviewWrong}</div>
                            <div>不认识</div>
                        </div>
                    </div>
                    <p class="done-sub">正确率: ${accuracy}%</p>
                    <button class="btn btn-primary done-btn" data-action="closeReviewModal">完成</button>
                </div>
            `;

            // 更新统计
            updateStats({ wordsMastered: reviewCorrect });
            updateReviewReminder();
        }

        // 关闭复习弹窗
        function closeReviewModal() {
            document.getElementById('review-modal').classList.remove('show');
            updateReviewReminder();
            renderVocabList();
        }

        // AR 计算
        function calculateAR() {
            if (!bookData) return;

            let totalWords = 0, totalSentences = 0, uniqueWords = new Set(), totalSyllables = 0;

            bookData.chapters.forEach(ch => {
                ch.sentences.forEach(sent => {
                    const words = sent.split(/\s+/).filter(w => /^[a-zA-Z]+$/.test(w));
                    totalWords += words.length;
                    totalSentences++;
                    words.forEach(w => {
                        uniqueWords.add(w.toLowerCase());
                        totalSyllables += countSyllables(w);
                    });
                });
            });

            const avgWordLength = totalWords > 0 ? (totalSyllables / totalWords) : 0;
            const avgSentenceLength = totalSentences > 0 ? (totalWords / totalSentences) : 0;
            const ar = 4.86 + (0.12 * avgSentenceLength) + (0.05 * avgWordLength);

            document.getElementById('ar-display').textContent = ar.toFixed(1);
            document.getElementById('ar-words').textContent = totalWords;
            document.getElementById('ar-sentences').textContent = totalSentences;
        }

        function countSyllables(word) {
            word = word.toLowerCase();
            if (word.length <= 3) return 1;
            word = word.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '');
            word = word.replace(/^y/, '');
            const matches = word.match(/[aeiouy]{1,2}/g);
            return matches ? matches.length : 1;
        }

        function showARPanel() {
            if (!bookData) return;
            calculateAR();
            document.getElementById('modal-ar-value').textContent = document.getElementById('ar-display').textContent;
            document.getElementById('modal-ar-words').textContent = document.getElementById('ar-words').textContent;
            document.getElementById('modal-ar-sentences').textContent = document.getElementById('ar-sentences').textContent;

            let totalWords = 0, totalSentences = 0, uniqueWords = new Set(), totalSyllables = 0;
            bookData.chapters.forEach(ch => {
                ch.sentences.forEach(sent => {
                    const words = sent.split(/\s+/).filter(w => /^[a-zA-Z]+$/.test(w));
                    totalWords += words.length;
                    totalSentences++;
                    words.forEach(w => {
                        uniqueWords.add(w.toLowerCase());
                        totalSyllables += countSyllables(w);
                    });
                });
            });
            document.getElementById('modal-ar-unique').textContent = uniqueWords.size;
            document.getElementById('modal-ar-avg').textContent = (totalWords > 0 ? (totalSyllables / totalWords) : 0).toFixed(1);

            document.getElementById('ar-modal').classList.add('show');
        }

        function closeARPanel() {
            document.getElementById('ar-modal').classList.remove('show');
        }

        // TTS 播放 (优先使用微软edge-tts，备用浏览器TTS)
        // 使用Web Speech API播放并缓存
        async function playWithCache(text, onEnd) {
            const btn = document.getElementById('btn-play');
            const status = document.getElementById('status-playing');

            // 防双击叠音: 每次调用都生成一个 token, await 后只接受最新的
            const myToken = ++ttsRequestSeq;

            // 1. 优先从缓存读取
            const cachedAudio = await audioCache.getAudio(currentBookId, currentSentenceIndex, text);
            if (myToken !== ttsRequestSeq) return;  // 已被新调用覆盖, 丢弃
            if (cachedAudio) {
                if (audioElement) audioElement.pause();
                if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
                currentAudioUrl = URL.createObjectURL(cachedAudio);
                audioElement = new Audio(currentAudioUrl);
                isPlaying = true;

                audioElement.onended = () => {
                    isPlaying = false;
                    btn.disabled = false;
                    btn.classList.remove('playing');
                    setReadAloudLabel(false);
                    status.classList.add('hidden');
                    if (onEnd) onEnd();
                    // 自动缓存下一句
                    cacheNextSentence();
                };
                audioElement.onerror = () => {
                    // 缓存失效，使用Web Speech API
                    playWithWebSpeech(text, onEnd);
                };
                audioElement.play();
                return;
            }

            // 2. 缓存没有 —— 先问服务端要一段高质量音频。
            //
            // 这一步是「读一句」听起来自不自然的关键:早先阅读器**从不**
            // 调服务端,直接用平板的 speechSynthesis,所以家长在家长页
            // 配了再好的引擎,核心朗读功能也还是那把机械音。
            // 现在服务端有引擎时优先用服务端的,失败才退回设备语音。
            if (serverSynthesis) {
                const played = await playWithServerTTS(text, onEnd);
                if (played) return;
                if (myToken !== ttsRequestSeq) return;   // 已被新调用覆盖
            }

            // 3. 都没有 —— 用设备自带语音(离线时的兜底)
            playWithWebSpeech(text, onEnd);
        }

        // 向服务端要一段音频并播放。返回 true = 已经安排上播放了。
        async function playWithServerTTS(text, onEnd) {
            const btn = document.getElementById('btn-play');
            const status = document.getElementById('status-playing');
            const myToken = ++ttsRequestSeq;
            try {
                const res = await fetch('/api/tts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text, voice: voiceForRequest() })
                });
                const data = await res.json();
                if (myToken !== ttsRequestSeq) return true;
                if (data.use_device_voice) {
                    // 服务端说「该用平板自带语音」(家长选了 device 模式)
                    serverSynthesis = false;
                    return false;
                }
                if (!data.success || !data.audio_url) return false;

                if (audioElement) audioElement.pause();
                if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
                currentAudioUrl = data.audio_url;
                audioElement = new Audio(currentAudioUrl);
                isPlaying = true;

                audioElement.onended = () => {
                    isPlaying = false;
                    btn.disabled = false;
                    btn.classList.remove('playing');
                    setReadAloudLabel(false);
                    status.classList.add('hidden');
                    if (onEnd) onEnd();
                    cacheNextSentence();
                };
                audioElement.onerror = () => {
                    // 音频文件坏了 —— 退回设备语音,别让孩子卡在「正在朗读…」
                    audioElement = null;
                    if (myToken !== ttsRequestSeq) return;
                    playWithWebSpeech(text, onEnd);
                };
                audioElement.play().catch(() => {
                    if (myToken !== ttsRequestSeq) return;
                    playWithWebSpeech(text, onEnd);
                });
                return true;
            } catch (e) {
                console.warn('服务端 TTS 失败,改用设备语音:', e);
                return false;
            }
        }

        // 挑一个最好的英文音色。
        //
        // 原来只是 `voices.find(v => v.lang.startsWith('en'))` —— 拿到的
        // 往往是列表里第一个,可能是个很糙的音色。系统里装了
        // "Enhanced / Premium / Natural / Siri" 这类高质量音色的,
        // 应该优先用它们;没有再退到普通 en-US。
        function pickEnglishVoice() {
            const voices = speechSynthesis.getVoices() || [];
            const en = voices.filter(v => (v.lang || '').replace('_', '-').toLowerCase().startsWith('en'));
            if (!en.length) return null;
            const score = (v) => {
                const name = (v.name || '').toLowerCase();
                const local = v.localService ? 1 : 0;
                if (/siri|natural|neural/.test(name)) return 100 + local;
                if (/premium/.test(name)) return 90 + local;
                if (/enhanced/.test(name)) return 80 + local;
                if (/samantha|alex|ava|serena|allison|karen|daniel|moira/.test(name)) return 70 + local;
                return 50 + local;
            };
            const best = en.slice().sort((a, b) => score(b) - score(a))[0];
            return best || en[0];
        }

        // 使用Web Speech API播放
        function playWithWebSpeech(text, onEnd) {
            const btn = document.getElementById('btn-play');
            const status = document.getElementById('status-playing');

            if (!('speechSynthesis' in window)) {
                btn.disabled = false;
                    btn.classList.remove('playing');
                    setReadAloudLabel(false);
                status.classList.add('hidden');
                return;
            }

            speechSynthesis.cancel();

            const voice = pickEnglishVoice();

            const utterance = new SpeechSynthesisUtterance(text);
            utterance.lang = 'en-US';
            // 0.85:刚开始学英语的孩子,标准语速偏快。慢一点更容易跟读。
            utterance.rate = 0.85;
            utterance.voice = voice;

            utterance.onend = () => {
                isPlaying = false;
                btn.disabled = false;
                    btn.classList.remove('playing');
                    setReadAloudLabel(false);
                status.classList.add('hidden');
                if (onEnd) onEnd();
                // 缓存这句
                cacheCurrentSentence();
                // 自动缓存下一句
                cacheNextSentence();
            };

            utterance.onerror = () => {
                isPlaying = false;
                btn.disabled = false;
                    btn.classList.remove('playing');
                    setReadAloudLabel(false);
                status.classList.add('hidden');
            };

            speechSynthesis.speak(utterance);
            isPlaying = true;
        }

        function setReadAloudLabel(playing) {
            const icon = document.getElementById('play-icon');
            const label = document.querySelector('.read-aloud-text');
            // 图标是 <span class="ico ico-speaker"> 这种 mask 元素,
            // 这里只能换 class —— 直接写 textContent 会把图标整个抹掉。
            if (icon) {
                icon.classList.toggle('ico-speaker', !playing);
                icon.classList.toggle('ico-stop', playing);
            }
            // 空闲时固定叫「读一句」,不叫「朗读」——
            // 按钮说的是「按一下会做什么」,孩子看一眼就知道下一步。
            if (label) label.textContent = playing ? '停止' : '读一句';
        }

        // 朗读当前句。读完自动把游标推到下一句(不自动播)——
        // 这样「按一下读一句、再按一下读下一句」天然成立,孩子跟读时
        // 一句一句来,不会突然被下一句的声音打断思考时间。
        let readAloneMode = false;   // 连续朗读:读完自动接下一句

        async function playCurrentSentence(opts) {
            if (!sentences || sentences.length === 0) return;
            const options = opts || {};

            const text = sentences[currentSentenceIndex];
            if (!text) return;
            const btn = document.getElementById('btn-play');
            const status = document.getElementById('status-playing');

            btn.disabled = true;
            btn.classList.add('playing');
            setReadAloudLabel(true);
            status.classList.remove('hidden');

            // 滚动到当前句子
            scrollToCurrentSentence();
            highlightSpeakingSentence(currentSentenceIndex);

            // 读完之后的动作:把游标推到下一句。
            // 返回 false = 已经是最后一句了,没有下一句可推。
            const advance = () => {
                if (currentSentenceIndex < sentences.length - 1) {
                    currentSentenceIndex++;
                    updateDisplay();
                    scrollToCurrentSentence();
                    return true;
                }
                // 读完最后一句:停,不再循环
                readAloneMode = false;
                setReadAloneLabel(false);
                return false;
            };

            await playWithCache(text, () => {
                highlightSpeakingSentence(-1);
                if (options.stay) return;      // 点某句单独听,不推进
                if (readAloneMode) {
                    // 连续朗读:先把游标推到下一句,再接着读。
                    // 少了这一步,playCurrentSentence 会用同一个
                    // currentSentenceIndex 再读一遍 —— 听起来就是
                    // 「连续朗读」在原地复读同一句,永远读不到下一句。
                    if (!advance()) return;
                    playCurrentSentence({ stay: false });
                } else {
                    advance();                 // 只推进游标,等下一次按键
                }
            });
        }

        // 点句子:读这一句。原来是 jumpTo(只挪游标),孩子的直觉是
        // 「点哪句就读哪句」,而点单词才是查词 —— 两者必须分开。
        async function readSentenceAt(index) {
            const i = parseInt(index, 10);
            if (Number.isNaN(i) || i < 0 || i >= sentences.length) return;
            stopSpeaking();
            currentSentenceIndex = i;
            updateDisplay();
            await playCurrentSentence({ stay: true });
        }

        function stopSpeaking() {
            readAloneMode = false;
            setReadAloneLabel(false);
            highlightSpeakingSentence(-1);
            ttsRequestSeq++;               // 让在途的 playWithCache 自行作废
            if (audioElement) { try { audioElement.pause(); } catch (e) {} }
            if (window.speechSynthesis) window.speechSynthesis.cancel();
            isPlaying = false;
            const btn = document.getElementById('btn-play');
            if (btn) {
                btn.disabled = false;
                btn.classList.remove('playing');
                setReadAloudLabel(false);
            }
            const status = document.getElementById('status-playing');
            if (status) status.classList.add('hidden');
        }

        // 正在朗读的那一句加一层视觉标记,孩子能一眼看到「现在在读哪句」
        function highlightSpeakingSentence(index) {
            document.querySelectorAll('.sentence-item.speaking')
                .forEach(el => el.classList.remove('speaking'));
            if (index < 0) return;
            const el = document.getElementById('sentence-' + index);
            if (el) el.classList.add('speaking');
        }

        // 底栏「朗读」按钮的入口。dispatcher 会把 (el, ev) 传进来,
        // 而 playCurrentSentence 的第一个参数是 opts —— 走一层包装,
        // 免得把 DOM 元素当 opts 用。
        function readCurrent() {
            playCurrentSentence({ stay: false });
        }

        // 连续朗读开关:开了就自己往下读,不用一句一句按
        function toggleReadAlone() {
            readAloneMode = !readAloneMode;
            setReadAloneLabel(readAloneMode);
            if (!readAloneMode) { stopSpeaking(); return; }
            if (!isPlaying) playCurrentSentence({ stay: false });
        }

        function setReadAloneLabel(on) {
            document.querySelectorAll('[data-action="toggleReadAlone"]')
                .forEach(b => {
                    b.classList.toggle('active', !!on);
                    b.setAttribute('aria-pressed', on ? 'true' : 'false');
                    const t = b.querySelector('.read-alone-text');
                    if (t) t.textContent = on ? '停止连读' : '连续朗读';
                });
        }


        // 缓存当前句子
        async function cacheCurrentSentence() {
            if (!sentences || !currentBookId || !serverSynthesis) return;
            const text = sentences[currentSentenceIndex];
            if (!text || text.length > 500) return;

            // 检查是否已缓存
            const existing = await audioCache.getAudio(currentBookId, currentSentenceIndex, text);
            if (existing) return;

            // 使用Web Speech API生成音频并缓存
            if ('speechSynthesis' in window) {
                const voices = speechSynthesis.getVoices();
                const voice = voices.find(v => v.lang.startsWith('en')) || voices[0];

                // 创建MediaStreamDestination来录制
                const utterance = new SpeechSynthesisUtterance(text);
                utterance.lang = 'en-US';
                utterance.rate = 0.9;
                utterance.voice = voice;

                // 由于Web Speech API不提供音频数据，我们使用服务器TTS
                try {
                    const res = await fetch('/api/tts', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ text, voice: voiceForRequest() })
                    });
                    const data = await res.json();
                    if (data.success && data.audio_url) {
                        // 下载音频并保存到IndexedDB
                        const audioRes = await fetch(data.audio_url);
                        const audioBlob = await audioRes.blob();
                        await audioCache.saveAudio(currentBookId, currentSentenceIndex, text, audioBlob);
                        updateCacheProgressUI();
                    }
                } catch (e) {
                    console.log('Cache failed:', e);
                }
            }
        }

        // 缓存下一句（后台）
        async function cacheNextSentence() {
            if (!sentences || !currentBookId || !serverSynthesis) return;
            const nextIndex = currentSentenceIndex + 1;
            if (nextIndex >= sentences.length) return;

            const text = sentences[nextIndex];
            if (!text || text.length > 500) return;

            // 检查是否已缓存
            const existing = await audioCache.getAudio(currentBookId, nextIndex, text);
            if (existing) return;

            // 后台缓存下一句
            setTimeout(async () => {
                try {
                    const res = await fetch('/api/tts', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ text, voice: voiceForRequest() })
                    });
                    const data = await res.json();
                    if (data.success && data.audio_url) {
                        const audioRes = await fetch(data.audio_url);
                        const audioBlob = await audioRes.blob();
                        await audioCache.saveAudio(currentBookId, nextIndex, text, audioBlob);
                        updateCacheProgressUI();
                    }
                } catch (e) {}
            }, 100);
        }

        // 更新缓存进度UI
        async function updateCacheProgressUI() {
            if (!currentBookId) return;
            const progress = await audioCache.getBookProgress(currentBookId);
            const badge = document.getElementById(`cache-badge-${currentBookId}`);
            if (badge && progress.total > 0) {
                badge.innerHTML = `<span class="ico ico-speaker" aria-hidden="true"></span>${progress.cached}/${progress.total}`;
                badge.style.display = progress.cached > 0 ? 'inline-block' : 'none';
            }
        }

        // 导入书籍 - 绑定文件输入
        document.getElementById('import-file').addEventListener('change', (e) => {
            // ⚠️ 必须先把 FileList 拷出来再清 value。
            // 清空 input.value 会连带把 FileList 清空,而 importBooks 是
            // async 的 —— 它要等到第一个 await 之后才用 files,那时候
            // 拿到的已经是空列表,于是「什么也没导」,而且不报错。
            const files = Array.from(e.target.files || []);
            e.target.value = '';
            importBooks(files);
        });

        // 文件夹导入:一次把一个文件夹里的书都导进来
        const folderInput = document.getElementById('import-folder-input');
        if (folderInput) {
            folderInput.addEventListener('change', (e) => {
                const files = Array.from(e.target.files || []);
                e.target.value = '';
                importBooks(files);
            });
        }

        // ===== 导入书籍 =====
        // 入口常驻在书架标题行右边(见 index.html .shelf-head),
        // 不再藏在「只有家长登录后才出现」的那张卡里。

        const IMPORT_SUPPORTED = 'EPUB / PDF / TXT / Word / MOBI';
        const IMPORT_EXTS = /\.(epub|pdf|txt|text|md|markdown|html|htm|docx|mobi|azw|azw3|prc)$/i;
        let pendingImportFiles = null;   // 验完密码后要导入的文件

        // 入口常驻,但导入要鉴权。已登录就直接开文件选择器;
        // 没登录就在这个页面里问密码 —— 别把人踢到 /parent 再自己找回来。
        // (parentAuthed / refreshParentAuth 是本页已有的,别重复定义)
        async function shelfImport() {
            const input = document.getElementById('import-file');
            if (!input) return;
            await refreshParentAuth();
            if (parentAuthed) {
                input.click();
                return;
            }
            openImportPin(() => input.click());
        }

        function openImportPin(onSuccess) {
            const modal = document.getElementById('import-pin-modal');
            const input = document.getElementById('import-pin-input');
            const err = document.getElementById('import-pin-error');
            if (!modal) { if (onSuccess) onSuccess(); return; }
            pendingImportFiles = onSuccess;
            if (err) err.textContent = '';
            if (input) { input.value = ''; }
            modal.hidden = false;
            if (input) setTimeout(() => input.focus(), 40);
        }

        function closeImportPin() {
            const modal = document.getElementById('import-pin-modal');
            if (modal) modal.hidden = true;
            pendingImportFiles = null;
        }

        async function submitImportPin() {
            const input = document.getElementById('import-pin-input');
            const err = document.getElementById('import-pin-error');
            const pin = (input && input.value || '').trim();
            if (!/^\d{4}$/.test(pin)) {
                if (err) err.textContent = '请输入 4 位数字密码';
                return;
            }
            try {
                const r = await fetch('/api/parent/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify({ pin })
                });
                const j = await r.json();
                if (j.success) {
                    const cb = pendingImportFiles;
                    closeImportPin();
                    parentAuthed = true;      // 网格里的「导入新书」卡这时才出现
                    if (cb) cb();
                } else {
                    if (err) {
                        err.textContent = j.error || '密码不对';
                        if (j.remaining) err.textContent += `（还可以试 ${j.remaining} 次）`;
                    }
                    if (input) input.value = '';
                }
            } catch (e) {
                if (err) err.textContent = '连不上服务器,请检查服务是否在运行';
            }
        }

        // ===== 目录预览 =====
        // 一本书 24 章,家长往往只想导其中几章(版权页、目录、试读不要)。
        // 预览一次拿到目录,导入时按勾选挑 —— 文件不用传两遍
        // (预览时服务端已经把文件暂存了,导入带 token 就行)。
        let previewState = null;   // {token, chapters:[{index,name,sentences,checked}]}

        async function shelfImportFolder() {
            const input = document.getElementById('import-folder-input');
            if (!input) return;
            await refreshParentAuth();
            if (parentAuthed) { input.click(); return; }
            openImportPin(() => input.click());
        }

        // 预览单本书,返回 {token, chapters}
        async function previewBook(file) {
            const formData = new FormData();
            formData.append('file', file);
            formData.append('preview', 'true');
            const res = await fetch('/api/book/import', {
                method: 'POST', body: formData, credentials: 'same-origin'
            });
            let data = {};
            try { data = await res.json(); } catch (e) { /* 非 JSON 响应 */ }
            if (res.status === 401) {
                // 会话过期 —— 交给调用方弹密码框,输完重来
                return { needAuth: true };
            }
            if (!data.success) {
                return { error: data.error || `HTTP ${res.status}` };
            }
            return {
                token: data.token,
                chapters: data.chapters || [],
                title: data.title,
                author: data.author,
            };
        }

        function openImportPreview(info, file) {
            previewState = {
                token: info.token,
                file,
                chapters: (info.chapters || []).map(c => ({
                    index: c.index,
                    name: c.name,
                    sentences: c.sentences,
                    checked: true,
                })),
            };
            const modal = document.getElementById('import-preview-modal');
            const title = document.getElementById('import-preview-title');
            const meta = document.getElementById('import-preview-meta');
            const list = document.getElementById('import-preview-list');
            if (!modal) return;
            title.textContent = info.title || file.name;
            const totalSent = (info.chapters || []).reduce((a, c) => a + (c.sentences || 0), 0);
            meta.textContent = [info.author, `${(info.chapters || []).length} 章`, `${totalSent} 句`]
                .filter(Boolean).join(' · ');
            list.innerHTML = '';
            previewState.chapters.forEach(c => {
                const li = document.createElement('li');
                li.className = 'ip-chapter';
                const box = document.createElement('input');
                box.type = 'checkbox';
                box.checked = c.checked;
                box.dataset.index = String(c.index);
                box.addEventListener('change', () => {
                    c.checked = box.checked;
                    updateImportPreviewCount();
                });
                const label = document.createElement('label');
                label.appendChild(box);
                const name = document.createElement('span');
                name.className = 'ip-chapter-name';
                name.textContent = c.name;
                const cnt = document.createElement('span');
                cnt.className = 'ip-chapter-count';
                cnt.textContent = `${c.sentences} 句`;
                label.appendChild(name);
                label.appendChild(cnt);
                li.appendChild(label);
                list.appendChild(li);
            });
            updateImportPreviewCount();
            modal.hidden = false;
        }

        function updateImportPreviewCount() {
            const el = document.getElementById('import-preview-count');
            const btn = document.getElementById('import-preview-confirm');
            if (!previewState) return;
            const n = previewState.chapters.filter(c => c.checked).length;
            const sents = previewState.chapters.filter(c => c.checked)
                .reduce((a, c) => a + (c.sentences || 0), 0);
            if (el) el.textContent = `已选 ${n} 章 · ${sents} 句`;
            if (btn) btn.textContent = n ? `导入选中的 ${n} 章` : '不导入';
        }

        function closeImportPreview() {
            const modal = document.getElementById('import-preview-modal');
            if (modal) modal.hidden = true;
            previewState = null;
        }

        function importPreviewSelect(mode) {
            if (!previewState) return;
            previewState.chapters.forEach(c => {
                c.checked = mode === 'all' ? true
                    : mode === 'none' ? false : !c.checked;
            });
            document.querySelectorAll('#import-preview-list input[type=checkbox]').forEach(box => {
                const c = previewState.chapters.find(x => x.index === Number(box.dataset.index));
                if (c) box.checked = c.checked;
            });
            updateImportPreviewCount();
        }

        async function confirmImportPreview() {
            if (!previewState) return;
            const picked = previewState.chapters.filter(c => c.checked).map(c => c.index);
            const { token, file } = previewState;
            closeImportPreview();
            if (!picked.length) {
                showToast('一章都没选,这本书就不导入了');
                return;
            }
            await importOneWithToken(token, picked, file);
        }

        // 批量导入:一本一本来,每本的结果都写进进度面板。
        // 原来是一串 alert() —— 一次选 10 本就是 10 个弹窗,
        // 而且第一个失败就把后面的全打断了。
        async function importBooks(files) {
            let list = Array.from(files || []);
            if (!list.length) return;
            // 文件夹里混着图片、说明文档之类,只留认得的格式
            const before = list.length;
            list = list.filter(f => IMPORT_EXTS.test(f.name || ''));
            if (!list.length) {
                showToast('这些文件里没有能导入的格式(支持 EPUB / PDF / TXT / Word / MOBI)');
                return;
            }
            const panel = document.getElementById('import-progress');
            const head = document.getElementById('import-progress-head');
            const ul = document.getElementById('import-progress-list');

            // 只选了一本 → 先给看目录,让家长挑要哪几章
            // (进度面板等真的开始导了再显示,预览时后面挂一个空面板很乱)
            if (list.length === 1) {
                const info = await previewBook(list[0]);
                if (info.needAuth) {
                    // 会话过期:弹密码框,输完连预览一起重来
                    closeImportProgress();
                    openImportPin(() => importBooks(list));
                    return;
                }
                if (info.error) {
                    addImportRow(ul, list[0].name, 'fail', info.error);
                    if (head) head.textContent = '导入失败';
                    return;
                }
                openImportPreview(info, list[0]);
                return;
            }

            if (panel && ul) {
                ul.innerHTML = '';
                if (head) head.textContent = `正在导入 ${list.length} 本…`;
                panel.hidden = false;
            }

            let okCount = 0;
            const failed = [];
            for (let i = 0; i < list.length; i++) {
                const file = list[i];
                if (head) head.textContent = `正在导入 ${i + 1}/${list.length} · ${file.name}`;
                const r = await importOne(file);
                if (r.ok) {
                    okCount++;
                    addImportRow(ul, file.name, 'ok', `${r.chapters} 章 · ${r.sentences} 句`);
                } else if (r.needAuth) {
                    // 会话过期了(或者家长在另一台设备上登出)。
                    // 别让用户重新选一遍文件 —— 弹密码框,输完接着导。
                    closeImportProgress();
                    openImportPin(() => importBooks(list));
                    return;
                } else {
                    failed.push(`${file.name} —— ${r.error}`);
                    addImportRow(ul, file.name, 'fail', r.error);
                }
            }
            if (head) {
                head.textContent = failed.length
                    ? `导入完成:${okCount} 本成功,${failed.length} 本失败`
                    : `导入完成:${okCount} 本都进书架了`;
            }
            loadBookList();
        }

        function addImportRow(ul, name, kind, meta) {
            if (!ul) return;
            const li = document.createElement('li');
            li.className = 'ip-item ip-item--' + kind;
            const icon = document.createElement('span');
            icon.className = 'ico ' + (kind === 'ok' ? 'ico-check' : 'ico-close');
            icon.setAttribute('aria-hidden', 'true');
            const nameEl = document.createElement('span');
            nameEl.className = 'ip-name';
            nameEl.textContent = name;
            const metaEl = document.createElement('span');
            metaEl.className = 'ip-meta';
            metaEl.textContent = meta || '';
            li.append(icon, nameEl, metaEl);
            ul.appendChild(li);
        }

        function closeImportProgress() {
            const panel = document.getElementById('import-progress');
            if (panel) panel.hidden = true;
        }

        // 用预览时拿到的 token 导入(文件已在服务端暂存,不用再传)
        async function importOneWithToken(token, chapters, file) {
            const panel = document.getElementById('import-progress');
            const head = document.getElementById('import-progress-head');
            const ul = document.getElementById('import-progress-list');
            if (panel && ul) {
                ul.innerHTML = '';
                if (head) head.textContent = `正在导入 ${file ? file.name : ''}…`;
                panel.hidden = false;
            }
            try {
                const res = await fetch('/api/book/import', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify({ token, chapters })
                });
                const data = await res.json();
                if (data.success) {
                    addImportRow(ul, file ? file.name : data.book_title, 'ok',
                        `${data.total_chapters} 章 · ${data.total_sentences} 句`);
                    if (head) head.textContent = '导入完成';
                    loadBookList();
                    return true;
                }
                addImportRow(ul, file ? file.name : '', 'fail', data.error || `HTTP ${res.status}`);
                if (head) head.textContent = '导入失败';
                return false;
            } catch (e) {
                addImportRow(ul, file ? file.name : '', 'fail', '网络错误,连不上服务器');
                return false;
            }
        }

        // 单本导入。返回 {ok, chapters, sentences} 或 {ok:false, error}
        async function importOne(file) {
            const formData = new FormData();
            formData.append('file', file);
            try {
                const res = await fetch('/api/book/import', { method: 'POST', body: formData });
                const data = await res.json();
                if (data.success) {
                    return {
                        ok: true,
                        chapters: data.total_chapters || 0,
                        sentences: data.total_sentences || 0
                    };
                }
                let msg = data.error || `HTTP ${res.status}`;
                if (res.status === 409) msg = '已经有一本同名书了,改个文件名再试';
                else if (res.status === 401) msg = '需要家长密码';
                else if (res.status === 413) msg = '文件太大了';
                return { ok: false, error: msg, needAuth: res.status === 401 };
            } catch (err) {
                return { ok: false, error: '网络错误,连不上服务器' };
            }
        }

        // 删除书籍
        async function deleteBook(bookId, bookTitle) {
            if (!confirm(`确定删除《${bookTitle}》？`)) return;

            try {
                await fetch(`/api/book/${bookId}`, { method: 'DELETE' });
                loadBookList();
            } catch (err) {
                alert('删除失败');
            }
        }

        // R24: 初版是「一屏只放 3 句」,设计稿的阅读区是「当前页的大字号英文」。
        // 2026-09-30 改成动态:由「书的蓝思值 - 孩子的蓝思值」决定,见 applyReadingDensity。
        // focus = 3~5 句大字号聚焦(初级);book = 7~10 句连续小字(高段位)。

        // 当前页的第一句在全书里的下标。
        // 用整除而不是「从当前句起往后取」:后者每翻一句整屏文字都会往上挪,
        // 眼睛要重新找位置;整除让文字只在翻页时才动。
        function pageStartIndex(current) {
            return Math.floor(current / sentencesPerPage) * sentencesPerPage;
        }

        let lastCursor = null;
        function updateDisplay(persist = true) {
            // 翻页会跨章,当前章必须先按游标重算,章名/目录高亮才对得上
            updateChapterChrome();
            const container = document.getElementById('sentence-display');
            const start = pageStartIndex(currentSentenceIndex);
            let html = '';
            for (let i = start; i < Math.min(start + sentencesPerPage, sentences.length); i++) {
                html += formatSentence(sentences[i], i);
            }
            container.innerHTML = html;

            // 更新进度。顶栏右侧 N / M 就是「孩子第一眼要知道读到哪了」。
            const total = sentences.length;
            const current = currentSentenceIndex + 1;
            const percent = total > 0 ? Math.round((currentSentenceIndex / total) * 100) : 0;
            document.getElementById('progress-fill').style.width = percent + '%';
            document.getElementById('reader-pos').textContent = `${current} / ${total}`;
            const chEl = document.getElementById('reader-chapter');
            if (chEl) {
                const ch = (bookData && bookData.chapters || [])[currentChapterIndex];
                chEl.textContent = ch ? (ch.name || ch.title || '') : '';
            }
            updatePageButtons();
            updateSentenceButtons();
            const cursor = currentBookId + ':' + currentSentenceIndex;
            if (lastCursor !== cursor) {
                lastCursor = cursor;
                document.getElementById('score-display').style.display = 'none';
                document.getElementById('transcription-result').style.display = 'none';
                hidePronunciationDetail();
                if (persist) scheduleProgressSave();
            }
        }

        // R22: 上报阅读位置。书架页的「继续读」卡片靠这个数据,
        // 之前只有跟读页在写,主阅读器不写,书架永远显示「未开始」。
        // 翻句很频繁 → debounce,静默失败不打断阅读。
        let _progressSaveTimer = null;
        let pendingProgress = null;
        function scheduleProgressSave() {
            if (!currentBookId || !sentences.length) return;
            clearTimeout(_progressSaveTimer);
            const ci = chapterIndexOf(currentSentenceIndex);
            const offset = currentSentenceIndex - chapterStarts[ci];
            pendingProgress = { bookId: currentBookId, chapterIdx: ci, sentenceIdx: offset };
            shelfProgress[currentBookId] = {chapter_idx: ci, sentence_idx: offset, last_open_ts: Date.now()};
            _progressSaveTimer = setTimeout(flushProgress, 800);
        }

        function flushProgress() {
            clearTimeout(_progressSaveTimer);
            if (!pendingProgress) return;
            const snapshot = pendingProgress;
            pendingProgress = null;
            return learningFetch('/api/progress', {
                method: 'POST', keepalive: true,
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(snapshot),
            }).catch(() => {});
        }
        window.addEventListener('pagehide', flushProgress);

        // 格式化句子
        function formatSentence(sent, index) {
            if (!sent) return '';
            let className = 'sentence-item';
            if (index < currentSentenceIndex) className += ' read';
            if (index === currentSentenceIndex) className += ' active';

            const words = sent.split(/(\s+)/);
            const processedWords = words.map(w => {
                if (/^[a-zA-Z][a-zA-Z'\-.,!?;:"']*$/.test(w)) {
                    const cleanW = w.replace(/[^a-zA-Z]/g, '').toLowerCase();
                    const isLooked = lookedWords[cleanW];
                    const safeW = w.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
                    return `<span class="word-inline ${isLooked ? 'looked' : ''}" data-action="lookupWord" data-arg="${safeW}" >${w}</span>`;
                }
                return w;
            }).join('');

            // 句子本身:点一下就读这一句(孩子的直觉)。
            // 单个词是 data-action="lookupWord" 查词,两者不冲突 ——
            // 点词先触发查词,不冒泡到句子。
            return `<span class="${className}" id="sentence-${index}" data-action="readSentenceAt" data-arg="${index}">${processedWords} </span>`;
        }

        // 滚动到当前句子（朗读时）
        function scrollToCurrentSentence() {
            const activeEl = document.querySelector('.sentence-item.active');
            if (activeEl) {
                activeEl.scrollIntoView({
                    behavior: 'smooth',
                    block: 'center',
                    inline: 'nearest'
                });
            }
        }

        // 键盘快捷键
        // ← → 走句子,不是走整页(2026-09-30 改)。之前 ← → 直接跳一整屏,
        // 想重读上一句就得连按三次往回翻,越读越累。
        // 现在一句一句挪;由于 sentences 是全书连续的一条流,走到本页最后一句
        // 再按 →,游标越过 pageStartIndex 的边界,页面自然就翻了 —— 不用专门判断。
        // 整页翻页交给底栏那两个按钮,那里写的就是「上一页 / 下一页」。
        document.addEventListener('keydown', (e) => {
            if (document.getElementById('reader-page').classList.contains('active')) {
                if (e.key === 'ArrowLeft') {
                    prevSentence();
                }
                else if (e.key === 'ArrowRight') {
                    nextSentence();
                }
                else if (e.key === 'PageUp') {
                    e.preventDefault();
                    prevPage();
                }
                else if (e.key === 'PageDown') {
                    e.preventDefault();
                    nextPage();
                }
                else if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    playCurrentSentence();
                }
                else if (e.key === 'Escape') {
                    closeWordModal();
                    closeARPanel();
                }
            }
        });

        // 窗口大小变化时重新渲染
        window.addEventListener('resize', () => {
            if (bookData && sentences.length > 0) {
                updateDisplay();
            }
        });

        // 点击弹窗外部关闭
        document.getElementById('word-modal').addEventListener('click', (e) => {
            if (e.target.id === 'word-modal') closeWordModal();
        });

        // ========== 跟读评分功能(走本地 ASR) ==========
        // R21: 不再用浏览器 SpeechRecognition ——
        //  ① 那个 API 把音频发到 Google 云端,和「孩子的录音不上传云端」直接矛盾;
        //  ② 国内访问不到它的识别服务,结果永远等不到 →「读了没什么反应」;
        //  ③ Safari / iPad 根本没有这个 API。
        // 现在统一走本地 faster-whisper(/api/recording/feedback),
        // 和 /tutor 页同一条链路,并把音素级归因也带回来。

        let audioContext = null;
        let analyser = null;
        let audioStream = null;
        let recordingTimer = null;

        // 切换阅读/跟读模式
        function setMode(mode) {
            currentMode = mode;
            document.getElementById('mode-read').classList.toggle('active', mode === 'read');
            document.getElementById('mode-shadow').classList.toggle('active', mode === 'shadow');
            if (mode === 'read') {
                setRecordHint('阅读模式下跳过评分');
            } else {
                setRecordHint('点击麦克风,录音跟读');
            }
            document.getElementById('score-display').style.display = 'none';
            hidePronunciationDetail();
        }

        // 提示条统一出口。warn 状态让家长一眼看出是「用不了」而不是「还没读」
        function setRecordHint(text, kind) {
            const el = document.getElementById('record-hint');
            if (!el) return;
            el.textContent = text;
            el.classList.toggle('record-hint--warn', kind === 'warn');
        }

        // 切换录音
        async function toggleRecord() {
            if (isRecording) {
                stopRecording();
            } else {
                await startRecording();
            }
        }

        // 开始录音
        async function startRecording() {
            // 第一道门:浏览器给不给麦克风。
            // 非安全上下文(局域网 IP 直连 http)下 navigator.mediaDevices
            // 整个是 undefined,以前这里只留一句「无法访问麦克风」,
            // 表现就是「点了没反应」。现在把原因和下一步都讲清楚。
            // 这一步要放在句子检查前面 —— 就算这页还没加载书,
            // 家长也得先知道「为什么按了没反应」。
            const st = (window.MicGuard && MicGuard.status()) || { ok: true, message: '' };
            if (!st.ok) {
                console.warn('麦克风不可用:', st.detail);
                setRecordHint(st.message, 'warn');
                return;
            }

            if (!sentences || sentences.length === 0) {
                setRecordHint('这页还没加载句子,先打开一本书', 'warn');
                return;
            }

            const attempt = {
                id: ++recordingId, book: currentBookId, index: currentSentenceIndex,
                sentence: sentences[currentSentenceIndex], request: openRequest, chunks: [],
            };
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
                if (!currentAttempt(attempt)) {
                    stream.getTracks().forEach(t => t.stop());
                    return;
                }
                audioStream = stream;
            } catch (err) {
                console.error('麦克风错误:', err);
                setRecordHint(
                    window.MicGuard ? MicGuard.describeError(err)
                                    : '打不开麦克风:' + ((err && err.message) || err),
                    'warn');
                return;
            }

            // 声波可视化(拿不到 AudioContext 也不影响录音)
            try {
                audioContext = new (window.AudioContext || window.webkitAudioContext)();
                analyser = audioContext.createAnalyser();
                audioContext.createMediaStreamSource(audioStream).connect(analyser);
                analyser.fftSize = 256;
            } catch (e) {
                console.warn('可视化不可用(不影响录音):', e);
            }

            mediaRecorder = new MediaRecorder(audioStream);
            attempt.mime = mediaRecorder.mimeType;
            mediaRecorder.ondataavailable = (e) => {
                if (e.data && e.data.size) attempt.chunks.push(e.data);
            };
            mediaRecorder.onstop = () => processRecording(attempt);
            mediaRecorder.start();

            isRecording = true;
            document.getElementById('btn-record').classList.add('recording');
            document.getElementById('btn-record').innerHTML = '<span class="ico ico-stop" aria-hidden="true"></span>';
            setRecordHint('正在听,请跟读…');

            // 先放参考音,孩子听着读
            playReferenceAudio();

            // 最多录 20 秒,免得忘了停一直占着麦克风
            recordingTimer = setTimeout(() => {
                if (isRecording) stopRecording();
            }, 20000);
        }

        // 停止录音
        function stopRecording() {
            isRecording = false;
            document.getElementById('btn-record').classList.remove('recording');
            document.getElementById('btn-record').innerHTML = '<span class="ico ico-mic" aria-hidden="true"></span>';

            if (recordingTimer) {
                clearTimeout(recordingTimer);
                recordingTimer = null;
            }
            if (mediaRecorder && mediaRecorder.state !== 'inactive') {
                try { mediaRecorder.stop(); } catch (e) { /* 已经停了 */ }
            }
            if (audioStream) {
                audioStream.getTracks().forEach(track => track.stop());
                audioStream = null;
            }
            if (audioContext) {
                try { audioContext.close(); } catch (e) { /* ignore */ }
                audioContext = null;
            }
        }

        // 播放参考音频
        async function playReferenceAudio() {
            if (!sentences || sentences.length === 0) return;
            try {
                const ttsRes = await fetch('/api/tts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text: sentences[currentSentenceIndex] })
                });
                const data = await ttsRes.json();
                if (data.success) {
                    const audio = new Audio(data.audio_url);
                    audio.play();
                }
            } catch (err) {
                console.error('TTS error:', err);
            }
        }

        // 录音结束 → 上传给本地 ASR(faster-whisper),不外传
        function currentAttempt(a) {
            return a.id === recordingId && a.request === openRequest &&
                a.book === currentBookId && a.index === currentSentenceIndex;
        }

        function processRecording(attempt) {
            if (attempt.id !== recordingId) return;
            const audioChunks = attempt.chunks;
            if (!audioChunks.length) {
                setRecordHint('没录到声音,再读一次', 'warn');
                return;
            }
            const sentence = attempt.sentence;
            if (!sentence) {
                setRecordHint('这句没加载出来,翻一页再试', 'warn');
                return;
            }
            const blob = new Blob(audioChunks, { type: attempt.mime || 'audio/webm' });
            const fd = new FormData();
            fd.append('audio', blob, 'recording.webm');
            fd.append('sentence', sentence);

            setRecordHint(currentAttempt(attempt) ? '正在分析发音…' : '已切换句子，点击麦克风重新跟读');
            learningFetch('/api/recording/feedback', { method: 'POST', body: fd })
                .then(async (resp) => {
                    let data = null;
                    try { data = await resp.json(); } catch (e) { /* 不是 JSON */ }
                    if (!currentAttempt(attempt)) return;
                    if (!resp.ok || !data || !data.success) {
                        const msg = (data && data.error) || ('接口返回 ' + resp.status);
                        setRecordHint('分析失败:' + msg, 'warn');
                        return;
                    }
                    showPronunciationScore(data);
                })
                .catch((err) => {
                    if (!currentAttempt(attempt)) return;
                    console.error('反馈接口失败:', err);
                    setRecordHint('分析失败:' + ((err && err.message) || err), 'warn');
                });
        }

        // 显示发音评分
        function showPronunciationScore(data) {
            const score = Math.round((data.similarity || 0) * 100);
            const level = getScoreLevel(score);

            document.getElementById('score-display').style.display = 'block';
            document.getElementById('score-value').textContent = score;
            document.getElementById('score-level').textContent = level.text;
            document.getElementById('score-level').className = 'score-level ' + level.class;

            // 更新圆形进度
            const degrees = (score / 100) * 360;
            document.getElementById('score-circle').style.background =
                `conic-gradient(${level.color} ${degrees}deg, var(--bg-dark) ${degrees}deg)`;

            // 显示识别结果
            document.getElementById('transcription-result').style.display = 'block';
            document.getElementById('transcription-text').textContent = data.transcript || '';

            renderPronunciationDetail(data);
            setRecordHint(data.ai_unavailable
                ? '读完了(AI 点评暂不可用,下面是本地分析)'
                : '点击麦克风再读一遍');
        }

        // 跟读详情:错词 + 音素归因。
        // 相似度只是个概览,能练的单位是「音」——
        // 「walking 里的 /AO/ 还不稳」比「这个词读错了」有用得多。
        function renderPronunciationDetail(data) {
            const box = document.getElementById('pronunciation-detail');
            if (!box) return;
            const errors = (data.errors || []).filter(e => e.expected && e.got);
            const tips = data.phoneme_tips || [];

            if (!errors.length && !tips.length) {
                box.classList.add('hidden');
                box.innerHTML = '';
                return;
            }

            let html = '';
            errors.forEach(e => {
                html += `<div class="pron-detail-row">
                    <span class="pron-detail-dot pron-detail-dot--word"></span>
                    <span>把 <code>${escapeHtml(e.got)}</code> 读成 <code>${escapeHtml(e.expected)}</code></span>
                </div>`;
            });
            tips.forEach(t => {
                const names = (t.phonemes || []).map(p => '/' + escapeHtml(p.label) + '/').join(' ');
                const hint = (t.phonemes && t.phonemes[0] && t.phonemes[0].hint) ? escapeHtml(t.phonemes[0].hint) : '';
                const body = t.precise
                    ? `「${escapeHtml(t.word)}」里的 ${names} 还不稳${hint ? '（' + hint + '）' : ''}`
                    : `「${escapeHtml(t.word)}」这个词的音还不稳 —— 慢慢读几遍`;
                html += `<div class="pron-detail-row">
                    <span class="pron-detail-dot pron-detail-dot--phoneme"></span>
                    <span>${body}</span>
                </div>`;
            });

            box.innerHTML = html;
            box.classList.remove('hidden');
        }

        function hidePronunciationDetail() {
            const box = document.getElementById('pronunciation-detail');
            if (!box) return;
            box.classList.add('hidden');
            box.innerHTML = '';
        }

        // 计算相似度 —— 移到服务端了(faster-whisper 转写后算,
        // 前后端两套算法不一致会让同一个录音出现两个分数)。这里不再留一份。

        // 获取评分等级
        function getScoreLevel(score) {
            if (score >= 90) return { text: '🌟 非常棒！', class: 'excellent', color: '#6B8A52' };
            if (score >= 75) return { text: '很棒！', class: 'great', color: '#6B8A52' };
            if (score >= 60) return { text: '不错！', class: 'good', color: '#D4A574' };
            if (score >= 40) return { text: '💪 继续加油', class: 'practice', color: '#D4A574' };
            return { text: '多读几遍', class: 'try', color: '#C25B56' };
        }

        // ========== 学习统计 ==========
        function updateStats(data) {
            const stats = JSON.parse(localStorage.getItem('shadowStats') || '{}');
            const today = new Date().toISOString().split('T')[0];

            // 更新每日学习时间
            if (data.studyTime) {
                stats.totalStudyTime = (stats.totalStudyTime || 0) + data.studyTime;
                stats.dailyStudyTime = stats.dailyStudyTime || {};
                stats.dailyStudyTime[today] = (stats.dailyStudyTime[today] || 0) + data.studyTime;
            }
            if (data.wordsLearned) stats.wordsLearned = (stats.wordsLearned || 0) + data.wordsLearned;
            if (data.wordsMastered) stats.wordsMastered = (stats.wordsMastered || 0) + data.wordsMastered;
            if (data.sentencesPracticed) stats.sentencesPracticed = (stats.sentencesPracticed || 0) + data.sentencesPracticed;
            if (data.chapterRead) stats.chapterRead = (stats.chapterRead || 0) + data.chapterRead;

            // 更新连续天数
            const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
            if (stats.lastStudyDate === today) {
                // 今天已学习
            } else if (stats.lastStudyDate === yesterday) {
                stats.streakDays = (stats.streakDays || 0) + 1;
            } else {
                stats.streakDays = 1;
            }
            stats.lastStudyDate = today;

            localStorage.setItem('shadowStats', JSON.stringify(stats));
            shadowReport({ stats });
        }

        // ========== 阅读理解题 ==========
        // 示例阅读理解题目（实际应用中可以从后端加载）
        const comprehensionQuestions = {
            // 通用题目示例
            'default': [
                { q: "What is the main topic of this passage?", o: ["Adventure", "Cooking", "Sports", "Music"], a: 0 },
                { q: "Who are the main characters mentioned?", o: ["The author and friends", "A family", "Students and teachers", "Not clearly mentioned"], a: 3 },
                { q: "Where does the story take place?", o: ["In a city", "In a school", "Not clearly specified", "In a forest"], a: 2 },
                { q: "What happened at the end of this chapter?", o: ["A surprise", "Characters reunited", "Not enough information", "A conflict"], a: 2 },
                { q: "What can we learn from this passage?", o: ["Teamwork", "Courage", "Both are possible", "Neither"], a: 2 }
            ]
        };

        let compQuestions = [];
        let compIndex = 0;
        let compCorrect = 0;

        function showComprehensionModal() {
            const bookId = currentBookId || 'default';
            compQuestions = comprehensionQuestions[bookId] || comprehensionQuestions['default'];
            compIndex = 0;
            compCorrect = 0;
            document.getElementById('comp-modal').classList.add('show');
            showCompQuestion();
        }

        // 字体大小调节
        // 上下限按设计稿来:正文最小 24px(可读性下限),最大 40px。
        // 再小就真的读不下去了,再大一行放不下两个词。
        const FONT_MIN = 24;
        const FONT_MAX = 40;
        const FONT_DEFAULT = 28;

        function readFontSize() {
            const v = parseInt(
                getComputedStyle(document.documentElement).getPropertyValue('--sentence-font-size'), 10);
            return Number.isFinite(v) ? v : FONT_DEFAULT;
        }

        function applyFontSize(size) {
            document.documentElement.style.setProperty('--sentence-font-size', size + 'px');
        }

        function changeFontSize(delta) {
            const newSize = Math.max(FONT_MIN, Math.min(FONT_MAX, readFontSize() + delta));
            applyFontSize(newSize);
            try { localStorage.setItem('sentenceFontSize', newSize); } catch (e) {}
        }

        function initFontSize() {
            let size = FONT_DEFAULT;
            try {
                const saved = parseInt(localStorage.getItem('sentenceFontSize'), 10);
                if (Number.isFinite(saved)) size = saved;
            } catch (e) {}
            applyFontSize(Math.max(FONT_MIN, Math.min(FONT_MAX, size)));
        }

        function showCompQuestion() {
            const content = document.getElementById('comp-content');
            if (compIndex >= compQuestions.length) {
                showCompResult();
                return;
            }
            const q = compQuestions[compIndex];
            content.innerHTML = `
                <div class="comp-progress">${compIndex + 1} / ${compQuestions.length}</div>
                <div class="comp-question">${q.q}</div>
                <div class="comp-options">
                    ${q.o.map((opt, i) => `<div class="comp-option" data-action="selectCompAnswer" data-arg="${i}" data-arg2="${q.a}">${opt}</div>`).join('')}
                </div>
            `;
        }

        function selectCompAnswer(selected, correct) {
            document.querySelectorAll('.comp-option').forEach(o => o.style.pointerEvents = 'none');
            if (selected === correct) {
                document.querySelectorAll('.comp-option')[selected].classList.add('correct');
                compCorrect++;
            } else {
                document.querySelectorAll('.comp-option')[selected].classList.add('wrong');
                document.querySelectorAll('.comp-option')[correct].classList.add('correct');
            }
            setTimeout(() => {
                compIndex++;
                showCompQuestion();
            }, 1200);
        }

        function showCompResult() {
            const content = document.getElementById('comp-content');
            const total = compQuestions.length;
            const accuracy = Math.round((compCorrect / total) * 100);

            content.innerHTML = `
                <div class="comp-done">
                    <div class="comp-done-icon">${accuracy >= 80 ? '<span class="ico ico-trophy ico--xl" aria-hidden="true"></span>' : accuracy >= 60 ? '<span class="ico ico-check ico--xl" aria-hidden="true"></span>' : '<span class="ico ico-book ico--xl" aria-hidden="true"></span>'}</div>
                    <h3>${accuracy >= 80 ? '太棒了！' : accuracy >= 60 ? '还不错！' : '继续加油！'}</h3>
                    <p class="done-sub">本章理解测验完成</p>
                    <div class="comp-stats">
                        <div class="comp-stat">
                            <div class="comp-stat-value correct">${compCorrect}</div>
                            <div>正确</div>
                        </div>
                        <div class="comp-stat">
                            <div class="comp-stat-value wrong">${total - compCorrect}</div>
                            <div>错误</div>
                        </div>
                    </div>
                    <p class="done-sub">正确率: ${accuracy}%</p>
                    <button class="btn btn-primary done-btn" data-action="closeCompModal">完成</button>
                </div>
            `;

            // 更新统计
            updateStats({ chapterRead: 1 });
        }

        function closeCompModal() {
            document.getElementById('comp-modal').classList.remove('show');
        }

        // PWA 注册
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/service-worker.js')
                .catch(err => console.log('SW registration failed:', err));
        }

        // ========== 儿童模式切换 ==========
        // 放在导航栏里(和主题按钮并排),不浮在页面左下角:
        // 浮在角上的按钮会跟内容抢位置,看着像没做完的半成品。
        const kidModeToggle = document.createElement('button');
        kidModeToggle.className = 'kid-mode-toggle';
        kidModeToggle.innerHTML = '<span class="ico ico-user" aria-hidden="true"></span>';
        kidModeToggle.title = '切换儿童模式';
        kidModeToggle.setAttribute('aria-label', '切换儿童模式');
        kidModeToggle.onclick = () => {
            document.body.classList.toggle('kid-mode');
            localStorage.setItem('kidMode', document.body.classList.contains('kid-mode'));
        };
        const themeBtn = document.getElementById('themeBtn');
        if (themeBtn && themeBtn.parentNode) {
            themeBtn.parentNode.insertBefore(kidModeToggle, themeBtn);
        } else {
            document.body.appendChild(kidModeToggle);
        }

        // 恢复儿童模式状态
        if (localStorage.getItem('kidMode') === 'true') {
            document.body.classList.add('kid-mode');
        }
    