import React, { createRef, startTransition, StrictMode, Suspense, useState } from 'react';
import { renderToString } from 'react-dom/server';
import { act, fireEvent, mockDelay, render, vi } from '@tdesign/internal-tests';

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

      describe('values that JSON cannot distinguish', () => {
        const circular = () => {
          const value: any = {};
          value.self = value;
          return value;
        };
        test.each<[string, () => any, (prev: any) => any]>([
          ['File', () => new File(['1'], 'f1'), () => new File(['2'], 'f2')],
          ['Set', () => new Set([1]), () => new Set([2])],
          ['circular object', circular, circular],
          [
            'array mutated in place and then copied',
            () => ['a'],
            (prev) => {
              prev.push('b');
              return [...prev];
            },
          ],
        ])('is triggered when the value is replaced: %s', (_, createValue, getNext) => {
          const onRowEdit = vi.fn();
          let next: any;
          const received: any[] = [];
          const Editor = React.forwardRef<HTMLButtonElement, any>(({ value, onReplace }, ref) => {
            received.push(value);
            return <button ref={ref} onClick={() => onReplace(value)} />;
          });
          const { container } = render(
            <PrimaryTable
              rowKey="id"
              data={[{ id: 1, name: createValue() }]}
              columns={nameEdit({
                component: Editor,
                props: ({ updateEditedCellValue }) => ({
                  onReplace: (value) => {
                    next = getNext(value);
                    updateEditedCellValue(next);
                  },
                }),
              })}
              editableRowKeys={[1]}
              onRowEdit={onRowEdit}
            />,
          );
          fireEvent.click(container.querySelector('button'));

          expect(onRowEdit).toHaveBeenCalledTimes(1);
          expect(onRowEdit.mock.calls[0][0].value).toBe(next);
          expect(received[received.length - 1]).toBe(next);
        });
      });

      test('is triggered after rendering when updateEditedCellValue is called directly in edit.props', () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        const onRowEdit = vi.fn();
        const columns = nameEdit({
          props: ({ row, updateEditedCellValue }) => {
            updateEditedCellValue(`linked${row.id}`);
            return {};
          },
        });
        const data = createData();
        const Demo = () => {
          const [, setCount] = useState(0);
          return (
            <PrimaryTable
              rowKey="id"
              data={data}
              columns={columns}
              editableRowKeys={[1]}
              onRowEdit={(context) => {
                onRowEdit(context);
                setCount((prev) => prev + 1);
              }}
            />
          );
        };
        const { container } = render(<Demo />);
        const warnings = consoleError.mock.calls.filter(([message]) => /while rendering/.test(String(message)));
        consoleError.mockRestore();

        expect(warnings).toEqual([]);
        expect(getInput(container, 0)).toHaveValue('linked1');
        // 只有编辑中的行触发
        expect(onRowEdit).toHaveBeenCalledTimes(1);
        expect(onRowEdit.mock.calls[0][0]).toMatchObject({
          value: 'linked1',
          editedRow: { id: 1, name: 'linked1' },
        });
      });

      describe('updateEditedCellValue called in edit.props when the data changes', () => {
        const columns = nameEdit({
          props: ({ row, editedRow, updateEditedCellValue }) => {
            if (row.tags[0] === 'reset' && editedRow.name !== 'linked') updateEditedCellValue('linked');
            return {};
          },
        });
        const reset = (data: TableRowData[]) => data.map((row) => ({ ...row, tags: ['reset'] }));

        test('displays the reported value in StrictMode', () => {
          const onRowEdit = vi.fn();
          const renderTable = (data: TableRowData[]) => (
            <StrictMode>
              <PrimaryTable rowKey="id" data={data} columns={columns} editableRowKeys={[1]} onRowEdit={onRowEdit} />
            </StrictMode>
          );
          const { container, rerender } = render(renderTable(createData()));
          rerender(renderTable(reset(createData())));

          expect(getInput(container, 0)).toHaveValue('linked');
          expect(onRowEdit.mock.calls.map(([{ value }]) => value)).toEqual(['linked']);
        });

        test('displays the reported value after a suspended transition', async () => {
          const onRowEdit = vi.fn();
          const state: { setData?: (updater: typeof reset) => void } = {};
          let isReady = false;
          let resolve: () => void;
          const promise = new Promise<void>((r) => {
            resolve = r;
          });
          const Pending = ({ suspended }: { suspended: boolean }) => {
            if (suspended && !isReady) throw promise;
            return null;
          };
          const Demo = () => {
            const [data, setData] = useState(createData);
            state.setData = setData;
            return (
              <Suspense fallback={null}>
                <PrimaryTable rowKey="id" data={data} columns={columns} editableRowKeys={[1]} onRowEdit={onRowEdit} />
                <Pending suspended={data[0].tags[0] === 'reset'} />
              </Suspense>
            );
          };
          const { container } = render(<Demo />);
          await act(async () => startTransition(() => state.setData(reset)));
          // 渲染被丢弃，不能上报
          expect(getInput(container, 0)).toHaveValue('name1');
          expect(onRowEdit).not.toHaveBeenCalled();
          await act(async () => {
            isReady = true;
            resolve();
          });

          expect(getInput(container, 0)).toHaveValue('linked');
          expect(onRowEdit.mock.calls.map(([{ value }]) => value)).toEqual(['linked']);
        });
      });

      test('editedRow of an asynchronous update contains the latest values of other cells', () => {
        let update: (value: string) => void;
        const columns = [
          ...nameEdit({
            on: ({ updateEditedCellValue }) => ({
              onChange: () => {
                update = updateEditedCellValue;
              },
            }),
          }),
          { colKey: 'detail.code', title: 'code', edit: { component: Input } },
        ];
        const Demo = () => {
          const [data, setData] = useState(createData);
          return (
            <PrimaryTable
              rowKey="id"
              data={data}
              columns={columns}
              editableRowKeys={[1]}
              onRowEdit={({ row, editedRow }) =>
                setData((prev) => prev.map((item) => (item.id === row.id ? (editedRow as any) : item)))
              }
            />
          );
        };
        const { container } = render(<Demo />);
        fireEvent.change(getInput(container, 0), { target: { value: 'new' } });
        fireEvent.change(getInput(container, 0, 1), {
          target: { value: 'new code' },
        });
        act(() => update('from server'));

        expect(getInput(container, 0)).toHaveValue('from server');
        expect(getInput(container, 0, 1)).toHaveValue('new code');
      });

      describe('updateEditedCellValue called in onFocus when the editor is focused on mount', () => {
        const columns = nameEdit({
          props: { autofocus: true },
          on: ({ updateEditedCellValue }) => ({
            onFocus: () => updateEditedCellValue('focused'),
          }),
        });

        test.each([
          ['row', { editableRowKeys: [1] }],
          ['cell', {}],
        ])('entering %s editing', (_, props) => {
          const onRowEdit = vi.fn();
          const data = createData();
          const renderTable = (tableProps?: Partial<PrimaryTableProps>) => (
            <PrimaryTable rowKey="id" data={data} columns={columns} onRowEdit={onRowEdit} {...tableProps} />
          );
          const isRowEdit = 'editableRowKeys' in props;
          const { container, rerender } = render(renderTable(isRowEdit ? { editableRowKeys: [] } : {}));
          if (isRowEdit) rerender(renderTable(props));
          else fireEvent.click(container.querySelector('.t-table__cell--editable'));

          expect(getInput(container, 0)).toHaveValue('focused');
          expect(onRowEdit).toHaveBeenCalledTimes(1);
        });

        test.each([
          ['defaultEditable', { defaultEditable: true }],
          ['keepEditMode', { keepEditMode: true }],
        ])('first render with %s', (_, edit) => {
          const onRowEdit = vi.fn();
          const { container } = render(
            <PrimaryTable
              rowKey="id"
              data={createData().slice(0, 1)}
              columns={[{ ...columns[0], edit: { ...columns[0].edit, ...edit } }]}
              onRowEdit={onRowEdit}
            />,
          );
          expect(getInput(container, 0)).toHaveValue('focused');
          expect(onRowEdit).toHaveBeenCalledTimes(1);
        });

        // React 16/17 没有 useInsertionEffect，子组件挂载时的聚焦早于父组件的 useLayoutEffect
        test.each([
          ['first render', []],
          ['entering row editing', [[]]],
        ])('without useInsertionEffect: %s', async (_, previousKeys) => {
          const { useInsertionEffect } = React;
          const container = document.body.appendChild(document.createElement('div'));
          const onError = vi.fn((e: ErrorEvent) => e.preventDefault());
          window.addEventListener('error', onError);
          try {
            delete (React as any).useInsertionEffect;
            vi.resetModules();
            const { PrimaryTable: Table } = await import('..');
            const onRowEdit = vi.fn();
            const data = createData();
            [...previousKeys, [1]].forEach((editableRowKeys) => {
              render(
                <Table
                  rowKey="id"
                  data={data}
                  columns={columns}
                  editableRowKeys={editableRowKeys}
                  onRowEdit={onRowEdit}
                />,
                { container, legacyRoot: true } as any,
              );
            });
            expect(onError).not.toHaveBeenCalled();
            expect(getInput(container, 0)).toHaveValue('focused');
            expect(onRowEdit).toHaveBeenCalledTimes(1);
          } finally {
            React.useInsertionEffect = useInsertionEffect;
            window.removeEventListener('error', onError);
            vi.resetModules();
          }
        });
      });

      describe('cell editing', () => {
        const setup = (edit?: TableEditableCellConfig<TableRowData>) => {
          const callbacks = { onRowEdit: vi.fn(), onEdited: vi.fn() };
          const ref: { update?: (value: string) => void } = {};
          const columns = nameEdit({
            onEdited: callbacks.onEdited,
            on: ({ updateEditedCellValue }) => ({
              onFocus: () => {
                ref.update = updateEditedCellValue;
              },
            }),
            ...edit,
          });
          const data = createData();
          const renderTable = (current: number) => (
            <PrimaryTable
              rowKey="id"
              data={data}
              columns={columns}
              onRowEdit={callbacks.onRowEdit}
              pagination={{ current, pageSize: 2, total: 3 }}
            />
          );
          const { container, rerender } = render(renderTable(1));
          return {
            ...callbacks,
            container,
            update: (value: string) => act(() => ref.update(value)),
            goToPage: (current: number) => rerender(renderTable(current)),
            enterEdit: () => fireEvent.click(container.querySelector('.t-table__cell--editable')),
            exitEdit: async () => {
              fireEvent.click(document.body);
              await mockDelay(20);
            },
          };
        };

        test('an asynchronous update after exiting is ignored', async () => {
          const { container, onRowEdit, onEdited, update, enterEdit, exitEdit } = setup();
          enterEdit();
          fireEvent.focus(getInput(container, 0));
          update('editing');
          expect(getInput(container, 0)).toHaveValue('editing');
          expect(onRowEdit).toHaveBeenCalledTimes(1);
          await exitEdit();
          expect(onEdited).toHaveBeenCalledTimes(1);
          update('late');
          enterEdit();
          expect(getInput(container, 0)).toHaveValue('name1');
          await exitEdit();

          expect(onRowEdit).toHaveBeenCalledTimes(1);
          expect(onEdited).toHaveBeenCalledTimes(1);
        });

        test('an asynchronous update after the cell is unmounted is ignored', () => {
          const { container, onRowEdit, update, goToPage, enterEdit } = setup();
          enterEdit();
          fireEvent.focus(getInput(container, 0));
          goToPage(2);
          update('late');
          expect(onRowEdit).not.toHaveBeenCalled();
        });

        test('a value updated right after saving does not appear when editing again', async () => {
          const { container, enterEdit } = setup({
            abortEditOnEvent: ['onEnter'],
            on: ({ updateEditedCellValue }) => ({
              onEnter: () => updateEditedCellValue('after save'),
            }),
          });
          enterEdit();
          fireEvent.change(getInput(container, 0), {
            target: { value: 'new' },
          });
          fireEvent.keyDown(getInput(container, 0), {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
          });
          await mockDelay(20);
          expect(getInput(container, 0)).toBeNull();
          enterEdit();
          expect(getInput(container, 0)).toHaveValue('name1');
        });
      });

      test.each([
        ['mounted', [], false],
        ['mounted and editableRowKeys is undefined', undefined, false],
        ['unmounted', [], true],
      ])('is not triggered by an asynchronous update after the row exits editing: %s', (_, exitedKeys, unmount) => {
        const onRowEdit = vi.fn();
        let update: (value: string) => void;
        const columns = nameEdit({
          on: ({ updateEditedCellValue }) => ({
            onBlur: () => {
              update = updateEditedCellValue;
            },
          }),
        });
        const data = createData();
        const renderTable = (editableRowKeys: number[], current = 1) => (
          <PrimaryTable
            rowKey="id"
            data={data}
            columns={columns}
            editableRowKeys={editableRowKeys}
            onRowEdit={onRowEdit}
            pagination={{ current, pageSize: 2, total: 3 }}
          />
        );
        const { container, rerender } = render(renderTable([1]));
        fireEvent.blur(getInput(container, 0));
        if (unmount) rerender(renderTable([1], 2));
        rerender(renderTable(exitedKeys, unmount ? 2 : 1));
        act(() => update('late'));
        expect(onRowEdit).not.toHaveBeenCalled();

        rerender(renderTable([1]));
        expect(getInput(container, 0)).toHaveValue('name1');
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

      test.each([
        ['unmounted', true],
        ['mounted', false],
      ])('unsaved input is discarded after editableRowKeys becomes undefined while %s', (_, unmount) => {
        const { container, run, input } = setup();
        input('new');
        if (unmount) run('setCurrent', 2);
        run('setKeys', undefined);
        run('setKeys', [1]);
        if (unmount) run('setCurrent', 1);
        expect(getInput(container, 0)).toHaveValue('name1');
      });

      test.each([
        ['unmounted', true],
        ['mounted', false],
      ])('unsaved input is not restored when data changes back while %s', (_, unmount) => {
        const { container, run, input } = setup();
        input('new');
        input('new code', 1);
        if (unmount) run('setCurrent', 2);
        run('setData', (data) => data.map((row) => ({ ...row, name: 'refreshed' })));
        run('setData', (data) => data.map((row) => ({ ...row, name: `name${row.id}` })));
        run('setCurrent', 2);
        run('setCurrent', 1);

        expect(getInput(container, 0)).toHaveValue('name1');
        // 没有变化的单元格保留输入
        expect(getInput(container, 0, 1)).toHaveValue('new code');
      });

      test('unsaved input of an object value is not restored after data is refreshed', () => {
        const Editor = React.forwardRef<HTMLInputElement, any>(({ value, onChange }, ref) => (
          <input ref={ref} value={value.join()} onChange={(e) => onChange(e.target.value.split(','))} />
        ));
        const columns = [{ colKey: 'tags', title: 'tags', edit: { component: Editor } }];
        const renderTable = (data: TableRowData[], current: number) => (
          <PrimaryTable
            rowKey="id"
            data={data}
            columns={columns}
            editableRowKeys={[1]}
            pagination={{ current, pageSize: 2, total: 3 }}
          />
        );
        const { container, rerender } = render(renderTable(createData(), 1));
        fireEvent.change(getInput(container, 0), { target: { value: 'a,b' } });
        const refreshed = createData();
        rerender(renderTable(refreshed, 1));
        expect(getInput(container, 0)).toHaveValue('tag1');
        rerender(renderTable(refreshed, 2));
        rerender(renderTable(refreshed, 1));
        expect(getInput(container, 0)).toHaveValue('tag1');
      });
    });

    test('an asynchronous update from an unmounted cell does not overwrite the input after it is rendered again', () => {
      let update: (value: string) => void;
      const columns: PrimaryTableProps['columns'] = [
        ...nameEdit({
          on: ({ updateEditedCellValue }) => ({
            onBlur: () => {
              update = updateEditedCellValue;
            },
          }),
        }),
        { colKey: 'remark', title: 'remark', edit: { component: Input } },
      ];
      const Demo = ({ current }: { current: number }) => {
        const [data, setData] = useState(() => createData().map((row) => ({ ...row, remark: '' })));
        return (
          <PrimaryTable
            rowKey="id"
            data={data}
            columns={columns}
            editableRowKeys={[1]}
            pagination={{ current, pageSize: 2, total: 3 }}
            onRowEdit={({ editedRow }) =>
              setData((prev) => prev.map((row) => (row.id === editedRow.id ? (editedRow as typeof row) : row)))
            }
          />
        );
      };
      const { container, rerender } = render(<Demo current={1} />);
      fireEvent.blur(getInput(container, 0));
      rerender(<Demo current={2} />);
      rerender(<Demo current={1} />);
      fireEvent.change(getInput(container, 0, 1), {
        target: { value: 'new remark' },
      });
      act(() => update('late'));

      expect(getInput(container, 0)).toHaveValue('name1');
      expect(getInput(container, 0, 1)).toHaveValue('new remark');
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
