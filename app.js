const SVG_NS = 'http://www.w3.org/2000/svg';

const state = {
  meta: {
    babyName: 'Baby',
    title: 'Baby’s Log',
    subtitle: '成长手记',
    birthDate: '2026-09-08',
  },
  days: [],
  sortOrder: 'desc', // 'desc' (newest first) or 'asc' (birth first)
  activeDate: null,
  stackIndexByDate: new Map(),
  expandedDates: new Set(),
  lightbox: {
    photos: [],
    index: 0,
    day: null,
  },
  pendingFiles: [],
  svgMetrics: {
    totalLength: 0,
    nodeLengths: [],
    nodePaths: [],
    progressPaths: [],
  },
};

const els = {
  siteTitle: document.getElementById('siteTitle'),
  siteSubtitle: document.getElementById('siteSubtitle'),
  mobileTitle: document.getElementById('mobileTitle'),
  mobileSubtitle: document.getElementById('mobileSubtitle'),
  mobileDateStrip: document.getElementById('mobileDateStrip'),
  timelineSvg: document.getElementById('timelineSvg'),
  basePathGroup: document.getElementById('basePathGroup'),
  progressPathGroup: document.getElementById('progressPathGroup'),
  nodesGroup: document.getElementById('nodesGroup'),
  timelineLabels: document.getElementById('timelineLabels'),
  railStats: document.getElementById('railStats'),
  journalStream: document.getElementById('journalStream'),
  sortToggleBtn: document.getElementById('sortToggleBtn'),
  sortToggleLabel: document.getElementById('sortToggleLabel'),
  mobileSortBtn: document.getElementById('mobileSortBtn'),
  addPhotoBtn: document.getElementById('addPhotoBtn'),
  mobileAddBtn: document.getElementById('mobileAddBtn'),
  photoFileInput: document.getElementById('photoFileInput'),
  addModal: document.getElementById('addModal'),
  closeAddModalBtn: document.getElementById('closeAddModalBtn'),
  cancelAddBtn: document.getElementById('cancelAddBtn'),
  confirmAddBtn: document.getElementById('confirmAddBtn'),
  addDateInput: document.getElementById('addDateInput'),
  addNoteInput: document.getElementById('addNoteInput'),
  addPreviewList: document.getElementById('addPreviewList'),
  lightbox: document.getElementById('lightbox'),
  lightboxImg: document.getElementById('lightboxImg'),
  lightboxCaption: document.getElementById('lightboxCaption'),
  lightboxClose: document.getElementById('lightboxClose'),
  lightboxPrev: document.getElementById('lightboxPrev'),
  lightboxNext: document.getElementById('lightboxNext'),
};

/* =========================================
   Date & Baby Age Helpers
   ========================================= */
function parseLocalDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function formatDotDate(dateStr) {
  return dateStr.replace(/-/g, '.');
}

function getAgeInfo(dateStr, birthDateStr) {
  const target = parseLocalDate(dateStr);
  const birth = parseLocalDate(birthDateStr);
  const diffDays = Math.floor((target - birth) / (1000 * 60 * 60 * 24));
  const dayNumber = Math.max(1, diffDays + 1);

  if (diffDays <= 0) {
    return {
      dayNumber: 1,
      shortLabel: 'DAY 1 · 诞生',
      fullLabel: '出生第 1 天 · 初次见面',
    };
  }

  let months =
    (target.getFullYear() - birth.getFullYear()) * 12 +
    (target.getMonth() - birth.getMonth());
  let days = target.getDate() - birth.getDate();

  if (days < 0) {
    months -= 1;
    const prevMonthLastDay = new Date(
      target.getFullYear(),
      target.getMonth(),
      0
    ).getDate();
    days += prevMonthLastDay;
  }

  let monthText = '';
  if (months >= 1) {
    monthText = days > 0 ? `${months}个月${days}天` : `满${months}个月`;
  }

  return {
    dayNumber,
    shortLabel: monthText ? `第 ${dayNumber} 天 · ${monthText}` : `第 ${dayNumber} 天`,
    fullLabel: monthText
      ? `出生第 ${dayNumber} 天 · ${monthText}`
      : `出生第 ${dayNumber} 天`,
  };
}

function getOrderedDays() {
  const list = [...state.days];
  list.sort((a, b) =>
    state.sortOrder === 'desc'
      ? b.date.localeCompare(a.date)
      : a.date.localeCompare(b.date)
  );
  return list;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderNoteWithHighlight(note, highlight) {
  if (!note) return '';
  if (!highlight || !note.includes(highlight)) {
    return escapeHtml(note);
  }
  const idx = note.indexOf(highlight);
  const before = escapeHtml(note.slice(0, idx));
  const mid = escapeHtml(highlight);
  const after = escapeHtml(note.slice(idx + highlight.length));
  return `${before}<span class="sketch-underline">${mid}</span>${after}`;
}

/* =========================================
   Hand-Drawn Winding SVG Timeline
   ========================================= */
function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * Compute organic Catmull-Rom -> Cubic Bezier SVG path through control points.
 */
function buildSmoothPath(points, tension = 0.5) {
  if (points.length < 2) return '';
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + ((p2.x - p0.x) / 6) * tension * 2;
    const cp1y = p1.y + ((p2.y - p0.y) / 6) * tension * 2;
    const cp2x = p2.x - ((p3.x - p1.x) / 6) * tension * 2;
    const cp2y = p2.y - ((p3.y - p1.y) / 6) * tension * 2;

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

/**
 * Hand-drawn slightly imperfect circular ring path centered at (cx, cy).
 */
function buildHandCirclePath(cx, cy, r = 6.2, seed = 0) {
  const j1 = Math.sin(seed * 2.1) * 0.7;
  const j2 = Math.cos(seed * 1.7) * 0.7;
  const x0 = cx - r + j1;
  const y0 = cy + j2;
  return [
    `M ${x0.toFixed(1)} ${y0.toFixed(1)}`,
    `C ${(cx - r).toFixed(1)} ${(cy - r * 0.92).toFixed(1)}, ${(cx + r * 0.85).toFixed(1)} ${(cy - r * 1.05).toFixed(1)}, ${(cx + r + j2 * 0.5).toFixed(1)} ${(cy - 0.5).toFixed(1)}`,
    `C ${(cx + r * 1.04).toFixed(1)} ${(cy + r * 0.92).toFixed(1)}, ${(cx - r * 0.88).toFixed(1)} ${(cy + r * 1.04).toFixed(1)}, ${(x0 + 0.6).toFixed(1)} ${(y0 + 1.1).toFixed(1)}`,
  ].join(' ');
}

/**
 * Approximate arc length on an SVG path closest to a target point (x, y).
 */
function findArcLengthForPoint(pathEl, targetX, targetY) {
  const total = pathEl.getTotalLength();
  const steps = 160;
  let bestLen = 0;
  let bestDist = Infinity;

  for (let i = 0; i <= steps; i++) {
    const len = (total * i) / steps;
    const pt = pathEl.getPointAtLength(len);
    const dist = (pt.x - targetX) ** 2 + (pt.y - targetY) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      bestLen = len;
    }
  }
  return bestLen;
}

function renderSketchTimeline(days) {
  const svg = els.timelineSvg;
  const baseGroup = els.basePathGroup;
  const progressGroup = els.progressPathGroup;
  const nodesGroup = els.nodesGroup;
  const labelsWrap = els.timelineLabels;

  baseGroup.innerHTML = '';
  progressGroup.innerHTML = '';
  nodesGroup.innerHTML = '';
  labelsWrap.innerHTML = '';

  if (!days.length) return;

  const width = 320;
  const topLead = 46;
  const stepY = days.length <= 5 ? 92 : Math.max(66, Math.min(86, 460 / days.length));
  const bottomTail = 66;
  const totalHeight = topLead + (days.length - 1) * stepY + bottomTail + 24;

  svg.setAttribute('viewBox', `0 0 ${width} ${totalHeight}`);

  // Organic winding horizontal pattern inspired by the reference curve
  const xPattern = [104, 152, 128, 174, 134, 108, 162];
  const nodePoints = days.map((day, idx) => {
    const baseX = xPattern[idx % xPattern.length];
    const wave = idx >= xPattern.length ? Math.sin(idx * 1.3) * 14 : 0;
    return {
      x: baseX + wave,
      y: topLead + idx * stepY,
      day,
      idx,
    };
  });

  // Lead-in start point above first node, and graceful curved tail below last node
  const first = nodePoints[0];
  const last = nodePoints[nodePoints.length - 1];
  const startPt = { x: Math.max(76, first.x - 24), y: 10 };
  const midTailPt = {
    x: last.x + (last.x > 140 ? -24 : 28),
    y: last.y + bottomTail * 0.55,
  };
  const endPt = {
    x: midTailPt.x + (midTailPt.x > 140 ? -12 : 12),
    y: last.y + bottomTail,
  };

  const allPoints = [startPt, ...nodePoints, midTailPt, endPt];
  const mainD = buildSmoothPath(allPoints, 0.54);

  // Hand-drawn arrowhead at the end of the curve
  const angle = Math.atan2(endPt.y - midTailPt.y, endPt.x - midTailPt.x);
  const arrowLen = 10;
  const leftWingX = endPt.x - arrowLen * Math.cos(angle - 0.52);
  const leftWingY = endPt.y - arrowLen * Math.sin(angle - 0.52);
  const rightWingX = endPt.x - arrowLen * Math.cos(angle + 0.52);
  const rightWingY = endPt.y - arrowLen * Math.sin(angle + 0.52);
  const arrowD = `M ${leftWingX.toFixed(1)} ${leftWingY.toFixed(1)} Q ${(endPt.x - 1).toFixed(1)} ${(endPt.y - 1).toFixed(1)}, ${endPt.x.toFixed(1)} ${endPt.y.toFixed(1)} L ${rightWingX.toFixed(1)} ${rightWingY.toFixed(1)}`;

  // 1. Charcoal base stroke (main + subtle dry-brush companion)
  const baseMain = createSvgEl('path', {
    d: mainD,
    fill: 'none',
    stroke: '#48443e',
    'stroke-width': '2.4',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    opacity: '0.88',
  });
  const baseDry = createSvgEl('path', {
    d: mainD,
    fill: 'none',
    stroke: '#48443e',
    'stroke-width': '1.2',
    'stroke-linecap': 'round',
    'stroke-dasharray': '3 4 9 3',
    opacity: '0.35',
    transform: 'translate(0.9, 0.4)',
  });
  const arrowPath = createSvgEl('path', {
    d: arrowD,
    fill: 'none',
    stroke: '#48443e',
    'stroke-width': '2.1',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    opacity: '0.82',
  });
  baseGroup.append(baseMain, baseDry, arrowPath);

  // 2. Terracotta crayon progress stroke
  const totalLength = baseMain.getTotalLength();
  const progMain = createSvgEl('path', {
    d: mainD,
    fill: 'none',
    stroke: '#c94c34',
    'stroke-width': '2.7',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'stroke-dasharray': totalLength,
    'stroke-dashoffset': totalLength,
  });
  const progDry = createSvgEl('path', {
    d: mainD,
    fill: 'none',
    stroke: '#c94c34',
    'stroke-width': '1.3',
    'stroke-linecap': 'round',
    opacity: '0.45',
    'stroke-dasharray': totalLength,
    'stroke-dashoffset': totalLength,
    transform: 'translate(-0.7, 0.5)',
  });
  progressGroup.append(progMain, progDry);

  // 3. Hand-drawn node circles + HTML date labels
  const nodeLengths = [];
  const nodePaths = [];

  nodePoints.forEach((pt, idx) => {
    const arcLen = findArcLengthForPoint(baseMain, pt.x, pt.y);
    nodeLengths.push(arcLen);

    const circlePath = createSvgEl('path', {
      d: buildHandCirclePath(pt.x, pt.y, 6.2, idx + 1),
      fill: 'rgba(236, 232, 223, 0.55)',
      stroke: '#48443e',
      'stroke-width': '1.7',
      'stroke-linecap': 'round',
    });
    nodesGroup.appendChild(circlePath);
    nodePaths.push(circlePath);

    // Place label on the side with more room (alternating organically like reference)
    const placeLeft = idx % 3 === 2 || pt.x > 165;
    const age = getAgeInfo(pt.day.date, state.meta.birthDate);
    const photoCount = pt.day.photos.length;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `timeline-label-btn${placeLeft ? ' align-left' : ''}`;
    btn.dataset.date = pt.day.date;
    btn.style.top = `${(pt.y / totalHeight) * 100}%`;
    btn.style.left = `${((pt.x + (placeLeft ? -16 : 16)) / width) * 100}%`;

    const stackPill =
      photoCount > 1
        ? `<span class="label-stack-pill">· ${photoCount}张</span>`
        : '';

    btn.innerHTML = `
      <span class="label-date">${formatDotDate(pt.day.date)}</span>
      <span class="label-sub">${age.shortLabel}${stackPill}</span>
    `;

    btn.addEventListener('click', () => {
      const targetEl = document.getElementById(`day-${pt.day.date}`);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });

    labelsWrap.appendChild(btn);
  });

  state.svgMetrics = {
    totalLength,
    nodeLengths,
    nodePaths,
    progressPaths: [progMain, progDry],
  };

  updateScrollProgress();
}

function updateScrollProgress() {
  const days = getOrderedDays();
  if (!days.length || !state.svgMetrics.totalLength) return;

  const entryEls = days.map((d) => document.getElementById(`day-${d.date}`)).filter(Boolean);
  if (!entryEls.length) return;

  const anchorY = window.innerHeight * 0.32;
  let activeIdx = 0;
  let frac = 0;

  for (let i = 0; i < entryEls.length; i++) {
    const rect = entryEls[i].getBoundingClientRect();
    if (rect.top <= anchorY) {
      activeIdx = i;
      if (i < entryEls.length - 1) {
        const nextRect = entryEls[i + 1].getBoundingClientRect();
        const span = Math.max(1, nextRect.top - rect.top);
        frac = Math.max(0, Math.min(1, (anchorY - rect.top) / span));
      } else {
        frac = 0;
      }
    }
  }

  // If scrolled near the very bottom, reach the final node cleanly
  const nearBottom =
    window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 40;
  if (nearBottom) {
    activeIdx = entryEls.length - 1;
    frac = 0;
  }

  const { totalLength, nodeLengths, nodePaths, progressPaths } = state.svgMetrics;
  let targetLen = nodeLengths[activeIdx] || 0;
  if (activeIdx < nodeLengths.length - 1) {
    targetLen =
      nodeLengths[activeIdx] +
      (nodeLengths[activeIdx + 1] - nodeLengths[activeIdx]) * frac;
  }

  const dashOffset = Math.max(0, totalLength - targetLen);
  for (const p of progressPaths) {
    p.setAttribute('stroke-dashoffset', dashOffset.toFixed(1));
  }

  // Color passed nodes terracotta red, upcoming nodes charcoal
  nodePaths.forEach((nodePath, idx) => {
    const passed = idx <= activeIdx;
    nodePath.setAttribute('stroke', passed ? '#c94c34' : '#48443e');
    nodePath.setAttribute('stroke-width', idx === activeIdx ? '2.1' : '1.6');
  });

  const activeDate = days[activeIdx]?.date;
  if (activeDate && activeDate !== state.activeDate) {
    state.activeDate = activeDate;
    document.querySelectorAll('.timeline-label-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.date === activeDate);
    });
    document.querySelectorAll('.mobile-pill').forEach((pill) => {
      pill.classList.toggle('is-active', pill.dataset.date === activeDate);
    });
  }
}

/* =========================================
   Right Column: Journal Stream & Stacked Cards
   ========================================= */
function buildSinglePhotoMarkup(day, photo) {
  const isPortrait = photo.height > photo.width;
  const captionLeft = photo.caption || `${formatDotDate(day.date)} · ${photo.time || ''}`;
  return `
    <figure class="photo-figure">
      <div class="photo-frame${isPortrait ? ' is-portrait' : ''}" data-open-lightbox="${day.date}" data-photo-index="0">
        <img src="${photo.src}" alt="${escapeHtml(day.title)}" loading="lazy" />
      </div>
      <figcaption class="photo-footer${isPortrait ? ' photo-footer-portrait' : ''}">
        <span class="photo-caption-left">
          <span class="photo-caption-text">${escapeHtml(captionLeft)}</span>
        </span>
        <span class="photo-footer-actions">
          <button class="action-link" type="button" data-open-lightbox="${day.date}" data-photo-index="0">
            查看大图 ↗
          </button>
        </span>
      </figcaption>
    </figure>
  `;
}

function buildMultiPhotoMarkup(day) {
  const photos = day.photos;
  const activeIndex = state.stackIndexByDate.get(day.date) || 0;
  const isExpanded = state.expandedDates.has(day.date);

  if (isExpanded) {
    const gridItems = photos
      .map(
        (p, i) => `
        <div class="stack-grid-item" data-open-lightbox="${day.date}" data-photo-index="${i}">
          <img src="${p.src}" alt="${escapeHtml(day.title)} (${i + 1})" loading="lazy" />
          <div class="stack-grid-time">${p.time || ''} ${p.caption ? '· ' + escapeHtml(p.caption) : ''}</div>
        </div>
      `
      )
      .join('');

    return `
      <div class="stack-container" data-date="${day.date}">
        <div class="stack-grid">${gridItems}</div>
        <div class="photo-footer photo-footer-grid">
          <span class="photo-caption-left">
            <span class="photo-caption-text">当日共 ${photos.length} 张照片</span>
          </span>
          <span class="photo-footer-actions">
            <button class="action-link" type="button" data-toggle-expand="${day.date}">
              收起叠放
            </button>
          </span>
        </div>
      </div>
    `;
  }

  // Decide stack aspect ratio from the first photo (or majority orientation)
  const portraitCount = photos.filter((p) => p.height > p.width).length;
  const isPortraitStack = portraitCount > photos.length / 2;

  const cardsMarkup = photos
    .map((p, i) => {
      const relPos = (i - activeIndex + photos.length) % photos.length;
      const posAttr = relPos <= 3 ? String(relPos) : 'hidden';
      return `
        <div class="stack-card" data-card-index="${i}" data-pos="${posAttr}">
          <img src="${p.src}" alt="${escapeHtml(day.title)} (${i + 1}/${photos.length})" loading="lazy" />
        </div>
      `;
    })
    .join('');

  const dotsMarkup = photos
    .map(
      (_, i) => `
      <button
        type="button"
        class="stack-dot${i === activeIndex ? ' is-active' : ''}"
        data-stack-jump="${day.date}"
        data-jump-index="${i}"
        aria-label="切换到第 ${i + 1} 张"
      ></button>
    `
    )
    .join('');

  const currentPhoto = photos[activeIndex] || photos[0];
  const captionText = currentPhoto.caption
    ? `${currentPhoto.caption} · ${currentPhoto.time || ''}`
    : `点击叠放照片切换 · ${currentPhoto.time || ''}`;

  return `
    <div class="stack-container" data-date="${day.date}">
      <div
        class="photo-stack${isPortraitStack ? ' is-portrait-stack' : ''}"
        data-stack-date="${day.date}"
        title="点击切换下一张照片"
      >
        ${cardsMarkup}
        <span class="stack-badge">${activeIndex + 1} / ${photos.length}</span>
      </div>
      <div class="photo-footer ${isPortraitStack ? 'photo-footer-portrait' : 'photo-footer-stack'}">
        <span class="photo-caption-left">
          <span class="stack-dots">${dotsMarkup}</span>
          <span class="photo-caption-text">${escapeHtml(captionText)}</span>
        </span>
        <span class="photo-footer-actions">
          <button class="action-link" type="button" data-toggle-expand="${day.date}">
            展开全部
          </button>
          <button class="action-link" type="button" data-open-lightbox="${day.date}" data-photo-index="${activeIndex}">
            查看大图 ↗
          </button>
        </span>
      </div>
    </div>
  `;
}

function cycleStack(dateStr, nextIndex = null) {
  const day = state.days.find((d) => d.date === dateStr);
  if (!day || day.photos.length <= 1) return;

  const stackEl = document.querySelector(`.photo-stack[data-stack-date="${dateStr}"]`);
  const currentIdx = state.stackIndexByDate.get(dateStr) || 0;
  const targetIdx =
    nextIndex !== null ? nextIndex : (currentIdx + 1) % day.photos.length;

  if (targetIdx === currentIdx) return;

  if (stackEl) {
    const topCard = stackEl.querySelector('.stack-card[data-pos="0"]');
    if (topCard) {
      topCard.classList.add('is-shuffling');
    }
    window.setTimeout(() => {
      state.stackIndexByDate.set(dateStr, targetIdx);
      rerenderDayPhotoArea(day);
    }, 180);
  } else {
    state.stackIndexByDate.set(dateStr, targetIdx);
    rerenderDayPhotoArea(day);
  }
}

function rerenderDayPhotoArea(day) {
  const entryEl = document.getElementById(`day-${day.date}`);
  if (!entryEl) return;
  const mediaSlot = entryEl.querySelector('.entry-media');
  if (!mediaSlot) return;
  mediaSlot.innerHTML =
    day.photos.length > 1
      ? buildMultiPhotoMarkup(day)
      : buildSinglePhotoMarkup(day, day.photos[0]);
}

function renderJournalStream(days) {
  const stream = els.journalStream;
  stream.innerHTML = '';

  if (!days.length) {
    stream.innerHTML = '<div class="stream-loading">还没有照片，把照片放进 ./photos 目录试试吧。</div>';
    return;
  }

  const fragment = document.createDocumentFragment();

  days.forEach((day) => {
    const age = getAgeInfo(day.date, state.meta.birthDate);
    const count = day.photos.length;
    const times = day.photos.map((p) => p.time).filter(Boolean);
    const timeSummary =
      times.length > 1
        ? `${times[0]} – ${times[times.length - 1]}`
        : times[0] || '';
    const rightMeta =
      count > 1
        ? `${timeSummary ? timeSummary + ' · ' : ''}${count} 张叠放`
        : `${timeSummary ? timeSummary + ' · ' : ''}1 张`;

    const article = document.createElement('article');
    article.className = 'day-entry';
    article.id = `day-${day.date}`;
    article.dataset.date = day.date;

    const noteHtml = day.note
      ? `<p class="entry-note">${renderNoteWithHighlight(day.note, day.highlight)}</p>`
      : '';

    const mediaHtml =
      count > 1
        ? buildMultiPhotoMarkup(day)
        : buildSinglePhotoMarkup(day, day.photos[0]);

    article.innerHTML = `
      <header class="entry-meta-block">
        <div class="entry-meta-row">
          <h2 class="entry-title">${escapeHtml(day.title)}</h2>
          <time class="entry-date" datetime="${day.date}">${formatDotDate(day.date)}</time>
        </div>
        <div class="entry-meta-row">
          <span class="entry-age">${escapeHtml(age.fullLabel)}</span>
          <span class="entry-time-count">${escapeHtml(rightMeta)}</span>
        </div>
      </header>
      ${noteHtml}
      <div class="entry-media">
        ${mediaHtml}
      </div>
    `;

    fragment.appendChild(article);
  });

  stream.appendChild(fragment);

  // Subtle entrance reveal
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.08, rootMargin: '0px 0px -30px 0px' }
  );

  stream.querySelectorAll('.day-entry').forEach((el) => observer.observe(el));
}

function renderMobileStrip(days) {
  els.mobileDateStrip.innerHTML = '';
  days.forEach((day) => {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'mobile-pill';
    pill.dataset.date = day.date;
    const countSuffix = day.photos.length > 1 ? ` (${day.photos.length})` : '';
    pill.textContent = `${formatDotDate(day.date)}${countSuffix}`;
    pill.addEventListener('click', () => {
      const targetEl = document.getElementById(`day-${day.date}`);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
    els.mobileDateStrip.appendChild(pill);
  });
}

function renderStats(days) {
  const totalPhotos = days.reduce((sum, d) => sum + d.photos.length, 0);
  const latestDate = [...days].sort((a, b) => b.date.localeCompare(a.date))[0]?.date;
  const ageText = latestDate
    ? `记录至第 ${getAgeInfo(latestDate, state.meta.birthDate).dayNumber} 天`
    : '';
  els.railStats.textContent = `${days.length} 个日期 · ${totalPhotos} 张照片${ageText ? ' · ' + ageText : ''}`;
}

function renderAll() {
  const days = getOrderedDays();
  els.siteTitle.textContent = state.meta.title || 'Baby’s Log';
  els.siteSubtitle.textContent = state.meta.subtitle || '成长手记';
  els.mobileTitle.textContent = state.meta.title || 'Baby’s Log';
  els.mobileSubtitle.textContent = state.meta.subtitle || '成长手记';

  els.sortToggleLabel.textContent = state.sortOrder === 'desc' ? '最新优先' : '从出生开始';
  els.mobileSortBtn.textContent = state.sortOrder === 'desc' ? '倒序' : '正序';

  renderJournalStream(days);
  renderSketchTimeline(days);
  renderMobileStrip(days);
  renderStats(days);

  requestAnimationFrame(() => updateScrollProgress());
}

/* =========================================
   Lightbox
   ========================================= */
function openLightbox(dateStr, index = 0) {
  const day = state.days.find((d) => d.date === dateStr);
  if (!day || !day.photos.length) return;

  state.lightbox = {
    photos: day.photos,
    index: Math.max(0, Math.min(index, day.photos.length - 1)),
    day,
  };
  updateLightboxView();
  els.lightbox.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeLightbox() {
  els.lightbox.hidden = true;
  document.body.style.overflow = '';
}

function updateLightboxView() {
  const { photos, index, day } = state.lightbox;
  const photo = photos[index];
  if (!photo) return;

  els.lightboxImg.src = photo.src;
  els.lightboxImg.alt = day.title;

  const age = getAgeInfo(day.date, state.meta.birthDate);
  const counter = photos.length > 1 ? ` · ${index + 1} / ${photos.length}` : '';
  const timePart = photo.time ? ` ${photo.time}` : '';
  els.lightboxCaption.textContent = `${formatDotDate(day.date)}${timePart} · ${age.fullLabel} · ${day.title}${counter}`;

  const showNav = photos.length > 1;
  els.lightboxPrev.hidden = !showNav;
  els.lightboxNext.hidden = !showNav;
}

function stepLightbox(delta) {
  const { photos, index } = state.lightbox;
  if (photos.length <= 1) return;
  state.lightbox.index = (index + delta + photos.length) % photos.length;
  updateLightboxView();
}

/* =========================================
   Local Photo Preview Addition (Client-side)
   ========================================= */
function openAddModalWithFiles(fileList) {
  const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;

  state.pendingFiles = files;

  // Default to the first file's lastModified date (YYYY-MM-DD)
  const firstDate = new Date(files[0].lastModified || Date.now());
  const y = firstDate.getFullYear();
  const m = String(firstDate.getMonth() + 1).padStart(2, '0');
  const d = String(firstDate.getDate()).padStart(2, '0');
  els.addDateInput.value = `${y}-${m}-${d}`;
  els.addNoteInput.value = '';

  els.addPreviewList.innerHTML = '';
  files.forEach((file) => {
    const img = document.createElement('img');
    img.className = 'modal-thumb';
    img.src = URL.createObjectURL(file);
    img.alt = file.name;
    els.addPreviewList.appendChild(img);
  });

  els.addModal.hidden = false;
}

function closeAddModal() {
  els.addModal.hidden = true;
  state.pendingFiles = [];
  els.photoFileInput.value = '';
}

async function confirmAddFiles() {
  const dateStr = els.addDateInput.value;
  if (!dateStr || !state.pendingFiles.length) return;
  const noteText = els.addNoteInput.value.trim();

  const newPhotos = await Promise.all(
    state.pendingFiles.map(
      (file) =>
        new Promise((resolve) => {
          const url = URL.createObjectURL(file);
          const img = new Image();
          img.onload = () => {
            const dt = new Date(file.lastModified || Date.now());
            const hh = String(dt.getHours()).padStart(2, '0');
            const mm = String(dt.getMinutes()).padStart(2, '0');
            resolve({
              id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              src: url,
              original: url,
              filename: file.name,
              date: dateStr,
              time: `${hh}:${mm}`,
              timestamp: `${dateStr}T${hh}:${mm}:00`,
              width: img.naturalWidth || 1200,
              height: img.naturalHeight || 900,
            });
          };
          img.onerror = () => {
            resolve({
              id: `local-${Date.now()}`,
              src: url,
              original: url,
              filename: file.name,
              date: dateStr,
              time: '',
              timestamp: `${dateStr}T12:00:00`,
              width: 1200,
              height: 900,
            });
          };
          img.src = url;
        })
    )
  );

  const existingDay = state.days.find((d) => d.date === dateStr);
  if (existingDay) {
    existingDay.photos.push(...newPhotos);
    if (noteText && !existingDay.note) {
      existingDay.note = noteText;
    }
  } else {
    state.days.push({
      date: dateStr,
      title: `${formatDotDate(dateStr)} 的日常`,
      note: noteText,
      highlight: '',
      photos: newPhotos,
    });
  }

  closeAddModal();
  renderAll();

  window.setTimeout(() => {
    const target = document.getElementById(`day-${dateStr}`);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 80);
}

/* =========================================
   Event Delegation & Initialization
   ========================================= */
function bindEvents() {
  // Delegated interactions inside journal stream
  els.journalStream.addEventListener('click', (e) => {
    const lightboxTrigger = e.target.closest('[data-open-lightbox]');
    if (lightboxTrigger) {
      const dateStr = lightboxTrigger.dataset.openLightbox;
      const photoIdx = Number(lightboxTrigger.dataset.photoIndex || 0);
      openLightbox(dateStr, photoIdx);
      return;
    }

    const expandBtn = e.target.closest('[data-toggle-expand]');
    if (expandBtn) {
      const dateStr = expandBtn.dataset.toggleExpand;
      if (state.expandedDates.has(dateStr)) {
        state.expandedDates.delete(dateStr);
      } else {
        state.expandedDates.add(dateStr);
      }
      const day = state.days.find((d) => d.date === dateStr);
      if (day) rerenderDayPhotoArea(day);
      return;
    }

    const dotBtn = e.target.closest('[data-stack-jump]');
    if (dotBtn) {
      e.stopPropagation();
      const dateStr = dotBtn.dataset.stackJump;
      const idx = Number(dotBtn.dataset.jumpIndex || 0);
      cycleStack(dateStr, idx);
      return;
    }

    const stackEl = e.target.closest('[data-stack-date]');
    if (stackEl) {
      cycleStack(stackEl.dataset.stackDate);
    }
  });

  // Sort toggle
  const toggleSort = () => {
    state.sortOrder = state.sortOrder === 'desc' ? 'asc' : 'desc';
    renderAll();
  };
  els.sortToggleBtn.addEventListener('click', toggleSort);
  els.mobileSortBtn.addEventListener('click', toggleSort);

  // Add local photos
  const triggerFilePicker = () => els.photoFileInput.click();
  els.addPhotoBtn.addEventListener('click', triggerFilePicker);
  els.mobileAddBtn.addEventListener('click', triggerFilePicker);
  els.photoFileInput.addEventListener('change', (e) => {
    if (e.target.files?.length) {
      openAddModalWithFiles(e.target.files);
    }
  });

  els.closeAddModalBtn.addEventListener('click', closeAddModal);
  els.cancelAddBtn.addEventListener('click', closeAddModal);
  els.confirmAddBtn.addEventListener('click', confirmAddFiles);
  els.addModal.addEventListener('click', (e) => {
    if (e.target === els.addModal) closeAddModal();
  });

  // Lightbox controls
  els.lightboxClose.addEventListener('click', closeLightbox);
  els.lightboxPrev.addEventListener('click', () => stepLightbox(-1));
  els.lightboxNext.addEventListener('click', () => stepLightbox(1));
  els.lightbox.addEventListener('click', (e) => {
    if (e.target === els.lightbox) closeLightbox();
  });

  window.addEventListener('keydown', (e) => {
    if (!els.lightbox.hidden) {
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft') stepLightbox(-1);
      else if (e.key === 'ArrowRight') stepLightbox(1);
    } else if (!els.addModal.hidden && e.key === 'Escape') {
      closeAddModal();
    }
  });

  // Smooth scroll-synced hand-drawn progress
  let ticking = false;
  window.addEventListener(
    'scroll',
    () => {
      if (!ticking) {
        requestAnimationFrame(() => {
          updateScrollProgress();
          ticking = false;
        });
        ticking = true;
      }
    },
    { passive: true }
  );

  window.addEventListener('resize', () => {
    requestAnimationFrame(() => updateScrollProgress());
  });
}

async function init() {
  bindEvents();
  try {
    const res = await fetch('data/timeline.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    state.meta = {
      babyName: data.babyName || 'Baby',
      title: data.title || 'Baby’s Log',
      subtitle: data.subtitle || '成长手记',
      birthDate: data.birthDate || '2026-09-08',
    };
    state.days = Array.isArray(data.days) ? data.days : [];

    // Optional preview query param (?demoStack=1) to preview same-day stacking immediately
    const params = new URLSearchParams(window.location.search);
    if (params.get('demoStack') === '1' && state.days.length >= 3) {
      const sampleDay = state.days[0];
      if (sampleDay.photos.length === 1) {
        sampleDay.photos.push(
          { ...state.days[1].photos[0], time: '14:20', caption: '午后小憩' },
          { ...state.days[2].photos[0], time: '09:35', caption: '清晨微笑' }
        );
      }
    }

    renderAll();
  } catch (err) {
    console.error('Failed to load timeline data:', err);
    els.journalStream.innerHTML =
      '<div class="stream-loading">无法加载时间线数据，请通过本地服务器打开（如 <code>python3 -m http.server 8080</code>）。</div>';
  }
}

init();
