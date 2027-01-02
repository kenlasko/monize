import { beforeEach, describe, expect, it } from 'vitest';
import { useFilterPanelStore } from './filterPanelStore';

const store = () => useFilterPanelStore.getState();

describe('filterPanelStore', () => {
  beforeEach(() => useFilterPanelStore.setState(useFilterPanelStore.getInitialState(), true));

  it('opens on the section a chip names, and keeps the last one otherwise', () => {
    store().openPanel('payee');
    expect(store()).toMatchObject({ open: true, sections: ['payee'] });
    store().close();
    expect(store().open).toBe(false);
    store().openPanel();
    expect(store()).toMatchObject({ open: true, sections: ['payee'] });
  });

  it('leaves the other sections as they are when one is pressed, and only a chip closes them', () => {
    store().toggleSection('date');
    store().toggleSection('amount');
    expect(store().sections).toEqual(['date', 'amount']);
    store().toggleSection('date');
    expect(store().sections).toEqual(['amount']);
    store().openPanel('payee');
    expect(store().sections).toEqual(['payee']);
  });

  it('says it was asked for again when it is open already', () => {
    store().openPanel('payee');
    const first = store().asked;
    store().openPanel('payee');
    expect(store().asked).not.toBe(first);
  });
});
