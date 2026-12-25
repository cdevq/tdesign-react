import React, { createRef, StrictMode, useState } from 'react';
import { renderToString } from 'react-dom/server';
import { act, fireEvent, render, vi } from '@tdesign/internal-tests';

import { Input } from '../../input';
import { PrimaryTable } from '..';

import type { PrimaryTableProps, PrimaryTableRef } from '../interface';
import type { TableEditableCellConfig, TableRowData } from '../type';

const createData = (): TableRowData[] =>
  [1, 2, 3].map((id) => ({
    id,
    name: `name${id}`,
    tags: [`tag${id}`],
    detail: { code: `code${id}` },
  }));

const getCell = (container: HTMLElement, rowIndex: number, colIndex = 0) =>
  container.querySelectorAll('tbody tr')[rowIndex].querySelectorAll('td')[colIndex];
const getInput = (container: HTMLElement, rowIndex: number, colIndex = 0) =>
  getCell(container, rowIndex, colIndex).querySelector('input');

const nameEdit = (edit?: TableEditableCellConfig<TableRowData>): PrimaryTableProps['columns'] => [
  { colKey: 'name', title: 'name', edit: { component: Input, ...edit } },
];

describe('Table editable value', () => {
  describe('props', () => {
    test('cell receives the value of its own column on first render', () => {
      const cell = vi.fn(({ row }) => row.tags.join());
      const { container } = render(
        <PrimaryTable
          rowKey="id"
          data={createData()}
          columns={[{ colKey: 'tags', title: 'tags', cell, edit: { component: Input } }]}
        />,
      );
      expect(getCell(container, 0)).toHaveTextContent('tag1');
      cell.mock.calls.forEach(([{ row }]) => expect(row.tags).toEqual([`tag${row.id}`]));
    });

    test('cell never receives a row mixing old and new data', () => {
      const cell = vi.fn(({ row }) => row.name);
      const columns = [{ colKey: 'name', title: 'name', cell, edit: { component: Input } }];
      const { container, rerender } = render(<PrimaryTable rowKey="id" data={createData()} columns={columns} />);
      cell.mockClear();
      const data = createData().map((row) => ({
        ...row,
        name: 'new',
        tags: ['new'],
      }));
      rerender(<PrimaryTable rowKey="id" data={data} columns={columns} />);

      expect(getCell(container, 0)).toHaveTextContent('new');
      cell.mock.calls.forEach(([{ row }]) => expect([row.name, row.tags[0]]).toEqual(['new', 'new']));
    });

    test('editable column is rendered on the server', () => {
      const html = renderToString(<PrimaryTable rowKey="id" data={createData()} columns={nameEdit()} />);
      expect(html).toContain('name1');
    });

    test('edit.component and edit.props receive the value on first render', () => {
      const values = [];
      const Editor = React.forwardRef<HTMLSpanElement, { value?: string }>(({ value }, ref) => {
        values.push(value);
        return <span ref={ref}>{value}</span>;
      });
      const props = vi.fn(() => ({}));
      render(
        <PrimaryTable
          rowKey="id"
          data={createData()}
          columns={nameEdit({ component: Editor, keepEditMode: true, props })}
        />,
      );
      expect(values).not.toContain(undefined);
      props.mock.calls.forEach(([{ editedRow }]: any) => expect(editedRow.name).toBe(`name${editedRow.id}`));
    });
  });

  describe('events', () => {
    describe('onRowEdit', () => {
      test('is triggered when the value is changed by updateEditedCellValue', async () => {
        const onRowEdit = vi.fn();
        const tableRef = createRef<PrimaryTableRef>();
        const columns = nameEdit({
          rules: [{ max: 5, message: 'too long' }],
          on: ({ editedRow, updateEditedCellValue }) => ({
            onBlur: () => updateEditedCellValue(editedRow.name.trim()),
          }),
        });
        const { container } = render(
          <PrimaryTable
            ref={tableRef}
            rowKey="id"
            data={createData()}
            columns={columns}
            editableRowKeys={[1]}
            onRowEdit={onRowEdit}
          />,
        );
        fireEvent.change(getInput(container, 0), {
          target: { value: '  new  ' },
        });
        fireEvent.blur(getInput(container, 0));

        expect(getInput(container, 0)).toHaveValue('new');
        expect(onRowEdit).toHaveBeenCalledTimes(2);
        expect(onRowEdit.mock.calls[1][0]).toMatchObject({
          value: 'new',
          row: { id: 1 },
          editedRow: { name: 'new' },
        });
        await act(async () => {
          expect((await tableRef.current.validateRowData(1)).result).toEqual([]);
        });

        // 值没有变化时不重复触发
        fireEvent.blur(getInput(container, 0));
        expect(onRowEdit).toHaveBeenCalledTimes(2);
      });

      test('reports the final value when updateEditedCellValue is called in on.onChange', () => {
        const onRowEdit = vi.fn();
        const columns = nameEdit({
          on: ({ updateEditedCellValue }) => ({
            onChange: ({ value }) => updateEditedCellValue(value.replace(/\d/g, '')),
          }),
        });
        const { container } = render(
          <PrimaryTable
            rowKey="id"
            data={createData()}
            columns={columns}
            editableRowKeys={[1]}
            onRowEdit={onRowEdit}
          />,
        );
        fireEvent.change(getInput(container, 0), { target: { value: 'new' } });
        fireEvent.change(getInput(container, 0), { target: { value: 'new1' } });

        expect(getInput(container, 0)).toHaveValue('new');
        expect(onRowEdit.mock.lastCall[0].value).toBe('new');
      });
    });
  });

  describe('scenarios', () => {
    describe('editing row is unmounted and rendered again', () => {
      const setup = (Wrapper: React.ElementType = React.Fragment) => {
        const tableRef = createRef<PrimaryTableRef>();
        const state: Record<'setCurrent' | 'setKeys' | 'setData', (value: any) => void> = {} as any;
        const columns: PrimaryTableProps['columns'] = [
          ...nameEdit({ rules: [{ required: true, message: 'required' }] }),
          { colKey: 'detail.code', title: 'code', edit: { component: Input } },
        ];
        const Demo = () => {
          const [current, setCurrent] = useState(1);
          const [keys, setKeys] = useState([1]);
          const [data, setData] = useState(createData);
          Object.assign(state, { setCurrent, setKeys, setData });
          return (
            <PrimaryTable
              ref={tableRef}
              rowKey="id"
              data={data}
              columns={columns}
              editableRowKeys={keys}
              pagination={{ current, pageSize: 2, total: 3 }}
            />
          );
        };
        const { container } = render(<Demo />, { wrapper: Wrapper as any });
        return {
          container,
          tableRef,
          run: (name: keyof typeof state, value: any) => act(() => state[name](value)),
          input: (value: string, colIndex = 0) =>
            fireEvent.change(getInput(container, 0, colIndex), {
              target: { value },
            }),
        };
      };

      test('unsaved input is restored and validated', async () => {
        const { container, tableRef, run, input } = setup();
        input('');
        input('new code', 1);
        run('setCurrent', 2);
        expect(getCell(container, 0)).toHaveTextContent('name3');
        run('setCurrent', 1);

        expect(getInput(container, 0)).toHaveValue('');
        expect(getInput(container, 0, 1)).toHaveValue('new code');
        await act(async () => {
          expect((await tableRef.current.validateRowData(1)).result).toHaveLength(1);
        });
      });

      test('unsaved input is restored in StrictMode', () => {
        const { container, run, input } = setup(StrictMode);
        input('new');
        run('setCurrent', 2);
        run('setCurrent', 1);
        expect(getInput(container, 0)).toHaveValue('new');
      });

      test('unsaved input is discarded after the row exits editing', () => {
        const { container, run, input } = setup();
        input('new');
        run('setCurrent', 2);
        run('setKeys', []);
        run('setKeys', [1]);
        run('setCurrent', 1);
        expect(getInput(container, 0)).toHaveValue('name1');
      });

      test('refreshed data takes precedence over unsaved input', () => {
        const { container, run, input } = setup();
        input('new');
        run('setCurrent', 2);
        run('setData', (data) => data.map((row) => ({ ...row, name: 'refreshed' })));
        run('setCurrent', 1);
        expect(getInput(container, 0)).toHaveValue('refreshed');
      });
    });

    test('data mutated in place is still displayed after rerender', () => {
      const data = createData();
      const { container, rerender } = render(<PrimaryTable rowKey="id" data={data} columns={nameEdit()} />);
      data[0].name = 'mutated';
      rerender(<PrimaryTable rowKey="id" data={[...data]} columns={nameEdit()} />);
      expect(getCell(container, 0)).toHaveTextContent('mutated');
    });
  });
});
