
        // ========== 家长监控 JS (server-side auth) ==========

        // XSS 防御: 所有外部数据走 textContent
        const el = (id) => document.getElementById(id);

        // 书名来自用户导入的 EPUB metadata,是不可信输入,拼 innerHTML 前必须转义。
        const _escMap = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'};
        const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c => _escMap[c]);

        function setText(id, text) { el(id).textContent = text ?? ''; }

        function showPwdError(msg) {
            el('pwdError').textContent = msg;
            el('pwdError').style.display = 'block';
        }

        function showPwdRemaining(n) {
            // R11: 后端返的 remaining 字段给家长看"还剩 N 次"
            const box = el('pwdRemaining');
            if (typeof n === 'number' && n > 0 && n <= 4) {
                box.textContent = `还剩 ${n} 次尝试, 之后会锁定 15 分钟`;
                box.style.display = 'block';
            } else if (n === 0) {
                box.textContent = '已锁定, 请稍后再试';
                box.style.display = 'block';
            } else {
                box.style.display = 'none';
            }
        }

        function clearPwdInputs() {
            document.querySelectorAll('.pwd-digit').forEach(i => i.value = '');
            el('pwd1').focus();
        }

        // 初始化
        document.addEventListener('DOMContentLoaded', async () => {
            initPasswordInputs();
            initParentTabs();
            try {
                const r = await fetch('/api/parent/check', { credentials: 'same-origin' });
                const j = await r.json();
                if (j.authenticated) showDashboard();
            } catch (e) {
                console.warn('auth check failed', e);
            }
        });

        function selectParentTab(tab) {
            for (const item of document.querySelectorAll('.parent-tabs [role="tab"]')) {
                const selected = item === tab;
                item.setAttribute('aria-selected', String(selected));
                item.tabIndex = selected ? 0 : -1;
                el(item.getAttribute('aria-controls')).hidden = !selected;
            }
        }

        function initParentTabs() {
            const tabs = Array.from(document.querySelectorAll('.parent-tabs [role="tab"]'));
            tabs.forEach((tab, i) => {
                tab.addEventListener('click', () => selectParentTab(tab));
                tab.addEventListener('keydown', event => {
                    const next = {ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1}[event.key];
                    if (next === undefined) return;
                    event.preventDefault();
                    const target = tabs[(next + tabs.length) % tabs.length];
                    selectParentTab(target);
                    target.focus();
                });
            });
        }

        // 密码输入处理
        function initPasswordInputs() {
            const inputs = document.querySelectorAll('.pwd-digit');
            inputs.forEach((input, index) => {
                input.addEventListener('input', () => {
                    if (input.value.length === 1 && index < inputs.length - 1) {
                        inputs[index + 1].focus();
                    }
                    const pwd = Array.from(inputs).map(i => i.value).join('');
                    if (pwd.length === 4) checkPassword(pwd);
                });
                input.addEventListener('keydown', (e) => {
                    if (e.key === 'Backspace' && input.value === '' && index > 0) {
                        inputs[index - 1].focus();
                    }
                });
            });
        }

        async function checkPassword(pwd) {
            try {
                const r = await fetch('/api/parent/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify({ pin: pwd })
                });
                const j = await r.json();
                if (j.success) {
                    el('pwdError').style.display = 'none';
                    el('pwdRemaining').style.display = 'none';
                    // R10: 如果 URL 带 ?next=/ebook, 登录后跳回去, 避免家长手动返回
                    const next = new URLSearchParams(location.search).get('next');
                    if (next && next.startsWith('/')) {
                        window.location.href = next;
                        return;
                    }
                    showDashboard();
                } else {
                    showPwdError(j.error || 'PIN 错误');
                    showPwdRemaining(j.remaining);
                    clearPwdInputs();
                }
            } catch (e) {
                showPwdError('网络错误');
                clearPwdInputs();
            }
        }

        async function showDashboard() {
            selectParentTab(el('tab-overview'));
            el('logout-btn').hidden = false;
            el('loginSection').classList.add('hidden');
            el('dashboardSection').classList.remove('hidden');
            await loadStats();
        }

        async function logout() {
            try {
                await fetch('/api/parent/logout', {
                    method: 'POST', credentials: 'same-origin'
                });
            } catch (e) { /* 即使网络错误也继续清 UI */ }
            el('logout-btn').hidden = true;
            document.querySelectorAll('.parent-fold').forEach(fold => { fold.open = false; });
            el('dashboardSection').classList.add('hidden');
            el('loginSection').classList.remove('hidden');
            clearPwdInputs();
            el('pwdError').style.display = 'none';
        }

        async function showChangePwd() {
            const current = prompt('请输入当前 PIN:');
            if (!current) return;
            if (!/^\d{4}$/.test(current)) { alert('PIN 必须是 4 位数字'); return; }
            const newPin = prompt('请输入新 PIN (4 位数字):');
            if (!newPin) return;
            if (!/^\d{4}$/.test(newPin)) { alert('新 PIN 必须是 4 位数字'); return; }
            try {
                const r = await fetch('/api/parent/change-pin', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify({ current, new: newPin })
                });
                const j = await r.json();
                alert(j.success ? 'PIN 修改成功' : (j.error || '修改失败'));
            } catch (e) {
                alert('网络错误');
            }
        }

        // 加载统计数据 (从 server)
        async function loadStats() {
            const notice = el('parent-notice');
            notice.hidden = false;
            notice.textContent = '正在读取学习记录…';
            let payload;
            try {
                const r = await fetch('/api/parent/data', { credentials: 'same-origin' });
                if (r.ok) {
                    const j = await r.json();
                    payload = j.data || payload;
                }
            } catch (e) {
                console.warn('load parent data failed', e);
            }
            if (!payload) {
                notice.textContent = '读取失败，请检查网络后刷新页面并重新登录。';
                return;
            }
            notice.hidden = true;
            // R12: 真 vocab 状态机数据 (从 /api/vocab/stats 拿真计数)
            //      + 阅读进度 (/api/progress)
            //      + 句子熟练度汇总
            const [vocabStats, bookProgress, booksList] = await Promise.all([
                fetch('/api/vocab/stats').then(r => r.json()).catch(() => null),
                fetch('/api/progress').then(r => r.json()).catch(() => null),
                fetch('/api/books').then(r => r.json()).catch(() => null),
            ]);
            renderDashboard(payload, { vocabStats, bookProgress, booksList });
            loadSettings(payload.settings || {});
            loadKnowledgePath();
            loadTtsSettings();
            loadExamScopes();
            loadMasterySummary();
            loadPhonemeGaps();
        }

        // 知识图谱:下一个该练什么 + 哪个前置卡着几个下游。
        // 两个接口都独立 catch —— 图谱没灌数据时不该把家长页带崩。
        async function loadKnowledgePath() {
            const pathEl = el('kgPathList');
            const gapsEl = el('kgGapsList');
            if (!pathEl) return;

            const [path, gaps] = await Promise.all([
                fetch('/api/kg/path?limit=4').then(r => r.json()).catch(() => null),
                fetch('/api/kg/gaps').then(r => r.json()).catch(() => null),
            ]);

            if (!path || !path.success || !path.path.length) {
                pathEl.innerHTML = '<div class="kg-empty">知识图谱还没初始化</div>';
                return;
            }

            pathEl.innerHTML = path.path.map(p => {
                const blocked = p.ready
                    ? '<span class="kg-ok"><span class="ico ico-check" aria-hidden="true"></span>可以直接练</span>'
                    : `<span class="kg-blocked">⛔ 先补:${p.blockers.map(b => b.label).join('、')}</span>`;
                return `<div class="kg-row">
                    <span class="kg-lv ${p.level_name.toLowerCase()}">${p.level_name}</span>
                    <span class="kg-name">${p.label}</span>
                    ${blocked}
                </div>`;
            }).join('');

            if (gaps && gaps.success && gaps.gaps.length) {
                const top = gaps.gaps.slice(0, 3);
                gapsEl.innerHTML =
                    '<div class="kg-subtitle">前置缺口(挡住的下游知识点越多越优先)</div>' +
                    top.map(g => `<div class="kg-row">
                        <span class="kg-name">${g.label}</span>
                        <span class="kg-block">挡着 ${g.block_count} 个:
                            ${g.blocks.map(b => b.label).join('、')}</span>
                    </div>`).join('');
            }
        }

        // 音素层:跟读里哪些音还不稳
        async function loadPhonemeGaps() {
            const block = el('kgPhonemeBlock');
            const list = el('kgPhonemeList');
            if (!block || !list) return;
            try {
                const r = await fetch('/api/kg/phonemes');
                const j = await r.json();
                if (!j.success || !j.list || !j.list.length) { block.hidden = true; return; }
                list.innerHTML = j.list.map(p => {
                    const example = p.example
                        ? ` <span class="kg-ph-example">在「${p.example}」里</span>` : '';
                    const hint = p.hint ? `<span class="kg-ph-hint">${p.hint}</span>` : '';
                    return `<div class="kg-row kg-ph-row">
                        <span class="kg-ph-label">/${p.label}/</span>
                        <span class="kg-ph-body">${hint}${example}</span>
                        <span class="kg-ph-count">读对 ${p.hits} · 读错 ${p.misses}</span>
                    </div>`;
                }).join('');
                block.hidden = false;
            } catch (e) { /* 没数据就不显示 */ }
        }

        // 掌握度汇总:已掌握 / 在学 / 还没开始
        async function loadMasterySummary() {
            const box = el('kgMasterySummary');
            if (!box) return;
            try {
                const r = await fetch('/api/kg/mastery');
                const j = await r.json();
                if (!j.success) return;
                const c = j.counts || {};
                const total = j.total || 0;
                if (!total) { box.hidden = true; return; }
                box.innerHTML =
                    '<span class="kg-ms-item is-mastered">已掌握 <b>' +
                    (c.mastered || 0) + '</b></span>' +
                    '<span class="kg-ms-item is-familiar">在学 <b>' +
                    (c.familiar || 0) + '</b></span>' +
                    '<span class="kg-ms-item is-learning">要补 <b>' +
                    ((c.learning || 0) + (c['not-started'] || 0)) + '</b></span>' +
                    '<span class="kg-ms-total">共 ' + total + ' 个知识点</span>';
                box.hidden = false;
            } catch (e) { /* 没数据就不显示 */ }
        }

        // 考纲对照:小托福 / 剑桥通用五级 → 该练哪些点、缺哪些前置
        async function loadExamScopes() {
            const sel = el('kgExamSelect');
            const view = el('kgExamView');
            if (!sel || !view) return;
            try {
                const r = await fetch('/api/kg/exams');
                const j = await r.json();
                if (!j.success || !j.exams || !j.exams.length) return;
                j.exams.forEach(e => {
                    const opt = document.createElement('option');
                    opt.value = e.id;
                    opt.textContent = e.name;
                    sel.appendChild(opt);
                });
                sel.addEventListener('change', () => showExamScope(sel.value));
            } catch (e) { /* 图谱没数据就不显示 */ }
        }

        async function showExamScope(examId) {
            const view = el('kgExamView');
            const pathEl = el('kgPathList');
            if (!view) return;
            if (!examId) {
                view.hidden = true;
                view.innerHTML = '';
                if (pathEl) pathEl.hidden = false;
                return;
            }
            try {
                const r = await fetch('/api/kg/exam/' + encodeURIComponent(examId));
                const j = await r.json();
                if (!j.success) return;
                if (pathEl) pathEl.hidden = true;
                view.hidden = false;
                view.innerHTML =
                    '<div class="kg-subtitle">' + j.name + ' · ' + (j.note || '') + '</div>' +
                    j.areas.map(a =>
                        '<div class="kg-exam-area">' +
                        '<div class="kg-exam-area-name">' + a.name + '</div>' +
                        '<div class="kg-exam-points">' +
                        a.grammar.map(g => '<span class="kg-point">' + g.label + '</span>').join('') +
                        '</div>' +
                        (a.blocked.length
                            ? '<div class="kg-exam-blocked">缺的前置:' +
                              a.blocked.map(b => b.label).join('、') + '</div>'
                            : '') +
                        '</div>').join('');
            } catch (e) { /* 忽略 */ }
        }

        function renderDashboard({ stats = {}, vocabulary = {} }, extras = {}) {
            const { vocabStats, bookProgress, booksList } = extras;

            // 概览
            setText('totalBooks', bookProgress?.progress ? Object.keys(bookProgress.progress).length : stats.totalBooks ?? 0);
            setText('totalMinutes', stats.totalStudyTime == null ? stats.totalMinutes ?? 0 : Math.floor(stats.totalStudyTime / 60));
            setText('streakDays', StudyWeek.streak(stats));
            setText('newWords', (vocabulary.newWords || []).length);

            StudyWeek.render(el('weeklyChart'), stats);

            // 词汇分布: 优先用 R12 真状态机数据 (有 SRS 才有意义)
            const dist = vocabStats || vocabulary.masteryDistribution || { learning: 0, practicing: 0, familiar: 0, mastered: 0 };
            setText('vocabLearning', dist.learning ?? 0);
            setText('vocabPracticing', dist.practicing ?? 0);
            setText('vocabFamiliar', dist.familiar ?? 0);
            setText('vocabMastered', dist.mastered ?? 0);

            const total = (dist.learning || 0) + (dist.practicing || 0) + (dist.familiar || 0) + (dist.mastered || 0);
            renderVocabBar(dist, total);

            // R12: 显示今日到期复习数
            const dueEl = document.getElementById('vocabDueNow');
            if (dueEl) dueEl.textContent = dist.due_now ?? '—';

            // R12: per-book 阅读进度
            if (bookProgress?.progress) {
                renderBookProgress(bookProgress.progress, booksList?.books || []);
            } else {
                el('bookProgressList').textContent = '暂时无法读取阅读位置，请稍后刷新。';
            }

            // 最近活动
            const activities = stats.recentActivities || [];
            el('past-activity').hidden = !activities.length;
            renderActivityList(activities);
        }

        function renderBookProgress(progress, books) {
            const box = document.getElementById('bookProgressList');
            if (!box) return;
            box.innerHTML = '';
            const byId = new Map(books.map(book => [book.id, book]));
            const ids = Object.keys(progress || {});
            if (ids.length === 0) {
                box.innerHTML = '<div class="muted-note">孩子还没读过任何书</div>';
                return;
            }
            ids.sort((a, b) => (progress[b].last_open_ts || 0) - (progress[a].last_open_ts || 0));
            const extra = document.createElement('details');
            if (ids.length > 3) {
                const summary = document.createElement('summary');
                summary.textContent = '其余 ' + (ids.length - 3) + ' 本';
                extra.appendChild(summary);
            }
            ids.forEach((id, i) => {
                const p = progress[id];
                const book = byId.get(id);
                const percent = ReadingPosition.percent(book, p);
                const row = document.createElement('div');
                row.className = 'book-progress-item';
                const title = escapeHtml(book?.title || id);
                row.innerHTML = `
                    <strong>${title}</strong>
                    <span>第 ${Number(p.chapter_idx) + 1} 章 · 第 ${Number(p.sentence_idx) + 1} 句</span>`;
                if (percent !== null) {
                    const track = document.createElement('progress');
                    track.setAttribute('aria-label', (book?.title || id) + ' 阅读进度');
                    track.max = 100;
                    track.value = percent;
                    const value = document.createElement('b');
                    value.textContent = percent + '%';
                    row.append(track, value);
                }
                (i < 3 ? box : extra).appendChild(row);
            });
            if (ids.length > 3) box.appendChild(extra);
        }

        function renderVocabBar(dist, total) {
            const bar = el('vocabBar');
            bar.innerHTML = '';
            if (total <= 0) return;
            const segs = [
                ['learning', dist.learning || 0],
                ['practicing', dist.practicing || 0],
                ['familiar', dist.familiar || 0],
                ['mastered', dist.mastered || 0]
            ];
            for (const [cls, val] of segs) {
                if (val <= 0) continue;
                const div = document.createElement('div');
                div.className = 'segment ' + cls;
                div.style.width = ((val / total) * 100).toFixed(0) + '%';
                bar.appendChild(div);
            }
        }

        function renderActivityList(activities) {
            const list = el('activityList');
            list.innerHTML = '';
            const data = activities.slice(0, 10);
            for (const act of data) {
                const li = document.createElement('li');
                li.className = 'activity-item';
                const icon = document.createElement('div');
                icon.className = 'icon';
                icon.innerHTML = '<span class="ico ico-book" aria-hidden="true"></span>';
                const info = document.createElement('div');
                info.className = 'info';
                const title = document.createElement('div');
                title.className = 'title';
                title.textContent = act?.title || '暂无活动记录';
                const time = document.createElement('div');
                time.className = 'time';
                time.textContent = act?.time || '开始学习后显示';
                info.appendChild(title);
                info.appendChild(time);
                li.appendChild(icon);
                li.appendChild(info);
                if (act?.duration) {
                    const dur = document.createElement('div');
                    dur.className = 'duration';
                    dur.textContent = act.duration;
                    li.appendChild(dur);
                }
                list.appendChild(li);
            }
        }

        function loadSettings(serverSettings) {
            const limit = serverSettings.dailyLimit || {minutes: 0, enabled: false};
            const input = el('timeLimit');
            const toggle = el('enableTimeLimit');
            const save = el('save-limit');
            input.value = limit.minutes;
            toggle.checked = limit.enabled;
            save.onclick = async () => {
                const minutes = input.valueAsNumber;
                if (!input.checkValidity() || !Number.isInteger(minutes) || (toggle.checked && !minutes)) {
                    return setText('limit-status', '启用时请填写 1 到 180 的整数分钟');
                }
                save.disabled = input.disabled = toggle.disabled = true;
                try {
                    const r = await fetch('/api/parent/limit', {
                        method:'POST', headers:{'Content-Type':'application/json'},
                        body:JSON.stringify({minutes, enabled:toggle.checked})
                    });
                    if (!r.ok || !(await r.json()).success) throw new Error();
                    setText('limit-status', '已保存，联网的学习页将在一分钟内更新');
                } catch {
                    setText('limit-status', '未保存，请检查网络和家长登录状态');
                } finally {
                    save.disabled = input.disabled = toggle.disabled = false;
                }
            };
            loadChildProfile();
            loadBackups();
        }

        // 孩子档案。密度公式的权威版在 extensions/books.py,
        // 这里只做「填了什么就是什么」的回显,以及给家长一个所见即所得的预览 ——
        // 家长改一个数字就能看到自己书架上会变成每页几句,不用先导一本书试试。
        const PROFILE_DENSITY_STEPS = [
            [-200, 10, '连续书页'],
            [-50, 7, '连续书页'],
            [50, 5, '大字聚焦'],
            [150, 4, '大字聚焦'],
            [null, 3, '大字聚焦'],
        ];
        const DEFAULT_CHILD_LEXILE = 600;

        function previewDensity(bookLexile, childLexile) {
            // Number(null)/Number('') 都是 0,得先挡空值,否则「没填」
            // 会被当成 0 分,预览出来的每页句数比实际低一大截。
            const num = (v, fallback) => {
                if (v === null || v === undefined || v === '') return fallback;
                const n = Number(v);
                return Number.isFinite(n) ? n : fallback;
            };
            const bl = num(bookLexile, 500);
            let cl = num(childLexile, DEFAULT_CHILD_LEXILE);
            cl = Math.max(0, Math.min(cl, 2000));
            const gap = bl - cl;
            for (const [upper, per, mode] of PROFILE_DENSITY_STEPS) {
                if (upper === null || gap <= upper) return { per, mode, gap };
            }
            return { per: 3, mode: '大字聚焦', gap };
        }

        // 拿已导入的书当参照,预览里列出真实存在的几本
        async function loadChildProfile() {
            const setVal = (id, v) => { const e = el(id); if (e) e.value = v ?? ''; };
            try {
                const r = await fetch('/api/child/profile', { credentials: 'same-origin' });
                const j = await r.json();
                const c = (j && j.child) || {};
                setVal('childName', c.name || '');
                setVal('childAge', c.age ?? '');
                setVal('childLexile', c.lexile ?? '');
            } catch (e) {
                console.warn('load child profile failed', e);
            }
            renderProfilePreview();

            const lx = el('childLexile');
            if (lx) lx.oninput = renderProfilePreview;
        }

        async function renderProfilePreview() {
            const box = el('profilePreview');
            if (!box) return;
            const cl = el('childLexile') ? el('childLexile').value.trim() : '';
            const childLex = cl === '' ? DEFAULT_CHILD_LEXILE : Number(cl);

            let books = [];
            try {
                const r = await fetch('/api/books', { credentials: 'same-origin' });
                const j = await r.json();
                books = (j && j.books) || [];
            } catch (e) { /* 没书就只显示提示 */ }

            if (!books.length) {
                box.innerHTML = '<div class="profile-hint">书架上还没有书,导入一本后这里会显示每页句数</div>';
                return;
            }
            const rows = books.slice(0, 5).map(b => {
                const d = previewDensity(b.lexile, childLex);
                return `<div class="profile-row">
                    <span class="pr-title">${escapeHtml(b.title || '')}</span>
                    <span class="pr-lexile">${b.lexile || 500}L</span>
                    <span class="pr-dens">每页 ${d.per} 句 · ${d.mode}</span>
                </div>`;
            }).join('');
            box.innerHTML = `<div class="profile-hint">按你书架上的书预览:</div>${rows}`;
        }

        function pickLexile(value) {
            const e = el('childLexile');
            if (!e) return;
            e.value = value;
            renderProfilePreview();
        }

        async function saveChildProfile() {
            const name = el('childName') ? el('childName').value.trim() : '';
            const ageRaw = el('childAge') ? el('childAge').value.trim() : '';
            const lexRaw = el('childLexile') ? el('childLexile').value.trim() : '';
            const btn = el('saveChildProfile');

            const body = {
                name,
                age: ageRaw === '' ? null : Number(ageRaw),
                // 留空 = 交给默认 600,而不是存 0 —— 0 会让 gap 变成整本书的难度,
                // 误判成「这书对孩子极难」,直接掉到每页 3 句。
                lexile: lexRaw === '' ? null : Number(lexRaw),
            };
            if (body.lexile !== null && (!Number.isFinite(body.lexile) || body.lexile < 0)) {
                alert('蓝思值得是个数字'); return;
            }
            if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
            try {
                const r = await fetch('/api/child/profile', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify(body),
                });
                const j = await r.json();
                if (j && j.success) {
                    if (btn) btn.textContent = '已保存 ✓';
                } else {
                    alert('保存失败: ' + ((j && j.error) || r.status));
                    if (btn) btn.textContent = '保存档案';
                }
            } catch (e) {
                alert('保存失败,检查网络');
                if (btn) btn.textContent = '保存档案';
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        // 导出 (从 server 拉)
        async function exportData(format) {
            try {
                if (format === 'json') {
                    const r = await fetch('/api/parent/export', { credentials: 'same-origin' });
                    if (!r.ok) { alert('导出失败: ' + r.status); return; }
                    const blob = await r.blob();
                    downloadBlob(blob, 'shadow_learning_data.json');
                } else {
                    // CSV 从 server 拉的 JSON 里抽 vocab
                    const r = await fetch('/api/parent/data', { credentials: 'same-origin' });
                    const j = await r.json();
                    const vocabList = (j.data?.vocabulary?.newWords) || [];
                    const csv = '单词,掌握度,复习次数,最后复习时间\n' +
                        vocabList.map(w => `${w.word || ''},${w.mastery || 0},${w.reviewCount || 0},${w.lastReview || ''}`).join('\n');
                    downloadBlob(new Blob([csv], { type: 'text/csv' }), 'shadow_vocabulary.csv');
                }
            } catch (e) {
                alert('导出失败');
            }
        }

        function downloadBlob(blob, filename) {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = filename;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 100);
        }

        async function resetData() {
            if (!confirm('将清除所有设备的阅读进度、生词、复习和练习记录。保留书籍、孩子档案和设置。此操作不可撤销。')) return;
            if (!confirm('再次确认：清除所有学习数据？')) return;
            try {
                const r = await fetch('/api/parent/reset', {
                    method: 'POST', credentials: 'same-origin'
                });
                const j = await r.json();
                if (j.success) {
                    await loadStats();
                    alert('学习记录已重置');
                } else {
                    alert('重置失败: ' + (j.error || ''));
                }
            } catch (e) {
                alert('网络错误');
            }
        }
    
        // === 数据备份(手动,不做自动) ===
        //
        // 备份是家长主动点的,所以这一块只管三件事:列出有哪些、备份一份、
        // 允许下载或删掉。保留份数由后端 KEEP_COUNT 控制,前端不重复实现。

        function formatSize(bytes) {
            if (bytes < 1024) return bytes + ' B';
            if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' K';
            return (bytes / 1024 / 1024).toFixed(1) + ' M';
        }

        function formatBackupTime(mtime) {
            const d = new Date(mtime * 1000);
            const p = n => String(n).padStart(2, '0');
            const today = new Date();
            const sameDay = d.toDateString() === today.toDateString();
            const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
            return sameDay ? `今天 ${hm}` : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
        }

        function renderBackups(items, keep) {
            const list = el('backupList');
            const status = el('backupStatus');
            if (!items.length) {
                status.textContent = '还没有备份。建议导入完书、设好档案之后备一份。';
                list.innerHTML = '';
                return;
            }
            const last = items[0];
            status.innerHTML = `最近一份:${escapeHtml(formatBackupTime(last.mtime))} · `
                + `${escapeHtml(formatSize(last.size))} · 共 ${items.length} 份`
                + (keep ? `(超过 ${keep} 份自动删最旧的)` : '');

            list.innerHTML = items.map(b => `
                <div class="backup-item">
                    <div class="bi-main">
                        <span class="bi-name">${escapeHtml(formatBackupTime(b.mtime))}</span>
                        <span class="bi-size">${escapeHtml(formatSize(b.size))}</span>
                    </div>
                    <div class="bi-ops">
                        <a class="bi-btn" href="/api/backup/${encodeURIComponent(b.name)}"
                           download>下载</a>
                        <button class="bi-btn bi-btn--danger" data-action="deleteBackup"
                                data-arg="${escapeHtml(b.name)}">删</button>
                    </div>
                </div>`).join('');
        }

        async function loadBackups() {
            const status = el('backupStatus');
            try {
                const r = await fetch('/api/backup', { credentials: 'same-origin' });
                if (r.status === 401) {
                    status.textContent = '请先输入家长密码';
                    return;
                }
                const j = await r.json();
                if (j.success) renderBackups(j.backups || [], j.keep);
                else status.textContent = j.error || '读不到备份列表';
            } catch (e) {
                status.textContent = '读不到备份列表,检查一下网络';
            }
        }

        async function createBackup() {
            const btn = el('btnBackupNow');
            const status = el('backupStatus');
            btn.disabled = true;
            btn.textContent = '备份中…';
            status.textContent = '正在打包(书比较多时会有几秒)…';
            try {
                const r = await fetch('/api/backup', {
                    method: 'POST', credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                });
                const j = await r.json();
                if (j.success) {
                    renderBackups(j.backups || [], null);
                } else {
                    status.textContent = j.error || '备份失败';
                }
            } catch (e) {
                status.textContent = '备份失败,检查一下网络';
            } finally {
                btn.disabled = false;
                btn.textContent = '立即备份';
            }
        }

        async function deleteBackup(name) {
            if (!confirm(`删掉这份备份?\n${name}\n删了就找不回来了。`)) return;
            try {
                const r = await fetch(`/api/backup/${encodeURIComponent(name)}`, {
                    method: 'DELETE', credentials: 'same-origin',
                });
                const j = await r.json();
                if (j.success) renderBackups(j.backups || [], null);
                else el('backupStatus').textContent = j.error || '删不掉';
            } catch (e) {
                el('backupStatus').textContent = '删不掉,检查一下网络';
            }
        }

        // ========== 朗读声音 (TTS provider) ==========
        // 三种来源:edge(微软,免费要联网) / openai_compatible(自建,含本地模型)
        // / device(平板自带,完全离线)。密钥只留在服务器上,前端永远拿不到。
        const TTS_PROVIDER_DESC = {
            edge: '微软 Edge TTS:免费、音色多,但要能连外网。断网或被限流时会失败。',
            openai_compatible: '接你自己的语音服务,局域网里的本地模型或云服务都行。',
            macos_say: '用这台 Mac 自带的系统语音念:免费、离线、语速可调。音质够用,想要更自然请用自建服务。',
            device: '平板/电脑用自己的声音念:完全离线、零延迟、不消耗任何额度。'
        };

        function ttsFormValues() {
            return {
                provider: el('ttsProvider').value,
                base_url: el('ttsBaseUrl').value.trim(),
                api_key: el('ttsApiKey').value,
                model: el('ttsModel').value.trim(),
                voice: el('ttsVoice').value.trim(),
                say_voice: el('ttsSayVoice').value.trim(),
                say_rate: parseInt(el('ttsSayRate').value, 10) || 160,
                edge_rate: el('ttsEdgeRate').value.trim() || '+0%'
            };
        }

        function setTtsStatus(text, kind) {
            const s = el('ttsStatus');
            s.textContent = text;
            s.className = 'tts-status' + (kind ? ' is-' + kind : '');
        }

        // 自建服务的字段只在选中它时出现。device 模式下音色也用不上
        // (那是平板自己的声音列表),但留着不碍事,切换回来不用重填。
        function syncTtsFields() {
            const p = el('ttsProvider').value;
            el('ttsCustomFields').hidden = (p !== 'openai_compatible');
            el('ttsMacFields').hidden = (p !== 'macos_say');
            el('ttsEdgeFields').hidden = (p !== 'edge');
            setText('ttsProviderDesc', TTS_PROVIDER_DESC[p] || '');
        }

        function applyTtsSettings(s) {
            el('ttsProvider').value = s.provider || 'edge';
            el('ttsBaseUrl').value = s.base_url || '';
            el('ttsModel').value = s.model || '';
            el('ttsVoice').value = s.voice || '';
            el('ttsSayVoice').value = s.say_voice || 'Samantha';
            el('ttsSayRate').value = s.say_rate || 160;
            el('ttsEdgeRate').value = s.edge_rate || '+0%';
            // 密钥永远不会下发。已保存过时显示占位符,提示"已设置",
            // 家长想改就直接填新的,不填就是保持原样(前端传 null 表示不改)。
            el('ttsApiKey').value = '';
            el('ttsApiKey').placeholder = s.has_api_key ? '已设置(留空表示不修改)' : '本地服务可留空';
            el('ttsClearKey').hidden = !s.has_api_key;
            syncTtsFields();
        }

        async function loadTtsSettings() {
            if (!el('ttsCard')) return;
            try {
                const r = await fetch('/api/tts/settings', { credentials: 'same-origin' });
                const j = await r.json();
                if (j.success && j.settings) {
                    applyTtsSettings(j.settings);
                    setTtsStatus('当前:' + (TTS_PROVIDER_DESC[j.settings.provider] || ''), 'ok');
                } else {
                    syncTtsFields();
                }
            } catch (e) {
                setTtsStatus('读取设置失败', 'error');
            }
            el('ttsProvider').onchange = syncTtsFields;
            loadTtsCacheInfo();
        }

        async function ttsSave() {
            const v = ttsFormValues();
            // 留空 = 不修改已存的密钥。传空字符串会被服务端当成"清空",
            // 所以这里必须区分 null(不改)和 ''(清空)。
            const body = {
                provider: v.provider,
                base_url: v.base_url,
                model: v.model,
                voice: v.voice,
                say_voice: v.say_voice,
                say_rate: v.say_rate,
                api_key: v.api_key === '' ? null : v.api_key
            };
            setTtsStatus('保存中…', 'busy');
            try {
                const r = await fetch('/api/tts/settings', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify(body)
                });
                const j = await r.json();
                if (j.success) {
                    applyTtsSettings(j.settings);
                    setTtsStatus('已保存。正在后台预生成音频,可能要等一会儿。', 'ok');
                } else {
                    setTtsStatus(j.error || '保存失败', 'error');
                }
            } catch (e) {
                setTtsStatus('保存失败,检查服务是否在运行', 'error');
            }
        }

        async function ttsTest() {
            const v = ttsFormValues();
            setTtsStatus('正在合成…', 'busy');
            const payload = { provider: v.provider, voice: v.voice };
            if (v.provider === 'openai_compatible') {
                payload.base_url = v.base_url;
                payload.model = v.model;
                payload.api_key = v.api_key === '' ? null : v.api_key;
            }
            if (v.provider === 'macos_say') {
                payload.say_voice = v.say_voice;
                payload.say_rate = v.say_rate;
            }
            if (v.provider === 'edge') {
                payload.edge_rate = v.edge_rate;
            }
            try {
                const r = await fetch('/api/tts/test', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'same-origin',
                    body: JSON.stringify(payload)
                });
                const j = await r.json();
                if (j.success) {
                    setTtsStatus(`通了 · ${j.ms} 毫秒 · ${Math.round(j.bytes / 1024)} KB`, 'ok');
                    if (j.audio_b64) playInlineAudio(j.audio_b64, j.ext);
                } else {
                    // 失败原因要能直接指导下一步:地址错 / 密钥错 / 接口不存在,
                    // 家长不用去翻日志。
                    setTtsStatus(j.error || '试听失败', 'error');
                }
            } catch (e) {
                setTtsStatus('试听失败,检查服务是否在运行', 'error');
            }
        }

        function playInlineAudio(b64, ext) {
            try {
                if (window.__ttsPreview) window.__ttsPreview.pause();
                const bin = atob(b64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/' + (ext || 'mpeg') }));
                const a = new Audio(url);
                window.__ttsPreview = a;
                a.onended = () => URL.revokeObjectURL(url);
            } catch (e) { /* 浏览器不让放就算了,状态行已经显示成功 */ }
        }

        async function ttsClearKey() {
            if (!confirm('清除已保存的 API Key?')) return;
            try {
                const r = await fetch('/api/tts/settings/clear-key', {
                    method: 'POST', credentials: 'same-origin'
                });
                const j = await r.json();
                if (j.success) {
                    applyTtsSettings(j.settings);
                    setTtsStatus('密钥已清除', 'ok');
                } else {
                    setTtsStatus(j.error || '清除失败', 'error');
                }
            } catch (e) {
                setTtsStatus('清除失败', 'error');
            }
        }

        async function loadTtsCacheInfo() {
            const box = el('ttsCacheInfo');
            if (!box) return;
            try {
                const r = await fetch('/api/tts/status', { credentials: 'same-origin' });
                const j = await r.json();
                if (j.success) {
                    const mb = (j.audio_bytes || 0) / 1048576;
                    box.textContent = `服务器上已缓存 ${j.audio_files || 0} 段音频`
                        + (mb > 1 ? `（约 ${mb.toFixed(0)} MB）` : '')
                        + '。换引擎之后旧音频不会被用到,建议清一次。';
                }
            } catch (e) { /* 拿不到就算了,不影响配置 */ }
        }

        async function ttsClearCache() {
            if (!confirm('清空服务器上已生成的全部音频缓存?\n下次朗读会重新生成,可能要等一下。')) return;
            setTtsStatus('清理中…', 'busy');
            try {
                const r = await fetch('/api/tts/cache', {
                    method: 'POST', credentials: 'same-origin'
                });
                const j = await r.json();
                if (j.success) {
                    setTtsStatus(`已清空 ${j.removed} 段音频`
                        + (j.freed_bytes > 1048576
                            ? `（释放 ${(j.freed_bytes / 1048576).toFixed(0)} MB）` : ''), 'ok');
                    loadTtsCacheInfo();
                } else {
                    setTtsStatus(j.error || '清理失败', 'error');
                }
            } catch (e) {
                setTtsStatus('清理失败', 'error');
            }
        }

        async function ttsReset() {
            if (!confirm('恢复默认朗读设置?')) return;
            try {
                const r = await fetch('/api/tts/settings', {
                    method: 'DELETE', credentials: 'same-origin'
                });
                const j = await r.json();
                if (j.success) {
                    applyTtsSettings(j.settings);
                    setTtsStatus('已恢复默认', 'ok');
                } else {
                    setTtsStatus(j.error || '恢复失败', 'error');
                }
            } catch (e) {
                setTtsStatus('恢复失败', 'error');
            }
        }
