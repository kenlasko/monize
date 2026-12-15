import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import { TagPatternEditor } from './TagPatternEditor';
import type { TagMatchRule } from '@/lib/tag-name-match';
import type { Tag } from '@/types/tag';

const tag = (id: string, name: string) => ({ id, name }) as Tag;

const tags = [
  tag('t1', 'Projects:Rome/23'),
  tag('t2', 'Projects:London/24'),
  tag('t3', 'Projects:Draft'),
  tag('t4', 'Vehicles:Car/25'),
];

function renderEditor(rules: TagMatchRule[], tagList: Tag[] = tags) {
  const onChange = vi.fn();
  render(<TagPatternEditor rules={rules} onChange={onChange} tags={tagList} />);
  return { onChange };
}

describe('TagPatternEditor', () => {
  it('previews the tags a key and value pattern matches, sorted', () => {
    renderEditor([
      { part: 'key', op: 'equals', term: 'projects' },
      { part: 'value', op: 'wildcard', term: '*/??' },
    ]);
    expect(screen.getByText(/Matches 2 tags today\. Tags added later that match are included automatically\./)).toBeInTheDocument();
    const names = screen.getAllByText(/^Projects:/).map((el) => el.textContent);
    expect(names).toEqual(['Projects:London/24', 'Projects:Rome/23']);
    expect(screen.getByText(/\* stands for any characters/)).toBeInTheDocument();
  });

  it('says so when no tag matches yet', () => {
    renderEditor([{ part: 'name', op: 'startsWith', term: 'zz' }]);
    expect(screen.getByText(/No tag matches yet\./)).toBeInTheDocument();
  });

  it('shows no preview while every rule is unfinished', () => {
    renderEditor([{ part: 'name', op: 'startsWith', term: ' ' }]);
    expect(screen.queryByText(/Tags added later/)).not.toBeInTheDocument();
    expect(screen.queryByText(/stands for any characters/)).not.toBeInTheDocument();
  });

  it('names the first matches and counts the rest', () => {
    const many = Array.from({ length: 11 }, (_, i) => tag(`m${i}`, `Trip ${String(i).padStart(2, '0')}`));
    renderEditor([{ part: 'name', op: 'startsWith', term: 'trip' }], many);
    expect(screen.getAllByText(/^Trip \d\d$/)).toHaveLength(8);
    expect(screen.getByText('+3 more')).toBeInTheDocument();
  });

  it('changes a rule part and op', () => {
    const { onChange } = renderEditor([{ part: 'name', op: 'startsWith', term: 'x' }]);
    fireEvent.change(screen.getByLabelText('Part of the tag name'), { target: { value: 'value' } });
    expect(onChange).toHaveBeenLastCalledWith([{ part: 'value', op: 'startsWith', term: 'x' }]);
    fireEvent.change(screen.getByLabelText('How to match'), { target: { value: 'endsWith' } });
    expect(onChange).toHaveBeenLastCalledWith([{ part: 'name', op: 'endsWith', term: 'x' }]);
  });

  it('offers no regular expression', () => {
    renderEditor([{ part: 'name', op: 'startsWith', term: '' }]);
    const ops = Array.from((screen.getByLabelText('How to match') as HTMLSelectElement).options).map((o) => o.value);
    expect(ops).toEqual(['equals', 'startsWith', 'endsWith', 'contains', 'wildcard']);
  });

  it('adds rules up to three and removes one', () => {
    const one: TagMatchRule[] = [{ part: 'key', op: 'equals', term: 'projects' }];
    const first = renderEditor(one);
    expect(screen.queryByTitle('Remove rule')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Add rule'));
    expect(first.onChange).toHaveBeenCalledWith([...one, { part: 'name', op: 'startsWith', term: '' }]);
  });

  it('removes a rule and hides Add rule at the limit', () => {
    const three: TagMatchRule[] = [
      { part: 'key', op: 'equals', term: 'a' },
      { part: 'value', op: 'contains', term: 'b' },
      { part: 'name', op: 'endsWith', term: 'c' },
    ];
    const { onChange } = renderEditor(three);
    expect(screen.queryByText('Add rule')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByTitle('Remove rule')[1]);
    expect(onChange).toHaveBeenCalledWith([three[0], three[2]]);
  });
});
