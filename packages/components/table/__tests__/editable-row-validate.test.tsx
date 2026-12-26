import React, { createRef, useState } from 'react';
import { act, fireEvent, mockDelay, mockTimeout, render, vi } from '@tdesign/internal-tests';

import { Input } from '../../input';
import { PrimaryTable } from '..';

import type { PrimaryTableProps, PrimaryTableRef } from '../interface';
import type { TableRowData } from '../type';

const createData = (): TableRowData[] =>
  [1, 2, 3].map((id) => ({
    id,
    name: `name${id}`,
    detail: { code: `c${id}` },
  }));

const columns: PrimaryTableProps['columns'] = [
  {
    colKey: 'name',
    title: 'name',
    edit: {
      component: Input,
      rules: [{ required: true, message: 'name required' }],
    },
  },
  {
    colKey: 'detail.code',
    title: 'code',
    edit: {
      component: Input,
      rules: [{ required: true, message: 'code required' }],
    },
  },
];

const setup = (props: Partial<PrimaryTableProps> = {}) => {
  const tableRef = createRef<PrimaryTableRef>();
  const state: {
    setKeys?: (keys: number[]) => void;
    setData?: (data: TableRowData[]) => void;
  } = {};
  const Demo = () => {
    const [keys, setKeys] = useState([1, 2]);
    const [data, setData] = useState(createData);
    Object.assign(state, { setKeys, setData });
    return <PrimaryTable ref={tableRef} rowKey="id" data={data} columns={columns} editableRowKeys={keys} {...props} />;
  };
  const { container } = render(<Demo />);
  const getCell = (rowIndex: number, colIndex = 0) =>
    container.querySelectorAll('tbody tr')[rowIndex].querySelectorAll('td')[colIndex];
  return {
    container,
    tableRef,
    getCell,
    input: (rowIndex: number, value: string, colIndex = 0) =>
      fireEvent.change(getCell(rowIndex, colIndex).querySelector('input'), {
        target: { value },
      }),
    setKeys: (keys: number[]) => act(() => state.setKeys(keys)),
    setData: (data: TableRowData[]) => act(() => state.setData(data)),
    validateRow: (rowValue: number) => act(() => tableRef.current.validateRowData(rowValue)),
    // 类型声明要求传入回调，实际通过返回值获取结果
    validateTable: () =>
      act(() => (tableRef.current.validateTableData as any)()) as Promise<{
        result: object;
      }>,
  };
};

describe('Table editable row validate', () => {
  describe('instanceFunctions', () => {
    describe('validateRowData', () => {
      test('keeps the errors of other rows', async () => {
        const { getCell, input, validateRow } = setup();
        input(0, '');
        input(1, '');
        await validateRow(1);
        await validateRow(2);

        expect(getCell(0)).toHaveTextContent('name required');
        expect(getCell(1)).toHaveTextContent('name required');
      });

      test('clears only the errors that are fixed in the current row', async () => {
        const { getCell, input, validateRow } = setup();
        input(0, '');
        input(0, '', 1);
        input(1, '');
        await validateRow(1);
        await validateRow(2);
        input(0, 'fixed');
        await validateRow(1);

        expect(getCell(0)).not.toHaveTextContent('name required');
        expect(getCell(0, 1)).toHaveTextContent('code required');
        expect(getCell(1)).toHaveTextContent('name required');
      });

      test('keeps the errors reported by validateTableData for other rows', async () => {
        const { getCell, input, validateRow, validateTable } = setup();
        input(0, '');
        input(1, '');
        await validateTable();
        input(1, 'fixed');
        await validateRow(2);

        expect(getCell(0)).toHaveTextContent('name required');
        expect(getCell(1)).not.toHaveTextContent('name required');
      });

      test('resolves with an empty result for a row that has never been edited', async () => {
        const onRowValidate = vi.fn();
        const { validateRow } = setup({ onRowValidate });

        expect(await validateRow(3)).toEqual({ trigger: 'parent', result: [] });
        expect(onRowValidate).toHaveBeenCalledWith({
          trigger: 'parent',
          result: [],
        });
      });

      test.each([
        ['a missing row', 99],
        ['a key of another type', '1'],
      ])('rejects for %s', async (_, rowValue) => {
        const onRowValidate = vi.fn();
        const { tableRef } = setup({ onRowValidate });

        await expect(tableRef.current.validateRowData(rowValue)).rejects.toThrow('does not exist');
        expect(onRowValidate).not.toHaveBeenCalled();
      });
    });

    describe('validateTableData', () => {
      test('ignores the discarded input of a row that has exited editing', async () => {
        const { input, setKeys, validateTable } = setup();
        input(0, '');
        input(1, '');
        setKeys([2]);

        const { result } = await validateTable();
        expect(Object.keys(result)).toEqual(['2__name']);
      });

      test('validates the current data of a row that has exited editing', async () => {
        const { input, setData, setKeys, validateTable } = setup();
        input(0, 'discarded', 1);
        setKeys([]);
        setData(createData().map((row) => (row.id === 1 ? { ...row, detail: { code: '' } } : row)));

        const { result } = await validateTable();
        expect(Object.keys(result)).toEqual(['1__detail.code']);
      });
    });
  });

  describe('scenarios', () => {
    describe('editing row that has never been rendered', () => {
      const setupUnrendered = (props?: Partial<PrimaryTableProps>) => {
        const result = setup({
          editableRowKeys: [1, 2, 4],
          pagination: { defaultCurrent: 1, defaultPageSize: 2, total: 4 },
          ...props,
        });
        // 新增的行位于第二页，没有渲染过
        result.setData([...createData(), { id: 4, name: '', detail: { code: '' } }]);
        expect(result.container.querySelectorAll('tbody tr')).toHaveLength(2);
        return result;
      };
      const goToSecondPage = async (container: HTMLElement) => {
        fireEvent.click(container.querySelectorAll('.t-pagination__number')[1]);
        await mockDelay(20);
      };

      test('validateRowData validates its current data and the errors are displayed after rendering', async () => {
        const { container, getCell, validateRow } = setupUnrendered();
        const { result } = (await validateRow(4)) as { result: any[] };
        expect(result.map(({ col, row, rowIndex, colIndex }) => [col.colKey, row.id, rowIndex, colIndex])).toEqual([
          ['name', 4, 3, 0],
          ['detail.code', 4, 3, 1],
        ]);

        await goToSecondPage(container);
        expect(getCell(1)).toHaveTextContent('name required');
        expect(getCell(1, 1)).toHaveTextContent('code required');
      });

      test('validateTableData includes it', async () => {
        const { validateTable } = setupUnrendered();
        expect(Object.keys((await validateTable()).result)).toEqual(['4__name', '4__detail.code']);
      });

      test('its errors are cleared by the next validation', async () => {
        const { container, getCell, setData, validateRow } = setupUnrendered();
        await validateRow(4);
        setData([...createData(), { id: 4, name: 'name4', detail: { code: 'c4' } }]);
        expect(((await validateRow(4)) as any).result).toEqual([]);
        await goToSecondPage(container);
        expect(getCell(1)).not.toHaveTextContent('name required');
      });

      test('columns in a multi-level header are validated and hidden columns are not', async () => {
        const { validateRow } = setupUnrendered({
          columns: [{ title: 'group', colKey: 'group', children: columns }],
          columnController: { displayType: 'auto-width' },
          displayColumns: ['detail.code'],
        });
        const { result } = (await validateRow(4)) as { result: any[] };
        expect(result.map(({ col }) => col.colKey)).toEqual(['detail.code']);
      });
    });

    test.each([
      ['valid data and empty', 'name1', '', []],
      ['empty data and valid', '', 'typed', ['1__name']],
    ])('%s discarded input: an unmounted row that is edited again is validated by its data', async (...args) => {
      const [, name, typed, errorKeys] = args;
      const tableRef = createRef<PrimaryTableRef>();
      const data = createData().map((row) => ({ ...row, name }));
      const renderTable = (editableRowKeys: number[], current: number) => (
        <PrimaryTable
          ref={tableRef}
          rowKey="id"
          data={data}
          columns={columns}
          editableRowKeys={editableRowKeys}
          pagination={{ current, pageSize: 2, total: 3 }}
        />
      );
      const { container, rerender } = render(renderTable([1], 1));
      fireEvent.change(container.querySelector('tbody input'), {
        target: { value: typed },
      });
      rerender(renderTable([], 1));
      rerender(renderTable([], 2));
      rerender(renderTable([1], 2));

      const rowResult: any = await act(() => tableRef.current.validateRowData(1));
      expect(rowResult.result).toHaveLength(errorKeys.length);
      const tableResult: any = await act(() => (tableRef.current.validateTableData as any)());
      expect(Object.keys(tableResult.result)).toEqual(errorKeys);
    });

    test('an unmounted editing row is validated by its current data after the data is refreshed', async () => {
      const tableRef = createRef<PrimaryTableRef>();
      const renderTable = (data: TableRowData[], current: number) => (
        <PrimaryTable
          ref={tableRef}
          rowKey="id"
          data={data}
          columns={columns}
          editableRowKeys={[1]}
          pagination={{ current, pageSize: 2, total: 3 }}
        />
      );
      const { container, rerender } = render(renderTable(createData(), 1));
      container
        .querySelectorAll('tbody input')
        .forEach((element) => fireEvent.change(element, { target: { value: '' } }));
      rerender(renderTable(createData(), 2));
      // 没有更新的单元格仍按未保存的输入校验
      rerender(
        renderTable(
          createData().map((row) => ({ ...row, name: 'refreshed' })),
          2,
        ),
      );
      expect(container.querySelectorAll('tbody tr')).toHaveLength(1);

      const { result } = (await tableRef.current.validateRowData(1)) as {
        result: any[];
      };
      expect(result.map(({ col }) => col.colKey)).toEqual(['detail.code']);
    });

    test('a row re-enters editing without the errors left before exiting', async () => {
      const { getCell, input, setKeys, validateRow } = setup();
      input(0, '');
      input(1, '');
      await validateRow(2);
      await validateRow(1);
      setKeys([2]);
      setKeys([1, 2]);

      expect(getCell(0).querySelector('input')).toHaveValue('name1');
      expect(getCell(0)).not.toHaveTextContent('name required');
      expect(getCell(1)).toHaveTextContent('name required');
    });

    test('errors are cleared when editableRowKeys becomes undefined', async () => {
      const { getCell, input, setKeys, validateRow } = setup();
      input(0, '');
      await validateRow(1);
      expect(getCell(0)).toHaveTextContent('name required');
      setKeys(undefined);
      setKeys([1]);

      expect(getCell(0).querySelector('input')).not.toBeNull();
      expect(getCell(0)).not.toHaveTextContent('name required');
    });

    test('errors of validateTrigger=change are cleared after the row exits editing', async () => {
      const { getCell, input, setKeys } = setup({
        columns: columns.map((col) => ({
          ...col,
          edit: { ...col.edit, validateTrigger: 'change' },
        })),
      });
      input(0, '');
      await mockDelay(20);
      expect(getCell(0)).toHaveTextContent('name required');
      setKeys([2]);
      setKeys([1, 2]);

      expect(getCell(0)).not.toHaveTextContent('name required');
    });

    test.each(['validateRowData', 'validateTableData', 'validateTrigger=change'])(
      'errors of %s returned after the row exits editing are not displayed',
      async (type) => {
        const validator = () => mockTimeout(() => false, 30);
        const { tableRef, getCell, input, setKeys } = setup({
          columns: [
            {
              colKey: 'name',
              title: 'name',
              edit: {
                component: Input,
                rules: [{ validator, message: 'async error' }],
                validateTrigger: type === 'validateTrigger=change' ? 'change' : 'exit',
              },
            },
          ],
        });
        input(0, 'new');
        // 不能用 act 包裹，否则退出编辑会推迟到校验返回后才生效
        if (type === 'validateRowData') tableRef.current.validateRowData(1);
        if (type === 'validateTableData') (tableRef.current.validateTableData as any)();
        setKeys([2]);
        await mockDelay(60);
        setKeys([1, 2]);

        expect(getCell(0)).not.toHaveTextContent('async error');
        // 仍在编辑的行正常显示
        if (type === 'validateTableData') expect(getCell(1)).toHaveTextContent('async error');
      },
    );
  });
});
