/* Keep the editor's existing values and change handlers behind a custom listbox. */
(() => {
  const widgets = new WeakMap();
  let current;
  let nextId = 0;

  function close() {
    if (!current) return;
    current.button.setAttribute('aria-expanded', 'false');
    current.button.removeAttribute('aria-activedescendant');
    current.button.removeAttribute('aria-controls');
    current.menu.remove();
    current = undefined;
  }

  function renderLabel(widget) {
    const { select, button, label } = widget;
    label.textContent = select.selectedOptions[0]?.textContent?.trim() ?? '';
    button.disabled = select.disabled || !select.options.length;
    button.setAttribute('aria-label', select.getAttribute('aria-label')
      || select.labels[0]?.querySelector('span')?.textContent?.trim()
      || select.parentElement.querySelector('span')?.textContent?.trim()
      || label.textContent || 'Select');
  }

  function position() {
    if (!current) return;
    const { button, menu } = current;
    const rect = button.getBoundingClientRect();
    if (!button.isConnected || !rect.width || rect.bottom < 0 || rect.top >= innerHeight) {
      close();
      return;
    }
    const gap = 4;
    const margin = 8;
    const below = innerHeight - rect.bottom - gap - margin;
    const above = rect.top - gap - margin;
    const opensUp = below < menu.scrollHeight && above > below;
    const width = Math.min(Math.max(rect.width, 112), innerWidth - margin * 2);
    menu.style.left = Math.max(margin, Math.min(rect.left, innerWidth - width - margin)) + 'px';
    menu.style.width = width + 'px';
    menu.style.maxHeight = Math.max(0, opensUp ? above : below) + 'px';
    menu.style.top = opensUp ? 'auto' : rect.bottom + gap + 'px';
    menu.style.bottom = opensUp ? innerHeight - rect.top + gap + 'px' : 'auto';
  }

  function highlight(index) {
    if (!current || !current.items.length) return;
    const { button, items } = current;
    current.active = Math.min(index, items.length - 1);
    for (const [i, item] of items.entries()) item.classList.toggle('active', i === current.active);
    const option = items[current.active];
    button.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  }

  function choose(index) {
    if (!current) return;
    const { select, choices } = current;
    const option = choices[index];
    close();
    if (option && select.selectedIndex !== option.index) {
      select.selectedIndex = option.index;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    refresh(select);
  }

  function show(widget, edge) {
    const { select, button, id } = widget;
    if (button.disabled) return;
    close();
    const menu = document.createElement('div');
    menu.id = id;
    menu.className = 'workshop-select-menu';
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-label', button.getAttribute('aria-label'));
    menu.addEventListener('click', (event) => event.stopPropagation());
    const choices = Array.from(select.options).filter(option => !option.disabled && !option.hidden);
    if (!choices.length) return;
    const items = choices.map((option, index) => {
      const item = document.createElement('div');
      item.id = id + '-' + index;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.selected));
      item.textContent = option.textContent;
      item.addEventListener('mousedown', (event) => { if (event.button === 0) event.preventDefault(); });
      item.addEventListener('click', () => choose(index));
      item.addEventListener('pointerenter', () => highlight(index));
      menu.append(item);
      return item;
    });
    current = { ...widget, choices, menu, items, active: 0 };
    document.body.append(menu);
    button.setAttribute('aria-expanded', 'true');
    button.setAttribute('aria-controls', id);
    button.focus({ preventScroll: true });
    position();
    const selected = Math.max(0, choices.findIndex(option => option.selected));
    highlight(edge === 'first' ? 0 : edge === 'last' ? choices.length - 1 : selected);
  }

  function onKey(event, widget) {
    const opened = current?.button === widget.button;
    switch (event.key) {
      case 'Tab':
        if (opened) close();
        return;
      case 'Escape':
        if (!opened) return;
        close();
        break;
      case 'Enter':
      case ' ':
        if (opened) choose(current.active);
        else show(widget);
        break;
      case 'Home':
      case 'End':
      case 'ArrowDown':
      case 'ArrowUp': {
        const edge = event.key === 'Home' ? 'first' : event.key === 'End' ? 'last' : undefined;
        if (!opened) show(widget, edge);
        else {
          const count = current.items.length;
          const step = event.key === 'ArrowUp' ? -1 : 1;
          highlight(edge === 'first' ? 0 : edge === 'last' ? count - 1 : (current.active + step + count) % count);
        }
        break;
      }
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function refresh(select) {
    let widget = widgets.get(select);
    if (!widget) {
      const button = document.createElement('button');
      const label = document.createElement('span');
      const id = 'workshop-select-' + (++nextId);
      button.type = 'button';
      button.className = 'workshop-select-trigger';
      button.setAttribute('role', 'combobox');
      button.setAttribute('aria-expanded', 'false');
      button.setAttribute('aria-haspopup', 'listbox');
      button.append(label);
      widget = { select, button, label, id };
      widgets.set(select, widget);
      select.hidden = true;
      select.before(button);
      select.addEventListener('change', () => renderLabel(widget));
      button.addEventListener('mousedown', (event) => { if (event.button === 0) event.preventDefault(); });
      button.addEventListener('blur', () => { if (current?.button === button) close(); });
      button.addEventListener('click', () => {
        if (current?.button === button) close();
        else {
          renderLabel(widget);
          show(widget);
        }
      });
      button.addEventListener('keydown', (event) => onKey(event, widget));
    }
    if (current?.select === select) close();
    renderLabel(widget);
  }

  document.addEventListener('pointerdown', (event) => {
    if (current && !current.button.contains(event.target) && !current.menu.contains(event.target)) close();
  }, true);
  document.addEventListener('scroll', (event) => {
    if (!current?.menu.contains(event.target)) position();
  }, true);
  window.addEventListener('blur', close);
  window.addEventListener('resize', position);
  document.addEventListener('contextmenu', (event) => event.preventDefault());

  document.querySelectorAll('select').forEach(refresh);
  new MutationObserver((changes) => {
    if (current && !current.button.isConnected) close();
    for (const change of changes) {
      const node = change.target.nodeType === 1 ? change.target : change.target.parentElement;
      const select = node?.closest('select');
      if (select) refresh(select);
      for (const added of change.addedNodes) {
        if (added.nodeType !== 1) continue;
        if (added.matches('select')) refresh(added);
        added.querySelectorAll('select').forEach(refresh);
      }
    }
  }).observe(document.body, { childList: true, characterData: true, subtree: true });
  window.WorkshopSelect = { refresh };
})();
