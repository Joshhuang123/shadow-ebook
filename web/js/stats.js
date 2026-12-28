
        // 默认数据结构
        const DEFAULT_STATS = {
            totalStudyTime: 0,        // 总学习时间（秒）
            streakDays: 0,            // 连续天数
            lastStudyDate: null,      // 最后学习日期
            wordsLearned: 0,          // 学习词汇数
            wordsMastered: 0,         // 掌握词汇数
            quizAccuracy: 0,          // 测验正确率
            sentencesPracticed: 0,    // 跟读句子数
            grammarProgress: {},      // 语法进度 { key: { correct, total } }
            dailyStudyTime: {},       // 每日学习时间 { "2024-04-23": 3600 }
            chapterRead: 0,           // 读完章节数
            comprehensionAccuracy: 0, // 阅读理解正确率
            vocabLevel: null          // 词汇水平测试结果
        };

        // 词汇测试题目（按难度分组）
        const VOCAB_QUESTIONS = [
            // 入门级 (CEFR A1, ~500词汇)
            { q: "Which word means '重要的'?", o: ["important", "interest", "inside", "instead"], a: 0, level: 1 },
            { q: "Which word means '困难的'?", o: ["different", "difficult", "dangerous", "delicious"], a: 1, level: 1 },
            { q: "Which word means '快乐的'?", o: ["sad", "happy", "angry", "tired"], a: 1, level: 1 },
            { q: "Which word means '大的'?", o: ["small", "big", "little", "short"], a: 1, level: 1 },
            { q: "Which word means '说'?", o: ["speak", "spend", "special", "spirit"], a: 0, level: 1 },
            // 初级 (CEFR A2, ~1000词汇)
            { q: "Which word means '机会'?", o: ["opportunity", "option", "organization", "observation"], a: 0, level: 2 },
            { q: "Which word means '决定'?", o: ["decision", "Division", "Discussion", "Description"], a: 0, level: 2 },
            { q: "Which word means '经验'?", o: ["experience", "experiment", "expert", "expression"], a: 0, level: 2 },
            { q: "Which word means '想象'?", o: ["imagine", "image", "immediate", "impact"], a: 0, level: 2 },
            { q: "Which word means '提到'?", o: ["mention", "mission", "measure", "message"], a: 0, level: 2 },
            // 中级 (CEFR B1, ~2000词汇)
            { q: "Which word means '坚持'?", o: ["persist", "insist", "consist", "assist"], a: 0, level: 3 },
            { q: "Which word means '分配'?", o: ["distribute", "contribute", "attribute", "distract"], a: 0, level: 3 },
            { q: "Which word means '证实'?", o: ["confirm", "conform", "transform", "inform"], a: 0, level: 3 },
            { q: "Which word means '观点'?", o: ["opinion", "option", "otion", "otion"], a: 0, level: 3 },
            { q: "Which word means '能力'?", o: ["ability", "capacity", "cability", "mobility"], a: 0, level: 3 },
            // 中高级 (CEFR B2, ~3000词汇)
            { q: "Which word means '推测'?", o: ["infer", "offer", "prefer", "refer"], a: 0, level: 4 },
            { q: "Which word means '逃避'?", o: ["avoid", "await", "award", "aware"], a: 0, level: 4 },
            { q: "Which word means '阐明'?", o: ["clarify", "classify", "qualify", "simplify"], a: 0, level: 4 },
            { q: "Which word means '调解'?", o: ["mediate", "mediate", "medlate", "modiate"], a: 0, level: 4 },
            { q: "Which word means '综合'?", o: ["synthesize", "sympathize", "systemize", "symbolize"], a: 0, level: 4 }
        ];

        // 难度等级映射
        const LEVEL_MAP = {
            1: { name: "入门", minLexile: 0, maxLexile: 600 },
            2: { name: "初级", minLexile: 500, maxLexile: 800 },
            3: { name: "中级", minLexile: 750, maxLexile: 950 },
            4: { name: "高级", minLexile: 900, maxLexile: 2000 }
        };

        let vocabTestIndex = 0;
        let vocabTestCorrect = 0;
        let vocabTestQuestions = [];

        // 开始词汇测试
        function startVocabTest() {
            document.getElementById('vocab-test-question').classList.remove('hidden');
            document.getElementById('book-rec-section').classList.add('hidden');
            vocabTestIndex = 0;
            vocabTestCorrect = 0;
            vocabTestQuestions = [...VOCAB_QUESTIONS].sort(() => Math.random() - 0.5).slice(0, 10);
            showVocabQuestion();
        }

        function showVocabQuestion() {
            if (vocabTestIndex >= vocabTestQuestions.length) {
                showVocabResult();
                return;
            }
            const q = vocabTestQuestions[vocabTestIndex];
            document.getElementById('vocab-test-progress').textContent = `${vocabTestIndex + 1} / ${vocabTestQuestions.length}`;
            document.getElementById('vocab-test-q').textContent = q.q;
            document.getElementById('vocab-test-options').innerHTML = q.o.map((opt, i) =>
                `<div class="vocab-test-option" data-action="selectVocabAnswer" data-arg="${i}" data-arg2="${q.a}">${opt}</div>`
            ).join('');
        }

        function selectVocabAnswer(selected, correct) {
            const options = document.querySelectorAll('.vocab-test-option');
            options.forEach(o => o.style.pointerEvents = 'none');
            if (selected === correct) {
                options[selected].classList.add('correct');
                vocabTestCorrect++;
            } else {
                options[selected].classList.add('wrong');
                options[correct].classList.add('correct');
            }
            setTimeout(() => {
                vocabTestIndex++;
                showVocabQuestion();
            }, 1000);
        }

        // 书籍元数据（兴趣标签、难度分类）
        const BOOK_META = {
            // Magic Tree House 系列 - 冒险
            'magic tree house': { interest: 'adventure', lexile: 450 },
            'christmas in camelot': { interest: 'adventure', lexile: 500 },
            // Harry Potter - 奇幻
            'philosopher': { interest: 'fantasy', lexile: 880 },
            'chamber of secrets': { interest: 'fantasy', lexile: 870 },
            'prisoner of azkaban': { interest: 'fantasy', lexile: 870 },
            'goblet of fire': { interest: 'fantasy', lexile: 880 },
            'order of the phoenix': { interest: 'fantasy', lexile: 900 },
            'half-blood prince': { interest: 'fantasy', lexile: 680 },
            'deathly hallows': { interest: 'fantasy', lexile: 900 },
            // Percy Jackson - 奇幻/神话
            'lightning thief': { interest: 'fantasy', lexile: 590 },
            'sea of monsters': { interest: 'fantasy', lexile: 600 },
            'titans curse': { interest: 'fantasy', lexile: 620 },
            'battle of the labyrinth': { interest: 'fantasy', lexile: 630 },
            'last olympian': { interest: 'fantasy', lexile: 620 },
            'house of hades': { interest: 'fantasy', lexile: 650 },
            'blood of olympus': { interest: 'fantasy', lexile: 650 },
            'percy jackson': { interest: 'fantasy', lexile: 600 },
            // Diary of a Wimpy Kid - 校园/幽默
            'diary of a wimpy kid': { interest: 'school', lexile: 800 },
            'wimpy kid': { interest: 'school', lexile: 800 },
            // 历史/科普
            'treasury of greek': { interest: 'history', lexile: 750 },
            'gods goddesses': { interest: 'history', lexile: 750 },
        };

        function getBookMeta(bookId) {
            const normalized = bookId.replace(/_/g, ' ').toLowerCase();
            for (const [key, meta] of Object.entries(BOOK_META)) {
                if (normalized.includes(key)) return meta;
            }
            return { interest: 'adventure', lexile: 600 }; // 默认值
        }

        const _escMap = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
        const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c => _escMap[c]);

        let allBooks = [];       // 所有书籍缓存
        let currentInterest = 'all';  // 当前兴趣筛选
        let currentLevel = null; // 当前词汇等级

        function setInterest(interest) {
            currentInterest = interest;
            // 更新标签样式
            document.querySelectorAll('.interest-tag').forEach(t => {
                t.classList.toggle('active', t.dataset.interest === interest);
            });
            // 重新筛选并渲染
            renderBookRecs();
        }

        function renderBookRecs() {
            if (!allBooks.length) return;
            const levelInfo = LEVEL_MAP[currentLevel] || LEVEL_MAP[1];

            // 按蓝思值过滤（i+1原则：略高于当前水平）
            let rec = allBooks.filter(b => {
                const lex = b.lexile || 0;
                return lex >= levelInfo.minLexile && lex <= levelInfo.maxLexile + 200;
            });

            // 按兴趣筛选
            if (currentInterest !== 'all') {
                rec = rec.filter(b => {
                    const meta = getBookMeta(b.id);
                    return meta.interest === currentInterest;
                });
            }

            // 按蓝思值接近程度排序
            const target = levelInfo.minLexile + 100;
            rec.sort((a, b) => Math.abs(a.lexile - target) - Math.abs(b.lexile - target));
            rec = rec.slice(0, 5);

            // 如果没有匹配的，显示该兴趣下的全部
            if (rec.length === 0) {
                let fallback = allBooks.filter(b => {
                    const meta = getBookMeta(b.id);
                    return meta.interest === currentInterest;
                }).slice(0, 5);
                rec = fallback;
            }

            const interestLabels = {
                adventure: '冒险',
                fantasy: '奇幻',
                school: '校园',
                mystery: '悬疑',
                history: '历史',
                science: '科普'
            };

            document.getElementById('book-rec-list').innerHTML = rec.length === 0
                ? '<div class="empty-state">暂无匹配的书籍，请先导入EPUB</div>'
                : rec.map(book => {
                    const meta = getBookMeta(book.id);
                    const diff = book.lexile < levelInfo.minLexile + 200 ? "推荐" : "挑战";
                    const tag = interestLabels[meta.interest] || '冒险';
                    return `
                    <div class="book-rec-item" data-action="clickGoHref" data-arg="/ebook">
                        <div class="book-rec-icon"><span class="ico ico-book" aria-hidden="true"></span></div>
                        <div class="book-rec-info">
                            <div class="book-rec-title">${escapeHtml(book.title.replace(/_/g, ' '))}</div>
                            <div class="book-rec-meta">${Number(book.chapters) || 0}章节 · ${Number(book.sentences) || 0}句子</div>
                        </div>
                        <span class="book-rec-level-tag">${Number(book.lexile) || 0}L · ${escapeHtml(diff)} · ${escapeHtml(tag)}</span>
                    </div>`;
                }).join('');
        }

        function showVocabResult(savedLevel) {
            document.getElementById('vocab-test-question').classList.add('hidden');
            document.getElementById('vocab-test-content').classList.add('hidden');
            document.getElementById('book-rec-section').classList.remove('hidden');

            let level;
            if (savedLevel !== undefined) {
                level = savedLevel;
            } else {
                const accuracy = vocabTestCorrect / vocabTestQuestions.length;
                if (accuracy >= 0.9) { level = 4; }
                else if (accuracy >= 0.7) { level = 3; }
                else if (accuracy >= 0.5) { level = 2; }
                else { level = 1; }

                // 保存结果
                const stats = loadStats();
                stats.vocabLevel = level;
                saveStats(stats);
            }
            currentLevel = level;

            // 根据等级获取名称
            const levelNames = { 1: "初级 (500-1000词)", 2: "中级 (1000-2000词)", 3: "中高级 (2000-3000词)", 4: "高级 (3000+词)" };
            const levelInfo = LEVEL_MAP[level] || LEVEL_MAP[1];
            document.getElementById('book-rec-level').textContent = `你的词汇水平: ${levelNames[level]}`;

            // 重置兴趣筛选
            setInterest('all');

            // 从API获取书籍并推荐
            fetch('/api/books')
                .then(r => r.json())
                .then(data => {
                    if (!data.success || !data.books.length) {
                        document.getElementById('book-rec-list').innerHTML = '<div class="empty-state">暂无书籍，请先导入EPUB</div>';
                        return;
                    }
                    allBooks = data.books;
                    renderBookRecs();
                })
                .catch(() => {
                    document.getElementById('book-rec-list').innerHTML = '<div class="empty-state">加载书单失败</div>';
                });
        }

        function retestVocab() {
            document.getElementById('vocab-test-question').classList.add('hidden');
            document.getElementById('book-rec-section').classList.add('hidden');
            document.getElementById('vocab-test-content').classList.remove('hidden');
            currentLevel = null;
            allBooks = [];
            setInterest('all');
        }

        // 加载统计数据
        function loadStats() {
            const saved = localStorage.getItem('shadowStats');
            const stats = {...DEFAULT_STATS, ...JSON.parse(saved || '{}')};
            stats.grammarProgress = JSON.parse(localStorage.getItem('grammarProgress') || 'null') || stats.grammarProgress;
            return stats;
        }

        // 保存统计数据
        function saveStats(stats) {
            localStorage.setItem('shadowStats', JSON.stringify(stats));
            shadowReport({ stats: {vocabLevel: stats.vocabLevel} });
        }

        function renderStats(stats) {
            const streak = StudyWeek.streak(stats);
            document.getElementById('streak-value').textContent = streak;
            const today = stats.dailyStudyTime[learningDay()] || 0;
            document.getElementById('streak-note').textContent = today
                ? '今天已学习 ' + StudyWeek.duration(today) : '今天从读一句开始吧。';
            const grid = document.getElementById('stats-grid');
            grid.replaceChildren();
            const totals = [
                ['累计时长', StudyWeek.duration(stats.totalStudyTime)],
                ['学习天数', Object.values(stats.dailyStudyTime).filter(n => n > 0).length + ' 天'],
                ['累计跟读', stats.sentencesPracticed + ' 次']
            ];
            for (const [label, value] of totals) {
                const item = document.createElement('div');
                const number = document.createElement('strong');
                number.textContent = value;
                item.append(label, number);
                grid.appendChild(item);
            }
        }

        function renderBarChart(stats) {
            StudyWeek.render(document.getElementById('time-chart'), stats);
        }

        function renderProgress(stats) {
            const section = document.getElementById('progress-section');
            section.replaceChildren();
            const topics = Object.values(stats.grammarProgress || {});
            const sum = field => topics.reduce((total, topic) => total + (Number(topic[field]) || 0), 0);
            const entries = [
                ['词汇掌握', stats.wordsMastered, stats.wordsLearned, '词', '/tutor#review', '去复习'],
                ['语法答对', sum('correct'), sum('total'), '题', '/grammar', '练语法']
            ];
            for (const [label, count, total, unit, href, action] of entries) {
                const row = document.createElement('div');
                row.className = 'progress-item';
                const text = document.createElement('span');
                text.textContent = label;
                const value = document.createElement('span');
                value.textContent = total ? count + ' / ' + total + ' ' + unit : '暂无记录';
                const bar = document.createElement('progress');
                bar.max = total || 1;
                bar.value = count || 0;
                bar.setAttribute('aria-label', label);
                const link = document.createElement('a');
                link.href = href;
                link.textContent = action + ' →';
                row.append(text, value, link, bar);
                section.appendChild(row);
            }
        }

        // 初始化
        function init() {
            const stats = loadStats();
            renderStats(stats);
            renderBarChart(stats);
            renderProgress(stats);

            fetch('/api/vocab/stats').then(r => r.json()).then(counts => {
                if (!counts.success) return;
                stats.wordsLearned = counts.total;
                stats.wordsMastered = counts.mastered;
                renderStats(stats);
                renderProgress(stats);
            }).catch(() => {}); // 离线沿用本机统计

            // 初始化兴趣标签默认状态
            document.querySelectorAll('.interest-tag').forEach(t => {
                t.classList.toggle('active', t.dataset.interest === 'all');
            });

            // 如果已有词汇测试结果，显示推荐
            if (stats.vocabLevel !== null && stats.vocabLevel !== undefined) {
                showVocabResult(stats.vocabLevel);
            }
        }

        // 注册 Service Worker
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/service-worker.js')
                .then(() => console.log('SW registered'))
                .catch(err => console.log('SW registration failed:', err));
        }

        init();
    