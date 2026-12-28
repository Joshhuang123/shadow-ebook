// 两页都以服务端的到期时间和尝试次数为准。旧词条仅在首次升级时补交一次。
window.ReviewStore = (() => {
    const migration = learningReady.then(async state => {
        if (!state || state.epoch !== 0 || localStorage.getItem('shadowMigrated')) return;
        const words = JSON.parse(localStorage.getItem('vocabulary') || '[]');
        if (words.length) {
            const r = await shadowReport({vocabulary: {newWords: words}});
            if (!r?.ok) return;
        }
        localStorage.setItem('shadowMigrated', '1');
    });
    return {
        async due() {
            try {
                await migration;
                const r = await fetch('/api/vocab/stats');
                return (await r.json()).due_now;
            } catch { return null; }
        },
        async queue() {
            await migration;
            const r = await fetch('/api/vocab/review-queue?limit=20');
            const data = await r.json();
            if (!r.ok || !data.success) throw new Error('复习记录暂不可用');
            return data.queue;
        },
        async answer(item, correct) {
            const r = await learningFetch('/api/vocab/review', {
                method:'POST', headers:{'Content-Type':'application/json'},
                body:JSON.stringify({word:item.word, correct, reviewCount:item.review_count})
            });
            return r.json();
        }
    };
})();
