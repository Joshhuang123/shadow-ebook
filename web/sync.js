// 一个页面持有一个固定的学习版本。旧页的请求绝不能自动升级后重发。
(() => {
    const versionKey = 'shadowEpoch';
    const cached = Number(localStorage.getItem(versionKey) || 0);
    let expired = false;
    function reset(next) {
        expired = true;
        if (Number(localStorage.getItem(versionKey) || 0) < next) {
            for (const key of ['shadowStats', 'lookedWords', 'vocabulary', 'grammarProgress']) {
                localStorage.removeItem(key);
            }
            localStorage.setItem(versionKey, next);
        }
        location.reload();
    }
    addEventListener('storage', e => {
        if (e.key === versionKey && Number(e.newValue) > cached) reset(Number(e.newValue));
    });
    const ready = fetch('/api/learning/state', {cache: 'no-store'})
        .then(r => r.json()).then(state => {
            if (state.epoch > cached) reset(state.epoch);
            return state;
        }).catch(() => ({epoch: cached}));

    async function send(url, options) {
        const state = await ready;
        if (expired) throw new Error('学习记录已重置');
        const r = await fetch(url, {...options, headers: {
            ...options.headers, 'X-Learning-Epoch': String(state.epoch)
        }});
        if (r.status === 409) {
            const info = await r.clone().json();
            if (info.epoch > cached) reset(info.epoch);
        }
        return r;
    }
    window.learningFetch = send;
    window.shadowReport = payload => send('/api/parent/data', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload), credentials: 'omit', keepalive: true
    }).catch(() => {});
})();
