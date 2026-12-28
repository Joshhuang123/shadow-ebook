// 孩子页用本机秒数，家长页用家庭汇总。日期按本地日历推算，避免夏令时错一天。
window.StudyWeek = (() => {
    const key = date => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')].join('-');

    function duration(seconds) {
        const h = Math.floor(seconds / 3600);
        const m = Math.floor(seconds / 60) % 60;
        const s = seconds % 60;
        return (h ? h + ' 小时 ' : '') + (m ? m + ' 分 ' : '') +
            (s || !seconds ? s + ' 秒' : '');
    }

    function days(stats) {
        const today = new Date();
        return Array.from({length: 7}, (_, i) => {
            const date = new Date(today);
            date.setDate(today.getDate() + i - 6);
            const name = '周' + '日一二三四五六'[date.getDay()];
            const value = stats.dailyStudyTime
                ? stats.dailyStudyTime[key(date)] : (stats.weeklyMinutes?.[name] || 0) * 60;
            const seconds = Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
            return {name: i === 6 ? '今天' : name, date: key(date), seconds};
        });
    }

    function streak(stats) {
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        return stats.lastStudyDate && stats.lastStudyDate < key(yesterday) ? 0 : stats.streakDays || 0;
    }

    function render(chart, stats) {
        const week = days(stats);
        const max = Math.max(...week.map(d => d.seconds));
        const total = week.reduce((sum, d) => sum + d.seconds, 0);
        const active = week.filter(d => d.seconds).length;
        chart.classList.toggle('is-empty', !max);
        if (!max) {
            chart.textContent = '近 7 天还没有时长记录。开始阅读或跟读后，这里会显示每天的学习时间。';
            return;
        }
        chart.innerHTML = `
            <div class="week-summary"><strong>${duration(total)}</strong><span>学习了 ${active} 天</span></div>
            <div class="week-bars" role="group" aria-label="按天查看学习时长"></div>
            <div class="week-detail" role="status"></div>`;
        const bars = chart.querySelector('.week-bars');
        const detail = chart.querySelector('.week-detail');
        function select(i) {
            const day = week[i];
            detail.textContent = day.date.slice(5).replace('-', ' 月 ') + ' 日 · ' +
                (day.seconds ? duration(day.seconds) : '没有时长记录');
            Array.from(bars.children).forEach((button, j) => button.setAttribute('aria-pressed', String(i === j)));
        }
        week.forEach((day, i) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'week-day';
            button.setAttribute('aria-label', day.date + ' ' + duration(day.seconds));
            const minutes = Math.floor(day.seconds / 60);
            const value = !day.seconds ? '—' : !minutes ? '<1' : minutes;
            button.innerHTML = `<span class="week-value">${value}</span>
                <span class="bar"></span><span class="week-label">${day.name}</span>`;
            button.querySelector('.bar').style.height = (day.seconds ? Math.max(3, day.seconds / max * 93) : 0) + 'px';
            button.addEventListener('click', () => select(i));
            bars.appendChild(button);
        });
        select(6);
    }
    return {render, streak, duration};
})();
