import { beforeEach, describe, expect, it } from 'vitest';
import { useFilterPanelStore } from './filterPanelStore';

const store = () => useFilterPanelStore.getState();

describe('filterPanelStore', () => {
  beforeEach(() => useFilterPanelStore.setState(useFilterPanelStore.getInitialState(), true));

  it('opens on the section a chip names, and keeps the last one otherwise', () => {
    store().openPanel('payee');
    expect(store()).toMatchObject({ open: true, section: 'payee' });
    store().close();
    expect(store().open).toBe(false);
    store().openPanel();
    expect(store()).toMatchObject({ open: true, section: 'payee' });
  });

  it('unfolds one section at a time and folds the one pressed again', () => {
    store().toggleSection('date');
    store().toggleSection('amount');
    expect(store().section).toBe('amount');
    store().toggleSection('amount');
    expect(store().section).toBeNull();
  });
});
