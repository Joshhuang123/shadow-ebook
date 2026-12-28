// 每个标签页绑定一个重置版本。每次操作单独保存，断网重发沿用同一操作编号。
(() => {
    const versionKey = 'shadowEpoch';
    const prefix = 'shadowPending:';
    const cached = Number(localStorage.getItem(versionKey) || 0);
    let expired = false;
    let serial = Promise.resolve();
    let retryTimer;
    const keys = () => Object.keys(localStorage).filter(k => k.startsWith(prefix)).sort();

    function reset(next) {
        expired = true;
        if (Number(localStorage.getItem(versionKey) || 0) < next) {
            for (const key of ['shadowStats', 'lookedWords', 'vocabulary', 'grammarProgress',
                               'shadowMigrated', 'shadowGrammarMigrated', 'shadowReminded', 'shadowPositions', ...keys()]) localStorage.removeItem(key);
            localStorage.setItem(versionKey, next);
        }
        location.reload();
    }
    addEventListener('storage', e => {
        if (e.key === versionKey && Number(e.newValue) > cached) reset(Number(e.newValue));
    });
    async function state() {
        const r = await fetch('/api/learning/state', {cache: 'no-store'});
        if (!r.ok) throw new Error('无法读取学习版本');
        const info = await r.json();
        if (info.epoch > cached) reset(info.epoch);
        if (!expired) localStorage.setItem('shadowDailyLimit', JSON.stringify(info.dailyLimit || null));
        return info;
    }
    const ready = state().catch(() => null);
    setInterval(() => {
        if (!document.hidden) state().catch(() => {});
    }, 60000);

    async function send(url, options, operation) {
        await ready;
        if (expired) throw new Error('学习记录已重置');
        const headers = new Headers(options.headers || {});
        headers.set('X-Learning-Epoch', String(cached));
        if (operation) headers.set('X-Learning-Op', operation);
        const r = await fetch(url, {...options, headers});
        if (r.status === 409) {
            const info = await r.clone().json();
            if (info.epoch > cached) reset(info.epoch);
        }
        return r;
    }

    function retry() {
        if (retryTimer || expired) return;
        retryTimer = setTimeout(() => { retryTimer = null; flush(); }, 30000);
    }
    function flush(target) {
        const pendingKeys = keys();
        const run = serial.then(async () => {
            let response;
            for (const key of pendingKeys) {
                let item;
                try { item = JSON.parse(localStorage.getItem(key) || 'null'); }
                catch { continue; } // 单个损坏的项目不能堵住后面的进度
                if (!item || expired) continue;
                if (item.epoch !== cached) {
                    if (item.epoch < cached) localStorage.removeItem(key);
                    continue;
                }
                try {
                    const r = await send(item.url, item.options, key);
                    if (r.status === 429 || r.status >= 500) {
                        retry();
                        break;
                    }
                    localStorage.removeItem(key);
                    if (key === target) { response = r; break; }
                } catch {
                    retry();
                    break;
                }
            }
            if (response) return response;
            const pending = !!target && !!localStorage.getItem(target);
            return new Response(JSON.stringify({success: !pending && !expired, pending}),
                {status: pending ? 202 : 200, headers: {'Content-Type':'application/json'}});
        });
        serial = run.catch(retry);
        return run;
    }

    // 录音永不落入待发队列。JSON 操作先保存后发送，包括页面关闭时的最后一次进度。
    let sequence = 0;
    function write(url, options) {
        if (expired) return Promise.reject(new Error('学习记录已重置'));
        if (typeof options.body !== 'string') return send(url, options);
        const id = prefix + Date.now() + '-' + String(++sequence).padStart(8, '0') + '-' + crypto.getRandomValues(new Uint32Array(3)).join('-');
        try {
            localStorage.setItem(id, JSON.stringify({epoch: cached, url, options}));
        } catch {
            return send(url, options, id);
        }
        return flush(id);
    }
    addEventListener('online', () => state().then(() => flush()).catch(retry));
    addEventListener('pageshow', e => { if (e.persisted) state().catch(retry); });
    ready.then(() => flush());
    window.learningFetch = write;
    window.shadowReport = payload => write('/api/parent/data', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload), credentials:'omit', keepalive:true
    }).catch(retry);
    window.learningReady = ready;
    window.learningDay = (date = new Date()) => {
        const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
        return local.toISOString().slice(0, 10);
    };
    window.updateStats = changes => {
        if (expired) return;
        const stats = JSON.parse(localStorage.getItem('shadowStats') || '{}');
        const now = new Date();
        const day = learningDay(now);
        now.setDate(now.getDate() - 1);
        if (stats.lastStudyDate !== day) {
            stats.streakDays = stats.lastStudyDate === learningDay(now) ? (stats.streakDays || 0) + 1 : 1;
            stats.lastStudyDate = day;
        }
        const activity = {day};
        for (const key of ['sentencesPracticed','chapterRead','studyTime']) {
            if (!changes[key]) continue;
            activity[key] = changes[key];
            const field = key === 'studyTime' ? 'totalStudyTime' : key;
            stats[field] = (stats[field] || 0) + changes[key];
        }
        if (changes.studyTime) {
            stats.dailyStudyTime ||= {};
            stats.dailyStudyTime[day] = (stats.dailyStudyTime[day] || 0) + changes.studyTime;
        }
        if (changes.wordsLearned) stats.wordsLearned = (stats.wordsLearned || 0) + changes.wordsLearned;
        localStorage.setItem('shadowStats', JSON.stringify(stats));
        shadowReport({activity});
    };
})();
