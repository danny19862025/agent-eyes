(() => {
  'use strict';

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reducedMotion) document.documentElement.classList.add('js-reveal');

  function initMobileNav() {
    const toggle = document.getElementById('navToggle');
    const menu = document.getElementById('mobileNav');
    const setOpen = (open) => {
      toggle.setAttribute('aria-expanded', String(open));
      menu.hidden = !open;
    };
    toggle.addEventListener('click', () => setOpen(menu.hidden));
    menu.addEventListener('click', (e) => {
      if (e.target.closest('a')) setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !menu.hidden) {
        setOpen(false);
        toggle.focus();
      }
    });
  }

  function splitWords(heading) {
    const words = heading.textContent.trim().split(/\s+/);
    heading.replaceChildren(...words.flatMap((word, i) => {
      const mask = document.createElement('span');
      const inner = document.createElement('span');
      mask.className = 'rw';
      inner.className = 'rwi';
      inner.style.setProperty('--wi', String(i));
      inner.textContent = word;
      mask.append(inner);
      return i ? [' ', mask] : [mask];
    }));
  }

  function initReveals() {
    if (reducedMotion) return;
    document.querySelectorAll('[data-reveal-words]').forEach(splitWords);
    document.querySelectorAll('.reveal-stagger').forEach((group) => {
      Array.from(group.children).forEach((child, i) => child.style.setProperty('--idx', String(i)));
    });
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('in');
        io.unobserve(entry.target);
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -6% 0px' });
    document.querySelectorAll('.reveal').forEach((el) => io.observe(el));
  }

  const HERO_STAGES = {
    capture: {
      readout: '4 problems found',
      sub: 'Saved desktop.png and mobile.png',
      image: 'hero.png\n404',
      table: 'pricing table, 142px too wide',
      report: ['1 error', '1 failed', '1 broken', '142px']
    },
    diagnose: {
      readout: 'Hero.tsx:18, pricing.css:42',
      sub: 'Wrong image name, fixed table width',
      image: 'Hero.tsx\nline 18',
      table: 'pricing.css, line 42',
      report: ['1 error', '1 failed', '1 broken', '142px']
    },
    verify: {
      readout: 'Fixed and checked again',
      sub: 'Temporary screenshots deleted',
      image: 'hero.webp\n200 OK',
      table: 'pricing table fits',
      report: ['0 errors', '0 failed', '0 broken', '0px']
    }
  };

  function initHero() {
    const scene = document.getElementById('heroScene');
    const world = document.getElementById('heroWorld');
    const scan = document.getElementById('heroScan');
    const chips = Array.from(document.querySelectorAll('#heroChips .chip'));
    const values = Array.from(document.querySelectorAll('#heroReport dd'));
    const setText = (id, text) => { document.getElementById(id).textContent = text; };

    const show = (name) => {
      const stage = HERO_STAGES[name];
      scene.dataset.stage = name;
      chips.forEach((chip) => {
        const on = chip.dataset.stage === name;
        chip.classList.toggle('active', on);
        chip.setAttribute('aria-pressed', String(on));
      });
      setText('heroReadout', stage.readout);
      setText('heroReadoutSub', stage.sub);
      setText('heroImage', stage.image);
      setText('heroTable', stage.table);
      values.forEach((dd, i) => { dd.textContent = stage.report[i]; });
      scan.classList.remove('run');
      if (name !== 'diagnose') {
        // Reading layout restarts the CSS animation when the same stage is picked twice.
        void scan.offsetWidth;
        scan.classList.add('run');
      }
    };
    chips.forEach((chip) => chip.addEventListener('click', () => show(chip.dataset.stage)));
    show('capture');

    if (reducedMotion) return;
    scene.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const r = scene.getBoundingClientRect();
      const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
      const ny = ((e.clientY - r.top) / r.height) * 2 - 1;
      world.style.setProperty('--rx', `${(-11 - ny * 4).toFixed(2)}deg`);
      world.style.setProperty('--ry', `${(-12 + nx * 6).toFixed(2)}deg`);
    });
    scene.addEventListener('pointerleave', () => {
      world.style.removeProperty('--rx');
      world.style.removeProperty('--ry');
    });
  }

  function arrowTarget(key, index, count) {
    if (key === 'ArrowRight') return (index + 1) % count;
    if (key === 'ArrowLeft') return (index - 1 + count) % count;
    return -1;
  }

  function initTabs(tablist) {
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    const activate = (tab) => {
      tabs.forEach((t) => {
        const on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
      });
    };
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => activate(tab));
      tab.addEventListener('keydown', (e) => {
        const next = arrowTarget(e.key, i, tabs.length);
        if (next < 0) return;
        e.preventDefault();
        activate(tabs[next]);
        tabs[next].focus();
      });
    });
    activate(tabs[0]);
  }

  function initCarousel() {
    const viewport = document.getElementById('wsViewport');
    const track = document.getElementById('wsTrack');
    const indicator = document.getElementById('wsIndicator');
    const counter = document.getElementById('wsCounter');
    const tabs = Array.from(document.querySelectorAll('#wsTabs .ws-tab'));
    const slides = Array.from(track.children);
    const total = slides.length;
    let index = 0;

    const show = (to) => {
      index = (to + total) % total;
      track.style.transform = `translate3d(-${index * 100}%, 0, 0)`;
      indicator.style.transform = `translate3d(calc(${index * 100}% + ${index * 6}px), 0, 0)`;
      counter.textContent = `0${index + 1} / 0${total}`;
      tabs.forEach((tab, i) => {
        tab.classList.toggle('active', i === index);
        tab.setAttribute('aria-selected', String(i === index));
        tab.tabIndex = i === index ? 0 : -1;
      });
      slides.forEach((slide, i) => {
        slide.classList.toggle('active', i === index);
        slide.inert = i !== index;
      });
    };

    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => show(i));
      tab.addEventListener('keydown', (e) => {
        const next = arrowTarget(e.key, i, total);
        if (next < 0) return;
        e.preventDefault();
        show(next);
        tabs[next].focus();
      });
    });
    document.getElementById('wsPrev').addEventListener('click', () => show(index - 1));
    document.getElementById('wsNext').addEventListener('click', () => show(index + 1));
    initCarouselDrag(viewport, track, () => index, show);
    show(0);
  }

  function initCarouselDrag(viewport, track, getIndex, show) {
    let drag = null;
    viewport.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button, a, pre, code')) return;
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, locked: false };
      viewport.classList.add('dragging');
      viewport.setPointerCapture(e.pointerId);
    });
    viewport.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x0;
      const dy = e.clientY - drag.y0;
      if (!drag.locked && Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) {
        drag = null;
        viewport.classList.remove('dragging');
        show(getIndex());
        return;
      }
      if (Math.abs(dx) > 6) drag.locked = true;
      drag.dx = dx;
      const offset = -getIndex() * 100 + (dx / viewport.offsetWidth) * 100;
      track.style.transform = `translate3d(${offset.toFixed(2)}%, 0, 0)`;
    });
    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { dx } = drag;
      drag = null;
      viewport.classList.remove('dragging');
      const threshold = Math.min(90, viewport.offsetWidth * 0.16);
      if (Math.abs(dx) > threshold) show(getIndex() - Math.sign(dx));
      else show(getIndex());
    };
    viewport.addEventListener('pointerup', endDrag);
    viewport.addEventListener('pointercancel', endDrag);
  }

  function initCopyButtons() {
    document.querySelectorAll('.copy-btn').forEach((btn) => {
      let timer = 0;
      btn.addEventListener('click', async () => {
        const target = document.getElementById(btn.dataset.copyTarget);
        try {
          await navigator.clipboard.writeText(target.textContent.trim());
          btn.textContent = 'Copied';
        } catch (err) {
          console.error('Copy failed', err);
          btn.textContent = 'Failed';
        }
        clearTimeout(timer);
        timer = setTimeout(() => { btn.textContent = 'Copy'; }, 1600);
      });
    });
  }

  function initFaq() {
    document.querySelectorAll('.q').forEach((row) => {
      const btn = row.querySelector('button');
      const answer = row.querySelector('.a');
      answer.inert = true;
      btn.addEventListener('click', () => {
        const open = row.classList.toggle('open');
        btn.setAttribute('aria-expanded', String(open));
        answer.inert = !open;
      });
    });
  }

  function initLightbox() {
    const dialog = document.getElementById('lightbox');
    const body = document.getElementById('lightbox-body');
    const caption = document.getElementById('lightbox-caption');
    document.querySelectorAll('[data-lightbox]').forEach((trigger) => {
      trigger.addEventListener('click', () => {
        const thumb = trigger.querySelector('img');
        const img = document.createElement('img');
        img.src = thumb.src;
        img.alt = thumb.alt;
        body.replaceChildren(img);
        caption.textContent = trigger.dataset.lightbox;
        dialog.showModal();
      });
    });
    document.getElementById('lightbox-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });
  }

  function initSpotlight() {
    if (reducedMotion) return;
    const term = document.getElementById('terminusCard');
    term.addEventListener('pointermove', (e) => {
      const r = term.getBoundingClientRect();
      term.style.setProperty('--mx', `${e.clientX - r.left}px`);
      term.style.setProperty('--my', `${e.clientY - r.top}px`);
    });
  }

  initMobileNav();
  initReveals();
  initHero();
  document.querySelectorAll('[data-tabs]').forEach(initTabs);
  initCarousel();
  initCopyButtons();
  initFaq();
  initLightbox();
  initSpotlight();
})();
