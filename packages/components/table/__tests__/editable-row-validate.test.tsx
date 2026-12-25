import React, { createRef, useState } from 'react';
import { act, fireEvent, render, vi } from '@tdesign/internal-tests';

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
        setData(createData().map((row) => (row.id === 1 ? { ...row, detail: { code: '' } } : row)));
        setKeys([]);

        const { result } = await validateTable();
        expect(Object.keys(result)).toEqual(['1__detail.code']);
      });
    });
  });

  describe('scenarios', () => {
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
  });
});
