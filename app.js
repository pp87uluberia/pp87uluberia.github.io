// Requires common.js (APPS_SCRIPT_URL, fetchJson, initTheme, setTheme, updateStatus, showToast, escapeHtml)

const SAMPLE_ROWS = [
    // Placeholder refs only: real sheet IDs must never appear in client code.
    { className: '', subject: 'Physics', chapter: 'One', setNo: '1', setId: 'sample-physics-one-1' },
    { className: '', subject: 'Physics', chapter: 'Two', setNo: '1', setId: 'sample-physics-two-1' },
    { className: '', subject: 'Physics', chapter: 'Two', setNo: '2', setId: 'sample-physics-two-2' },
    { className: '', subject: 'Chemistry', chapter: 'One', setNo: '1', setId: 'sample-chemistry-one-1' }
];

// Hierarchy: Class -> Subject -> Chapter -> Sets. Maps keep sheet order and are safe for odd names.
// structuredData: Map<classKey, { name, subjects: Map<subjectKey, { name, chapters: Map<chapterKey, { name, sets: [{ setNo, link }] }> }> }>
// Keys are lower-cased/trimmed so "Physics" and "physics " land in the same folder.
// If the directory sheet has no class column, there is a single class with key '' and the class step is skipped.
let structuredData = new Map();
let hasClassLevel = false;
let currentView = 'classes'; // 'classes' | 'subjects' | 'chapters'
let activeClass = null;      // class key ('' when there is no class level)
let activeSubject = null;    // subject key
let dataLoaded = false;

const normalizeName = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const keyOf = (value) => normalizeName(value).toLowerCase();
const formatSetLabel = (setNo) => (/^\d+$/.test(setNo) ? `Set ${setNo}` : setNo);
const el = (id) => document.getElementById(id);

// "Class 10", "10th", "Grade 10" and "10" are the same class; mirrors the server's matching.
const classKeyOf = (name) => String(name ?? '').toLowerCase()
    .replace(/\b(class|grade|std|standard)\b\.?/g, '')
    .replace(/(\d+)(st|nd|rd|th)\b/g, '$1')
    .replace(/[^a-z0-9]+/g, '');

function formatClassLabel(name) {
    const text = normalizeName(name);
    if (!text) return 'All Classes';
    if (/^(class|grade|std|standard)\b/i.test(text)) return text;
    return text.length <= 6 ? `Class ${text}` : text; // "X" -> "Class X", "10" -> "Class 10"
}

// A set's class cell may list several classes ("9, 10"); blank / "All" / "*" means every class (returns null).
function parseClassList(value) {
    const raw = normalizeName(value);
    if (!raw) return null;
    const parts = raw.split(/\s*[,;/&|]+\s*/).map(normalizeName).filter(Boolean);
    if (parts.length === 0 || parts.some((part) => /^(all|\*)$/i.test(part))) return null;
    return parts;
}

window.addEventListener('DOMContentLoaded', () => {
    initTheme();
    fetchSheetData();
});

// Back/forward (e.g. returning from exam.html) restores the folder you were in.
window.addEventListener('hashchange', () => {
    if (dataLoaded) syncFromHash();
});

function syncFromHash() {
    const params = new URLSearchParams(location.hash.replace(/^#/, ''));
    const classKey = hasClassLevel ? (params.get('class') || '') : '';
    const subjectKey = params.get('subject') || '';

    if (hasClassLevel && !structuredData.has(classKey)) {
        renderClasses();
        return;
    }
    const classEntry = structuredData.get(classKey);
    if (classEntry && subjectKey && classEntry.subjects.has(subjectKey)) {
        renderChapters(classKey, subjectKey);
    } else {
        renderSubjects(classKey);
    }
}

// Sets the hash (which fires "hashchange" and renders); re-renders directly if the hash would not change.
function goToHash(params) {
    const next = params.toString();
    if (location.hash.replace(/^#/, '') === next) {
        renderCurrentView();
    } else {
        location.hash = next;
    }
}

async function fetchSheetData() {
    dataLoaded = false;
    updateStatus('connecting', 'Syncing...');

    el('loading-view').classList.remove('hidden');
    el('classes-view').classList.add('hidden');
    el('subjects-view').classList.add('hidden');
    el('chapters-view').classList.add('hidden');
    el('fallback-banner').classList.add('hidden');

    try {
        const data = await fetchJson(`${APPS_SCRIPT_URL}?action=getDirectory`, {}, 20000);
        if (data.status !== 'ok') {
            throw new Error(data.message || 'Apps Script error');
        }

        const parsedRows = data.rows || [];
        if (parsedRows.length === 0) {
            throw new Error('No rows found in the Google Sheet.');
        }

        buildHierarchy(parsedRows);
        updateStatus('connected', 'Live Sheet');
    } catch (error) {
        console.warn('Apps Script fetch failed, loading sample folders:', error);
        buildHierarchy(SAMPLE_ROWS);
        updateStatus('demo', 'Sample Mode');

        el('fallback-reason').innerHTML = `Could not reach Apps Script (${escapeHtml(error.message)}).`;
        el('fallback-banner').classList.remove('hidden');
    } finally {
        el('loading-view').classList.add('hidden');
        dataLoaded = true;
        syncFromHash();
    }
}

function buildHierarchy(rows) {
    structuredData = new Map();

    const parsed = rows
        .map((row) => ({ row, classes: parseClassList(row.className) }))
        .filter(({ row }) => normalizeName(row.subject));

    // Class folders, in order of first appearance.
    const classNames = new Map();
    parsed.forEach(({ classes }) => {
        (classes || []).forEach((name) => {
            const key = classKeyOf(name);
            if (key && !classNames.has(key)) classNames.set(key, name);
        });
    });

    hasClassLevel = classNames.size > 0;
    if (!hasClassLevel) classNames.set('', '');
    classNames.forEach((name, key) => structuredData.set(key, { name, subjects: new Map() }));
    const allClassKeys = [...classNames.keys()];

    parsed.forEach(({ row, classes }) => {
        const subject = normalizeName(row.subject);
        const chapter = normalizeName(row.chapter) || 'General Chapter';
        const setNo = normalizeName(row.setNo) || '1';
        const link = String(row.setId ?? '').trim(); // opaque set reference from the server

        // A set listed for several classes appears in each; a blank/"All" set appears in every class.
        let targets = allClassKeys;
        if (hasClassLevel && classes) {
            const own = [...new Set(classes.map(classKeyOf).filter(Boolean))];
            if (own.length) targets = own;
        }

        targets.forEach((classKey) => addSet(classKey, subject, chapter, setNo, link));
    });
}

function addSet(classKey, subject, chapter, setNo, link) {
    const classEntry = structuredData.get(classKey);
    if (!classEntry) return;

    const subjectKey = keyOf(subject);
    const chapterKey = keyOf(chapter);

    if (!classEntry.subjects.has(subjectKey)) {
        classEntry.subjects.set(subjectKey, { name: subject, chapters: new Map() });
    }
    const subjectEntry = classEntry.subjects.get(subjectKey);

    if (!subjectEntry.chapters.has(chapterKey)) {
        subjectEntry.chapters.set(chapterKey, { name: chapter, sets: [] });
    }
    const sets = subjectEntry.chapters.get(chapterKey).sets;

    const existing = sets.find((item) => keyOf(item.setNo) === keyOf(setNo));
    if (!existing) {
        sets.push({ setNo, link });
    } else if (!existing.link && link) {
        existing.link = link; // fill a missing link from a later duplicate row
    } else if (link && existing.link !== link) {
        console.warn(`Duplicate set "${setNo}" in ${subject} / ${chapter} with a different link was ignored.`);
    }
}

function renderCurrentView() {
    if (currentView === 'chapters' && activeSubject !== null) {
        renderChapters(activeClass ?? '', activeSubject);
    } else if (currentView === 'subjects' || !hasClassLevel) {
        renderSubjects(activeClass ?? '');
    } else {
        renderClasses();
    }
}

/* ---------- Navigation bar ---------- */
function updateNav(view, classEntry, subjectEntry) {
    const tabClasses = el('nav-tab-classes');
    const tabSubjects = el('nav-tab-subjects');
    const tabChapters = el('nav-tab-chapters');
    const classLabel = classEntry ? formatClassLabel(classEntry.name) : '';

    tabClasses.classList.toggle('hidden', !hasClassLevel);
    tabClasses.classList.toggle('active-tab', view === 'classes');

    if (hasClassLevel) {
        tabSubjects.textContent = classLabel;
        tabSubjects.classList.toggle('hidden', view === 'classes');
    } else {
        tabSubjects.textContent = 'All Subjects';
        tabSubjects.classList.remove('hidden');
    }
    tabSubjects.classList.toggle('active-tab', view === 'subjects');

    tabChapters.classList.toggle('hidden', view !== 'chapters');
    tabChapters.classList.toggle('active-tab', view === 'chapters');
    if (subjectEntry) tabChapters.textContent = subjectEntry.name;

    el('mobile-nav-title').textContent =
        view === 'classes' ? 'Classes'
            : view === 'subjects' ? (hasClassLevel ? classLabel : 'Subject Folders')
                : (subjectEntry ? subjectEntry.name : '');
}

// Shared card builder for the class and subject grids (focusable, announced as a button, Enter/Space open it).
function createFolderCard({ badge, iconClass, title, meta, ariaLabel, delay, onOpen }) {
    const card = document.createElement('div');
    card.className = 'folder-card';
    card.style.animationDelay = `${delay * 0.05}s`;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', ariaLabel);
    card.onclick = onOpen;
    card.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onOpen();
        }
    });

    card.innerHTML = `
        <span class="role-badge">${escapeHtml(badge)}</span>
        <div class="folder-icon-wrap">
            <i class="${iconClass}"></i>
        </div>
        <h3>${escapeHtml(title)}</h3>
        <span class="folder-meta">${escapeHtml(meta)} &rarr;</span>
    `;
    return card;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function countSets(chaptersMap) {
    return [...chaptersMap.values()].reduce((acc, chapter) => acc + chapter.sets.length, 0);
}

/* ---------- View 1: classes ---------- */
function renderClasses() {
    if (!hasClassLevel) {
        renderSubjects('');
        return;
    }
    currentView = 'classes';
    activeClass = null;
    activeSubject = null;

    el('classes-view').classList.remove('hidden');
    el('subjects-view').classList.add('hidden');
    el('chapters-view').classList.add('hidden');
    el('directory-hint').textContent = 'Select your class to see its subjects.';
    updateNav('classes', null, null);

    const grid = el('classes-grid');
    grid.innerHTML = '';
    const allClasses = [...structuredData.entries()];
    el('class-count').textContent = allClasses.length;
    el('classes-empty').classList.toggle('hidden', allClasses.length > 0);

    allClasses.forEach(([classKey, classEntry], idx) => {
        const subjectCount = classEntry.subjects.size;
        const totalSets = [...classEntry.subjects.values()].reduce((acc, subject) => acc + countSets(subject.chapters), 0);
        const label = formatClassLabel(classEntry.name);

        grid.appendChild(createFolderCard({
            badge: plural(subjectCount, 'Subject', 'Subjects'),
            iconClass: 'fa-solid fa-school',
            title: label,
            meta: `${totalSets} Available ${totalSets === 1 ? 'Set' : 'Sets'}`,
            ariaLabel: `Open ${label}, ${plural(subjectCount, 'subject', 'subjects')}`,
            delay: idx,
            onOpen: () => openClassFolder(classKey)
        }));
    });
}

function openClassFolder(classKey) {
    goToHash(new URLSearchParams({ class: classKey }));
}

/* ---------- View 2: subjects of a class ---------- */
function renderSubjects(classKey) {
    const classEntry = structuredData.get(classKey) || { name: '', subjects: new Map() };

    currentView = 'subjects';
    activeClass = classKey;
    activeSubject = null;

    el('classes-view').classList.add('hidden');
    el('subjects-view').classList.remove('hidden');
    el('chapters-view').classList.add('hidden');

    el('class-banner').classList.toggle('hidden', !hasClassLevel);
    el('active-class-title').textContent = formatClassLabel(classEntry.name);
    el('directory-hint').textContent = 'Select a subject folder to browse chapters and choose your Set No.';
    updateNav('subjects', classEntry, null);

    const grid = el('subjects-grid');
    const emptyState = el('subjects-empty');
    grid.innerHTML = '';

    const allSubjects = [...classEntry.subjects.entries()];
    el('subject-count').textContent = allSubjects.length;

    if (allSubjects.length === 0) {
        emptyState.classList.remove('hidden');
        return;
    }
    emptyState.classList.add('hidden');

    allSubjects.forEach(([subjectKey, subjectEntry], idx) => {
        const chapterCount = subjectEntry.chapters.size;
        const totalSets = countSets(subjectEntry.chapters);

        grid.appendChild(createFolderCard({
            badge: plural(chapterCount, 'Chapter', 'Chapters'),
            iconClass: 'fa-solid fa-folder',
            title: subjectEntry.name,
            meta: `${totalSets} Available ${totalSets === 1 ? 'Set' : 'Sets'}`,
            ariaLabel: `Open ${subjectEntry.name} folder, ${plural(chapterCount, 'chapter', 'chapters')}`,
            delay: idx,
            onOpen: () => openSubjectFolder(subjectKey)
        }));
    });
}

function openSubjectFolder(subjectKey) {
    // Changing the hash fires "hashchange", which renders the chapters view
    // and makes the browser Back button return to the subject list.
    const params = new URLSearchParams();
    if (hasClassLevel) params.set('class', activeClass ?? '');
    params.set('subject', subjectKey);
    goToHash(params);
}

/* ---------- View 3: chapters & set selection ---------- */
function renderChapters(classKey, subjectKey) {
    const classEntry = structuredData.get(classKey);
    const subjectEntry = classEntry && classEntry.subjects.get(subjectKey);
    if (!subjectEntry) {
        renderSubjects(classKey);
        return;
    }

    currentView = 'chapters';
    activeClass = classKey;
    activeSubject = subjectKey;

    el('classes-view').classList.add('hidden');
    el('subjects-view').classList.add('hidden');
    el('chapters-view').classList.remove('hidden');

    el('active-subject-title').textContent = hasClassLevel
        ? `${subjectEntry.name} · ${formatClassLabel(classEntry.name)}`
        : subjectEntry.name;
    el('directory-hint').textContent = 'Choose your Set No. and start the exam.';
    updateNav('chapters', classEntry, subjectEntry);

    const listContainer = el('chapters-list');
    const emptyState = el('chapters-empty');
    listContainer.innerHTML = '';

    const allChapters = [...subjectEntry.chapters.entries()];
    el('chapter-count').textContent = allChapters.length;

    if (allChapters.length === 0) {
        emptyState.classList.remove('hidden');
        return;
    }
    emptyState.classList.add('hidden');

    allChapters.forEach(([chapterKey, chapterEntry], idx) => {
        const sets = chapterEntry.sets;
        const rowId = `chapter-row-${idx}`;

        const optionsHtml = sets.map((item, sIdx) =>
            `<option value="${sIdx}">${escapeHtml(formatSetLabel(item.setNo))}</option>`
        ).join('');

        const firstExamUrl = sets[0]
            ? buildExamUrl(subjectEntry.name, chapterEntry.name, sets[0].setNo, sets[0].link)
            : '';

        const row = document.createElement('div');
        row.className = 'chapter-card';
        row.style.animationDelay = `${idx * 0.05}s`;

        row.innerHTML = `
            <div class="chapter-info">
                <div class="chapter-number">${idx + 1}</div>
                <div class="chapter-title-wrap">
                    <h4>${escapeHtml(chapterEntry.name)}</h4>
                    <p>${sets.length} available ${sets.length === 1 ? 'set' : 'sets'}</p>
                </div>
            </div>

            <div class="chapter-controls">
                <label class="set-label" for="select-${rowId}">Set No:</label>
                <select id="select-${rowId}">
                    ${optionsHtml}
                </select>

                <a id="btn-${rowId}"
                   href="${firstExamUrl ? escapeHtml(firstExamUrl) : '#'}"
                   class="action-btn ${firstExamUrl ? '' : 'hidden'}">
                    <i class="fa-solid fa-play"></i>
                    <span>Start Exam</span>
                </a>
            </div>
        `;

        // Listener instead of an inline onchange="..." string, so names containing
        // quotes/HTML can't break the markup or inject script.
        const select = row.querySelector('select');
        select.addEventListener('change', () => {
            handleSetChange(classKey, subjectKey, chapterKey, select.value, `btn-${rowId}`);
        });

        listContainer.appendChild(row);
    });
}

function buildExamUrl(subject, chapter, setNo, setRef) {
    const ref = String(setRef ?? '').trim();
    if (!ref || ref === '#') return '';
    const params = new URLSearchParams({
        ref, // opaque reference; the real Google Sheet ID never reaches the browser
        subject,
        chapter,
        set: formatSetLabel(setNo)
    });
    return `exam.html?${params.toString()}`;
}

function handleSetChange(classKey, subjectKey, chapterKey, setIndex, btnId) {
    const classEntry = structuredData.get(classKey);
    const subjectEntry = classEntry && classEntry.subjects.get(subjectKey);
    const chapterEntry = subjectEntry && subjectEntry.chapters.get(chapterKey);
    const selectedItem = chapterEntry && chapterEntry.sets[Number(setIndex)];
    if (!selectedItem) return;

    const examUrl = buildExamUrl(subjectEntry.name, chapterEntry.name, selectedItem.setNo, selectedItem.link);

    const actionBtn = el(btnId);
    if (actionBtn) {
        if (examUrl) {
            actionBtn.href = examUrl;
            actionBtn.classList.remove('hidden');
        } else {
            actionBtn.href = '#';
            actionBtn.classList.add('hidden');
        }
    }

    showToast(`Selected ${formatSetLabel(selectedItem.setNo)} for Chapter "${chapterEntry.name}"`);
}

/* ---------- Navigation actions used by the navbar / buttons ---------- */
// Home: the class list (or the subject list when the sheet has no classes).
function navigateToClasses() {
    goToHash(new URLSearchParams());
}

// One level up from chapters: the subject list of the current class.
function navigateToSubjects() {
    const params = new URLSearchParams();
    if (hasClassLevel && activeClass) params.set('class', activeClass);
    goToHash(params);
}
