import { Lexer } from 'marked';
import { expect, it } from 'vitest';
import compatibleTaskList from '../compatibleTaskList';

it('keeps every run of a mixed list longer than the JS argument stack', () => {
    const [list] = Lexer.lex('7. note\n8. [x] task\n');
    if (list.type !== 'list')
        throw new Error('Expected an ordered list');
    const [note, task] = list.items;
    list.items = Array.from({ length: 150_000 }, (_, i) => ({
        ...(i % 2 ? task : note),
        tokens: [],
    }));
    const runs = compatibleTaskList([list]);
    expect(runs).toHaveLength(150_000);
    expect(runs[0]).toMatchObject({ listType: 'order', start: 7 });
    expect(runs[149_999]).toMatchObject({ listType: 'task', start: 150_006 });
});
