// 只问能用原文核对的内容。题目和证据始终来自打开练习时的同一章。
function chapterQuestions(chapter) {
    const rows = (chapter?.sentences || []).map((text, i) => ({text, number:i+1}))
        .filter(r => typeof r.text === 'string' && r.text.length <= 240);
    const words = text => [...text.matchAll(/\b[A-Za-z]{4,}\b/g)];
    const pool = [...new Set(rows.flatMap(r => words(r.text).map(m => m[0].toLowerCase())))];
    const questions = [];
    if (pool.length < 3) return questions;
    const used = new Set();
    for (const row of rows) {
        const match = words(row.text).find(m => !used.has(m[0].toLowerCase()));
        if (!match) continue;
        const word = match[0].toLowerCase();
        used.add(word);
        const options = pool.filter(v => v !== word).slice(0, 2);
        options.splice((row.number + word.length) % 3, 0, word);
        const prompt = row.text.slice(0, match.index) + '____' + row.text.slice(match.index + word.length);
        questions.push({q:prompt, o:options, a:options.indexOf(word), evidence:row.text, number:row.number});
        if (questions.length === 5) break;
    }
    return questions;
}

let compQuestions = [];
let compIndex = 0;
let compCorrect = 0;
let answered = false;
function showComprehensionModal() {
    const chapter = bookData?.chapters[currentChapterIndex];
    compQuestions = chapterQuestions(chapter);
    compIndex = compCorrect = 0;
    document.getElementById('comp-modal').classList.add('show');
    showCompQuestion();
}

function showCompQuestion() {
    const content = document.getElementById('comp-content');
    const item = compQuestions[compIndex];
    if (!item) {
        content.textContent = compQuestions.length
            ? '练习完成，答对 ' + compCorrect + ' / ' + compQuestions.length + ' 题。'
            : '这章可用的英文词句太少，换一章再试吧。';
        return;
    }
    answered = false;
    content.innerHTML = `
        <div class="comp-progress">${compIndex+1} / ${compQuestions.length} · 按原文填空</div>
        <div class="comp-question">${escapeHtml(item.q)}</div>
        <div class="comp-options">${item.o.map((word, i) =>
            `<button class="comp-option" data-action="selectCompAnswer" data-arg="${i}">${escapeHtml(word)}</button>`
        ).join('')}</div>
        <p id="comp-evidence" role="status"></p>
        <button id="comp-next" class="btn btn-primary" data-action="advanceComp" hidden></button>`;
}

function selectCompAnswer(selected) {
    const item = compQuestions[compIndex];
    if (answered || !item) return;
    answered = true;
    if (selected === item.a) compCorrect++;
    document.querySelectorAll('#comp-content .comp-option').forEach((el,i) => {
        el.disabled = true;
        if (i === item.a) el.classList.add('correct');
        else if (i === selected) el.classList.add('wrong');
    });
    document.getElementById('comp-evidence').textContent =
        (selected === item.a ? '答对了。' : '再读一遍。') + '第 ' + item.number + ' 句：' + item.evidence;
    const next = document.getElementById('comp-next');
    next.hidden = false;
    next.textContent = compIndex + 1 === compQuestions.length ? '查看结果' : '下一题';
    next.focus();
}

function advanceComp() {
    if (!answered) return;
    answered = false;
    compIndex++;
    showCompQuestion();
}

function closeCompModal() {
    compQuestions = [];
    document.getElementById('comp-modal').classList.remove('show');
}
